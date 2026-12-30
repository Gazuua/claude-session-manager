'use strict';
/* 셸 탭 (SPEC 10 · 사용자 요청 2026-11-18): 탭의 첫 프로세스가 보통 PowerShell 7 — claude 는 그 안에서 도는 명령
 *   - 띄우는 프로그램(bin/tab.js --shell)은 claude 가 도는 동안만 산다 · 끝나면 탭은 평소 프롬프트로 남는다
 *   - 평소 프롬프트에 있는 탭에는 데몬이 키 하나(F24)로 의도를 전한다 (engine/nudge.js) — 그 탭에서 다른 것이 돌면 넣지 않는다
 *   - 손으로 띄운 claude (부모 = 그 탭의 셸)도 그 슬롯의 세션이다 — 데몬이 끄고 다시 띄울 수 있다
 * 탭 안에서 일어나는 일(셸 · 띄우는 프로그램 · claude)은 시험이 흉내 낸다. 끄기 · 입력 · 띄우기는 가짜 (test/kit.js)
 * 실제 PowerShell 로 하는 시험은 test/tab.test.js 끝에 있다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { verifyTarget } = require('../src/win/kill.js');
const { slotView } = require('../src/engine/views.js');
const { Nudger, GAP_MS, MAX_TRIES } = require('../src/engine/nudge.js');
const { buildConfig } = require('../src/config.js');
const { liveKey, Liveness } = require('../src/claude/registry.js');
const { sessionFile, uuid } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

const T0 = Date.parse('2026-11-18T11:00:00Z');
const start = (pid) => `1343890000000${String(pid).padStart(5, '0')}`;
const FABLE = { modelKey: 'fable', model: 'fable', effort: null, autocompact: { enabled: true, window: 'auto' } };
const shellCmd = (id) => `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo -NoExit -File C:\\x\\bin\\tab.ps1 -Slot ${id} -Config C:\\x\\config.json -Node C:\\n\\node.exe`;
const F24 = { key: 'f24' };

/** a = 셸 탭(300) 안에서 띄우는 프로그램(200)이 claude(100)를 돌리는 중 · b = 셸 탭(301)이 평소 프롬프트 (claude 꺼짐) */
function world(t, { dryRun = false, config = {} } = {}) {
  const alive = new Set([100, 200, 300, 301]);
  const procs = new Map([
    [300, { start: start(300), name: 'pwsh', ppid: 1, cmdline: shellCmd('a') }],
    [301, { start: start(301), name: 'pwsh', ppid: 1, cmdline: shellCmd('b') }],
    [200, { start: start(200), name: 'node', ppid: 300, cmdline: 'node C:\\x\\bin\\tab.js --slot a --config c --shell' }],
    [100, { start: start(100), name: 'claude', ppid: 200 }],
  ]);
  const rows = () => new Map([...procs].filter(([p]) => alive.has(p)));
  const w = makeMonitor(t, {
    slots: [
      { id: 'a', title: 'a', dir: 'a' },
      { id: 'b', title: 'b', dir: 'b' },
    ],
    config: { dryRun, restartGapSec: 0, idleDebounceSec: 0, ...config },
    now: T0,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p) && alive.has(p)).map((p) => [p, procs.get(p)])),
    procTable: async () => rows(),
    kill: async (pid) => {
      w.calls.kills.push(pid);
      alive.delete(pid);
    },
  });
  const sid = { a: uuid(), b: uuid() };
  w.state.slots.a = { shellPid: 300, shellStart: start(300), wrapperPid: 200, wrapperStart: start(200), claudePid: 100, sessionId: sid.a, launchedSpec: FABLE };
  w.state.slots.b = { shellPid: 301, shellStart: start(301), sessionId: sid.b, launchedSpec: FABLE };
  const session = (pid, id, over = {}) => sessionFile(w.home, { pid, sessionId: sid[id], cwd: path.join(w.ws, id), status: 'idle', startedAt: T0 - 3600e3, procStart: start(pid), ...over });
  session(100, 'a');
  w.mon.liveness.check = async (es) => new Map(es.map((e) => [liveKey(e), { alive: alive.has(e.pid), verified: true, ppid: (procs.get(e.pid) || {}).ppid ?? 1 }]));
  w.mon.nudger.exists = (pid) => alive.has(pid);
  w.mon.recreate.exists = (pid) => alive.has(pid);
  let nextPid = 400;
  const spawnProc = (name, ppid, extra = {}) => {
    const pid = nextPid++;
    procs.set(pid, { start: start(pid), name, ppid, ...extra });
    alive.add(pid);
    return pid;
  };
  /** 그 탭의 PowerShell 이 깨우는 키를 받은 것처럼 (또는 사용자가 claude 를 친 것처럼): 띄우는 프로그램이 떠서 데몬에 묻는다
   *  run → claude 를 띄우고 알린다 · stop → 탭이 닫힌다 (셸이 끝난다) */
  const press = async (id, shellPid) => {
    const wp = spawnProc('node', shellPid, { cmdline: `node C:\\x\\bin\\tab.js --slot ${id} --config c --shell` });
    const p = await w.mon.plan({ slot: id, phase: 'manual', wrapperPid: wp, shellPid });
    if (p.action === 'run') {
      const cp = spawnProc('claude', wp);
      session(cp, id);
      w.mon.report({ slot: id, event: 'claude-start', wrapperPid: wp, claudePid: cp, launchId: p.launchId });
      return { ...p, wp, cp };
    }
    if (p.action === 'stop') w.mon.report({ slot: id, event: 'wrapper-exit', wrapperPid: wp });
    alive.delete(wp);
    if (p.action === 'stop') alive.delete(shellPid);
    return p;
  };
  /** 사용자가 claude 를 끝냄: 띄우는 프로그램이 알리고 · 묻고(의도 없음 → prompt) · 스스로 끝난다 → 셸은 남는다 */
  const userExit = async (id, wp, cp) => {
    alive.delete(cp);
    w.mon.report({ slot: id, event: 'claude-exit', wrapperPid: wp, code: 0, ms: 60_000 });
    const p = await w.mon.plan({ slot: id, phase: 'exit', wrapperPid: wp, shellPid: procs.get(wp).ppid });
    w.mon.report({ slot: id, event: 'wrapper-exit', wrapperPid: wp });
    alive.delete(wp);
    return p;
  };
  const view = (id) => w.mon.snap.slots.find((v) => v.id === id);
  const evs = () =>
    w.events
      .read({ limit: 60 })
      .reverse()
      .map((e) => [e.action, e.slot || null, e.text || '']);
  const advance = (ms) => w.setNow(w.getNow() + ms);
  return { ...w, sid, alive, procs, session, spawnProc, press, userExit, view, evs, advance, sent: w.calls.inputs };
}

