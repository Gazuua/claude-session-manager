'use strict';
/* 탭 다시 만들기 (engine/recreate.js · SPEC 11.1 · 사용자 요청 2026-11-14)
 *   예약 → 모두 쉴 때 → 대상 확인 → 종료 의도 + claude 끄기 → 래퍼가 스스로 끝남(탭 닫힘) → 슬롯 순서대로 다시 띄움 → 같은 대화 확인
 * 래퍼는 시험이 흉내 낸다 (묻고 · 알리고 · 끝난다). 끄기 · 띄우기는 가짜 (test/kit.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { liveKey } = require('../src/claude/registry.js');
const { sessionFile, uuid } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

const T0 = Date.parse('2026-11-14T11:00:00Z');
const start = (pid) => `1343890000000${String(pid).padStart(5, '0')}`;
const FABLE = { modelKey: 'fable', model: 'fable', effort: null, autocompact: { enabled: true, window: 'auto' } };

/** a = 래퍼 탭 + claude 100 (쉼) · b = 래퍼만 「세션 종료됨」에서 기다림 · c = 탭 없음 */
function world(t, { dryRun = false } = {}) {
  const alive = new Set([100, 200, 201]); // 살아 있는 프로세스 (시험이 정한다)
  const procs = new Map([
    [100, { start: start(100), name: 'claude', ppid: 200 }],
    [200, { start: start(200), name: 'node', ppid: 1 }],
    [201, { start: start(201), name: 'node', ppid: 1 }],
  ]);
  const kills = [];
  const w = makeMonitor(t, {
    slots: [
      { id: 'a', title: 'a', dir: 'a' },
      { id: 'b', title: 'b', dir: 'b' },
      { id: 'c', title: 'c', dir: 'c' },
    ],
    config: { dryRun, restartGapSec: 0 },
    now: T0,
    ppid: (pid) => (procs.get(pid) || {}).ppid ?? 1,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p) && alive.has(p)).map((p) => [p, procs.get(p)])),
    kill: async (pid) => {
      kills.push(pid);
      alive.delete(pid);
    },
  });
  const sid = { a: uuid(), b: uuid() };
  w.state.slots.a = { wrapperPid: 200, wrapperStart: start(200), claudePid: 100, sessionId: sid.a, launchedSpec: FABLE };
  w.state.slots.b = { wrapperPid: 201, wrapperStart: start(201), sessionId: sid.b, launchedSpec: FABLE };
  const session = (pid, id, over = {}) => sessionFile(w.home, { pid, sessionId: sid[id] || uuid(), cwd: path.join(w.ws, id), status: 'idle', startedAt: T0 - 3600e3, procStart: start(pid), ...over });
  session(100, 'a');
  // 생존 확인도 alive 를 따른다 (래퍼가 끝나면 탭이 닫힌 것으로 보이게)
  w.mon.liveness.check = async (es) => new Map(es.map((e) => [liveKey(e), { alive: alive.has(e.pid), verified: true, ppid: (procs.get(e.pid) || {}).ppid ?? 1 }]));
  w.mon.recreate.exists = (pid) => alive.has(pid);
  /** 기다리는 동안 래퍼들이 하는 일: claude 가 끝났으면 알리고 → 묻고 → 종료 의도면 끝난다 */
  const stuck = new Set(); // 종료 의도를 받고도 안 끝나는 래퍼 (고장 흉내)
  w.mon.recreate.wait = async () => {
    for (const [id, wp] of [
      ['a', 200],
      ['b', 201],
    ]) {
      if (!alive.has(wp) || stuck.has(wp)) continue;
      const st = w.state.slots[id];
      if (st.claudePid && !alive.has(st.claudePid)) w.mon.report({ slot: id, event: 'claude-exit', wrapperPid: wp, code: 1, ms: 60_000 });
      const p = await w.mon.plan({ slot: id, phase: st.claudePid ? 'exit' : 'poll', wrapperPid: wp });
      if (p.action === 'stop') {
        w.mon.report({ slot: id, event: 'wrapper-exit', wrapperPid: wp });
        alive.delete(wp);
      }
    }
  };
  /** 새 탭의 래퍼가 뜬 것처럼: 묻고(start) → claude 를 띄웠다고 알린다 */
  const newTab = async (id, wp, cp) => {
    procs.set(wp, { start: start(wp), name: 'node', ppid: 1 });
    procs.set(cp, { start: start(cp), name: 'claude', ppid: wp });
    alive.add(wp);
    alive.add(cp);
    const p = await w.mon.plan({ slot: id, phase: 'start', wrapperPid: wp });
    session(cp, id);
    w.mon.report({ slot: id, event: 'claude-start', wrapperPid: wp, claudePid: cp, launchId: p.launchId });
    return p;
  };
  const evs = () =>
    w.events
      .read({ limit: 60 })
      .reverse()
      .map((e) => [e.action, e.slot || null, e.text || '']);
  return { ...w, sid, kills, alive, procs, stuck, session, newTab, evs, advance: (ms) => w.setNow(w.getNow() + ms) };
}

