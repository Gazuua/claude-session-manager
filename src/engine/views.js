'use strict';
/* 화면용 슬롯 상태 (SPEC 14.2 · 18): 점검 한 번에서 모은 것(세션 목록 · 생존 확인 · 기록 · 래퍼)으로 슬롯 카드 하나를 만든다
 * 상태 이름(status)과 우선순위는 여기 한 곳에서 정한다 — 화면(web/js/state.js 의 ST)은 이 이름만 안다
 * 값만 받아 값만 돌려준다 (파일 · 프로세스를 보지 않는다) */
const { computeSpec, sameSpec } = require('../claude/launchspec.js');
const { dayKey } = require('../lib/schedule.js');
const { FAMILY_LABEL } = require('../claude/models.js');
const { limitKind } = require('../lib/limits.js');
const { daemonLine } = require('./live-ack.js');
const { autoWindow } = require('../claude/autowindow.js');

/** 한도 오류로 멈춰 있는가: 기록의 마지막이 한도 오류다 (cur.stoppedByLimit)
 *  다만 Fable 한도는, 그 뒤에 래퍼가 다른 모델로 다시 띄웠으면 더는 멈춘 것이 아니다 —
 *  메시지 없이 다시 띄우면 응답이 없어 기록만으로는 알 수 없다 (이어서 진행 「없음」 · SPEC 9) */
function stoppedOf(cur, st, wrapper) {
  const lim = cur && cur.stoppedByLimit;
  if (!lim) return null;
  const ls = st.launchedSpec;
  // 떠 있는 세션에 /model 을 넣어 바꾼 것도 (liveAt · SPEC 8.3)
  if (lim.fable && wrapper && ls && ls.modelKey !== 'fable' && Math.max(st.claudeStartedAt || 0, st.liveAt || 0) > lim.t) return null;
  return lim;
}

/** 상태 이름 (앞의 것이 이긴다): check · off · limit/glimit · ask · pending · idle · shell · busy
 *  stopped = 한도로 멈춤 (stoppedOf · 안 주면 기록 그대로) */
function statusOf({ st, ent, cur, pending, stopped = (cur && cur.stoppedByLimit) || null }) {
  if (st.needsCheck) return 'check';
  if (!ent) return 'off';
  if (stopped) return stopped.fable ? 'limit' : 'glimit';
  if (ent.statusRaw === 'waiting') return 'ask'; // 사용자 답을 기다림 (질문 · 선택 창 · 입력 요청)
  if (pending) return 'pending';
  if (ent.status !== 'busy') return 'idle';
  return ent.statusRaw === 'shell' ? 'shell' : 'busy';
}

/** 문맥 막대의 100% (SPEC 14.2): 그 세션이 뜰 때 받은 자동 압축 기준(20만 · 50만 · 100만 …) · 꺼짐은 문맥 창 100만
 *  auto · 모르는 것은 auto = 그 세션에서 auto 가 뜻하는 크기 (claude/autowindow.js · 지금은 40만 — 전에는 100만으로 봐서 77% 찬 세션이 31% 로 보였다 · FINDINGS 10.88) */
const CTX_WINDOW = 1_000_000;
/** 기준 글자 → 토큰 수: 설정이 받는 값 모두 (config.js autocompactWindows — 100k ~ 999k · 1m · 대소문자 무시) · auto · 모르는 글자는 null */
function windowTokens(w) {
  const k = /^([1-9]\d{2})k$/i.exec(w || '');
  if (k) return Number(k[1]) * 1000;
  return /^1m$/i.test(w || '') ? 1_000_000 : null;
}
function ctxMaxOf(ac, auto) {
  if (ac && ac.enabled === false) return CTX_WINDOW;
  return (ac && windowTokens(ac.window)) || auto;
}

/** 화면의 실제 모델 · effort · 문맥: 기록이 기준. 다만 이번에 띄운 뒤 아직 응답이 없으면 띄울 때 쓴 모델
 *  — 버전은 응답 뒤에 알지만, 그 계열에서 최근에 본 이름이 있으면 그것으로 (names · 「Fable 5.2」 — 화면에 「Fable」과 섞여 나오지 않게) */