test('셸 탭 등록: 띄우는 프로그램의 부모(셸)를 받아 둔다 — PowerShell 일 때만 · 시작 시각까지', async (t) => {
  const x = world(t);
  delete x.state.slots.b.shellPid;
  delete x.state.slots.b.shellStart;
  const wp = x.spawnProc('node', 301);
  // 부모가 PowerShell 이 아니면 (시험 · 다른 곳에서 띄움) 셸 탭으로 보지 않는다
  const other = x.spawnProc('cmd', 1);
  await x.mon.plan({ slot: 'b', phase: 'start', wrapperPid: wp, shellPid: other });
  assert.equal(x.state.slots.b.shellPid, undefined);
  await x.mon.plan({ slot: 'b', phase: 'manual', wrapperPid: wp, shellPid: 301 });
  assert.deepEqual([x.state.slots.b.shellPid, x.state.slots.b.shellStart, x.state.slots.b.wrapperPid], [301, start(301), wp]);
  // 모르는 슬롯의 것은 받지 않는다
  assert.deepEqual(await x.mon.plan({ slot: 'zz', phase: 'start', wrapperPid: wp, shellPid: 301 }), { action: 'detach' });
  assert.equal((x.state.slots.zz || {}).shellPid, undefined);
});

// 묻는 쪽(bin/tab.js)은 5 ~ 8초에 포기한다 — 데몬이 프로세스 확인을 끝까지 기다리면 의도만 쓰고 답은 아무도 못 받아 탭이 안 닫혔다 (FINDINGS 10.80)
test('탭의 물음에는 프로세스 확인을 오래 기다리지 않고 답한다 · 확인이 늦게 오면 그때 채운다 · 그새 끊긴 물음에는 의도를 쓰지 않는다', async (t) => {
  const x = world(t);
  const w = x.mon.wrappers;
  const b = (x.state.slots.b = { sessionId: x.sid.b, launchedSpec: FABLE, stopIntent: { requestedAt: T0 } });
  const real = x.mon.procQuery;
  const asked = [];
  let answer;
  x.mon.procQuery = (pids) => (asked.push(pids), new Promise((r) => (answer = () => r(real(pids)))));
  w.adoptWaitMs = 20;
  const wp = x.spawnProc('node', 301);
  // 끊긴 물음: 의도는 그대로 남는다
  assert.deepEqual(await x.mon.plan({ slot: 'b', phase: 'start', wrapperPid: wp, shellPid: 301, gone: () => true }), { action: 'prompt' });
  assert.ok(b.stopIntent);
  assert.deepEqual(asked, [[wp, 301]], '래퍼 · 셸을 한 번에 묻는다');
  // 답이 안 와도 정해 준다 · 래퍼 pid 는 적어 둔다 (그 탭의 알림을 받을 수 있게)
  const first = answer;
  assert.deepEqual(await x.mon.plan({ slot: 'b', phase: 'exit', wrapperPid: wp, shellPid: 301 }), { action: 'stop' });
  assert.deepEqual([b.wrapperPid, b.wrapperStart, b.shellPid], [wp, null, undefined]);
  // 앞 물음의 답은 버리고 (그새 다시 물었다) · 뒤의 것은 채운다
  first();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(b.wrapperStart, null);
  answer();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([b.wrapperStart, b.shellPid, b.shellStart], [start(wp), 301, start(301)]);
});

test('점검이 도는 사이에 등록된 탭은 그 점검이 지우지 않는다 — 생존 확인에 없던 pid 는 「닫힘」이 아니다 (전체 켜기 직후 shellPid 가 비던 것 · 2026-11-30)', async (t) => {
  const x = world(t);
  x.state.slots.b = { sessionId: x.sid.b, launchedSpec: FABLE }; // b: 탭이 막 열렸다 — 아직 등록 전
  const wp = x.spawnProc('node', 301);
  // 점검이 생존 확인(PowerShell)을 기다리는 사이에 그 탭의 띄우는 프로그램이 데몬에 묻는다 (여러 탭이 한꺼번에 뜰 때 흔하다)
  const check = x.mon.liveness.check;
  let asked = false;
  x.mon.liveness.check = async (es) => {
    const out = await check(es);
    if (!asked) {
      asked = true;
      await x.mon.plan({ slot: 'b', phase: 'start', wrapperPid: wp, shellPid: 301 });
    }
    return out;
  };
  await x.mon.tick();
  const b = x.state.slots.b;
  assert.deepEqual([b.shellPid, b.shellStart, b.wrapperPid, b.wrapperStart], [301, start(301), wp, start(wp)], '등록한 그대로');
  assert.equal(x.view('b').tab, true, '그 점검의 화면에도 탭이 있다');
  await x.mon.tick();
  assert.deepEqual([b.shellPid, b.wrapperPid, x.view('b').tab], [301, wp, true], '다음 점검부터는 생존 확인으로');
  // 닫힌 탭은 전처럼 지운다 (생존 확인이 「없다」고 한 것)
  x.alive.delete(301);
  x.alive.delete(wp);
  await x.mon.tick();
  assert.deepEqual([b.shellPid, b.shellStart, b.wrapperPid, x.view('b').tab], [null, null, null, false]);
});

/** 진짜 생존 확인으로 (프로세스 조회만 가짜) */
const realLiveness = (x) => {
  x.mon.liveness = new Liveness({ now: () => x.getNow(), exists: (pid) => x.alive.has(pid), query: x.mon.procQuery });
};

test('지난 세션의 목록 파일에 남은 pid 를 다른 탭의 셸이 쓰고 있어도 그 세션은 끝난 것이다 — 겹침 경고 없음 · 꺼진 슬롯은 꺼짐 (FINDINGS 10.80)', async (t) => {
  for (const running of [true, false]) {
    const x = world(t);
    realLiveness(x);
    if (!running) x.alive.delete(100);
    // a 폴더에서 끝난 세션: 그 pid 가 지금은 b 탭의 셸이다 · 나중에 뜬 것으로 적혀 있어도 고르지 않는다
    x.session(301, 'a', { sessionId: uuid(), procStart: '134000000000000000', startedAt: T0 - 60e3 });
    for (let i = 0; i < 4; i++) {
      await x.mon.tick();
      assert.deepEqual([x.view('a').running, x.view('a').tab, x.view('b').running, x.view('b').tab], [running, true, false, true], `${i + 1}번째 점검`);
      if (running) assert.equal(x.mon.lastBySlot.get('a').pid, 100);
      x.setNow(x.getNow() + 40e3); // 캐시가 도는 때와 지난 때를 모두
    }
    assert.deepEqual(x.events.read({ limit: 100 }).filter((e) => e.action === '세션 겹침'), []);
    assert.deepEqual([x.state.slots.a.shellPid, x.state.slots.b.shellPid], [300, 301]);
  }
});

test('닫힌 탭의 셸 pid 를 다른 탭의 셸이 쓰고 있으면 닫힌 쪽만 지운다 — 산 탭까지 닫힌 것으로 보지 않는다 (FINDINGS 10.80)', async (t) => {
  for (const [live, old] of [['a', 'b'], ['b', 'a']]) {
    const x = world(t);
    realLiveness(x);
    const pid = x.state.slots[live].shellPid;
    x.state.slots[old].shellPid = pid;
    x.state.slots[old].shellStart = '134000000000000000';
    await x.mon.tick();
    assert.deepEqual([x.state.slots[live].shellPid, x.state.slots[old].shellPid], [pid, null], `산 탭 ${live}`);
  }
});

