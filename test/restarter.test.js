'use strict';
/* 재시작기 (SPEC 8 · 수용 기준 A2 · A8 · A11): 끌 대상 확인 · 쉴 때/지금 · 횟수 제한 · dry-run · 다시 뜨기 확인 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { Restarter } = require('../src/engine/restarter.js');
const { verifyTarget } = require('../src/win/kill.js');
const { initialState } = require('../src/engine/state.js');

const WS = 'C:\\w';
const SLOT = { id: 'a', title: 'a', dir: 'proj-a', order: 1, protected: false, model: 'auto', effort: 'auto', autocompact: { enabled: true, window: 'auto' } };

function rig({ dryRun = false, sess = {}, real = {}, st = {}, cfg: over = {} } = {}) {
  const cfg = buildConfig({ workspace: WS, dryRun, idleDebounceSec: 45, restartGapSec: 0, restartLimits: { minIntervalMin: 10, maxPerHour: 3 }, ...over });
  let t = 1_000_000_000;
  const state = initialState(t);
  state.slots.a = { claudePid: 200, wrapperPid: 100, sessionId: 'sid-1', ...st };
  const events = [];
  const kills = [];
  const session = { pid: 200, sessionId: 'sid-1', cwd: path.join(WS, 'proj-a'), procStart: '555', entrypoint: 'cli', ...sess };
  const proc = { start: '555', name: 'claude', ppid: 100, ...real };
  const m = {
    cfg,
    state,
    slots: [SLOT],
    events: { append: (e) => events.push(e) },
    saved: 0,
    save() {
      this.saved++;
    },
    now: () => t,
    launchedAt: new Map(),
  };
  const r = new Restarter({
    monitor: m,
    kill: async (pid) => kills.push(pid),
    query: async (pids) => new Map(pids.filter((p) => p === session.pid).map((p) => [p, proc])),
    readSession: (home, pid) => (pid === session.pid ? session : null),
    now: () => t,
  });
  const view = (o = {}) => ({ id: 'a', tab: true, running: true, wrapper: true, status: 'idle', busy: false, since: t - 60_000, pending: false, stopped: null, ...o });
  return { cfg, m, r, events, kills, state, view, advance: (ms) => (t += ms), now: () => t };
}

test('끌 대상 확인: 모두 맞으면 ok', async () => {
  const { cfg, state } = rig();
  const r = await verifyTarget({
    cfg,
    slot: SLOT,
    st: state.slots.a,
    query: async () => new Map([[200, { start: '555', name: 'claude', ppid: 100 }]]),
    readSession: () => ({ pid: 200, sessionId: 'sid-1', cwd: 'C:\\W\\PROJ-A\\', procStart: '555', entrypoint: 'cli' }),
  });
  assert.deepEqual(r, { ok: true, pid: 200, sessionId: 'sid-1' });
});

test('끌 대상 확인: 하나라도 다르면 끄지 않는다 (A8)', async () => {
  const cases = [
    [{ st: { claudePid: null } }, '등록된 claude 없음'],
    [{ st: { wrapperPid: null } }, '래퍼 없음'],
    [{ sess: { pid: 999 } }, '세션 목록에 없음'],
    [{ sess: { entrypoint: 'sdk-cli' } }, '대화형 아님'],
    [{ sess: { cwd: 'C:\\w\\other' } }, '폴더 다름'],
    [{ real: { start: '556' } }, '시작 시각 다름'],
    [{ real: { name: 'notepad' } }, '이름 다름'],
    [{ real: { ppid: 101 } }, '부모 다름'],
  ];
  for (const [o, why] of cases) {
    const x = rig(o);
    const st = x.state.slots.a;
    const r = await verifyTarget({ cfg: x.cfg, slot: SLOT, st, query: x.r.query, readSession: x.r.readSession });
    assert.equal(r.ok, false, why);
    assert.equal(r.why, why);
  }
  const x = rig();
  const r = await verifyTarget({ cfg: x.cfg, slot: SLOT, st: x.state.slots.a, query: async () => Promise.reject(new Error('ps')), readSession: x.r.readSession });
  assert.deepEqual([r.ok, r.why], [false, '프로세스 확인 실패']);
});

test('쉴 때: 45초 넘게 idle 일 때만 · 의도를 먼저 남기고 끈다 · 다시 뜨면 끝', async () => {
  const x = rig();
  x.state.slots.a.pendingReason = '모델 전환(Fable → Opus)';
  await x.r.tick({ slots: [x.view({ pending: true, since: x.now() - 10_000 })] });
  assert.deepEqual(x.kills, [], '아직 10초');
  assert.equal(x.r.queue.length, 1);
  await x.r.tick({ slots: [x.view({ pending: true, status: 'busy', busy: true })] });
  assert.deepEqual(x.kills, [], '작업 중이면 기다린다 (시간 제한으로 끊지 않음)');
  await x.r.tick({ slots: [x.view({ pending: true, since: x.now() - 46_000 })] });
  assert.deepEqual(x.kills, [200]);
  const it = x.state.slots.a.restartIntent;
  assert.equal(it.reason, '모델 전환(Fable → Opus)');
  assert.equal(it.firstInput, 'resume');
  assert.equal(it.sessionId, 'sid-1');
  assert.ok(x.r.inflight.has('a'));
  // 래퍼가 의도를 받아 다시 띄움
  delete x.state.slots.a.restartIntent;
  x.state.slots.a.claudePid = 201;
  await x.r.tick({ slots: [x.view({ pending: false })] });
  assert.equal(x.r.inflight.has('a'), false);
});

test('지금 (사용자): 작업 중이어도 바로 · 횟수 제한에서 빠진다', async () => {
  const x = rig();
  x.state.slots.a.restartHistory = [x.now() - 60_000, x.now() - 50_000, x.now() - 40_000];
  x.r.enqueue({ slot: 'a', reason: '수동 재시작', when: 'now', user: true });
  await x.r.tick({ slots: [x.view({ status: 'busy', busy: true })] });
  assert.deepEqual(x.kills, [200]);
  assert.equal(x.state.slots.a.restartHistory.length, 3, '사용자 요청은 기록에 넣지 않음');
});

test('횟수 제한: 같은 슬롯 10분 안에 다시 안 함 · 한 시간 3번 넘으면 멈추고 경고 (자동만)', async () => {
  const x = rig();
  x.state.slots.a.restartHistory = [x.now() - 5 * 60_000];
  x.r.enqueue({ slot: 'a', reason: '설정 변경' });
  await x.r.tick({ slots: [x.view({ pending: true })] });
  assert.deepEqual(x.kills, [], '10분 안');
  const y = rig();
  y.state.slots.a.restartHistory = [y.now() - 50 * 60_000, y.now() - 40 * 60_000, y.now() - 30 * 60_000];
  y.r.enqueue({ slot: 'a', reason: '설정 변경' });
  await y.r.tick({ slots: [y.view({ pending: true })] });
  assert.deepEqual(y.kills, []);
  assert.ok(y.events.some((e) => e.action === '재시작 멈춤' && e.level === 'warn'));
});

test('dry-run: 의도도 쓰지 않고 끄지도 않는다 · 할 일만 로그', async () => {
  const x = rig({ dryRun: true });
  x.r.enqueue({ slot: 'a', reason: '수동 재시작', when: 'now', user: true });
  await x.r.tick({ slots: [x.view()] });
  assert.deepEqual(x.kills, []);
  assert.equal(x.state.slots.a.restartIntent, undefined);
  assert.ok(x.events.some((e) => e.action === '재시작 (dry-run)'));
});

test('기존 탭(래퍼 없음)은 재시작하지 않는다 · 확인이 안 맞으면 보류', async () => {
  const x = rig();
  x.r.enqueue({ slot: 'a', reason: '수동 재시작', when: 'now', user: true });
  await x.r.tick({ slots: [x.view({ wrapper: false })] });
  assert.deepEqual(x.kills, []);
  assert.ok(x.events.some((e) => e.action === '재시작 보류' && e.text === '기존 탭'));
  const y = rig({ real: { start: '999' } });
  y.r.enqueue({ slot: 'a', reason: '수동 재시작', when: 'now', user: true });
  await y.r.tick({ slots: [y.view()] });
  assert.deepEqual(y.kills, []);
  assert.ok(y.events.some((e) => e.action === '재시작 보류' && e.text === '시작 시각 다름'));
  assert.equal(y.state.slots.a.restartIntent, undefined);
});

test('끌 대상 확인이 잠깐 실패해도 사용자가 누른 재시작 · 압축은 사라지지 않는다 (3번 더) · 보류 경고는 슬롯 · 까닭마다 한 번 (코드 리뷰 2026-12-02)', async () => {
  // 잠깐: 세션 파일을 쓰는 순간이라 못 읽음 → 다음 점검에 다시
  const x = rig();
  let gone = true;
  const read = x.r.readSession;
  x.r.readSession = (home, pid) => (gone ? null : read(home, pid));
  x.r.enqueue({ slot: 'a', reason: '수동 재시작', bySetting: true, when: 'now', user: true });
  await x.r.tick({ slots: [x.view()] });
  assert.deepEqual([x.kills, x.r.queue.length], [[], 1], '다시 해 보려고 남긴다');
  gone = false;
  await x.r.tick({ slots: [x.view()] });
  assert.deepEqual([x.kills, x.state.slots.a.restartIntent.reason], [[200], '수동 재시작']);
  assert.deepEqual(x.events.filter((e) => e.action === '재시작 보류').map((e) => e.text), ['세션 목록에 없음']);

  // 계속 실패: 3번 더 해 보고 거둔다 · 경고는 한 번
  const y = rig({ real: { start: '999' } });
  y.r.enqueue({ slot: 'a', reason: '압축', firstInput: 'compact', when: 'now', user: true });
  for (let i = 0; i < 6; i++) {
    y.advance(5000);
    await y.r.tick({ slots: [y.view()] });
  }
  assert.deepEqual([y.kills, y.r.queue.length], [[], 0]);
  assert.equal(y.events.filter((e) => e.action === '압축 보류').length, 1);

  // 적용 대기(자동 전환)는 점검마다 다시 들어와 또 보류된다 — 경고는 한 시간에 한 번 (전에는 5초마다 쌓였다)
  const z = rig({ real: { start: '999' } });
  const pend = () => ({ slots: [z.view({ pending: true, since: z.now() - 60_000 })] });
  for (let i = 0; i < 5; i++) {
    z.advance(5000);
    await z.r.tick(pend());
  }
  assert.equal(z.events.filter((e) => /보류/.test(e.action)).length, 1);
  z.advance(3600e3);
  await z.r.tick(pend());
  assert.equal(z.events.filter((e) => /보류/.test(e.action)).length, 2);
});

const PRE = { compactEnabled: true }; // 지금 압축 켬 · 전환 전 압축은 기본 (켬 · 20만부터)

test('지금 압축을 전환 전 압축으로 삼을 때 (모델이 바뀌기를 기다리는 세션 · 코드 리뷰 2026-12-02): 지금 모델로 · 전환의 이유를 적어 둔다 — 전환 전 압축을 이미 한 번 했으면 그때 적은 것 그대로', async () => {
  const x = rig({ cfg: PRE, st: { pendingReason: '모델 전환(Opus → Fable)', pendingResume: false } });
  const v = x.view({ pending: true, status: 'pending', launched: { model: 'opus' }, target: { model: 'fable' }, actual: { ctx: 300_000 } });
  assert.deepEqual(x.r.compactJob(v), { firstInput: 'compact', keepSpec: true, asPre: true });
  assert.deepEqual(x.r.compactJob({ ...v, compacted: true }), { firstInput: 'compact', keepSpec: true, asPre: true }, '누른 압축은 마지막 응답 뒤에 압축했는지 보지 않는다');
  assert.deepEqual(x.r.compactJob({ ...v, pending: false }), { firstInput: 'compact' }, '적용 대기가 아니면 그냥 압축');
  assert.deepEqual(x.r.compactJob({ ...v, target: { model: 'opus' } }), { firstInput: 'compact' }, '같은 모델');
  assert.deepEqual(x.r.compactJob({ ...v, stopped: { kind: 'fiveHour', t: x.now() - 60e3, resetsAt: x.now() + 3600e3 } }), { firstInput: 'compact' }, '한도에 걸려 있으면 지금 모델로는 압축할 수 없다');
  x.r.enqueue({ slot: 'a', reason: '압축', ...x.r.compactJob(v), when: 'now', user: true });
  await x.r.tick({ slots: [v] });
  assert.deepEqual(x.kills, [200]);
  const pc = x.state.slots.a.preCompact;
  assert.deepEqual([x.state.slots.a.restartIntent.keepSpec, pc.phase, pc.reason, pc.resume, pc.adopted], [true, 'running', '모델 전환(Opus → Fable)', false, true]);

  const y = rig({ cfg: PRE, st: { preCompact: { phase: 'done', at: 1, deadline: 2, reason: '모델 전환(Opus → Fable)', when: 'idle', resume: true } } }); // 슬롯의 이유는 다시 띄울 때 지워졌다
  y.r.enqueue({ slot: 'a', reason: '압축', ...y.r.compactJob(v), when: 'now', user: true });
  await y.r.tick({ slots: [v] });
  const pc2 = y.state.slots.a.preCompact;
  assert.deepEqual([pc2.phase, pc2.reason, pc2.resume, pc2.adopted, pc2.at], ['running', '모델 전환(Opus → Fable)', true, undefined, y.now()]);

  // 그사이 목표가 떠 있는 모델로 돌아왔으면 그냥 압축
  const z = rig({ cfg: PRE });
  z.r.enqueue({ slot: 'a', reason: '압축', ...z.r.compactJob(v), when: 'now', user: true });
  await z.r.tick({ slots: [{ ...v, pending: false, target: { model: 'opus' } }] });
  assert.deepEqual([z.state.slots.a.restartIntent.keepSpec, z.state.slots.a.preCompact], [undefined, undefined]);
});

test('지금 압축을 전환 전 압축으로 삼는 조건은 전환 전 압축과 같다 — 설정이 꺼져 있거나 문맥이 작으면 목표 모델로 한 번에 (코드 리뷰 2026-12-02)', () => {
  const v = (x, o = {}) => x.view({ pending: true, status: 'pending', launched: { model: 'opus' }, target: { model: 'fable' }, actual: { ctx: 300_000 }, ...o });
  const plain = { firstInput: 'compact' };
  const off = rig({ cfg: { compactEnabled: true, preSwitchCompact: { enabled: false, minTokens: 200_000, timeoutSec: 600 } } });
  assert.deepEqual(off.r.compactJob(v(off)), plain, '전환 전 압축 꺼짐');
  const noCompact = rig();
  assert.deepEqual(noCompact.r.compactJob(v(noCompact)), plain, '지금 압축 꺼짐 (compactEnabled)');
  const small = rig({ cfg: PRE });
  assert.deepEqual(small.r.compactJob(v(small, { actual: { ctx: 150_000 } })), plain, '문맥이 기준(20만)보다 작다');
  assert.deepEqual(small.r.compactJob(v(small, { actual: null })), plain, '문맥을 모른다');
  assert.deepEqual(small.r.compactJob(v(small)), { firstInput: 'compact', keepSpec: true, asPre: true });
});

test('지금 압축을 전환 전 압축으로 삼은 일: 실행할 때 띄운 모델로 압축할 수 없게 됐으면 (한도에 걸림 · Fable 막힘) 목표 모델로 압축한다 (코드 리뷰 2026-12-02)', async () => {
  // 손으로 Opus 로 바꿔 둔 Fable 세션 — 쉴 때로 압축을 누른 뒤 기다리는 동안 한도에 걸렸다 (멈춤이라 바로 돈다)
  const x = rig({ cfg: PRE });
  const v = x.view({ pending: true, status: 'pending', launched: { model: 'fable' }, target: { model: 'opus' }, actual: { ctx: 300_000 } });
  x.r.enqueue({ slot: 'a', reason: '압축', ...x.r.compactJob(v), when: 'idle', user: true });
  assert.equal(x.r.queue[0].asPre, true);
  await x.r.tick({ slots: [{ ...v, stopped: { kind: 'fiveHour', t: x.now() - 1000, resetsAt: x.now() + 3600e3 } }] });
  assert.deepEqual(x.kills, [200]);
  const it = x.state.slots.a.restartIntent;
  assert.deepEqual([it.firstInput, it.keepSpec, x.state.slots.a.preCompact], ['compact', undefined, undefined]);
  // Fable 이 막혔다 (한도 오류를 봤고 복귀 시각 전)
  const y = rig({ cfg: PRE });
  y.r.enqueue({ slot: 'a', reason: '압축', ...y.r.compactJob(v), when: 'now', user: true });
  Object.assign(y.state, { fableBlockedUntil: y.now() + 3600e3, lastLimitEvent: { t: y.now() - 1000 } });
  await y.r.tick({ slots: [v] });
  assert.deepEqual([y.state.slots.a.restartIntent.keepSpec, y.state.slots.a.preCompact], [undefined, undefined]);
});

test('끄기 실패: 지금 압축을 전환 전 압축으로 삼은 일은 있던 기록(이미 끝난 전환 전 압축)을 되돌린다 · 새로 만든 것만 지운다 (코드 리뷰 2026-12-02)', async () => {
  const boom = async () => {
    throw Object.assign(new Error('x'), { code: 5 });
  };
  const done = { phase: 'done', at: 1, deadline: 2, reason: '모델 전환(Opus → Fable)', when: 'idle', resume: true };
  const x = rig({ cfg: PRE, st: { preCompact: { ...done } } });
  const v = x.view({ pending: true, status: 'pending', launched: { model: 'opus' }, target: { model: 'fable' }, actual: { ctx: 300_000 } });
  x.r.kill = boom;
  x.r.enqueue({ slot: 'a', reason: '압축', ...x.r.compactJob(v), when: 'now', user: true });
  await x.r.tick({ slots: [v] });
  assert.deepEqual([x.state.slots.a.preCompact, x.state.slots.a.restartIntent], [done, undefined], '이유 · 이어서 진행 메시지가 그대로 (전환이 「설정 변경」으로 가지 않는다)');
  assert.ok(x.events.some((e) => e.action === '압축 실패'));
  const y = rig({ cfg: PRE, st: { pendingReason: '모델 전환(Opus → Fable)' } });
  y.r.kill = boom;
  y.r.enqueue({ slot: 'a', reason: '압축', ...y.r.compactJob(v), when: 'now', user: true });
  await y.r.tick({ slots: [v] });
  assert.deepEqual([y.state.slots.a.preCompact, y.state.slots.a.pendingReason], [undefined, '모델 전환(Opus → Fable)'], '새로 만든 것은 지운다');
});

test('claude 가 꺼진 탭(래퍼만 기다림): 끄지 않고 의도만 남긴다 (래퍼가 물어서 받는다)', async () => {
  const x = rig();
  x.r.enqueue({ slot: 'a', reason: '수동 재시작', when: 'idle', user: true });
  await x.r.tick({ slots: [x.view({ running: false, wrapper: false, status: 'off' })] });
  assert.deepEqual(x.kills, []);
  assert.ok(x.state.slots.a.restartIntent);
});

test('끄기 실패: 의도를 지우고 경고 · 2분 안에 안 뜨면 다시 시도 → 그래도 안 되면 확인 필요', async () => {
  const x = rig();
  x.r.kill = async () => {
    throw Object.assign(new Error('x'), { code: 128 });
  };
  x.r.enqueue({ slot: 'a', reason: '수동 재시작', when: 'now', user: true });
  await x.r.tick({ slots: [x.view()] });
  assert.equal(x.state.slots.a.restartIntent, undefined);
  assert.ok(x.events.some((e) => e.action === '재시작 실패'));
  const y = rig();
  y.r.enqueue({ slot: 'a', reason: '수동 재시작', when: 'now', user: true });
  await y.r.tick({ slots: [y.view()] });
  y.advance(121_000);
  await y.r.tick({ slots: [y.view({ running: false, status: 'off' })] });
  assert.ok(y.events.some((e) => e.action === '다시 시도'));
  y.advance(121_000);
  await y.r.tick({ slots: [y.view({ running: false, status: 'off' })] });
  assert.ok(y.events.some((e) => e.action === '확인 필요'));
  assert.equal(y.state.slots.a.needsCheck, true);
});

test('끄기를 기다리는 사이에 래퍼가 의도를 받아 가도 던지지 않는다 · 다시 뜨기 확인을 건다 (2026-12-12 · FINDINGS 10.74)', async () => {
  const x = rig();
  const st = x.state.slots.a;
  x.r.kill = async () => {
    delete st.restartIntent; // claude 가 끝나자마자 래퍼가 물어서 받아 갔다 (launchplan.js consume) — 끄기가 돌아오기 전
  };
  x.r.enqueue({ slot: 'a', reason: 'Claude Code 업데이트', when: 'now', user: true, restart: true });
  await x.r.tick({ slots: [x.view()] });
  assert.deepEqual([x.r.inflight.get('a').sessionId, x.r.inflight.get('a').prevPid], ['sid-1', 200]);
  // 새 claude 가 보이면 끝
  st.claudePid = 201;
  await x.r.tick({ slots: [x.view()] });
  assert.equal(x.r.inflight.size, 0);
  // 안 뜨면 2분 뒤 다시 시도 — 전에는 확인이 안 걸려 그대로 지나갔다
  x.r.enqueue({ slot: 'a', reason: '수동 재시작', when: 'now', user: true });
  x.r.readSession = () => ({ pid: 201, sessionId: 'sid-1', cwd: path.join(WS, 'proj-a'), procStart: '555', entrypoint: 'cli' });
  x.r.query = async () => new Map([[201, { start: '555', name: 'claude', ppid: 100 }]]);
  await x.r.tick({ slots: [x.view()] });
  assert.equal(x.r.inflight.size, 1);
  st.claudePid = null;
  x.advance(121_000);
  await x.r.tick({ slots: [x.view({ running: false, status: 'off' })] });
  assert.ok(x.events.some((e) => e.action === '다시 시도'));
});

test('같은 슬롯은 큐에 하나 · 사용자 요청이 자동 요청을 이긴다', () => {
  const x = rig();
  x.r.enqueue({ slot: 'a', reason: '설정 변경' });
  x.r.enqueue({ slot: 'a', reason: '수동 재시작', user: true, when: 'now' });
  x.r.enqueue({ slot: 'a', reason: '모델 전환' });
  assert.equal(x.r.queue.length, 1);
  assert.equal(x.r.queue[0].reason, '수동 재시작');
});

/** 슬롯 여럿 (a · b · c): 래퍼 100+i 가 claude 200+i 를 띄워 둔 탭 · wakes = 재시작기가 부탁한 「ms 뒤 점검」 */
function many({ gap = 0, n = 3 } = {}) {
  const ids = ['a', 'b', 'c'].slice(0, n);
  const cfg = buildConfig({ workspace: WS, dryRun: false, idleDebounceSec: 45, restartGapSec: gap, restartLimits: { minIntervalMin: 10, maxPerHour: 3 } });
  let t = 1_000_000_000;
  const state = initialState(t);
  const kills = [];
  const wakes = [];
  ids.forEach((id, i) => (state.slots[id] = { claudePid: 200 + i, wrapperPid: 100 + i, sessionId: `sid-${id}` }));
  const m = { cfg, state, slots: ids.map((id, i) => ({ ...SLOT, id, title: id, dir: `proj-${id}`, order: i + 1 })), events: { append: () => {} }, save() {}, now: () => t, wake: (ms) => wakes.push(ms), launchedAt: new Map() };
  const r = new Restarter({
    monitor: m,
    kill: async (pid) => kills.push(pid),
    query: async (pids) => new Map(pids.filter((p) => p >= 200 && p < 200 + n).map((p) => [p, { start: '555', name: 'claude', ppid: p - 100 }])),
    readSession: (home, pid) => (pid >= 200 && pid < 200 + n ? { pid, sessionId: `sid-${ids[pid - 200]}`, cwd: path.join(WS, `proj-${ids[pid - 200]}`), procStart: '555', entrypoint: 'cli' } : null),
    now: () => t,
  });
  const snap = (o = {}) => ({ slots: ids.map((id) => ({ id, tab: true, running: true, wrapper: true, status: 'idle', busy: false, since: t - 60_000, pending: false, stopped: null, ...(o[id] || {}) })) });
  return { r, kills, wakes, state, snap, advance: (ms) => (t += ms), now: () => t };
}