function actualOf(cur, st, wrapper, manual, names) {
  const fromCur = cur ? { model: cur.model ? cur.model.label : null, family: cur.model ? cur.model.family : null, effort: cur.effort, ctx: cur.ctx, lastAt: cur.lastAt } : null;
  const ls = st.launchedSpec;
  const since = Math.max(st.claudeStartedAt || 0, st.liveAt || 0); // 띄운 때 · 떠 있는 세션에 명령을 넣어 바꾼 때 (SPEC 8.3)
  if (wrapper && ls && st.claudeStartedAt && !manual && (!cur || !cur.lastAt || cur.lastAt < since)) {
    return { model: (names && names[ls.modelKey]) || FAMILY_LABEL[ls.modelKey] || ls.model, family: ls.modelKey, effort: ls.effort || (fromCur && fromCur.effort) || null, ctx: fromCur ? fromCur.ctx : null, lastAt: fromCur ? fromCur.lastAt : null };
  }
  // 작업 중에 넣은 effort 는 다음 메시지부터 먹고 · 결과 줄도 그 차례가 끝나야 적힌다 (FINDINGS 10.89) → 그 차례가 끝날 때까지 넣은 값으로 보여 준다
  const le = st.liveTyped && st.liveTyped.effort;
  if (fromCur && wrapper && ls && ls.effort && !manual && le && le.level === ls.effort && le.at > (cur.turnAt || 0)) fromCur.effort = ls.effort;
  return fromCur;
}

/**
 * 슬롯 카드 하나
 * @param {object} o
 * @param o.slot         관리 슬롯
 * @param o.ent          세션 목록 항목 (안 떠 있으면 null) — 상태를 볼 세션 · 그 대화가 백그라운드로 넘어갔으면 그쪽 (SPEC 10.5)
 * @param o.tabEnt       탭에 떠 있는 claude 의 항목 (보통 ent 와 같다 · 탭 없이 백그라운드에서만 돌면 null)
 * @param o.bg           백그라운드로 넘어갔는가: null · tab (탭의 claude 가 그 세션을 보여 준다) · only (탭 없이) · lost (맡겨 둔 작업이 없어졌다) — registry.js matchSlots
 * @param o.live         탭의 claude 의 생존 확인 { alive, verified, ppid } · o.entLive = 상태를 볼 세션의 것
 * @param o.cur          기록에서 본 지금 상태 (TranscriptTracker.current())
 * @param o.summary      기록 요약 (탭에서 친 /model · /effort)
 * @param o.wrapperAlive 래퍼가 살아 있음 (래퍼 탭 · 또는 셸 탭에서 claude 를 띄우는 프로그램이 도는 중)
 * @param o.shellAlive   셸 탭의 셸이 살아 있음 (SPEC 10 — claude 가 꺼져 있어도 탭은 평소 프롬프트로 남아 있다)
 * @param o.st           슬롯 상태 (state.slots[id])
 * @param o.mode         지금 모드 (fable | opus | sonnet) — 목표 실행 사양이 모드를 따른다
 * @param o.shell        셸 { shell, shells } (engine/shells.js)
 * @param o.ask          답 대기 { reason } | null (engine/asks.js)
 * @param o.queued       재시작 대기열에 있음
 * @param o.starting     켜기를 눌러 띄우는 중 (재시작기 · SPEC 12.4)
 * @param o.conv         그 폴더에 지난 대화가 있음 (꺼져 있을 때만 본다 — 「새 대화로 켜기」를 보일지)
 * @param o.names        계열 → 최근에 본 모델 이름 (engine/modelnames.js)
 * @param o.saved        탭에서 /autocompact 로 저장해 둔 크기 (claude/autowindow.js savedWindows)
 */
