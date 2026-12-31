'use strict';
/* 화면용 묶음 (SPEC 14 · 14.6 /api/status): 점검 때 감시(m)의 값을 모아 화면 · API 가 읽는 snap 을 만든다
 * - 슬롯 하나: views.js slotView (값만) 에 감시만 아는 것(셸 · 답 대기 · 재시작 대기열 · 작업 명령 · git · 쉴 때 압축 · 오늘 한 일)을 더한다
 * - 묶음 전체: 데몬 · 업데이트 · 로그인 · 장애 · 알림 · 사용량 · 모드 · 설정 · 할 수 있는 동작(caps)
 * monitor.js 에서 나눔 (파일 하나 500줄 · 2026-12-02) */
const path = require('node:path');
const { askView } = require('./asks.js');
const { cmdsFor, acctOf } = require('./commands.js');
const { appFile } = require('./applink.js');
const { resumeOnRestart } = require('./state.js');
const { slotView, idleCompactAt, todayOf } = require('./views.js');
const { modelNames } = require('./modelnames.js');
const { savedWindows } = require('../claude/autowindow.js');

const CONV_CACHE_MS = 60_000; // 꺼진 세션의 「새 대화로 켜기」: 기록 폴더를 다시 훑는 간격

/** 그 폴더에서 한 대화가 있는지 — 1분 동안은 전에 본 값 (점검마다 기록 폴더를 다시 훑지 않게 · m.convCache) */
function convOf(m, dir) {
  const t = m.now();
  const c = m.convCache.get(dir);
  if (c && t - c.at < CONV_CACHE_MS) return c.conv;
  const conv = m.actions.hasConversation(dir);
  m.convCache.set(dir, { at: t, conv });
  return conv;
}

/** 슬롯 하나의 화면 값 — 점검이 모은 줄 { slot, ent, tabEnt, bg, live, entLive, cur, summary, wrapperAlive, shellAlive } (tabEnt · live = 탭의 claude · 안 주면 ent 와 같다) */
function viewOf(m, { slot, ent, tabEnt = ent, bg = null, live, entLive = live, cur, summary, wrapperAlive, shellAlive }) {
  const v = slotView({
    slot,
    ent,
    tabEnt,
    bg,
    live,
    entLive,
    cur,
    summary,
    wrapperAlive,
    shellAlive,
    st: m.state.slots[slot.id] || {},
    mode: m.state.mode,
    cfg: m.cfg,
    shell: m.shells.view(slot.id, ent),
    ask: askView(ent),
    queued: !!m.restarter.pendingOf(slot.id),
    starting: m.restarter.startingOf(slot.id) && !slot.parked, // 꺼 둔 슬롯은 탭이 와도 claude 가 안 뜬다
    conv: !ent && convOf(m, slot.dir), // 꺼져 있을 때만 본다 (「새 대화로 켜기」)
    names: modelNames(m.state),
    saved: savedWindows(m.cfg.claudeHome),
  });
  const t = m.now();
  v.cmds = cmdsFor(v, t, acctOf(m.state)); // 지금 보낼 수 있는 작업 명령 (한도로 멈춘 세션은 그 한도가 풀린 뒤에만)
  v.held = m.restarter.held(v, t); // 그 한도가 지금도 걸려 있나 (풀린 뒤에도 「멈춤」은 새 응답 전까지 남는다) — 화면이 「먼저 압축」을 서버와 같게 센다
  v.git = m.git.view(slot.id); // 브랜치 · 올리지 않은 커밋 · 바뀐 파일 (SPEC 14.11)
  v.idleCompactAt = idleCompactAt(v, cur, m.state.slots[slot.id] || {}, t); // 쉴 때 압축 예정 (SPEC 6.6)
  v.today = todayOf(m.state.days && m.state.days[slot.id], v.git, m.cfg.fableReset.tz, t); // 오늘 한 일 (SPEC 14.13)
  return v;
}