test('실행할 수 있는 일은 한꺼번에: 점검 한 번에 모두 끈다 · 쉴 때를 기다리는 것만 남는다', async () => {
  const x = many();
  for (const id of ['a', 'b', 'c']) x.r.enqueue({ slot: id, reason: '설정 변경', when: 'idle' });
  await x.r.tick(x.snap({ b: { status: 'busy', busy: true } }));
  assert.deepEqual(x.kills, [200, 202], 'a · c 는 한 번에 · 작업 중인 b 는 기다린다');
  assert.deepEqual([x.r.queue.map((j) => j.slot), [...x.r.inflight.keys()]], [['b'], ['a', 'c']]);
  assert.ok(x.state.slots.a.restartIntent && x.state.slots.c.restartIntent && !x.state.slots.b.restartIntent);
  // 사용자가 누른 것도 앞의 일을 기다리지 않는다 (전에는 줄 맨 뒤에서 점검마다 하나씩)
  x.r.enqueue({ slot: 'b', reason: '압축', firstInput: 'compact', when: 'now', user: true });
  await x.r.tick(x.snap({ b: { status: 'busy', busy: true } }));
  assert.deepEqual(x.kills, [200, 202, 201]);
});

test('간격을 두는 설정 (restartGapSec > 0): 하나씩 · 남은 일은 간격 뒤에 깨운다 (점검 주기를 기다리지 않는다)', async () => {
  const x = many({ gap: 5 });
  for (const id of ['a', 'b', 'c']) x.r.enqueue({ slot: id, reason: '수동 재시작', when: 'now', user: true });
  await x.r.tick(x.snap());
  assert.deepEqual([x.kills, x.wakes], [[200], [5000]], '하나 하고 5초 뒤를 부탁한다');
  x.advance(2000);
  await x.r.tick(x.snap());
  assert.deepEqual([x.kills, x.wakes.at(-1)], [[200], 3000], '간격 전에 온 점검은 하지 않고 남은 3초를 부탁한다');
  x.advance(3000);
  await x.r.tick(x.snap());
  assert.deepEqual(x.kills, [200, 201]);
  x.advance(5000);
  await x.r.tick(x.snap());
  assert.deepEqual(x.kills, [200, 201, 202]);
});