function slotView({ slot, ent = null, tabEnt = ent, bg = null, live = null, entLive = live, cur = null, summary = null, wrapperAlive = false, shellAlive = false, st = {}, mode, cfg, shell = { shell: null, shells: null }, ask = null, queued = false, starting = false, conv = false, names = null, saved }) {
  const spec = computeSpec(slot, mode, cfg);
  const running = !!ent;
  const how = running ? bg : null;
  // 관리 탭의 세션 (데몬이 다시 띄울 수 있다) — 둘 중 하나
  //   래퍼가 띄운 것: 래퍼가 등록한 claude pid = 세션 목록의 pid · 그 프로세스의 부모 = 래퍼 · 래퍼가 살아 있음
  //   손으로 띄운 것 (셸 탭 · SPEC 10): 그 프로세스의 부모 = 그 탭의 셸 · 셸이 살아 있음
  //   백그라운드로 넘어간 대화 (SPEC 10.5): 탭의 claude 가 보여 주는 것은 그 claude 로 가린다 · 탭 없이 도는 것도 데몬이 다룬다 (멈추고 · 탭에서 잇는다)
  const launched = !!(tabEnt && wrapperAlive && st.claudePid === tabEnt.pid && live && live.ppid === st.wrapperPid);
  const byHand = !!(tabEnt && !launched && shellAlive && Number.isInteger(st.shellPid) && live && live.ppid === st.shellPid);
  const wrapper = launched || byHand || how === 'only';
  // 적용 대기 (SPEC 6.5): 관리 탭의 세션이고, 띄울 때 쓴 실행 사양과 지금 목표가 다름 · 또는 데몬이 다시 띄우기로 한 것(Fable 풀림 등)
  //   래퍼 탭은 claude 가 꺼져 있어도 (래퍼가 「세션 종료됨」에서 묻는다) · 셸 탭의 꺼진 세션은 아니다 (사용자가 끝낸 탭에 스스로 띄우지 않는다 — 다음에 띄울 때 지금 목표로 뜬다)
  //   꺼 둔 세션(SPEC 12.4)은 아니다 — 켜기 전까지 안 뜬다 (래퍼 탭에서 전환 · 설정 변경이 꺼 둔 세션을 띄웠다 · 코드 리뷰 2026-12-02) · 켜면 그때의 목표로 뜬다
  //   떠 있는 세션에 넣고 결과 줄을 기다리는 중(liveApply · SPEC 8.3)이면 그 목표와 견준다 — 같으면 또 넣지 않는다 (확인 안 되면 live.js 가 다시 띄우게 한다)
  const heading = (st.liveApply && st.liveApply.to) || st.launchedSpec;
  const pending = !slot.parked && !!((wrapper || (wrapperAlive && !shellAlive && !running)) && ((heading && !sameSpec(spec, heading)) || st.forceRelaunch));
  // 탭에서 직접 바꿈 (SPEC 6.5): 이번에 띄운 뒤 탭에서 /model · /effort 를 쳤다 · 또는 손으로 띄웠다 — 되돌리지 않고 표시만
  //   데몬이 넣은 /model · /effort · /effort ultracode 의 결과 줄(SPEC 8.3)은 빼고 본다 — 넣은 값과 같고 넣은 때부터 기한 안 (live-ack.js daemonLine)
  const since = st.claudeStartedAt || 0;
  const typedByHand = (c, k) => !!c && c.t > since && !daemonLine(st, { k, ...c });
  const manual = !!(byHand || (wrapper && summary && (typedByHand(summary.lastModelCmd, 'model') || typedByHand(summary.lastEffortCmd, 'effort') || typedByHand(summary.lastUltraCmd, 'ultra'))));
  // Ultracode 가 지금 켜져 있나 (SPEC 6.7): 이번에 띄운 뒤 그 탭에서 켜고 끈 것이 있으면 그것 (/effort ultracode — 그 세션에만 · 기록) · 없으면 띄울 때 넘긴 것
  const uc = summary && summary.lastUltraCmd && summary.lastUltraCmd.t > since ? !!summary.lastUltraCmd.on : null;
  const stopped = stoppedOf(cur, st, wrapper);
  const actual = actualOf(cur, st, wrapper, manual, names);
  // 떠 있으면 데몬이 그 폴더 설정에 마지막으로 써 둔 것 (손으로 띄운 claude 도 그 파일을 읽는다) · 꺼져 있으면 다음에 뜰 목표
  const ac = running ? st.launchedSpec && st.launchedSpec.autocompact : spec.autocompact;
  const auto = autoWindow({ version: ent && ent.version, model: actual && actual.model, ctx: actual && actual.ctx, saved });
  return {
    id: slot.id,
    title: slot.title,
    dir: slot.dir,
    order: slot.order,
    protected: slot.protected,
    parked: !!slot.parked, // 꺼 둠 (SPEC 12.4) — 켜기 전까지 스스로 띄우지 않는다
    starting: !running && !!starting, // 켜는 중
    conv: !running && !!conv,
    model: slot.model,
    effort: slot.effort,
    autocompact: slot.autocompact,
    ultracode: !!slot.ultracode, // Claude Code 의 Ultracode (SPEC 6.7)
    ucNow: running ? (uc !== null ? uc : !!(wrapper && st.launchedSpec && st.launchedSpec.ultracode)) : null, // 지금 켜져 있나 (탭에서 켜고 끈 것까지 · 꺼진 세션은 null)
    group: slot.group || null, // 묶음 (SPEC 12.7)
    offing: running && !!st.offAfterCompact, // 끄는 중 (끄기 전 압축이 끝나면 꺼진다 · SPEC 8.3) — 켜기를 누르면 거둔다
    running,
    wrapper,
    tab: (running && how !== 'only') || wrapperAlive || shellAlive, // 탭이 있다 (claude 가 꺼져 있어도 래퍼가 「세션 종료됨」으로 기다리는 중 · 셸 탭은 평소 프롬프트)
    legacy: running && !wrapper,
    live: !!(cfg && cfg.liveInput && wrapper && !how && st.launchedSpec && st.launchedSpec.live), // 다시 띄우지 않고 명령을 넣어 바꿀 수 있는 세션 (SPEC 8.3 · 재시작기 liveOf 와 같은 조건 — 화면이 「적용」 · 「다시 시작」을 가른다)
    bg: how, // 백그라운드로 넘어간 대화 (tab · only · lost) — 그 탭에는 글을 넣지 않는다 · 다시 띄우면 탭으로 돌아온다 (SPEC 10.5)
    status: statusOf({ st, ent, cur, pending, stopped }),
    check: st.needsCheck ? st.checkWhy || null : null, // 확인 필요의 까닭: trust 폴더 신뢰 · prompt 뜨다가 묻는 창 · null 다시 뜨지 않음
    busy: !!ent && ent.status === 'busy',
    version: ent && typeof ent.version === 'string' ? ent.version : null, // 이 세션이 뜬 Claude Code 버전
    shell: shell.shell, // 백그라운드 셸이 무엇을 돌리는지
    shells: shell.shells,
    ask, // 사용자 답 대기 이유 (이름표만)
    compacting: running && !!(st.compactWatch || (st.preCompact && st.preCompact.phase === 'running') || (st.compactNow && ent.status === 'busy')), // 압축이 도는 중 — 시킨 것 (지금 압축 · 전환 전 압축) · 훅이 알린 것 (탭에서 친 것 · 자동 압축 · 작업 중일 때만 — 할 것이 없어 바로 끝난 압축은 안 보인다 · SPEC 8.4)
    compacted: !!(cur && cur.compactAt && (!cur.lastAt || cur.compactAt > cur.lastAt)), // 마지막 응답 뒤에 이미 압축했다 (또 압축할 것이 없다 · SPEC 8.2)
    rc: ent && ent.rc ? `https://claude.ai/code/${ent.rc}` : null, // Remote Control 로 그 세션 열기
    since: ent ? ent.statusUpdatedAt || ent.updatedAt || ent.startedAt || null : null,
    startedAt: ent ? ent.startedAt || null : null,
    verified: entLive ? !!entLive.verified : false,
    actual,
    ctxMax: ctxMaxOf(ac, auto), // 문맥 막대의 100%
    stopped: stopped ? { fable: stopped.fable, t: stopped.t, kind: limitKind(stopped), resetsAt: stopped.resetsAt || null } : null, // 한도로 멈춤 — 어느 한도 · 언제 풀리나 (lib/limits.js)
    target: { model: spec.modelKey, effort: spec.effort, autocompact: spec.autocompact, ultracode: spec.ultracode },
    launched: st.launchedSpec ? { model: st.launchedSpec.modelKey, effort: st.launchedSpec.effort, autocompact: st.launchedSpec.autocompact, ultracode: !!st.launchedSpec.ultracode } : null,
    pending,
    queued,
    manual,
  };
}

