'use strict';
/* 감시 (SPEC 5 · 7.5 · 14.2): 데몬의 중심 — 점검 한 번(tick)을 차례대로 돌리고 기능 모듈을 묶는다
 * 점검 한 번 = 세션 목록 → 생존 확인 → 슬롯 짝짓기 → 셸 · 답 대기 → 기록 새 줄 → 모드 → 화면용 상태 → 기존 탭 교체 → 재시작기
 * 기능 모듈은 이 객체(m)의 cfg · slots · state · events 를 같이 쓴다 (데몬 하나 · 점검은 한 번에 하나 — 겹쳐 돌지 않는다)
 *   records.js       기록 따라가기 · 한도 감지       mode.js       자동 · 수동 전환
 *   wrappers.js      래퍼(bin/tab.js)와 주고받기     restarter.js  재시작 대기열
 *   slot-actions.js  설정 · 재시작 · 빼기 · 추가     cutover.js    기존 탭 교체
 *   recreate.js      탭 다시 만들기                  nudge.js      셸 탭 깨우기
 *   shells.js        백그라운드 셸                   asks.js       답 대기
 *   commands.js      작업 명령                       updates.js    Claude Code 업데이트
 *   views.js         화면용 슬롯 상태                login.js      로그인 만료
 *   notify.js        폰 알림 (Web Push)              usage.js      5시간 · 주간 한도
 *   stall.js         멈춘 세션                       git.js        세션 폴더의 git 상태
 *   outage.js        API 장애 묶기                   pace.js       점검 당기기 (지금 · 조금 뒤)
 * 대시보드 · 래퍼 · 데몬이 부르는 것은 맨 아래 「밖에서 부르는 것」에 모아 둔다 */
const path = require('node:path');
const { readSessionFiles, lastingErrors, matchSlots } = require('../claude/registry.js');
const { launchTabs } = require('../win/launcher.js');
const { queryProcesses, processTable } = require('../win/proc.js');
const { sendInput } = require('../win/console-input.js');
const { focusTab } = require('../win/focus.js');
const { saveState, StateSaver, RESUME_ON_RESTART, resumeOnRestart } = require('./state.js');
const { Restarter } = require('./restarter.js');
const { ModeEngine } = require('./mode.js');
const { Records } = require('./records.js');
const { Wrappers } = require('./wrappers.js');
const { SlotActions } = require('./slot-actions.js');
const { Cutover } = require('./cutover.js');
const { Recreate } = require('./recreate.js');
const { ShellWatch } = require('./shells.js');
const { AskWatch, askView } = require('./asks.js');
const { Commands, cmdsFor, acctOf } = require('./commands.js');
const { UpdateManager } = require('./updates.js');
const { LoginWatch } = require('./login.js');
const { Notifier } = require('./notify.js');

const { appFile } = require('./applink.js');
const { Pacer } = require('./pace.js');
const { UsageWatch } = require('./usage.js');
const { StallWatch } = require('./stall.js');
const { GitWatch } = require('./git.js');
const { OutageWatch } = require('./outage.js');
const { slotView, idleCompactAt, todayOf } = require('./views.js');
const { modelNames } = require('./modelnames.js');
const { Nudger } = require('./nudge.js');

const PROC_FAIL_MS = 30_000; // 프로세스 확인이 이만큼 이어서 실패하면 경고