test('쉴 때를 기다리는 일: 쉰 지 45초가 차는 때에 깨운다 · 작업 중이면 부탁하지 않는다 (쉬게 되면 세션 목록이 알린다)', async () => {
  const x = many({ n: 2 });
  x.r.enqueue({ slot: 'a', reason: '설정 변경', when: 'idle' });
  x.r.enqueue({ slot: 'b', reason: '설정 변경', when: 'idle' });
  await x.r.tick(x.snap({ a: { since: x.now() - 10_000 }, b: { status: 'busy', busy: true, since: x.now() - 1000 } }));
  assert.deepEqual([x.kills, x.wakes], [[], [35_000]], 'a 가 45초를 채우는 35초 뒤');
  x.advance(35_000);
  await x.r.tick(x.snap({ a: { since: x.now() - 45_000 }, b: { status: 'busy', busy: true, since: x.now() - 36_000 } }));
  assert.deepEqual([x.kills, x.wakes.length], [[200], 1], 'a 는 그때 · b 는 여전히 기다린다 (부탁 없음)');
});

test('횟수 제한은 자동 전환만: 대시보드에서 바꾼 설정 · 손으로 고른 모델(applyBy user)은 쉴 때 적용이어도 10분을 기다리지 않는다', async () => {
  const x = rig();
  x.state.slots.a.restartHistory = [x.now() - 60_000]; // 1분 전에 자동으로 다시 띄웠다
  x.state.slots.a.pendingReason = '설정 변경(effort high)';
  x.state.slots.a.applyWhen = 'idle';
  x.state.slots.a.applyBy = 'user';
  await x.r.tick({ slots: [x.view({ pending: true })] });
  assert.deepEqual(x.kills, [200], '사용자가 바꾼 것은 바로');
  assert.equal(x.state.slots.a.restartHistory.length, 1, '횟수에도 넣지 않는다');
  const y = rig();
  y.state.slots.a.restartHistory = [y.now() - 60_000];
  y.state.slots.a.pendingReason = '모델 전환(Fable → Opus)';
  y.state.slots.a.applyWhen = 'idle';
  await y.r.tick({ slots: [y.view({ pending: true })] });
  assert.deepEqual(y.kills, [], '자동 전환은 10분 안에 다시 하지 않는다');
});