test('셸 탭인데 셸 pid 가 비어 있으면 래퍼의 부모에서 다시 찾는다 — 그 슬롯 탭의 셸일 때만 · 래퍼마다 한 번만 묻는다 (전에 지워진 것을 스스로 채운다)', async (t) => {
  const x = world(t);
  // a: 셸 탭(300) 안의 띄우는 프로그램(200)이 claude(100)를 돌리는 중 — 셸 pid 만 지워진 상태
  Object.assign(x.state.slots.a, { shellPid: null, shellStart: null });
  await x.mon.tick();
  assert.deepEqual([x.state.slots.a.shellPid, x.state.slots.a.shellStart], [300, start(300)]);
  assert.deepEqual([x.view('a').wrapper, x.view('a').legacy], [true, false]);

  // 부모가 그 슬롯 탭의 셸이 아니면 받지 않는다: 다른 슬롯의 탭 · PowerShell 아님 · tab.ps1 없이 뜬 PowerShell
  for (const row of [{ cmdline: shellCmd('b') }, { name: 'cmd' }, { cmdline: 'pwsh.exe -NoLogo' }]) {
    const y = world(t);
    Object.assign(y.procs.get(300), row);
    Object.assign(y.state.slots.a, { shellPid: null, shellStart: null });
    await y.mon.tick();
    assert.equal(y.state.slots.a.shellPid, null, JSON.stringify(row));
  }

  // 한 번만 묻는다: 래퍼 탭(셸이 없는 것이 맞다)에 점검마다 묻지 않는다 · 래퍼가 바뀌면 다시 묻는다
  const z = world(t);
  const zasks = [];
  const zq = z.mon.procQuery;
  z.mon.procQuery = (pids, o) => (zasks.push(pids.join()), zq(pids, o));
  z.procs.get(200).ppid = 1; // 래퍼 탭: 띄우는 프로그램이 탭의 첫 프로세스
  Object.assign(z.state.slots.a, { shellPid: null, shellStart: null });
  for (let i = 0; i < 3; i++) await z.mon.tick();
  assert.equal(zasks.filter((p) => p === '200').length, 1);
  assert.equal(z.state.slots.a.shellPid, null);
});

test('claude 를 끝내면 탭은 남는다: 꺼짐 · 탭 있음 · 적용 대기 아님 — 사용자가 끝낸 탭에 스스로 띄우지 않는다', async (t) => {
  const x = world(t);
  await x.mon.tick();
  assert.deepEqual([x.view('a').running, x.view('a').wrapper, x.view('a').tab, x.view('a').legacy], [true, true, true, false]);
  assert.deepEqual([x.view('b').running, x.view('b').tab, x.view('b').status], [false, true, 'off'], '평소 프롬프트에 있는 탭');
  assert.equal(x.mon.snap.missing, 0, '빠진 세션이 아니다 (탭이 있다)');
  const p = await x.userExit('a', 200, 100);
  assert.equal(p.action, 'prompt', '의도가 없으면 띄우는 프로그램은 끝난다 (래퍼 탭이면 「세션 종료됨」)');
  x.state.mode = 'opus'; // 모드가 바뀌어 목표가 달라져도
  x.advance(15e3);
  await x.mon.tick();
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual([x.view('a').running, x.view('a').tab, x.view('a').status, x.view('a').pending], [false, true, 'off', false]);
  assert.deepEqual([x.state.slots.a.restartIntent, x.sent, x.calls.kills], [undefined, [], []], '의도도 · 키도 · 끄기도 없다');
  assert.deepEqual([x.state.slots.a.shellPid, x.state.slots.a.wrapperPid], [300, null]);
  // 다음에 띄우면 그때의 목표로 뜬다 (사용자가 claude 를 치거나 · 대시보드에서 재시작)
  const again = await x.press('a', 300);
  assert.deepEqual(again.args.slice(0, 8), ['--session-id', x.sid.a, '--name', 'a', '--model', 'opus', '--effort', 'max']);
  // 탭을 닫으면 (셸이 끝나면) 빠진 세션이 된다
  x.alive.delete(301);
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual([x.view('b').tab, x.state.slots.b.shellPid, x.mon.snap.missing], [false, null, 1]);
});

test('꺼진 세션을 대시보드에서 재시작: 의도를 남기고 그 탭의 셸에 키를 넣는다 → 탭이 스스로 claude 를 실행한다', async (t) => {
  const x = world(t);
  await x.mon.tick();
  assert.equal(x.mon.requestRestart('b').ok, true);
  await x.mon.tick();
  assert.equal(x.state.slots.b.restartIntent.reason, '수동 재시작');
  assert.deepEqual(x.sent, [[301, F24]], '끌 것이 없으니 끄지 않고 · 같은 점검에서 바로 깨운다');
  assert.deepEqual(x.calls.kills, []);
  // 간격: 3초 안에는 다시 넣지 않는다
  x.advance(GAP_MS - 1);
  await x.mon.tick();
  assert.equal(x.sent.length, 1);
  x.advance(1);
  await x.mon.tick();
  assert.equal(x.sent.length, 2, '아직 안 떴으면 다시');
  // 탭이 키를 받아 claude 를 실행했다 → 의도를 받아 같은 대화로
  const p = await x.press('b', 301);
  assert.deepEqual([p.action, p.sessionId, p.reason], ['run', x.sid.b, '수동 재시작']);
  assert.equal(x.state.slots.b.restartIntent, undefined);
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual([x.view('b').running, x.view('b').wrapper, x.sent.length], [true, true, 2], '떴으면 더 넣지 않는다');
  assert.ok(x.evs().some((e) => e[0] === '재시작' && e[1] === 'b'));
});

test('깨우기: 그 탭에서 다른 프로그램이 돌면 넣지 않는다 · 오래 그러면 한 번 알린다 · 응답이 없으면 10번까지', async (t) => {
  const x = world(t);
  await x.mon.tick();
  const other = x.spawnProc('node', 301, { cmdline: 'node server.js' }); // 사용자가 그 탭에서 띄운 것
  x.mon.requestRestart('b');
  await x.mon.tick();
  assert.deepEqual(x.sent, [], '사용자가 쓰는 탭은 건드리지 않는다');
  x.advance(31e3);
  await x.mon.tick();
  assert.deepEqual(x.sent, []);
  assert.deepEqual(x.evs().filter((e) => e[0] === '탭 깨우기 안 됨'), [['탭 깨우기 안 됨', 'b', '탭 사용 중']]);
  x.alive.delete(other);
  x.advance(GAP_MS);
  await x.mon.tick();
  assert.deepEqual(x.sent, [[301, F24]], '끝나면 넣는다');
  // 응답이 없으면 (프롬프트에 무언가 쳐 둔 것 등) 10번까지만
  for (let i = 0; i < MAX_TRIES + 3; i++) {
    x.advance(GAP_MS);
    await x.mon.nudger.tick();
  }
  assert.equal(x.sent.length, MAX_TRIES);
  // 셸이 다른 것으로 바뀌었으면 (pid 재사용) 넣지 않는다
  const y = world(t);
  await y.mon.tick();
  y.mon.requestRestart('b');
  y.procs.get(301).cmdline = 'pwsh -NoExit';
  await y.mon.tick();
  assert.deepEqual(y.sent, []);
  assert.deepEqual(y.evs().filter((e) => e[0] === '탭 깨우기 안 됨'), [['탭 깨우기 안 됨', 'b', '명령줄 다름']]);
  // dry-run 은 의도도 쓰지 않으니 넣을 것도 없다
  const d = world(t, { dryRun: true });
  await d.mon.tick();
  d.mon.requestRestart('b');
  await d.mon.tick();
  assert.deepEqual(d.sent, []);
});

