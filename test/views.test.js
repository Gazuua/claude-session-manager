'use strict';
/* 화면용 슬롯 상태 (engine/views.js · asks.js): 상태 이름 우선순위 · 래퍼 탭 판별 · 적용 대기 · 탭에서 바꿈 · 실제 모델
 * 값만 넣고 값만 본다 (파일 · 프로세스 없음) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildConfig } = require('../src/config.js');
const { slotView, statusOf, ctxMaxOf } = require('../src/engine/views.js');
const { askView } = require('../src/engine/asks.js');

const cfg = buildConfig({ workspace: 'C:\\w' });
const slot = { id: 'a', title: 'A', dir: 'a', order: 1, protected: false, model: 'auto', effort: 'auto', autocompact: { enabled: true, window: 'auto' } };
const ent = (over = {}) => ({ pid: 11, sessionId: 's1', status: 'idle', statusRaw: 'idle', version: '2.1.322', ...over });
const BUSY = { status: 'busy', statusRaw: 'busy' };
const WAIT = { status: 'busy', statusRaw: 'waiting', waitingFor: 'dialog open' };
const SHELL = { status: 'busy', statusRaw: 'shell' };
// 래퍼 탭: 래퍼 900 이 claude 11 을 띄웠다
const wrapped = (o = {}) => slotView({ slot, ent: ent(), live: { alive: true, verified: true, ppid: 900 }, wrapperAlive: true, st: { wrapperPid: 900, claudePid: 11 }, mode: 'fable', cfg, ...o });

test('상태 이름: 앞의 것이 이긴다 — check · off · limit · ask · pending · idle · shell · busy', () => {
  const S = (o) => statusOf({ st: {}, ent: ent(), cur: null, pending: false, ...o });
  assert.equal(S({ st: { needsCheck: true }, ent: null }), 'check');
  assert.equal(S({ ent: null }), 'off');
  assert.equal(S({ cur: { stoppedByLimit: { fable: true } }, ent: ent(WAIT), pending: true }), 'limit', '한도로 멈춤이 답 대기보다 먼저');
  assert.equal(S({ cur: { stoppedByLimit: { fable: false } } }), 'glimit');
  assert.equal(S({ ent: ent(WAIT), pending: true }), 'ask', '답 대기가 적용 대기보다 먼저');
  assert.equal(S({ ent: ent(BUSY), pending: true }), 'pending');
  assert.equal(S({}), 'idle');
  assert.equal(S({ ent: ent(SHELL) }), 'shell');
  assert.equal(S({ ent: ent(BUSY) }), 'busy');
});

test('한도로 멈춤: Fable 한도 뒤에 래퍼가 다른 모델로 다시 띄웠으면 멈춘 것이 아니다 (메시지 없이 띄워 응답이 없어도)', () => {
  const OPUS = { modelKey: 'opus', model: 'opus', effort: 'max', autocompact: { enabled: true, window: 'auto' } };
  const FABLE = { modelKey: 'fable', model: 'fable', effort: null, autocompact: { enabled: true, window: 'auto' } };
  const fableLim = { stoppedByLimit: { fable: true, t: 1000 }, model: null, effort: null, ctx: null, lastAt: 500 };
  const st = (o) => ({ wrapperPid: 900, claudePid: 11, ...o });
  const see = (o) => {
    const v = wrapped(o);
    return [v.status, v.stopped];
  };
  assert.deepEqual(see({ cur: fableLim, mode: 'opus', st: st({ launchedSpec: OPUS, claudeStartedAt: 2000 }) }), ['idle', null], 'Opus 로 다시 띄움');
  assert.deepEqual(see({ cur: fableLim, mode: 'opus', ent: ent(BUSY), st: st({ launchedSpec: OPUS, claudeStartedAt: 2000 }) }), ['busy', null], '다시 뜬 세션이 일하는 중이면 작업 중');
  const still = ['limit', { fable: true, t: 1000, kind: 'fable', resetsAt: null }];
  assert.deepEqual(see({ cur: fableLim, st: st({ launchedSpec: FABLE, claudeStartedAt: 2000 }) }), still, 'Fable 로 다시 띄운 것은 여전히 막혀 있다');
  assert.deepEqual(see({ cur: fableLim, mode: 'opus', st: st({ launchedSpec: OPUS, claudeStartedAt: 900 }) }).slice(1), [still[1]], '한도보다 먼저 띄운 것 (Opus 에서 /model 로 Fable 을 쓰다 걸림)');
  assert.deepEqual(see({ cur: fableLim, mode: 'opus', st: st({ launchedSpec: OPUS }) }).slice(1), [still[1]], '언제 띄웠는지 모르면 그대로');
  assert.deepEqual(see({ cur: fableLim, mode: 'opus', live: { alive: true, verified: true, ppid: 1 }, st: st({ launchedSpec: OPUS, claudeStartedAt: 2000 }) }).slice(1), [still[1]], '기존 탭(래퍼가 띄운 것이 아님)은 알 수 없다');
  const general = { ...fableLim, stoppedByLimit: { fable: false, t: 1000 } };
  assert.deepEqual(see({ cur: general, mode: 'opus', st: st({ launchedSpec: OPUS, claudeStartedAt: 2000 }) }), ['glimit', { fable: false, t: 1000, kind: 'other', resetsAt: null }], '일반 한도는 모델을 바꿔도 풀리지 않는다');
  // 어느 한도인지 · 언제 풀리는지를 같이 준다 (계정 한도의 한 줄 · 풀린 뒤 재개 — SPEC 7.7)
  const five = { ...fableLim, stoppedByLimit: { fable: false, t: 1000, rateLimitType: 'five_hour', resetsAt: 9000 } };
  assert.deepEqual(see({ cur: five, st: st({ launchedSpec: OPUS, claudeStartedAt: 500 }) }), ['glimit', { fable: false, t: 1000, kind: 'fiveHour', resetsAt: 9000 }]);
});

test('래퍼 탭: 래퍼가 등록한 claude · 그 부모가 래퍼 · 래퍼가 살아 있을 때만 (아니면 기존 탭)', () => {
  assert.deepEqual([wrapped().wrapper, wrapped().legacy, wrapped().tab], [true, false, true]);
  const other = wrapped({ live: { alive: true, verified: true, ppid: 1 } });
  assert.deepEqual([other.wrapper, other.legacy], [false, true], '부모가 래퍼가 아님');
  assert.equal(wrapped({ wrapperAlive: false }).wrapper, false);
  assert.equal(wrapped({ st: { wrapperPid: 900, claudePid: 12 } }).wrapper, false, '래퍼가 띄운 claude 가 아님');
  const waiting = wrapped({ ent: null, live: null });
  assert.deepEqual([waiting.running, waiting.tab, waiting.legacy, waiting.status], [false, true, false, 'off'], '「세션 종료됨」에서 기다리는 래퍼 = 탭은 있음');
});

test('적용 대기: 띄울 때 사양과 지금 목표가 다를 때 · 데몬이 다시 띄우기로 한 것', () => {
  const launchedSpec = { modelKey: 'fable', model: 'fable', effort: null, autocompact: { enabled: true, window: 'auto' } };
  const st = { wrapperPid: 900, claudePid: 11, launchedSpec };
  assert.equal(wrapped({ st }).pending, false);
  const opus = wrapped({ st, mode: 'opus' });
  assert.deepEqual([opus.pending, opus.status], [true, 'pending'], '모드가 바뀌면 「자동」 슬롯');
  assert.deepEqual(opus.target, { model: 'opus', effort: 'max', autocompact: { enabled: true, window: 'auto', idle: 'on' }, ultracode: false });
  assert.deepEqual(opus.launched, { model: 'fable', effort: null, autocompact: { enabled: true, window: 'auto' }, ultracode: false }, '옛 사양(Ultracode 칸 없음)은 꺼짐');
  assert.equal(wrapped({ st: { ...st, forceRelaunch: true } }).pending, true);
  assert.equal(wrapped({ st, mode: 'opus', live: { alive: true, ppid: 1 } }).pending, false, '기존 탭은 적용 대기가 아니다 (교체 대상)');
  // 꺼 둔 세션 (SPEC 12.4): 래퍼가 「세션 종료됨」에서 기다리는 탭이어도 적용 대기가 아니다 — 켜기 전까지 안 뜬다 (코드 리뷰 2026-12-02)
  const parked = { ...slot, parked: true };
  const waitTab = { slot: parked, ent: null, live: null, st: { wrapperPid: 900, launchedSpec }, mode: 'opus' };
  assert.equal(wrapped({ ...waitTab, slot }).pending, true, '시험 준비: 꺼 두지 않았으면 적용 대기');
  assert.deepEqual([wrapped(waitTab).pending, wrapped({ ...waitTab, st: { ...waitTab.st, forceRelaunch: true } }).pending], [false, false]);
});

test('탭에서 직접 바꿈: 이번에 띄운 뒤 친 /model · /effort 만', () => {
  const st = { wrapperPid: 900, claudePid: 11, claudeStartedAt: 1000 };
  const manual = (summary) => wrapped({ st, summary }).manual;
  assert.equal(manual({ lastModelCmd: { t: 2000 } }), true);
  assert.equal(manual({ lastEffortCmd: { t: 2000 } }), true);
  assert.equal(manual({ lastModelCmd: { t: 500 } }), false, '띄우기 전에 친 것');
  assert.equal(manual(null), false);
});

test('실제 모델: 이번에 띄운 뒤 응답 전이면 띄울 때 쓴 모델 · 응답 뒤에는 기록', () => {
  const launchedSpec = { modelKey: 'opus', model: 'opus', effort: 'max', autocompact: { enabled: true, window: 'auto' } };
  const st = { wrapperPid: 900, claudePid: 11, claudeStartedAt: 1000, launchedSpec };
  const actual = (cur) => wrapped({ st, mode: 'opus', cur }).actual;
  assert.deepEqual(actual(null), { model: 'Opus', family: 'opus', effort: 'max', ctx: null, lastAt: null });
  const cur = { model: { label: 'Fable 5.2', family: 'fable' }, effort: null, ctx: 180000, lastAt: 500 };
  assert.deepEqual(actual(cur), { model: 'Opus', family: 'opus', effort: 'max', ctx: 180000, lastAt: 500 }, '기록의 마지막 응답이 띄우기 전');
  assert.equal(actual({ ...cur, lastAt: 2000 }).model, 'Fable 5.2', '응답 뒤는 기록이 기준');
});

test('답 대기 이유 · Remote Control 링크 · 셸은 받은 그대로', () => {
  assert.deepEqual(askView(ent(WAIT)), { reason: '선택 창' });
  assert.deepEqual(askView(ent({ ...WAIT, waitingFor: 'new <thing>!' })), { reason: 'new thing' }, '모르는 이름표는 글자만 남겨 짧게');
  assert.deepEqual(askView(ent({ ...WAIT, waitingFor: undefined })), { reason: '답 대기' });
  assert.equal(askView(ent()), null);
  assert.equal(askView(null), null);
  const v = slotView({ slot, ent: ent({ rc: 'session_abcdefgh12' }), st: {}, mode: 'fable', cfg, shell: { shell: 'bash · npm test', shells: [] } });
  assert.equal(v.rc, 'https://claude.ai/code/session_abcdefgh12');
  assert.deepEqual([v.shell, v.shells, v.ask, v.queued], ['bash · npm test', [], null, false]);
  assert.equal(slotView({ slot, ent: ent(), st: {}, mode: 'fable', cfg }).rc, null);
});

test('방금 압축함: 마지막 응답 뒤에 압축했다 (전환 전 압축을 또 하지 않는다 · SPEC 8.2) — 그 뒤에 응답이 오면 아니다', () => {
  assert.equal(wrapped().compacted, false);
  assert.equal(wrapped({ cur: { compactAt: 200, lastAt: 100, ctx: 12_000 } }).compacted, true);
  assert.equal(wrapped({ cur: { compactAt: 200, lastAt: null, ctx: 12_000 } }).compacted, true, '압축 뒤 아직 응답이 없는 대화');
  assert.equal(wrapped({ cur: { compactAt: 100, lastAt: 200, ctx: 60_000 } }).compacted, false);
  assert.equal(wrapped({ cur: { compactAt: null, lastAt: 200, ctx: 60_000 } }).compacted, false);
});

test('압축 중: 시킨 압축(지금 압축 · 전환 전 압축)이 도는 동안 — 세션이 떠 있을 때만', () => {
  const st = { wrapperPid: 900, claudePid: 11 };
  assert.equal(wrapped().compacting, false);
  assert.equal(wrapped({ st: { ...st, compactWatch: { since: 1, deadline: 2 } } }).compacting, true);
  assert.equal(wrapped({ st: { ...st, preCompact: { phase: 'running' } } }).compacting, true);
  assert.equal(wrapped({ st: { ...st, preCompact: { phase: 'done' } } }).compacting, false, '압축은 끝났고 전환을 기다리는 중');
  assert.equal(wrapped({ ent: null, live: null, st: { ...st, compactWatch: { since: 1, deadline: 2 } } }).compacting, false);
});

test('꺼 둠 · 켜는 중 · 지난 대화 (SPEC 12.4): 슬롯의 parked 그대로 · 나머지 둘은 꺼져 있을 때만', () => {
  const off = slotView({ slot: { ...slot, parked: true }, mode: 'fable', cfg, starting: true, conv: true });
  assert.deepEqual([off.status, off.parked, off.starting, off.conv, off.tab], ['off', true, true, true, false]);
  const plain = slotView({ slot, mode: 'fable', cfg });
  assert.deepEqual([plain.parked, plain.starting, plain.conv], [false, false, false]);
  const up = wrapped({ starting: true, conv: true });
  assert.deepEqual([up.running, up.starting, up.conv], [true, false, false], '떠 있으면 켜는 중이 아니다');
});

test('문맥 막대의 100%: 뜰 때 받은 자동 압축 기준 · 꺼짐은 문맥 100만 · auto 는 그 세션의 실제 기준 (SPEC 14.2 · FINDINGS 10.88)', () => {
  const AUTO = 400_000;
  assert.equal(ctxMaxOf({ enabled: true, window: '200k' }, AUTO), 200_000);
  assert.equal(ctxMaxOf({ enabled: true, window: '500k' }, AUTO), 500_000);
  assert.equal(ctxMaxOf({ enabled: true, window: '1m' }, AUTO), 1_000_000);
  assert.equal(ctxMaxOf({ enabled: true, window: 'auto' }, AUTO), AUTO);
  assert.equal(ctxMaxOf({ enabled: false, window: '200k' }, AUTO), 1_000_000, '꺼져 있으면 기준이 없다');
  assert.equal(ctxMaxOf(null, AUTO), AUTO);
  // 설정이 받는 다른 기준도 (config.js autocompactWindows · 100k ~ 999k · 1m · 대소문자 무시 — 리뷰 2026-12-02 arch#6: 전에는 넷만 알아 300k 가 100만으로 그려졌다)
  assert.equal(ctxMaxOf({ enabled: true, window: '300k' }, AUTO), 300_000);
  assert.equal(ctxMaxOf({ enabled: true, window: '999K' }, AUTO), 999_000);
  assert.equal(ctxMaxOf({ enabled: true, window: '200K' }, AUTO), 200_000);
  assert.equal(ctxMaxOf({ enabled: true, window: '1M' }, AUTO), 1_000_000);
  assert.equal(ctxMaxOf({ enabled: true, window: '50k' }, AUTO), AUTO, '설정이 받지 않는 글자는 넘기지 않는다 = auto');
  // 래퍼 탭: 뜰 때 받은 사양 (목표를 바꿔도 다시 뜨기 전까지는 그대로)
  const half = { modelKey: 'fable', effort: null, autocompact: { enabled: true, window: '500k', idle: 'on' } };
  assert.equal(wrapped({ st: { wrapperPid: 900, claudePid: 11, launchedSpec: half } }).ctxMax, 500_000);
  assert.equal(wrapped({ ent: ent({ version: '2.1.322' }) }).ctxMax, 1_000_000, '옛 Claude Code 의 auto 는 100만');
  // auto 세션: 탭의 상태 줄이 77% 라는데 막대는 31% 였다 (2026-12-31)
  const autoSt = { wrapperPid: 900, claudePid: 11, launchedSpec: { ...half, autocompact: { enabled: true, window: 'auto', idle: 'on' } } };
  const cur = (ctx) => ({ model: { label: 'Opus 5.6', family: 'opus' }, effort: 'xhigh', ctx, lastAt: 5 });
  const now = ent({ version: '2.1.358' });
  assert.equal(wrapped({ ent: now, st: autoSt, cur: cur(309_000) }).ctxMax, 400_000);
  assert.equal(wrapped({ ent: now, st: autoSt, cur: cur(620_000) }).ctxMax, 1_000_000, '40만을 넘긴 대화를 이어 띄운 것');
  assert.equal(wrapped({ ent: now, st: autoSt, cur: cur(309_000), saved: { all: null, models: { 'Opus 5.6': 500_000 } } }).ctxMax, 500_000);
  // 손으로 띄운 claude 도 데몬이 폴더 설정에 써 둔 기준을 읽는다
  assert.equal(slotView({ slot, ent: now, live: { alive: true, verified: true, ppid: 1 }, st: { launchedSpec: half }, mode: 'fable', cfg }).ctxMax, 500_000);
  // 꺼진 세션: 다음에 뜰 목표
  const off = slotView({ slot: { ...slot, autocompact: { enabled: true, window: '200k' } }, mode: 'fable', cfg });
  assert.equal(off.ctxMax, 200_000);
});