class Monitor {
  constructor({ cfg, slots, state, fresh, events, liveness, now = Date.now, persist = (st) => saveState(cfg, st), version = '0.0.0', launch = launchTabs, procQuery = queryProcesses, procTable = processTable, kill, endZero, probe, readSession, updater = null, auth = null, pushSend = null, input = sendInput, focus = focusTab }) {
    this.cfg = cfg;
    this.slots = slots;
    this.state = state;
    this.fresh = fresh; // 데몬이 뜬 뒤 첫 점검 전 — 그때는 기록만 보고 모드를 정한다
    this.events = events;
    this.liveness = liveness;
    this.now = now;
    // 상태 파일 쓰기: 바뀌었을 때만 · 점검마다 바뀌는 값만 바뀌었으면 15초에 한 번 (state.js)
    this.saver = new StateSaver({ write: persist, now, onError: (e) => this.warnOnce(`save:${e.code}`, { kind: 'system', action: '상태 저장 실패', text: e.code || '' }) });
    this.version = version;
    // 바깥과 닿는 함수 (테스트는 가짜를 넘긴다)
    // 탭 띄우기 (win/launcher.js) — 띄운 때를 슬롯마다 적어 둔다 (그 탭이 데몬에 닿기 전: 켜는 중 · 또 띄우지 않게 · 그 사이에 끄면 닿자마자 닫히게)
    //   켜기 · 빠진 세션 띄우기(재부팅 · 배치) · 폴더 추가 · 기존 탭 교체 · 탭 다시 만들기 — 모두 이것을 거친다 (코드 리뷰 2026-11-26)
    this.launchedAt = new Map(); // slot → 띄운 때 (재시작기가 뜨면 · 1분 지나면 지운다)
    this.launch = async (c, list) => {
      const t = this.now();
      for (const s of list) this.launchedAt.set(s.id, t);
      try {
        const r = await launch(c, list);
        if (r && r.dryRun) for (const s of list) this.launchedAt.delete(s.id); // 실제로 띄우지 않았다
        return r;
      } catch (e) {
        for (const s of list) this.launchedAt.delete(s.id);
        throw e;
      }
    };
    this.convCache = new Map(); // 폴더 → { at, conv } — 꺼진 세션의 「새 대화로 켜기」를 보일지 (기록 폴더를 훑는 일이라 1분에 한 번)
    this.procQuery = procQuery; // 프로세스 몇 개 (win/proc.js)
    this.procTable = procTable; // 프로세스 표 전체 (셸 찾기)
    this.sendInputFn = input; // 세션 탭에 입력 (win/console-input.js)
    this.focusFn = focus; // 세션 탭으로 가기 (win/focus.js · 입력 없음)
    this.warned = new Set();
    this.startedAt = now();
    this.lastTickAt = null;
    this.lastBySlot = null; // 마지막 점검의 슬롯 → 세션 목록 항목
    this.regErrors = 0; // 못 읽은 세션 파일 수 (있으면 기존 탭 교체는 기다린다) · regSeen = 못 읽기 시작한 때 (이어질 때만 알린다)
    this.regSeen = new Map();
    this.procFails = 0; // 프로세스 확인이 연달아 실패한 횟수 · procFailAt = 처음 실패한 때 · procBad = 30초 넘게 이어짐 (경고함)
    this.procFailAt = 0;
    this.procBad = false;
    this.snap = null; // 화면이 읽는 묶음 (점검 때 만든다)
    this.pids = new Map(); // 슬롯 id → 그 세션 claude 의 pid (자원 화면이 읽는다 · engine/resources.js)
    this.ticking = null;
    this.tickMs = null; // 지난 점검에 걸린 시간
    this.pacer = new Pacer({ tick: () => this.tick(), ticking: () => this.ticking, now });
    this.restarter = new Restarter({ monitor: this, ...(kill ? { kill } : {}), ...(endZero ? { endZero } : {}), query: procQuery, ...(readSession ? { readSession } : {}) });
    this.mode = new ModeEngine({ monitor: this, ...(probe ? { probe } : {}) });
    this.records = new Records(this);
    this.wrappers = new Wrappers(this);
    this.actions = new SlotActions(this);
    this.cutover = new Cutover(this);
    this.recreate = new Recreate(this);
    this.nudger = new Nudger(this);
    this.shells = new ShellWatch(this);
    this.asks = new AskWatch(this);
    this.commands = new Commands(this);
    this.updates = new UpdateManager(this, updater); // updater = claude/releases.js 의 함수들 (데몬만 넘긴다 — 없으면 기능 꺼짐)
    this.login = new LoginWatch(this, auth); // auth = claude/auth.js 의 authStatus (데몬만 넘긴다 — 없으면 기능 꺼짐)
    this.usage = new UsageWatch(this); // 5시간 · 주간 한도 (statusline 이 남긴 파일 · SPEC 14.9)
    this.stall = new StallWatch(this); // 작업 중인데 기록이 오래 안 늘어나는 세션 (SPEC 14.10)
    this.git = new GitWatch(this); // 세션 폴더의 git 상태 (SPEC 14.11 · 1분마다 · 기다리지 않음)
    this.outage = new OutageWatch(this); // 여러 세션이 한꺼번에 막힘 → 알림 하나 (SPEC 14.12)
    this.notify = new Notifier(this, pushSend); // pushSend = lib/webpush.js 의 sendPush (데몬만 넘긴다 — 없으면 기능 꺼짐)
    if (events && typeof events.onAppend === 'function') events.onAppend((r) => this.notify.onEvent(r)); // 로그에 남는 일이 알림의 재료
  }