test('다시 만들기: 모두 쉴 때 claude 를 끄고 → 래퍼가 스스로 끝나고 → 슬롯 순서대로 다시 띄운다 · 같은 대화 · 메시지 없음', async (t) => {
  const x = world(t);
  await x.mon.tick();
  const tabs = () => x.mon.snap.slots.map((v) => [v.id, v.tab, v.wrapper]);
  assert.deepEqual(tabs(), [
    ['a', true, true],
    ['b', true, false],
    ['c', false, false],
  ]);
  assert.deepEqual(x.mon.scheduleRecreate(), { ok: true });
  assert.deepEqual(x.mon.scheduleRecreate(), { ok: true, already: true });
  assert.deepEqual(x.mon.snap.caps.recreate, true);
  await x.mon.tick();
  // 끈 것은 claude 하나뿐 · 래퍼 둘은 종료 의도를 받아 스스로 끝났다 (b 는 기다리며 묻다가)
  assert.deepEqual(x.kills, [100]);
  assert.deepEqual([x.alive.has(200), x.alive.has(201)], [false, false]);
  assert.deepEqual(x.calls.launches, [['a', 'b', 'c']], '탭이 없던 c 도 같이 — 한 창에 슬롯 순서대로');
  assert.deepEqual([x.state.slots.a.stopIntent, x.state.slots.b.stopIntent, x.state.recreatePending], [undefined, undefined, null], '새 래퍼가 받아 닫히지 않게 종료 의도를 남기지 않는다');
  // 새 탭: 같은 대화로 · 첫 입력 없이
  const pa = await x.newTab('a', 210, 110);
  const pb = await x.newTab('b', 211, 111);
  assert.deepEqual([pa.action, pa.args.slice(0, 2), pa.firstInput], ['run', ['--session-id', x.sid.a], null], '기록 파일이 없는 시험 대화 → 같은 ID');
  assert.equal(pb.sessionId, x.sid.b);
  assert.equal(x.state.slots.a.launchReason, undefined);
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual(x.mon.snap.slots.slice(0, 2).map((v) => [v.id, v.wrapper, v.running]), [
    ['a', true, true],
    ['b', true, true],
  ]);
  assert.deepEqual(x.mon.recreate.view(), { pending: false, requestedAt: null, running: false });
  assert.deepEqual(
    x.evs().filter((e) => e[0].startsWith('다시 만들기')),
    [
      ['다시 만들기 예약', null, '탭 2개'],
      ['다시 만들기 시작', null, 'a b'],
      ['다시 만들기 끝', null, '세션 2개'],
    ],
  );
  assert.ok(!x.evs().some((e) => e[0] === '바로 끝남'), '데몬이 끈 것은 「바로 끝남」이 아니다');
});

test('다시 만들기: 새 탭을 연 뒤 닿기 전에 켜기를 눌러도 탭을 또 열지 않는다 — 그 점검의 목록은 탭을 닫기 전에 만든 것이다 (FINDINGS 10.87)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  x.mon.scheduleRecreate();
  const close = x.mon.recreate.wait;
  x.mon.recreate.wait = async (ms) => {
    x.advance(ms); // 탭이 닫히는 데 시간이 걸린다
    await close(ms);
  };
  await x.mon.tick();
  assert.deepEqual(x.calls.launches, [['a', 'b', 'c']]);
  assert.deepEqual(['a', 'b', 'c'].map((id) => x.mon.launchedAt.has(id)), [true, true, true], '오는 중으로 남아 있다');
  x.advance(300);
  await x.mon.tick(); // 아직 아무 탭도 안 닿았다
  for (const id of ['a', 'b', 'c']) assert.deepEqual(x.mon.slotOn(id), { ok: true, already: true }, id);
  assert.deepEqual(x.mon.slotsOn().done, [], '전체 켜기도');
  await x.newTab('a', 210, 110);
  x.advance(300);
  await x.mon.tick();
  assert.deepEqual([x.calls.launches.length, x.mon.launchedAt.has('a'), x.mon.launchedAt.has('b')], [1, false, true], '탭은 한 번만 · 닿은 것만 지운다');
});