test('다시 뜨기 확인: 래퍼가 띄웠다고 알린 직후(세션 목록 파일이 생기기 전)의 점검은 끝내지 않는다 · 래퍼가 끝났다고도 알리면 끝낸다', async () => {
  const x = rig();
  x.r.enqueue({ slot: 'a', reason: '수동 재시작', when: 'now', user: true });
  await x.r.tick({ slots: [x.view()] });
  assert.ok(x.r.inflight.has('a'));
  // 래퍼: 의도를 받아 claude 를 띄웠다고 알림 (pid 201) — 세션 목록에는 아직 없다
  delete x.state.slots.a.restartIntent;
  x.state.slots.a.claudePid = 201;
  x.state.slots.a.lastLaunch = { at: x.now(), reason: '수동 재시작' };
  await x.r.tick({ slots: [x.view({ running: false, status: 'off' })] });
  assert.ok(x.r.inflight.has('a'), '아직 뜨는 중 — 안 뜨면 2분 뒤에 다시 시도해야 한다');
  // 사용자가 곧바로 끝냄: 래퍼가 끝났다고 알림 → 다시 뜬 것으로 치고 끝낸다 (또 띄우지 않는다)
  x.state.slots.a.claudePid = null;
  await x.r.tick({ slots: [x.view({ running: false, status: 'off' })] });
  assert.equal(x.r.inflight.has('a'), false);
});