  warnOnce(key, ev) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.events.append({ level: 'warn', ...ev });
  }

  /** 점검 한 번 (겹쳐 부르면 진행 중인 것을 기다린다) */
  tick() {
    if (this.ticking) return this.ticking;
    const t0 = Date.now();
    this.ticking = this.runTick().finally(() => {
      this.tickMs = Date.now() - t0;
      this.ticking = null;
    });
    return this.ticking;
  }

  async runTick() {
    const cfg = this.cfg;
    const t = this.now();
    if (this.lastTickAt && t - this.lastTickAt > Math.max(cfg.tickSec * 4000, 60_000)) {
      this.events.append({ kind: 'system', action: '깨어남', text: `공백 ${Math.round((t - this.lastTickAt) / 60000)}분` });
    }
    this.lastTickAt = t;

    // 1. 세션 목록 → 생존 확인(래퍼도 같이) → 슬롯 짝짓기
    const reg = readSessionFiles(cfg.claudeHome);
    // 못 읽은 파일은 10초 넘게 이어질 때만 알린다 (써지는 순간에 읽으면 한 번은 깨져 보인다) · 기존 탭 교체는 한 번이라도 못 읽으면 기다린다 (regErrors)
    for (const e of lastingErrors(this.regSeen, reg.errors, t)) this.warnOnce(`reg:${e.file}:${e.error}`, { kind: 'system', action: '세션 목록 형식', text: `${e.file} · ${e.error}` });
    for (const n of reg.notices || []) this.warnOnce(`regst:${n.status}`, { kind: 'system', action: '세션 상태 값', text: `${n.status} → 작업 중으로 봄` });
    this.regErrors = reg.errors.length;
    await this.wrappers.retryAdopt();
    const live = await this.liveness.check([...reg.entries, ...this.wrappers.liveTargets()]);
    // 프로세스 확인(PowerShell)은 바쁜 순간 한 번씩 실패할 수 있다 → 세 번 넘게 · 30초 넘게 이어질 때만 경고 (그동안은 확인 안 된 것으로 둔다)
    // 횟수만 세지 않는다 — 당긴 점검은 몇 초 사이에 여러 번 돈다 (pace.js)
    if (!this.liveness.lastError) this.procFails = 0;
    else if (!this.procFails++) this.procFailAt = t;
    const procBad = this.procFails >= 3 && t - this.procFailAt >= PROC_FAIL_MS;
    const procWarn = procBad && !this.procBad;
    this.procBad = procBad;
    if (procWarn) this.events.append({ kind: 'system', level: 'warn', action: '프로세스 확인 실패', text: String(this.liveness.lastError).replace(/\s+/g, ' ').slice(0, 60) });
    const { bySlot, warnings } = matchSlots(this.slots, reg.entries, live, cfg.workspace);
    this.lastBySlot = bySlot;
    for (const w of warnings) this.warnOnce(`dup:${w.slot}`, { kind: 'system', action: '세션 겹침', slot: w.slot, text: w.text });

    // 2. 백그라운드 셸 · 답 대기 (로그)
    await this.shells.watch(bySlot, t);
    this.asks.watch(bySlot, t);

    // 3. 기록 새 줄 (모든 슬롯 것을 모아 시각 순으로) · 래퍼 탭 확인
    const rows = [];
    const seenSids = new Set();
    this.records.begin();
    for (const slot of this.slots) {
      const ent = bySlot.get(slot.id) || null;
      let rec = { cur: null, summary: null };
      if (ent) {
        seenSids.add(ent.sessionId);
        rec = this.records.read(slot, ent, t, { initial: this.fresh });
      }
      const tab = this.wrappers.observe(slot, ent, live);
      rows.push({ slot, ent, live: ent ? live.get(ent.pid) : null, ...rec, wrapperAlive: tab.wrapperAlive, shellAlive: tab.shellAlive });
    }
    this.records.apply();
    this.pids = new Map(rows.filter((r) => r.ent).map((r) => [r.slot.id, r.ent.pid]));
    if (this.fresh) {
      this.records.initialMode(t);
      this.fresh = false;
    }
    this.records.watchCompact(this.slots, t, bySlot);

    // 4. 모드: 막힘 → Opus · 복귀 시각이 지나면 probe (SPEC 7.2 · 7.3) · 업데이트 확인(기다리지 않음)
    try {
      this.mode.tick(t);
    } catch (e) {
      this.warnOnce(`mode:${e.message}`, { kind: 'switch', action: '모드 평가 오류' });
    }
    if (this.updates.due(t)) this.updates.check().catch(() => {});
    if (this.login.due(t)) this.login.check().catch(() => {});
    this.git.tick(t);
    try {
      this.usage.tick(t);
    } catch (e) {
      this.warnOnce(`us:${e.message}`, { kind: 'system', action: '사용량 오류', text: String(e.code || e.message).slice(0, 60) });
    }

    // 5. 화면용 상태 — 모드가 정해진 뒤에 (목표 실행 사양이 모드를 따른다)
    const views = rows.map((r) => this.viewOf(r));
    try {
      this.stall.tick(views, rows, t); // 멈춘 세션 표시 · 새로 멈춘 것은 경고 (→ 알림)
      this.outage.tick(views, t); // 장애가 끝났는지
      this.records.countBusy(views, t); // 오늘 한 일 (SPEC 14.13)
    } catch (e) {
      this.warnOnce(`st:${e.message}`, { kind: 'system', action: '멈춤 판단 오류', text: String(e.code || e.message).slice(0, 60) });
    }
    this.persist(seenSids, t);
    this.snap = this.buildSnapshot(views, reg.entries, t);
    try {
      this.notify.tick(this.snap, t); // 기다린 답 대기 알림 (보내기는 기다리지 않는다)
    } catch (e) {
      this.warnOnce(`nt:${e.message}`, { kind: 'system', action: '알림 오류', text: String(e.code || e.message).slice(0, 60) });
    }

    // 6. 기존 탭 교체 · 탭 다시 만들기 · 재시작기 · 셸 탭 깨우기 (재시작기가 남긴 의도를 같은 점검에서 전한다)
    try {
      await this.cutover.tick(this.snap, t);
    } catch (e) {
      this.warnOnce(`cut:${e.message}`, { kind: 'restart', action: '교체 오류', text: String(e.code || e.message).slice(0, 60) });
    }
    try {
      await this.recreate.tick(this.snap, t);
    } catch (e) {
      this.warnOnce(`rec:${e.message}`, { kind: 'restart', action: '다시 만들기 오류', text: String(e.code || e.message).slice(0, 60) });
    }
    try {
      await this.restarter.tick(this.snap);
    } catch (e) {
      this.warnOnce(`rs:${e.message}`, { kind: 'restart', action: '재시작기 오류', text: String(e.code || e.message).slice(0, 60) });
    }
    try {
      await this.nudger.tick(t);
    } catch (e) {
      this.warnOnce(`nd:${e.message}`, { kind: 'restart', action: '탭 깨우기 오류', text: String(e.code || e.message).slice(0, 60) });
    }
    return this.snap;
  }

  viewOf({ slot, ent, live, cur, summary, wrapperAlive, shellAlive }) {
    const v = slotView({
      slot,
      ent,
      live,
      cur,
      summary,
      wrapperAlive,
      shellAlive,
      st: this.state.slots[slot.id] || {},
      mode: this.state.mode,
      cfg: this.cfg,
      shell: this.shells.view(slot.id, ent),
      ask: askView(ent),
      queued: !!this.restarter.pendingOf(slot.id),
      starting: this.restarter.startingOf(slot.id) && !slot.parked, // 꺼 둔 슬롯은 탭이 와도 claude 가 안 뜬다
      conv: !ent && this.convOf(slot.dir), // 꺼져 있을 때만 본다 (「새 대화로 켜기」)
      names: modelNames(this.state),
    });
    const t = this.now();
    v.cmds = cmdsFor(v, t, acctOf(this.state)); // 지금 보낼 수 있는 작업 명령 (한도로 멈춘 세션은 그 한도가 풀린 뒤에만)
    v.git = this.git.view(slot.id); // 브랜치 · 올리지 않은 커밋 · 바뀐 파일 (SPEC 14.11)
    v.idleCompactAt = idleCompactAt(v, cur, this.state.slots[slot.id] || {}, t); // 쉴 때 압축 예정 (SPEC 6.6)
    v.today = todayOf(this.state.days && this.state.days[slot.id], v.git, this.cfg.fableReset.tz, t); // 오늘 한 일 (SPEC 14.13)
    return v;
  }

  /** 그 폴더에서 한 대화가 있는지 — 1분 동안은 전에 본 값 (점검마다 기록 폴더를 다시 훑지 않게) */
  convOf(dir) {
    const t = this.now();
    const c = this.convCache.get(dir);
    if (c && t - c.at < 60_000) return c.conv;
    const conv = this.actions.hasConversation(dir);
    this.convCache.set(dir, { at: t, conv });
    return conv;
  }

  persist(seenSids, t) {
    this.state.transcripts = this.records.saved(seenSids, t);
    const ids = new Set(this.slots.map((s) => s.id));
    for (const id of Object.keys(this.state.days || {})) if (!ids.has(id)) delete this.state.days[id]; // 뺀 슬롯
    this.saver.changed(this.state, t);
  }

  save() {
    this.saver.save(this.state);
  }

  /** 다음 점검을 기다리지 않고 한 번 더 점검한다 — 사용자 동작 · 래퍼의 알림 · 세션 목록이 바뀜 (돌고 있는 점검이 있으면 끝난 뒤에 · pace.js) */
  kick() {
    this.pacer.kick();
  }
  /** ms 뒤에 한 번 더 점검 (재시작기가 기다리는 때) */
  wake(ms) {
    this.pacer.wake(ms);
  }

  viewById(id) {
    return this.snap ? this.snap.slots.find((v) => v.id === id) : null;
  }

  /** 화면이 읽는 묶음(snap)은 점검 때 만든다 → 켜고 끄는 값은 바로 고쳐 두고 한 번 더 점검 (자동 전환이 최대 15초 늦게 보이던 것) */
  syncSnapFlags() {
    if (this.snap) {
      this.snap.mode = this.mode.view();
      this.snap.settings = { ...this.snap.settings, resumePromptOnBoot: this.state.resumePromptOnBoot, resumeOnRestart: resumeOnRestart(this.state) };
    }
    this.kick();
  }

  buildSnapshot(views, entries, t) {
    const cfg = this.cfg;
    const st = this.state;
    const versions = new Map();
    for (const e of entries) if (e.entrypoint === 'cli' && e.version) versions.set(e.version, (versions.get(e.version) || 0) + 1);
    const claudeVersion = [...versions.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    const count = (s) => views.filter((v) => v.status === s).length;
    return {
      now: t,
      tz: cfg.fableReset.tz,
      daemon: {
        version: this.version,
        startedAt: this.startedAt,
        pid: process.pid,
        dryRun: cfg.dryRun,
        config: path.basename(cfg.configFile || ''),
        workspace: cfg.workspace, // 설정 화면에 보여 준다 (바꾸는 것은 설정 파일 · 데몬 재시작)
        claudeVersion,
        procCheck: this.procBad ? 'fail' : 'ok',
        tickSec: cfg.tickSec, // 점검 주기 · tickMs = 지난 점검에 걸린 시간 (느려졌는지 볼 때)
        tickMs: this.tickMs,
      },
      updates: this.updates.view(views),
      login: this.login.view(t), // 로그인 만료 (SPEC 14.2)
      outage: this.outage.view(), // API 장애 같음 (SPEC 14.12)
      push: this.notify.view(), // 폰 알림 (SPEC 14.8)
      app: appFile(cfg.dataDir), // 받을 수 있는 안드로이드 앱 (SPEC 14.14 · 없으면 null)
      usage: this.usage.view(t), // 5시간 · 주간 한도 (SPEC 14.9)
      modelNames: modelNames(st), // 계열 → 최근에 본 실제 이름 「Fable 5.2」 (화면이 모델을 가리킬 때 쓴다 · SPEC 6.1)
      mode: this.mode.view(t), // 모드 · 고를 수 있는 모델 · 한도 때 모델 · 복귀 예정 (engine/mode.js)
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
      cutover: this.cutover.view(),
      recreate: this.recreate.view(),
      missing: views.filter((v) => !v.tab).length, // 탭이 없는 슬롯 (꺼 둔 것도 — 탭 자리는 지킨다 · SPEC 12.4)
      // 할 수 있는 동작 (화면은 이것으로 단추를 보이거나 숨긴다 · SPEC 14 · DESIGN 2.1)
      //   preCompact: Fable 로 바뀌기 전에 먼저 압축 (SPEC 8.2) — 켜져 있으면 문맥 기준 · 꺼져 있으면 null
      //   effortDefaults: effort 「자동」이 모델마다 무엇이 되는지 (전체 설정 창이 다시 시작할 세션 수를 미리 셀 때 · SPEC 6.2)
      caps: { actions: true, compact: cfg.compactEnabled, cutover: true, recreate: true, preCompact: cfg.compactEnabled && cfg.preSwitchCompact.enabled ? { minTokens: cfg.preSwitchCompact.minTokens } : null, effortDefaults: cfg.effortDefaults },
    };
  }

  /* ───── 밖에서 부르는 것 (server/api.js · daemon.js) — 일은 기능 모듈이 한다 ───── */

  // 래퍼 (SPEC 10)
  plan(q) {
    return this.wrappers.plan(q);
  }
  report(r) {
    return this.wrappers.report(r);
  }

  // 슬롯 (SPEC 6.5 · 8 · 11 · 12)
  launchMissing(reason) {
    return this.actions.launchMissing(reason);
  }
  updateSlotSettings(id, o) {
    return this.actions.updateSettings(id, o);
  }
  updateAllSettings(o) {
    return this.actions.updateAllSettings(o);
  }
  updateAllModels(model) {
    return this.actions.updateAllModels(model);
  }
  requestRestart(id, o) {
    return this.actions.requestRestart(id, o);
  }
  restartAll(o) {
    return this.actions.restartAll(o);
  }
  removeSlot(id, o) {
    return this.actions.remove(id, o);
  }
  // 켜기 · 끄기 (SPEC 12.4)
  slotOn(id, o) {
    return this.actions.on(id, o);
  }
  slotOff(id) {
    return this.actions.off(id);
  }
  slotsOn(o) {
    return this.actions.onAll(o);
  }
  slotsOff(o) {
    return this.actions.offAll(o);
  }
  setGroup(o) {
    return this.actions.setGroup(o);
  }
  addSlot(o) {
    return this.actions.add(o);
  }
  reorderSlots(order) {
    return this.actions.reorder(order);
  }
  hasConversation(dir) {
    return this.actions.hasConversation(dir);
  }
  /** 그 슬롯의 탭으로 (SPEC 14.7 · PC 트레이가 알림 · 메뉴를 눌렀을 때) → { ok, result: ok · notfound · notab · error } */
  async focusSlot(id) {
    const slot = this.slots.find((s) => s.id === id);
    if (!slot) return { ok: false, status: 404, error: 'slot' };
    const v = this.viewById(id);
    if (!v || !v.tab) return { ok: true, result: 'notab' };
    const ent = this.lastBySlot && this.lastBySlot.get(id); // 세션 이름 — claude 가 쓴 탭 제목에서 찾는다 (win/focus.js)
    return { ok: true, result: await this.focusFn(this.cfg, slot.title, { name: (ent && ent.name) || null }) };
  }
  /** 트레이 메뉴의 세션 목록: 이름 · 상태 · 탭이 있는지만 */
  traySlots() {
    const views = (this.snap && this.snap.slots) || [];
    return views.map((v) => ({ id: v.id, title: v.title, status: v.status, tab: !!v.tab, parked: !!v.parked, stall: !!v.stall }));
  }

  // 기존 탭 교체 (SPEC 11)
  scheduleCutover() {
    return this.cutover.schedule();
  }
  cancelCutover() {
    return this.cutover.cancel();
  }

  // 탭 다시 만들기 (SPEC 11.1)
  scheduleRecreate() {
    return this.recreate.schedule();
  }
  cancelRecreate() {
    return this.recreate.cancel();
  }

  // 백그라운드 셸 · 작업 명령 (SPEC 18 · 18.1)
  killShell(id, o) {
    return this.shells.kill(id, o);
  }
  sendCommand(id, cmd, o) {
    return this.commands.send(id, cmd, o);
  }
  sendCommandAll(cmd, o) {
    return this.commands.sendAll(cmd, o);
  }

  // Claude Code 업데이트 · 로그인 (SPEC 14.2): 설정 화면의 확인 단추 하나가 둘 다 본다
  async checkUpdates() {
    const [u] = await Promise.all([this.updates.check(), this.login.check()]);
    return u;
  }
  installUpdate() {
    return this.updates.install();
  }
  startUpdate() {
    return this.updates.start();
  }
  restartOutdated() {
    return this.updates.restartOutdated();
  }

  // 데몬 설정
  setResumeOnBoot(on) {
    if (this.state.resumePromptOnBoot === !!on) return { ok: true, changed: false };
    this.state.resumePromptOnBoot = !!on;
    this.events.append({ kind: 'settings', action: on ? '재부팅 후 이어서 진행 켬' : '재부팅 후 이어서 진행 끔' });
    this.save();
    this.syncSnapFlags();
    return { ok: true, changed: true };
  }
  /** 이어서 진행 (SPEC 9): all = 모두 · cut = 끊긴 세션만 · none = 없음 — 다음에 다시 띄울 때부터 */
  setResumeOnRestart(v) {
    if (!RESUME_ON_RESTART.includes(v)) return { ok: false, status: 400, error: 'resumeOnRestart' };
    if (resumeOnRestart(this.state) === v) return { ok: true, changed: false };
    this.state.resumeOnRestart = v;
    this.events.append({ kind: 'settings', action: '이어서 진행', text: { all: '모두', cut: '끊긴 세션', none: '없음' }[v] });
    this.save();
    this.syncSnapFlags();
    return { ok: true, changed: true };
  }
}

module.exports = { Monitor };