test('깨우기는 여러 탭을 한꺼번에: 셸 확인 한 번 · 프로세스 표 한 번 · 키는 함께 — 슬롯마다의 간격 · 바쁜 탭은 그대로 (전체 켜기 · 2026-12-02 리뷰)', async () => {
  const ids = ['s1', 's2', 's3', 's4', 's5'];
  const pid = (i) => 500 + i;
  const procs = new Map(ids.map((id, i) => [pid(i), { start: start(pid(i)), name: 'pwsh', ppid: 1, cmdline: shellCmd(id) }]));
  procs.set(600, { start: start(600), name: 'node', ppid: pid(4), cmdline: 'node server.js' }); // s5 탭은 사용자가 쓰는 중
  const calls = { query: [], table: 0, sent: [] };
  let inFlight = 0;
  let most = 0;
  let now = T0;
  const m = {
    cfg: { dryRun: false },
    state: { slots: Object.fromEntries(ids.map((id, i) => [id, { shellPid: pid(i), shellStart: start(pid(i)), restartIntent: { requestedAt: T0, reason: '켜기' } }])) },
    events: { append() {} },
    now: () => now,
    procQuery: async (pids) => {
      calls.query.push(pids);
      return new Map(pids.filter((p) => procs.has(p)).map((p) => [p, procs.get(p)]));
    },
    procTable: async () => {
      calls.table++;
      return procs;
    },
    sendInputFn: async (p, opts) => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setImmediate(r));
      inFlight--;
      calls.sent.push([p, opts]);
    },
  };
  m.state.slots.s3.wrapperPid = 700; // 띄우는 프로그램이 도는 탭 — 묻지도 않는다
  const n = new Nudger(m, { exists: (p) => p === 700 });
  await n.tick();
  assert.deepEqual(calls.query, [[pid(0), pid(1), pid(3), pid(4)]], '셸 확인은 한 번에');
  assert.equal(calls.table, 1, '표는 한 번');
  assert.deepEqual(calls.sent.map((x) => x[0]).sort(), [pid(0), pid(1), pid(3)]);
  assert.equal(most, 3, '키는 함께 넣는다 (차례로 기다리지 않는다)');
  // 간격은 슬롯마다: 3초 안에는 다시 묻지 않는다 · 한 슬롯만 부르는 길(poke)은 모양 그대로
  now += GAP_MS - 1;
  await n.tick();
  assert.deepEqual([calls.query.length, calls.table], [1, 1]);
  assert.equal(await n.poke('s1'), 'wait');
  now += 1;
  assert.equal(await n.poke('s5'), 'busy');
  assert.deepEqual(calls.query.at(-1), [pid(4)]);
  assert.equal(await n.poke('nope'), 'none');
});

test('깨우기: 셸보다 먼저 뜬 「자식」(셸이 pid 를 다시 쓴 고아)은 그 탭의 프로그램이 아니다 — 넣는다 · 시작 시각을 모르거나 같은 µs 면 자식으로 (2026-12-02 리뷰)', async () => {
  const procs = new Map([[501, { start: start(501), name: 'pwsh', ppid: 1, cmdline: shellCmd('s1') }]]);
  procs.set(90, { start: start(90), name: 'node', ppid: 501, cmdline: 'node old.js' }); // 셸보다 먼저 뜸
  const sent = [];
  let now = T0;
  const m = {
    cfg: { dryRun: false },
    state: { slots: { s1: { shellPid: 501, shellStart: start(501), restartIntent: { requestedAt: T0, reason: '켜기' } } } },
    events: { append() {} },
    now: () => now,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p)).map((p) => [p, procs.get(p)])),
    procTable: async () => procs,
    sendInputFn: async (p, opts) => sent.push([p, opts]),
  };
  const n = new Nudger(m, { exists: () => false });
  assert.equal(await n.poke('s1'), 'sent');
  assert.deepEqual(sent, [[501, F24]]);
  // 시작 시각을 모르면 가르지 않는다 (바쁜 것으로)
  procs.get(90).start = null;
  now += GAP_MS;
  assert.equal(await n.poke('s1'), 'busy');
  // 표의 시작 시각은 µs 에서 잘린 값 (끝자리 0 · 셸은 조회 값 100ns) — 같은 µs 에 뜬 자식은 자식이다
  procs.get(90).start = `${start(501).slice(0, -1)}0`;
  now += GAP_MS;
  assert.equal(await n.poke('s1'), 'busy');
  assert.equal(sent.length, 1);
});

test('띄우는 프로그램이 돌고 있으면 깨우지 않는다 — claude 가 끝날 때 스스로 묻는다 (재시작은 그대로 끄고 다시)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  assert.equal(x.mon.requestRestart('a', { now: true }).ok, true);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100]);
  assert.deepEqual(x.sent, [], '띄우는 프로그램(200)이 살아 있다');
  x.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 1, ms: 60_000 });
  const p = await x.mon.plan({ slot: 'a', phase: 'exit', wrapperPid: 200, shellPid: 300 });
  assert.deepEqual([p.action, p.sessionId], ['run', x.sid.a]);
});

test('재시작한 세션을 사용자가 곧바로 끝내면 다시 뜬 것으로 본다 — 2분 뒤 「다시 시도」로 또 띄우지 않는다 (탭 방식과 상관없다)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  x.mon.requestRestart('a', { now: true });
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100]);
  x.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 1, ms: 60_000 });
  const p = await x.mon.plan({ slot: 'a', phase: 'exit', wrapperPid: 200, shellPid: 300 });
  const cp = x.spawnProc('claude', 200);
  x.session(cp, 'a');
  x.advance(1000);
  x.mon.report({ slot: 'a', event: 'claude-start', wrapperPid: 200, claudePid: cp, launchId: p.launchId });
  await x.userExit('a', 200, cp); // 다음 점검(15초) 전에 사용자가 끝냈다 → 데몬은 떠 있는 것을 한 번도 못 봤다
  x.advance(15e3);
  await x.mon.tick();
  assert.equal(x.mon.restarter.inflight.size, 0, '다시 떴다가 끝난 것 — 더 기다리지 않는다');
  // 그 뒤의 재시작 요청이 밀리지 않는다 (전에는 2분을 기다렸다)
  x.mon.requestRestart('a');
  await x.mon.tick();
  assert.deepEqual(x.sent, [[300, F24]]);
  await x.press('a', 300);
  x.advance(130e3);
  await x.mon.tick();
  assert.ok(!x.evs().some((e) => e[0] === '다시 시도' || e[0] === '확인 필요'), JSON.stringify(x.evs()));
});