test('다시 만들기: 누가 작업 중이면 기다린다 · 적용 대기가 있으면 기다린다 · 취소', async (t) => {
  const x = world(t);
  const f = path.join(x.home, 'sessions', '100.json');
  const set = (o) => fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...o }));
  set({ status: 'busy', statusUpdatedAt: T0 });
  await x.mon.tick();
  x.mon.scheduleRecreate();
  await x.mon.tick();
  assert.deepEqual([x.kills, x.mon.snap.recreate.pending], [[], true], '작업 중 — 끊지 않는다');
  set({ status: 'idle', statusUpdatedAt: x.getNow() });
  x.advance(20e3);
  await x.mon.tick();
  assert.deepEqual(x.kills, [], '쉰 지 45초가 안 됨');
  assert.deepEqual(x.mon.cancelRecreate(), { ok: true, changed: true });
  x.advance(60e3);
  await x.mon.tick();
  assert.deepEqual([x.kills, x.calls.launches], [[], []], '취소하면 하지 않는다');
  assert.deepEqual(x.mon.cancelRecreate(), { ok: true, changed: false });
});

test('다시 만들기: 대상 확인이 안 되면 아무것도 끄지 않고 예약을 푼다 · 기존 탭이 있으면 예약도 안 받는다', async (t) => {
  const x = world(t);
  await x.mon.tick();
  x.mon.scheduleRecreate();
  x.procs.set(100, { start: '134389000000099999', name: 'claude', ppid: 200 }); // pid 가 다른 프로세스로 재사용됨
  await x.mon.tick();
  assert.deepEqual([x.kills, x.calls.launches, x.state.recreatePending, x.state.slots.a.stopIntent], [[], [], null, undefined]);
  assert.deepEqual(x.evs().at(-1), ['다시 만들기 보류', 'a', '시작 시각 다름']);

  const y = world(t);
  y.session(300, 'c'); // c 폴더에 래퍼 없이 뜬 claude (기존 탭)
  y.alive.add(300);
  await y.mon.tick();
  assert.equal(y.mon.snap.legacy, 1);
  assert.deepEqual(y.mon.scheduleRecreate(), { ok: false, status: 409, error: 'legacy' });
  // 기존 탭 교체를 예약해 두면 받는다 — 교체가 끝나기 전에는 시작하지 않는다
  assert.deepEqual(y.mon.scheduleCutover(), { ok: true });
  assert.deepEqual(y.mon.scheduleRecreate(), { ok: true });
  y.mon.cutover.running = true;
  await y.mon.tick();
  assert.ok(y.state.recreatePending, '교체가 도는 동안은 기다린다');
  assert.deepEqual(y.kills, []);
  y.mon.cutover.running = false;
  y.mon.cancelCutover();
  await y.mon.tick();
  assert.equal(y.state.recreatePending, null, '교체 없이 기존 탭이 남으면 예약을 푼다');
  assert.deepEqual(y.evs().at(-1), ['다시 만들기 보류', null, '기존 탭 있음']);
});

test('다시 만들기: 안 끝나는 래퍼의 슬롯은 다시 띄우지 않는다 (탭이 둘이 되지 않게) · 종료 의도는 거둔다 · dry-run 은 할 일만 남긴다', async (t) => {
  const x = world(t);
  x.stuck.add(201); // b 의 래퍼가 종료 의도를 받고도 안 끝남
  await x.mon.tick();
  x.mon.scheduleRecreate();
  await x.mon.tick();
  assert.deepEqual(x.kills, [100]);
  assert.deepEqual(x.calls.launches, [['a', 'c']]);
  // 종료 의도를 남겨 두면 나중에 그 탭이 닫히고 다시 띄우는 쪽이 없다 (코드 리뷰 2026-12-02) — claude 가 꺼져 있던 탭이라 그대로 기다린다
  assert.deepEqual([x.state.slots.b.stopIntent, x.state.slots.b.restartIntent], [undefined, undefined]);
  assert.ok(x.evs().some((e) => e[0] === '다시 만들기 · 탭 남음' && e[1] === 'b' && e[2] === '래퍼 201'));
  x.stuck.delete(201);
  assert.equal((await x.mon.plan({ slot: 'b', phase: 'poll', wrapperPid: 201 })).action, 'prompt', '나중에 물어도 닫히지 않는다');

  const dry = world(t, { dryRun: true });
  await dry.mon.tick();
  dry.mon.scheduleRecreate();
  await dry.mon.tick();
  assert.deepEqual([dry.kills, dry.calls.launches, dry.state.recreatePending, dry.state.slots.a.stopIntent], [[], [], null, undefined]);
  assert.deepEqual(dry.evs().at(-1), ['다시 만들기 (dry-run)', null, 'a b']);
});