/** 묶음 전체 — views = 슬롯마다 viewOf · entries = 세션 목록 (Claude Code 버전을 센다) */
function buildSnapshot(m, views, entries, t) {
  const cfg = m.cfg;
  const st = m.state;
  const versions = new Map();
  for (const e of entries) if (e.entrypoint === 'cli' && e.version) versions.set(e.version, (versions.get(e.version) || 0) + 1);
  const claudeVersion = [...versions.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const count = (s) => views.filter((v) => v.status === s).length;
  return {
    now: t,
    tz: cfg.fableReset.tz,
    daemon: {
      version: m.version,
      startedAt: m.startedAt,
      pid: process.pid,
      dryRun: cfg.dryRun,
      config: path.basename(cfg.configFile || ''),
      workspace: cfg.workspace, // 설정 화면에 보여 준다 (바꾸는 것은 설정 파일 · 데몬 재시작)
      claudeVersion,
      procCheck: m.procBad ? 'fail' : 'ok',
      tickSec: cfg.tickSec, // 점검 주기 · tickMs = 지난 점검에 걸린 시간 (느려졌는지 볼 때)
      tickMs: m.tickMs,
    },
    updates: m.updates.view(views),
    login: m.login.view(t), // 로그인 만료 (SPEC 14.2)
    outage: m.outage.view(), // API 장애 같음 (SPEC 14.12)
    push: m.notify.view(), // 폰 알림 (SPEC 14.8)
    app: appFile(cfg.dataDir), // 받을 수 있는 안드로이드 앱 (SPEC 14.14 · 없으면 null)
    usage: m.usage.view(t), // 5시간 · 주간 한도 (SPEC 14.9)
    modelNames: modelNames(st), // 계열 → 최근에 본 실제 이름 「Fable 5.2」 (화면이 모델을 가리킬 때 쓴다 · SPEC 6.1)
    mode: m.mode.view(t), // 모드 · 고를 수 있는 모델 · 한도 때 모델 · 복귀 예정 (engine/mode.js)
    settings: {
      resumePromptOnBoot: st.resumePromptOnBoot,
      resumeOnRestart: resumeOnRestart(st), // 이어서 진행: all · cut · none (SPEC 9)
      fableReset: { weekday: cfg.fableReset.weekday, time: cfg.fableReset.time },
      probeRetryMinutes: cfg.probe.retryMinutes,
      idleDebounceSec: cfg.idleDebounceSec,
    },
    slots: views,
    counts: { ask: count('ask'), busy: count('busy'), shell: count('shell'), idle: count('idle'), pending: views.filter((v) => v.pending).length, off: count('off'), limit: count('limit') + count('glimit') },
    legacy: views.filter((v) => v.legacy).length,
    cutover: m.cutover.view(),
    recreate: m.recreate.view(),
    missing: views.filter((v) => !v.tab).length, // 탭이 없는 슬롯 (꺼 둔 것도 — 탭 자리는 지킨다 · SPEC 12.4)
    // 할 수 있는 동작 (화면은 이것으로 단추를 보이거나 숨긴다 · SPEC 14 · DESIGN 2.1)
    //   preCompact: Fable 로 바뀌기 전에 먼저 압축 (SPEC 8.2) — 켜져 있으면 문맥 기준 · 꺼져 있으면 null
    //   effortDefaults: effort 「자동」이 모델마다 무엇이 되는지 (전체 설정 창이 다시 시작할 세션 수를 미리 셀 때 · SPEC 6.2)
    //   windows: 자동 압축 기준으로 고를 수 있는 값 (설정 autocompactWindows — 서버가 받는 값 그대로 · 리뷰 2026-12-02 arch#6)
    //   live: 떠 있는 세션에 명령을 넣는가 (설정 liveInput · SPEC 8.3 — 세션마다는 v.live)
    //   arrange: 떠 있는 탭의 자리를 옮길 수 있는가 (SPEC 14.16)
    caps: { actions: true, compact: cfg.compactEnabled, live: !!cfg.liveInput, cutover: true, recreate: true, arrange: m.tabOrder.on, preCompact: cfg.compactEnabled && cfg.preSwitchCompact.enabled ? { minTokens: cfg.preSwitchCompact.minTokens } : null, effortDefaults: cfg.effortDefaults, windows: cfg.autocompactWindows },
  };
}

module.exports = { viewOf, buildSnapshot };