/** a 의 claude 를 재시작했는데 새 claude 가 뜨다가 멈춘다 (살아 있는데 세션 목록에 없다 — 폴더 신뢰 창) → 새 claude 의 pid */
async function stuckRestart(x) {
  await x.mon.tick();
  x.mon.requestRestart('a', { now: true });
  await x.mon.tick(); // 100 을 껐다
  x.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 1, ms: 60_000 });
  const p = await x.mon.plan({ slot: 'a', phase: 'exit', wrapperPid: 200, shellPid: 300 });
  assert.equal(p.action, 'run', '시험 준비');
  const cp = x.spawnProc('claude', 200);
  x.mon.report({ slot: 'a', event: 'claude-start', wrapperPid: 200, claudePid: cp, launchId: p.launchId });
  await x.mon.tick();
  return cp;
}

test('뜨다가 묻는 창에서 멈춘 claude: 다시 시도하지 않고 바로 「확인 필요」 + 까닭 · 답하면 풀린다 · 그 뒤 끝내도 또 띄우지 않는다 (2026-12-24 · FINDINGS 10.78)', async (t) => {
  const x = world(t);
  fs.mkdirSync(path.join(x.ws, 'a', '.git'), { recursive: true });
  fs.writeFileSync(path.join(x.home, '.claude.json'), JSON.stringify({ projects: { [x.ws]: { hasTrustDialogAccepted: true } } }));
  const cp = await stuckRestart(x);
  x.advance(20e3);
  await x.mon.tick();
  assert.notEqual(x.view('a').status, 'check', '30초까지는 뜨는 중');
  x.advance(11e3);
  await x.mon.tick();
  await x.mon.tick();
  assert.deepEqual([x.view('a').status, x.view('a').check], ['check', 'trust']);
  for (let i = 0; i < 5; i++) {
    x.advance(60e3);
    await x.mon.tick();
  }
  const warns = () => x.evs().filter(([a]) => a === '다시 시도' || a === '확인 필요');
  assert.deepEqual(warns(), [['확인 필요', 'a', '탭에서 폴더 신뢰 답 대기']], '한 번만 알리고 다시 시도하지 않는다');
  assert.equal(x.state.slots.a.restartIntent, undefined);
  // 켜기를 눌러도 그 창은 그대로다 → 바로 다시 알린다
  await x.mon.slotOn('a');
  await x.mon.tick();
  await x.mon.tick();
  assert.equal(x.view('a').status, 'check');
  assert.equal(warns().length, 2);
  // 사용자가 탭에서 답했다 → 같은 claude 가 세션 목록에 나타난다
  x.session(cp, 'a');
  await x.mon.tick();
  assert.deepEqual([x.view('a').status, x.view('a').check, x.view('a').running], ['idle', null, true]);
  assert.equal((await x.userExit('a', 200, cp)).action, 'prompt', '남은 의도로 또 띄우지 않는다');
});

test('뜨다가 멈춘 까닭: 신뢰한 폴더면 폴더 신뢰라고 하지 않는다', async (t) => {
  const x = world(t);
  fs.mkdirSync(path.join(x.ws, 'a', '.git'), { recursive: true });
  fs.writeFileSync(path.join(x.home, '.claude.json'), JSON.stringify({ projects: { [path.join(x.ws, 'a')]: { hasTrustDialogAccepted: true } } }));
  await stuckRestart(x);
  x.advance(31e3);
  await x.mon.tick();
  await x.mon.tick();
  assert.deepEqual([x.view('a').status, x.view('a').check], ['check', 'prompt']);
});

test('떠 있던 claude 가 끝나는 사이 세션 목록에서 먼저 빠져도 멈춘 것으로 보지 않는다', async (t) => {
  const x = world(t);
  await x.mon.tick();
  fs.rmSync(path.join(x.home, 'sessions', '100.json'));
  x.advance(3600e3); // 오래 떠 있던 세션
  await x.mon.tick();
  x.advance(5e3);
  await x.mon.tick();
  assert.equal(x.view('a').status, 'off');
  await x.userExit('a', 200, 100);
  x.advance(60e3);
  await x.mon.tick();
  assert.deepEqual([x.view('a').status, x.evs().filter(([a]) => a === '확인 필요').length], ['off', 0]);
});

test('「확인 필요」(다시 뜨지 않음) 뒤 사용자가 그 탭에서 claude 를 다시 띄우면 풀린다 — 작업 명령 · 쉴 때 적용이 다시 돈다 (코드 리뷰 2026-12-02)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  x.mon.requestRestart('a', { now: true });
  await x.mon.tick();
  // 띄우는 프로그램이 끝났다고만 알리고 사라짐 — 두 번(2분씩) 다시 뜨지 않는다
  x.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 1, ms: 60_000 });
  x.mon.report({ slot: 'a', event: 'wrapper-exit', wrapperPid: 200 });
  x.alive.delete(200);
  for (let i = 0; i < 6; i++) {
    x.advance(60e3);
    await x.mon.tick();
  }
  assert.deepEqual([x.state.slots.a.needsCheck, x.view('a').status], [true, 'check'], '시험 준비');
  // 사용자가 그 탭에서 claude 를 친다
  const p = await x.press('a', 300);
  assert.equal(p.action, 'run');
  assert.equal(x.state.slots.a.needsCheck, false);
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual([x.view('a').status, x.view('a').cmds], ['idle', ['resume']]);
  // 모드가 바뀌면 쉴 때 적용이 돈다 (전에는 「확인 필요」가 쉼을 가려 대기열에 영영 남았다)
  await x.mon.mode.manual('opus');
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100, p.cp]);
});