test('다시 만들기: claude 를 끈 탭이 안 닫히면 그 탭에서 같은 대화로 다시 띄운다 (메시지 없이) — 다시 만들기 확인에 넣는다 (코드 리뷰 2026-12-02)', async (t) => {
  const x = world(t);
  x.stuck.add(200); // a 의 래퍼가 claude 가 꺼진 뒤 한동안 묻지 않음
  await x.mon.tick();
  x.mon.scheduleRecreate();
  await x.mon.tick();
  assert.deepEqual([x.kills, x.calls.launches], [[100], [['b', 'c']]]);
  const it = x.state.slots.a.restartIntent;
  assert.deepEqual([x.state.slots.a.stopIntent, it.sessionId, it.firstInput, it.reason], [undefined, x.sid.a, null, null]);
  assert.ok(x.evs().some((e) => e[0] === '다시 만들기 · 탭 남음' && e[1] === 'a' && e[2] === '래퍼 200 · 그 탭에서 띄움'));
  // 래퍼가 늦게 물으면 닫히지 않고 그 탭에서 다시 띄운다
  x.stuck.delete(200);
  x.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 1, ms: 60_000 });
  const p = await x.mon.plan({ slot: 'a', phase: 'exit', wrapperPid: 200 });
  assert.deepEqual([p.action, p.sessionId, p.firstInput], ['run', x.sid.a, null]);
  x.procs.set(120, { start: start(120), name: 'claude', ppid: 200 });
  x.alive.add(120);
  x.session(120, 'a');
  x.mon.report({ slot: 'a', event: 'claude-start', wrapperPid: 200, claudePid: 120, launchId: p.launchId });
  await x.newTab('b', 211, 111);
  x.advance(15e3);
  await x.mon.tick();
  assert.ok(x.evs().some((e) => e[0] === '다시 만들기 끝' && e[2] === '세션 2개'), JSON.stringify(x.evs().slice(-4)));
});

test('다시 만들기: 탭이 닫히기를 기다리는 30초는 시계로 잰다 — 깨우기에 드는 시간까지 · 대상 확인 · 끄기는 한꺼번에 (코드 리뷰 2026-12-02)', async (t) => {
  const x = world(t);
  // b 에도 claude 가 떠 있다 (대상 확인 · 끄기가 둘)
  x.procs.set(101, { start: start(101), name: 'claude', ppid: 201 });
  x.alive.add(101);
  x.session(101, 'b');
  x.state.slots.b.claudePid = 101;
  x.stuck.add(200);
  x.stuck.add(201); // 둘 다 안 닫힘 — 30초를 다 기다린다
  await x.mon.tick();
  // 프로세스 조회 · 끄기가 겹치는지 본다
  let open = 0;
  let most = 0;
  const overlap = (fn) => async (...a) => {
    most = Math.max(most, ++open);
    await new Promise((r) => setImmediate(r));
    open--;
    return fn(...a);
  };
  x.mon.procQuery = overlap(x.mon.procQuery);
  const kill = x.mon.killFn;
  x.mon.killFn = overlap(kill);
  // 바퀴마다 0.5초 기다림 + 깨우기 0.7초 (셸 탭의 프로세스 조회) — 실제로 1.2초씩 간다
  let turns = 0;
  const wait = x.mon.recreate.wait;
  x.mon.recreate.wait = async (ms) => {
    turns++;
    x.advance(ms + 700);
    return wait(ms);
  };
  x.mon.scheduleRecreate();
  const t0 = x.getNow();
  await x.mon.tick();
  assert.deepEqual(x.kills.sort(), [100, 101]);
  assert.ok(most >= 2, `대상 확인 · 끄기가 겹쳐야 한다 (${most})`);
  assert.ok(turns <= 26 && x.getNow() - t0 <= 31_200, `30초 안에서 끝 (${turns}바퀴 · ${x.getNow() - t0}ms) — 전에는 60바퀴 · 72초`);
});

test('다시 만들기: 꺼 둔 세션(parked · SPEC 12.4)도 탭 자리는 연다 (탭 순서) — 그 탭은 claude 없이 기다린다', async (t) => {
  const x = world(t);
  x.mon.slots = x.mon.slots.map((s) => (s.id === 'c' ? { ...s, parked: true } : s));
  await x.mon.tick();
  x.mon.scheduleRecreate();
  await x.mon.tick();
  assert.deepEqual(x.calls.launches, [['a', 'b', 'c']], '슬롯 순서대로 셋 다');
  const p = await x.mon.plan({ slot: 'c', phase: 'start', wrapperPid: 230 });
  assert.equal(p.action, 'prompt');
});