/* 쉴 때 압축 예정 (SPEC 6.6 · Claude Code 2.1.332 · FINDINGS 10.46)
 * Claude Code 는 1시간 캐시의 0.9(54분)가 지나면 압축한다 — 자동 압축 · 쉴 때 압축이 켜져 있고 문맥이 기준(20만 · 10만) 이상일 때
 * 그 세션이 뜰 때 받은 사양으로 본다 (손으로 띄운 탭은 기본) · 대기 중일 때만 (작업 · 답 대기 중이면 Claude Code 가 하지 않는다)
 * 실제 두 번: 마지막 응답 뒤 53분 39초 · 53분 57초 → 마지막 응답 + 54분 · 지나도 안 했으면(다른 이유로 안 함) 2분 뒤 지운다 */
const IDLE_FIRE_MS = 54 * 60_000;
const IDLE_MIN = { on: 200_000, '100k': 100_000 };
function idleCompactAt(v, cur, st, t) {
  if (!cur || v.status !== 'idle' || !cur.lastAt || cur.ttl !== '1h' || !cur.ctx) return null;
  const ac = (v.wrapper && st.launchedSpec && st.launchedSpec.autocompact) || { enabled: true, idle: 'on' };
  const min = ac.enabled === false ? null : IDLE_MIN[ac.idle || 'on'];
  if (!min || cur.ctx < min) return null;
  if (cur.compactAt && cur.compactAt >= cur.lastAt) return null; // 그 뒤 이미 압축
  const at = cur.lastAt + IDLE_FIRE_MS;
  return t - at > 2 * 60_000 ? null : at;
}

/** 오늘 한 일 (SPEC 14.13): 「작업 중」 시간 · 압축 수(state.days · records.js) · 오늘 만든 커밋(git reflog) — 다 0 이면 null */
function todayOf(d, git, tz, t) {
  const day = d && d.key === dayKey(t, tz) ? d : null;
  const work = day ? day.work : 0;
  const compacts = day ? day.compacts : 0;
  const commits = git && Number.isInteger(git.today) ? git.today : 0;
  return work >= 60_000 || compacts || commits ? { work, compacts, commits } : null;
}

module.exports = { slotView, statusOf, idleCompactAt, todayOf, ctxMaxOf };