test('손으로 띄운 claude (부모 = 그 탭의 셸): 그 슬롯의 세션으로 받아들인다 · 바로 다시 띄우지 않는다 · 설정이 바뀌면 끄고 깨워서 다시 띄운다', async (t) => {
  const x = world(t);
  await x.mon.tick();
  const cp = x.spawnProc('claude', 301); // 사용자가 b 탭에서 claude.exe --resume … 을 직접 실행
  const other = uuid();
  x.sid.b = other; // 다른 대화를 골랐다
  x.session(cp, 'b');
  x.advance(15e3);
  await x.mon.tick();
  const v = x.view('b');
  assert.deepEqual([v.running, v.wrapper, v.legacy, v.manual, v.pending], [true, true, false, true, false], '기존 탭이 아니다 · 손댄 것으로 표시 · 적용 대기 아님');
  assert.deepEqual([x.state.slots.b.claudePid, x.state.slots.b.byHand, x.state.slots.b.sessionId], [cp, true, other], '그 대화를 따라간다');
  assert.ok(x.evs().some((e) => e[0] === '손으로 띄움' && e[1] === 'b'));
  assert.deepEqual(v.cmds, ['resume'], '작업 명령도 보낼 수 있다');
  assert.deepEqual([x.calls.kills, x.sent], [[], []]);
  // 슬롯 설정을 바꾼다 (지금) → 끄기 전 확인(부모 = 등록된 셸)을 거쳐 끄고 → 프롬프트로 돌아온 탭을 깨운다
  x.mon.updateSlotSettings('b', { model: 'opus', apply: 'now' });
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [cp]);
  assert.deepEqual(x.sent, [[301, F24]], '끈 뒤 같은 점검에서');
  const p = await x.press('b', 301);
  assert.deepEqual([p.action, p.sessionId, p.args.slice(0, 8)], ['run', other, ['--session-id', other, '--name', 'b', '--model', 'opus', '--effort', 'max']]);
  x.advance(15e3);
  await x.mon.tick();
  assert.deepEqual([x.view('b').wrapper, x.view('b').manual, x.state.slots.b.byHand], [true, false, false], '이제 띄우는 프로그램이 띄운 세션');
  // 손으로 띄운 claude 를 사용자가 끝내면 (알려 줄 프로그램이 없다) 다음 점검에서 정리된다
  const y = world(t);
  await y.mon.tick();
  const c2 = y.spawnProc('claude', 301);
  y.session(c2, 'b');
  y.advance(15e3);
  await y.mon.tick();
  assert.equal(y.state.slots.b.claudePid, c2);
  y.alive.delete(c2);
  y.advance(15e3);
  await y.mon.tick();
  assert.deepEqual([y.state.slots.b.claudePid, y.state.slots.b.byHand, y.view('b').status, y.view('b').tab], [null, false, 'off', true]);
});

test('손으로 띄운 claude 의 압축은 그 탭에 /compact — 끄지 않는다 (회사 PC 에서 전체 압축이 손으로 띄운 세션 6개를 강제로 껐다 · FINDINGS 10.75)', async (t) => {
  const x = world(t, { config: { liveInput: true } });
  x.mon.sleepFn = async () => {};
  await x.mon.tick();
  const cp = x.spawnProc('claude', 301);
  x.session(cp, 'b');
  x.advance(15e3);
  await x.mon.tick();
  assert.equal(x.state.slots.b.byHand, true);
  assert.equal(x.view('b').live, false, '띄운 사양을 모른다 — 설정 적용은 여전히 다시 띄운다');
  assert.equal(x.mon.requestRestart('b', { compact: true }).ok, true);
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [], '끄지 않는다');
  assert.deepEqual(x.sent, [[301, { text: '/compact', enter: true }]], '그 탭의 셸 콘솔에 (claude 가 같은 콘솔을 읽는다)');
  assert.equal(x.state.slots.b.restartIntent, undefined, '다시 띄울 의도를 남기지 않는다');
  assert.ok(x.state.slots.b.compactWatch, '압축 흔적을 기다린다');
});

test('손으로 띄운 claude 를 끈 뒤: 그 탭의 터미널 모드를 되돌리고 깨운다 (정리해 줄 래퍼가 없다 · 남으면 마우스 보고가 프롬프트에 쳐져 깨우는 키가 안 먹는다 · FINDINGS 10.75)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  const cp = x.spawnProc('claude', 301);
  x.session(cp, 'b');
  x.advance(15e3);
  await x.mon.tick();
  x.mon.updateSlotSettings('b', { model: 'opus', apply: 'now' });
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.calls.resets, x.sent], [[cp], [301], [[301, F24]]], '끄고 → 정리 → 깨움');
  // 래퍼가 띄운 claude(a)는 래퍼가 정리한다 — 데몬은 건드리지 않는다
  x.mon.updateSlotSettings('a', { model: 'opus', apply: 'now' });
  await x.mon.tick();
  assert.deepEqual([x.calls.kills, x.calls.resets], [[cp, 100], [301]]);
  // 끄기 · 빼기도 같다 (endNow)
  const y = world(t);
  await y.mon.tick();
  const c2 = y.spawnProc('claude', 301);
  y.session(c2, 'b');
  y.advance(15e3);
  await y.mon.tick();
  assert.equal((await y.mon.slotOff('b')).ok, true);
  assert.deepEqual([y.calls.kills, y.calls.resets], [[c2], [301]]);
});

test('탭 정리가 안 되면 경고 하나 (끄기는 된 것이다) — 탭 확인 · 콘솔 붙기 실패는 오류 코드까지', async () => {
  const events = [];
  const shell = { start: start(301), name: 'pwsh', ppid: 1, cmdline: shellCmd('b') };
  const m = (over) => ({ cfg: { dryRun: false }, events: { append: (e) => events.push([e.action, e.text]) }, procQuery: async () => new Map([[301, shell]]), resetFn: async () => {}, ...over });
  const st = { shellPid: 301, shellStart: start(301) };
  assert.equal(await new Nudger(m()).tidy({ id: 'b' }, st), 'ok');
  assert.equal(await new Nudger(m({ resetFn: async () => Promise.reject(Object.assign(new Error('x'), { code: 'attach 5' })) })).tidy({ id: 'b' }, st), 'attach 5');
  assert.equal(await new Nudger(m()).tidy({ id: 'b' }, { ...st, shellStart: start(302) }), '시작 시각 다름', '그 pid 가 다른 프로세스면 쓰지 않는다');
  assert.equal(await new Nudger(m({ cfg: { dryRun: true } })).tidy({ id: 'b' }, st), 'off');
  assert.deepEqual(events, [
    ['탭 정리 안 됨', 'attach 5'],
    ['탭 정리 안 됨', '시작 시각 다름'],
  ]);
});

test('끌 대상 확인: 손으로 띄운 claude 는 부모가 등록된 셸일 때만 — 셸의 시작 시각 · 이름까지 다시 본다 (A8)', async () => {
  const cfg = buildConfig({ workspace: 'C:\\w' });
  const slot = { id: 'a', title: 'a', dir: 'a' };
  const sess = { pid: 100, sessionId: 'sid-1', cwd: 'C:\\w\\a', procStart: '134389000000005557', entrypoint: 'cli' };
  const run = (st, table) => verifyTarget({ cfg, slot, st, query: async (pids) => new Map(pids.filter((p) => table[p]).map((p) => [p, table[p]])), readSession: () => sess });
  const claude = { start: '134389000000005557', name: 'claude', ppid: 300 };
  const shell = { start: '134389000000003337', name: 'pwsh', ppid: 1 };
  const st = { claudePid: 100, shellPid: 300, shellStart: '134389000000003337' };
  assert.deepEqual(await run(st, { 100: claude, 300: shell }), { ok: true, pid: 100, sessionId: 'sid-1', byHand: true });
  assert.equal((await run(st, { 100: claude, 300: { ...shell, start: '134389000000003338' } })).why, '셸 다름', '그 pid 가 다른 프로세스가 됐다');
  const late = { ...shell, start: '134389000000007777' };
  assert.equal((await run({ ...st, shellStart: late.start }, { 100: claude, 300: late })).why, '셸 다름', 'claude 보다 늦게 뜬 셸 = claude 의 옛 부모 pid 를 다시 쓴 셸 (2026-12-02 리뷰)');
  assert.equal((await run(st, { 100: claude, 300: { ...shell, name: 'cmd' } })).why, '셸 다름');
  assert.equal((await run(st, { 100: claude })).why, '셸 다름', '셸이 없다');
  assert.equal((await run(st, { 100: { ...claude, ppid: 301 }, 300: shell })).why, '부모 다름', '다른 탭 · 다른 곳에서 띄운 claude');
  assert.equal((await run({ claudePid: 100, shellPid: 300 }, { 100: claude, 300: shell })).why, '래퍼 없음', '시작 시각을 모르는 셸은 쓰지 않는다');
  // 띄우는 프로그램이 부모면 전과 같다 (셸이 등록돼 있어도)
  assert.deepEqual(await run({ ...st, wrapperPid: 200 }, { 100: { ...claude, ppid: 200 }, 300: shell }), { ok: true, pid: 100, sessionId: 'sid-1' });
});

test('화면용 상태: 셸이 살아 있으면 탭이 있다 · 손으로 띄운 것은 관리 탭의 세션 · 꺼진 셸 탭은 적용 대기가 아니다', () => {
  const cfg = buildConfig({ workspace: 'C:\\w' });
  const slot = { id: 'a', title: 'A', dir: 'a', order: 1, protected: false, model: 'auto', effort: 'auto', autocompact: { enabled: true, window: 'auto' } };
  const ent = { pid: 11, sessionId: 's1', status: 'idle', statusRaw: 'idle' };
  const view = (o) => slotView({ slot, mode: 'fable', cfg, ...o });
  const off = view({ shellAlive: true, st: { shellPid: 300, launchedSpec: FABLE }, mode: 'opus' });
  assert.deepEqual([off.tab, off.running, off.status, off.pending], [true, false, 'off', false]);
  const wrapperOff = view({ wrapperAlive: true, st: { wrapperPid: 900, launchedSpec: FABLE }, mode: 'opus' });
  assert.equal(wrapperOff.pending, true, '래퍼 탭은 전과 같다 (래퍼가 기다리며 묻는다)');
  const byHand = view({ ent, live: { alive: true, verified: true, ppid: 300 }, shellAlive: true, st: { shellPid: 300, claudePid: 11 } });
  assert.deepEqual([byHand.wrapper, byHand.legacy, byHand.manual], [true, false, true]);
  const launched = view({ ent, live: { alive: true, verified: true, ppid: 900 }, wrapperAlive: true, shellAlive: true, st: { shellPid: 300, wrapperPid: 900, claudePid: 11 } });
  assert.deepEqual([launched.wrapper, launched.manual], [true, false], '띄우는 프로그램이 띄운 것');
  const elsewhere = view({ ent, live: { alive: true, verified: true, ppid: 5 }, shellAlive: true, st: { shellPid: 300 } });
  assert.deepEqual([elsewhere.wrapper, elsewhere.legacy], [false, true], '그 폴더의 다른 곳에서 뜬 claude 는 기존 탭');
  assert.equal(view({ ent, live: { alive: true, verified: true, ppid: 300 }, shellAlive: false, st: { shellPid: 300 } }).wrapper, false, '셸이 죽었으면 아니다');
});

test('빼기 + 세션도 종료: 평소 프롬프트에 있는 셸 탭은 깨워서 닫는다 · claude 가 돌던 탭은 끄면 띄우는 프로그램이 받아 닫는다', async (t) => {
  const x = world(t);
  await x.mon.tick();
  assert.deepEqual(await x.mon.removeSlot('b', { stopSession: true }), { ok: true, stopped: true });
  assert.deepEqual(x.sent, [[301, F24]], '바로 깨운다');
  assert.deepEqual(Object.keys(x.state.slots.b).sort(), ['shellPid', 'shellStart', 'stopIntent', 'wrapperPid'], '목록에서 빠져도 그 탭의 셸은 알아야 닫을 수 있다');
  const p = await x.press('b', 301);
  assert.equal(p.action, 'stop');
  assert.equal(x.alive.has(301), false, '탭이 닫혔다');
  // 못 받았으면 점검마다 다시 (목록에서 빠진 슬롯이어도)
  const y = world(t);
  await y.mon.tick();
  await y.mon.removeSlot('b', { stopSession: true });
  y.advance(GAP_MS);
  await y.mon.tick();
  assert.equal(y.sent.length, 2);
  // claude 가 돌던 탭: 끈다 → 띄우는 프로그램이 종료 의도를 받는다 (키는 넣지 않는다)
  assert.deepEqual(await y.mon.removeSlot('a', { stopSession: true }), { ok: true, stopped: true });
  assert.deepEqual(y.calls.kills, [100]);
  assert.equal(y.sent.length, 2);
  assert.deepEqual(await y.mon.plan({ slot: 'a', phase: 'exit', wrapperPid: 200, shellPid: 300 }), { action: 'stop' });
  // 목록에서만: 탭은 그대로 · 남기는 것 없음
  const z = world(t);
  await z.mon.tick();
  await z.mon.removeSlot('b', { stopSession: false });
  assert.deepEqual([z.state.slots.b, z.sent], [{}, []]);
});

test('탭 다시 만들기: 셸 탭도 닫고 다시 띄운다 — claude 가 돌던 탭은 끄면 닫히고 · 프롬프트에 있던 탭은 깨워서 닫는다', async (t) => {
  const x = world(t);
  await x.mon.tick();
  // 기다리는 동안 탭들이 하는 일
  x.mon.recreate.wait = async () => {
    const a = x.state.slots.a;
    if (x.alive.has(200) && a.claudePid && !x.alive.has(a.claudePid)) {
      x.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 1, ms: 60_000 });
      const p = await x.mon.plan({ slot: 'a', phase: 'exit', wrapperPid: 200, shellPid: 300 });
      assert.equal(p.action, 'stop');
      x.mon.report({ slot: 'a', event: 'wrapper-exit', wrapperPid: 200 });
      x.alive.delete(200);
      x.alive.delete(300); // 띄우는 프로그램이 87 로 끝나면 셸도 끝난다
    }
    if (x.alive.has(301) && x.sent.some(([pid]) => pid === 301)) await x.press('b', 301); // 키를 받은 탭
  };
  assert.deepEqual(x.mon.scheduleRecreate(), { ok: true });
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100]);
  assert.deepEqual(x.sent, [[301, F24]], '프롬프트에 있던 탭만 깨운다');
  assert.deepEqual([x.alive.has(300), x.alive.has(301)], [false, false]);
  assert.deepEqual(x.calls.launches, [['a', 'b']]);
  for (const id of ['a', 'b']) assert.deepEqual([x.state.slots[id].shellPid, x.state.slots[id].wrapperPid, x.state.slots[id].stopIntent], [null, null, undefined]);
  assert.ok(!x.evs().some((e) => /탭 남음|보류/.test(e[0])));
  // 닫히지 않은 탭 (사용자가 다른 것을 돌리는 중)은 다시 띄우지 않는다 — 탭이 둘이 되지 않게
  const y = world(t);
  await y.mon.tick();
  y.spawnProc('node', 301, { cmdline: 'node server.js' });
  y.mon.recreate.wait = async () => {
    y.alive.delete(200);
    y.alive.delete(300);
  };
  y.mon.scheduleRecreate();
  await y.mon.tick();
  assert.deepEqual(y.calls.launches, [['a']]);
  assert.ok(y.evs().some((e) => e[0] === '다시 만들기 · 탭 남음' && e[1] === 'b' && e[2] === '셸 301'));
});

test('탭 다시 만들기: 셸 탭 깨우기는 바퀴마다 한 번에 — 탭마다 프로세스를 따로 묻지 않는다 (nudge.js pokeAll · 코드 리뷰 2026-12-02)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  const calls = [];
  const pokeAll = x.mon.nudger.pokeAll.bind(x.mon.nudger);
  x.mon.nudger.pokeAll = (ids, ...rest) => {
    calls.push([...ids]);
    return pokeAll(ids, ...rest);
  };
  let first = null;
  x.mon.recreate.wait = async () => {
    if (!first) first = calls.map((c) => [...c]);
    for (const pid of [200, 300, 301]) x.alive.delete(pid); // 탭들이 닫혔다
  };
  x.mon.scheduleRecreate();
  await x.mon.tick();
  assert.deepEqual(first, [['a', 'b']], '첫 바퀴: 셸 탭 둘을 한 번에');
  assert.deepEqual(x.calls.launches, [['a', 'b']]);
});

test('작업 명령: 셸 탭이면 그 탭의 셸 콘솔로 (같은 콘솔을 쓴다)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  assert.deepEqual(await x.mon.sendCommand('a', 'resume'), { ok: true });
  assert.deepEqual(x.sent, [[300, { text: x.cfg.commandPrompts.resume, enter: true }]]);
});

/* ───── 셸이 claude 를 바로 띄우는 탭 (bin/tab.js --step · 2026-12-30) ───── */

test('셸이 바로 띄운 탭: 뜬 claude 를 그 셸의 자식에서 찾는다 — 계획을 준 뒤에 뜬 · 그 프로그램만 · 그새 바뀌었으면 그만둔다', async (t) => {
  const { mon } = makeMonitor(t, {});
  const st = (mon.state.slots.a = { wrapperPid: 50, wrapperStart: '1', shellPid: 50, shellStart: '1', pendingLaunch: { launchId: 'L1', at: mon.now(), spec: { modelKey: 'opus' }, sessionId: 'S1' } });
  const plan = { launchId: 'L1', claudePath: 'C:\\x\\claude.exe' };
  let rows = [];
  let asked = 0;
  mon.procTable = async () => (asked++, new Map(rows));
  const now = Date.now();
  rows = [[60, { ppid: 50, name: 'claude.exe', startMs: now - 60_000 }], [61, { ppid: 51, name: 'claude.exe', startMs: now + 1000 }], [62, { ppid: 50, name: 'node.exe', startMs: now + 1000 }]];
  await mon.wrappers.watchStart('a', 50, plan, { every: 5, waitMs: 40 });
  assert.equal(st.claudePid, undefined, '먼저 떠 있던 것 · 다른 셸의 것 · 다른 프로그램은 아니다');
  rows.push([63, { ppid: 50, name: 'Claude.exe', startMs: now + 1000 }]);
  await mon.wrappers.watchStart('a', 50, plan, { every: 5, waitMs: 1000 });
  assert.deepEqual([st.claudePid, st.sessionId, st.launchedSpec, st.byHand, st.pendingLaunch], [63, 'S1', { modelKey: 'opus' }, false, undefined]);
  asked = 0;
  await mon.wrappers.watchStart('a', 50, plan, { every: 5, waitMs: 1000 });
  assert.equal(asked, 0, '이미 찾았으면 더 묻지 않는다');
});

test('셸이 바로 띄운 탭: 세션 목록에 먼저 보이면 그때 뜬 것으로 적는다 (손으로 띄운 것이 아니다) · 끝났다는 알림이 안 오면 10초 뒤 거둔다', async (t) => {
  const { mon, setNow, getNow } = makeMonitor(t, { ppid: () => 50 });
  const slot = mon.slots[0];
  const st = (mon.state.slots.a = { wrapperPid: 50, wrapperStart: '1', shellPid: 50, shellStart: '1', pendingLaunch: { launchId: 'L1', at: getNow(), spec: { modelKey: 'opus' }, sessionId: 'S1' } });
  const ent = { pid: 63, procStart: '9', sessionId: 'S1' };
  const live = new Map([[liveKey({ pid: 50, procStart: '1' }), { alive: true, verified: true, ppid: 1 }], [liveKey(ent), { alive: true, verified: true, ppid: 50 }]]);
  let up = true;
  mon.wrappers.exists = (pid) => pid === 63 && up;
  assert.deepEqual(mon.wrappers.observe(slot, ent, live), { wrapperAlive: true, shellAlive: true });
  assert.deepEqual([st.claudePid, st.byHand, st.launchedSpec], [63, false, { modelKey: 'opus' }]);
  up = false; // 알림 없이 끝났다 (끝난 직후 Ctrl+C · 데몬이 꺼져 있던 사이)
  assert.equal(mon.wrappers.observe(slot, null, live).wrapperAlive, true, '곧 알릴 수 있다');
  setNow(getNow() + 9000);
  assert.equal(mon.wrappers.observe(slot, null, live).wrapperAlive, true);
  setNow(getNow() + 1500);
  assert.deepEqual(mon.wrappers.observe(slot, null, live), { wrapperAlive: false, shellAlive: true }, '탭은 남아 있다');
  assert.deepEqual([st.wrapperPid, st.claudePid, st.shellPid], [null, null, 50], '이제 깨우는 키가 갈 수 있다');
});

test('셸이 바로 띄운 탭: 묻는 셸을 래퍼로 적는다 — 셸의 시작 시각을 이미 알면 다시 묻지 않아도 된다 · 못 찾은 채 오래되면 거둔다', async (t) => {
  let asked = 0;
  const { mon, setNow, getNow } = makeMonitor(t, { procQuery: async (pids) => (asked++, new Map(pids.map((p) => [p, { name: 'pwsh', start: '7', ppid: 1 }]))) });
  mon.wrappers.watchStart = async () => {};
  const p = await mon.plan({ slot: 'a', phase: 'start', wrapperPid: 50, shellPid: 50, step: true });
  assert.equal(p.action, 'run');
  const st = mon.state.slots.a;
  assert.deepEqual([st.wrapperPid, st.wrapperStart, st.shellPid, st.shellStart, asked], [50, '7', 50, '7', 1]);
  const live = new Map([[liveKey({ pid: 50, procStart: '7' }), { alive: true, verified: true, ppid: 1 }]]);
  assert.equal(mon.wrappers.observe(mon.slots[0], null, live).wrapperAlive, true, '띄우는 중');
  setNow(getNow() + 31_000);
  mon.wrappers.observe(mon.slots[0], null, live);
  setNow(getNow() + 11_000);
  assert.equal(mon.wrappers.observe(mon.slots[0], null, live).wrapperAlive, false);
  assert.equal(st.pendingLaunch, undefined);
});
