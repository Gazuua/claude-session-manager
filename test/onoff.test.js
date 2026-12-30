'use strict';
/* 세션 켜기 · 끄기 (engine/slot-actions.js · restarter.js · SPEC 12.4 · 사용자 요청 2026-11-24)
 *   끄기 = claude 만 끈다 · 탭은 그 자리에 평소 프롬프트로 (탭 순서 · 2026-11-26) · 목록에는 남는다 (꺼 둠 — 켜기 전까지 재부팅 · 배치로도 claude 는 안 뜬다 · 탭 자리는 연다)
 *   켜기 = 꺼진 세션을 띄운다 — 탭이 없으면 작업 창에 새 탭 · 탭이 있으면(셸 탭의 평소 프롬프트) 그 탭을 깨워서 · 이어서 진행 메시지는 없다
 * 탭 안에서 일어나는 일(셸 · 띄우는 프로그램 · claude)은 시험이 흉내 낸다. 끄기 · 입력 · 띄우기는 가짜 (test/kit.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readJson } = require('../src/lib/store.js');
const { liveKey } = require('../src/claude/registry.js');
const { sessionFile, uuid, writeJsonl, transcriptPath, L } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

const T0 = Date.parse('2026-11-24T11:00:00Z');
const start = (pid) => `1343890000000${String(pid).padStart(5, '0')}`;
const FABLE = { modelKey: 'fable', model: 'fable', effort: null, autocompact: { enabled: true, window: 'auto' } };
const shellCmd = (id) => `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo -NoExit -File C:\\x\\bin\\tab.ps1 -Slot ${id} -Config C:\\x\\config.json -Node C:\\n\\node.exe`;
const F24 = { key: 'f24' };

/** a = 셸 탭(300) 안에서 띄우는 프로그램(200)이 claude(100)를 돌리는 중 · b = 셸 탭(301)이 평소 프롬프트 (claude 꺼짐) · c = 탭 없음 · p = 보호 · 탭 없음 */
function world(t, { dryRun = false, launch = null } = {}) {
  const alive = new Set([100, 200, 300, 301]);
  const procs = new Map([
    [300, { start: start(300), name: 'pwsh', ppid: 1, cmdline: shellCmd('a') }],
    [301, { start: start(301), name: 'pwsh', ppid: 1, cmdline: shellCmd('b') }],
    [200, { start: start(200), name: 'node', ppid: 300, cmdline: 'node C:\\x\\bin\\tab.js --slot a --config c --shell' }],
    [100, { start: start(100), name: 'claude', ppid: 200 }],
  ]);
  const w = makeMonitor(t, {
    slots: [
      { id: 'a', title: 'a', dir: 'a' },
      { id: 'b', title: 'b', dir: 'b' },
      { id: 'c', title: 'c', dir: 'c' },
      { id: 'p', title: 'p', dir: 'p', protected: true },
    ],
    config: { dryRun, restartGapSec: 0, idleDebounceSec: 0 },
    now: T0,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p) && alive.has(p)).map((p) => [p, procs.get(p)])),
    procTable: async () => new Map([...procs].filter(([p]) => alive.has(p))),
    kill: async (pid) => {
      w.calls.kills.push(pid);
      alive.delete(pid);
    },
    ...(launch ? { launch: (c, list) => launch(w, c, list) } : {}),
  });
  const sid = { a: uuid(), b: uuid() };
  w.state.slots.a = { shellPid: 300, shellStart: start(300), wrapperPid: 200, wrapperStart: start(200), claudePid: 100, sessionId: sid.a, launchedSpec: FABLE };
  w.state.slots.b = { shellPid: 301, shellStart: start(301), sessionId: sid.b, launchedSpec: FABLE };
  const session = (pid, id, over = {}) => sessionFile(w.home, { pid, sessionId: sid[id] || uuid(), cwd: path.join(w.ws, id), status: 'idle', startedAt: T0 - 3600e3, procStart: start(pid), ...over });
  session(100, 'a');
  w.mon.liveness.check = async (es) => new Map(es.map((e) => [liveKey(e), { alive: alive.has(e.pid), verified: true, ppid: (procs.get(e.pid) || {}).ppid ?? 1 }]));
  w.mon.nudger.exists = (pid) => alive.has(pid);
  let nextPid = 400;
  const spawnProc = (name, ppid, extra = {}) => {
    const pid = nextPid++;
    procs.set(pid, { start: start(pid), name, ppid, ...extra });
    alive.add(pid);
    return pid;
  };
  /** 탭의 셸에서 claude 가 실행된 것처럼 (깨우는 키 · 새 탭이 처음 뜸): 띄우는 프로그램이 떠서 데몬에 묻는다 → run 이면 claude 를 띄우고 알린다 · stop 이면 탭이 닫힌다 */
  const press = async (id, shellPid, phase = 'manual') => {
    const wp = spawnProc('node', shellPid, { cmdline: `node C:\\x\\bin\\tab.js --slot ${id} --config c --shell` });
    const p = await w.mon.plan({ slot: id, phase, wrapperPid: wp, shellPid });
    if (p.action === 'run') {
      const cp = spawnProc('claude', wp);
      session(cp, id, { sessionId: p.sessionId });
      w.mon.report({ slot: id, event: 'claude-start', wrapperPid: wp, claudePid: cp, launchId: p.launchId });
      return { ...p, wp, cp };
    }
    if (p.action === 'stop') w.mon.report({ slot: id, event: 'wrapper-exit', wrapperPid: wp });
    alive.delete(wp);
    if (p.action === 'stop') alive.delete(shellPid);
    return p;
  };
  /** 새 탭이 열린 것처럼: 셸이 뜨고 그 안에서 claude 가 한 번 실행된다 (bin/tab.ps1) */
  const newTab = (id) => press(id, spawnProc('pwsh', 1, { cmdline: shellCmd(id) }), 'start');
  /** claude 가 돌던 탭: 꺼진 것을 알리고 → 묻는다 (종료 의도면 탭이 닫힌다) */
  const afterKill = async (id, wp, shellPid) => {
    w.mon.report({ slot: id, event: 'claude-exit', wrapperPid: wp, code: 1, ms: 60_000 });
    const p = await w.mon.plan({ slot: id, phase: 'exit', wrapperPid: wp, shellPid });
    if (p.action !== 'run') {
      w.mon.report({ slot: id, event: 'wrapper-exit', wrapperPid: wp });
      alive.delete(wp);
    }
    if (p.action === 'stop') alive.delete(shellPid);
    return p;
  };
  const view = (id) => w.mon.snap.slots.find((v) => v.id === id);
  const evs = () =>
    w.events
      .read({ limit: 60 })
      .reverse()
      .map((e) => [e.action, e.slot || null, e.text || '']);
  const saved = (id) => readJson(path.join(w.cfg.dataDir, 'slots.json'), { slots: [] }).slots.find((s) => s.id === id);
  const next = async (ms = 15e3) => {
    w.setNow(w.getNow() + ms);
    return w.mon.tick();
  };
  return { ...w, sid, alive, procs, session, spawnProc, press, newTab, afterKill, view, evs, saved, next, sent: w.calls.inputs };
}

test('끄기: 그 claude 만 끈다 · 탭은 그 자리에 평소 프롬프트로 남는다 (닫으면 다시 켤 때 창 맨 끝에 붙는다) · 다시 켜면 그 탭에서', async (t) => {
  const x = world(t);
  await x.mon.tick();
  assert.deepEqual(await x.mon.slotOff('zz'), { ok: false, status: 404, error: 'slot' });
  assert.deepEqual(await x.mon.slotOff('a'), { ok: true, stopped: true });
  assert.deepEqual(x.calls.kills, [100], '대상 확인을 거친 그 claude 하나');
  assert.deepEqual([x.saved('a').parked, x.mon.slots.map((s) => s.id), x.state.slots.a.stopIntent], [true, ['a', 'b', 'c', 'p'], undefined], '꺼 둠 · 목록에는 그대로 · 탭을 닫는 의도는 없다');
  assert.deepEqual(x.evs().at(-1), ['끄기', 'a', '']);
  // 띄우는 프로그램: claude 가 끝났다고 알리고 묻는다 → 의도가 없으니 끝나고 탭은 평소 프롬프트로 (금방 끝나도 「바로 끝남」이 아니다)
  x.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 1, ms: 2000 });
  assert.equal((await x.mon.plan({ slot: 'a', phase: 'exit', wrapperPid: 200, shellPid: 300 })).action, 'prompt');
  x.mon.report({ slot: 'a', event: 'wrapper-exit', wrapperPid: 200 });
  x.alive.delete(200);
  assert.deepEqual([x.sent, x.alive.has(300)], [[], true], '키도 넣지 않고 탭(셸)도 그대로');
  assert.ok(!x.evs().some((e) => e[0] === '바로 끝남'));
  await x.next();
  const v = x.view('a');
  assert.deepEqual([v.running, v.tab, v.status, v.parked, v.pending], [false, true, 'off', true, false]);
  // 다시 켜면 그 탭에서 — 새 탭 없이 같은 자리 · 같은 대화
  assert.deepEqual(x.mon.slotOn('a'), { ok: true });
  await x.next(1000);
  assert.deepEqual([x.calls.launches, x.sent], [[], [[300, F24]]]);
  const p = await x.press('a', 300);
  assert.deepEqual([p.action, p.sessionId], ['run', x.sid.a]);
  assert.equal(x.saved('a').parked, undefined);
});

test('끄기: 평소 프롬프트에 있는 탭은 꺼 둠만 (키도 안 넣고 닫지도 않는다) · 작업 중이어도 끈다 · 기존 탭은 못 끈다 · 대상 확인이 안 되면 그대로', async (t) => {
  const x = world(t);
  x.session(100, 'a', { status: 'busy' });
  const legacy = x.spawnProc('claude', 1);
  x.session(legacy, 'c'); // c = 탭 밖에서 손으로 띄운 claude (기존 탭)
  await x.mon.tick();
  assert.deepEqual(await x.mon.slotOff('b'), { ok: true, stopped: false });
  assert.deepEqual([x.sent, x.calls.kills, x.alive.has(301), x.saved('b').parked], [[], [], true, true]);
  assert.deepEqual(await x.mon.slotOff('c'), { ok: false, status: 409, error: 'legacy' });
  assert.equal(x.saved('c').parked, undefined);
  assert.equal(x.view('a').busy, true);
  assert.deepEqual(await x.mon.slotOff('a'), { ok: true, stopped: true }, '작업 중이어도 (확인 창이 알린다)');
  assert.deepEqual(x.calls.kills, [100]);

  const bad = world(t);
  bad.procs.set(100, { start: start(999), name: 'claude', ppid: 200 }); // pid 가 다른 프로세스로 재사용됨
  await bad.mon.tick();
  assert.deepEqual(await bad.mon.slotOff('a'), { ok: false, status: 409, error: '시작 시각 다름' });
  assert.deepEqual([bad.calls.kills, bad.state.slots.a.offIntent, bad.mon.slots[0].parked], [[], undefined, undefined], '끄지 않고 · 꺼 둠도 없다');
});

test('끄기: 예약해 둔 재시작 · 다시 뜨기 확인을 거둔다 (꺼 둔 세션을 다시 띄우지 않게) · dry-run 은 끄지 않고 꺼 둠만', async (t) => {
  const x = world(t);
  await x.mon.tick();
  x.mon.restarter.enqueue({ slot: 'a', reason: '설정 변경', when: 'idle' });
  x.mon.restarter.inflight.set('a', { jobId: 'j', prevPid: 1, at: T0, deadline: T0 + 1, retried: false, job: { slot: 'a', reason: '설정 변경' } });
  x.state.slots.a.preCompact = { phase: 'running', at: T0, deadline: T0 + 600e3 };
  await x.mon.slotOff('a');
  assert.deepEqual([x.mon.restarter.pendingOf('a'), x.mon.restarter.inflight.has('a'), x.state.slots.a.preCompact, x.state.slots.a.restartIntent], [null, false, undefined, undefined]);
  await x.afterKill('a', 200, 300);
  await x.next(300e3);
  await x.next();
  assert.deepEqual([x.calls.launches, x.sent, x.view('a').status], [[], [], 'off'], '「다시 시도」로 또 띄우지 않는다');

  const dry = world(t, { dryRun: true });
  await dry.mon.tick();
  assert.deepEqual(await dry.mon.slotOff('a'), { ok: true, stopped: false });
  assert.deepEqual([dry.calls.kills, dry.state.slots.a.stopIntent, dry.saved('a').parked], [[], undefined, true]);
  assert.deepEqual(dry.evs().at(-1), ['끄기', 'a', 'dry-run']);
});

test('끄기 (래퍼 탭 · PowerShell 7 이 없는 PC): 꺼 둔 뒤 모델 전환 · 설정 변경이 와도 띄우지 않는다 — 켜면 그 탭에서 그때의 목표로 (코드 리뷰 2026-12-02)', async (t) => {
  // 래퍼 탭은 claude 를 끈 뒤에도 래퍼가 「세션 종료됨」에서 3초마다 묻는다 — 전에는 적용 대기가 되어 재시작 의도를 받아 띄웠다 (이어서 진행까지)
  const alive = new Set([100, 200]);
  const procs = new Map([
    [200, { start: start(200), name: 'node', ppid: 1, cmdline: 'node C:\\x\\bin\\tab.js --slot a --config c' }],
    [100, { start: start(100), name: 'claude', ppid: 200 }],
  ]);
  const w = makeMonitor(t, {
    slots: [{ id: 'a', title: 'a', dir: 'a' }],
    config: { dryRun: false, restartGapSec: 0, idleDebounceSec: 0 },
    now: T0,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p) && alive.has(p)).map((p) => [p, procs.get(p)])),
    procTable: async () => new Map([...procs].filter(([p]) => alive.has(p))),
    kill: async (pid) => {
      w.calls.kills.push(pid);
      alive.delete(pid);
    },
  });
  const sid = uuid();
  w.state.slots.a = { wrapperPid: 200, wrapperStart: start(200), claudePid: 100, sessionId: sid, launchedSpec: FABLE };
  sessionFile(w.home, { pid: 100, sessionId: sid, cwd: path.join(w.ws, 'a'), status: 'idle', startedAt: T0 - 3600e3, procStart: start(100) });
  w.mon.liveness.check = async (es) => new Map(es.map((e) => [liveKey(e), { alive: alive.has(e.pid), verified: true, ppid: (procs.get(e.pid) || {}).ppid ?? 1 }]));
  await w.mon.tick();
  assert.deepEqual(await w.mon.slotOff('a'), { ok: true, stopped: true });
  w.mon.report({ slot: 'a', event: 'claude-exit', wrapperPid: 200, code: 1, ms: 60_000 });
  assert.equal((await w.mon.plan({ slot: 'a', phase: 'exit', wrapperPid: 200 })).action, 'prompt');
  await w.mon.mode.manual('opus');
  w.mon.updateSlotSettings('a', { effort: 'high' });
  for (let i = 0; i < 3; i++) {
    w.setNow(w.getNow() + 15e3);
    await w.mon.tick();
  }
  const v = w.mon.viewById('a');
  assert.deepEqual([v.tab, v.parked, v.pending, v.queued, w.state.slots.a.restartIntent], [true, true, false, false, undefined]);
  assert.equal((await w.mon.plan({ slot: 'a', phase: 'poll', wrapperPid: 200 })).action, 'prompt', '래퍼는 「세션 종료됨」에서 그대로 기다린다');
  assert.deepEqual([w.mon.slots[0].parked, w.calls.kills], [true, [100]]);
  // 켜면 그 탭에서 — 지금 목표(Opus · high)로 · 메시지 없이
  assert.deepEqual(w.mon.slotOn('a'), { ok: true });
  await w.mon.tick();
  const p = await w.mon.plan({ slot: 'a', phase: 'poll', wrapperPid: 200 });
  assert.deepEqual([p.action, p.spec.modelKey, p.spec.effort, p.firstInput], ['run', 'opus', 'high', null]);
});

test('켜기: 탭이 없는 세션 → 다음 점검에서 작업 창에 새 탭 · 꺼 둠을 푼다 · 켜는 중에는 또 받지 않는다 · 메시지 없음', async (t) => {
  const x = world(t);
  x.mon.slots = x.mon.slots.map((s) => (s.id === 'c' ? { ...s, parked: true } : s));
  x.state.slots.c = { stopIntent: { requestedAt: T0 - 3600e3 }, launchReason: 'boot' }; // 탭이 사라지며 남은 것들
  x.state.resumePromptOnBoot = true;
  await x.mon.tick();
  assert.deepEqual([x.view('c').parked, x.view('c').starting, x.mon.snap.missing], [true, false, 2], '탭이 없는 c(꺼 둠 — 탭 자리) · p');
  assert.deepEqual(x.mon.slotOn('zz'), { ok: false, status: 404, error: 'slot' });
  assert.deepEqual(x.mon.slotOn('a'), { ok: false, status: 409, error: 'running' });
  assert.deepEqual(x.mon.slotOn('c'), { ok: true });
  assert.deepEqual(x.mon.slotOn('c'), { ok: true, already: true }, '방금 누른 것이 띄우는 중');
  assert.deepEqual([x.saved('c').parked, x.calls.launches], [undefined, []], '꺼 둠은 바로 풀고 · 띄우기는 다음 점검에서');
  await x.next(1000);
  assert.deepEqual(x.calls.launches, [['c']], '새 탭 하나');
  assert.deepEqual([x.state.slots.c.stopIntent, x.state.slots.c.launchReason, x.view('c').starting], [undefined, 'start', true], '남은 종료 의도 · 옛 이유는 지운다 (새 탭이 바로 닫히거나 이어서 진행이 가지 않게)');
  await x.next(1000);
  assert.deepEqual(x.calls.launches.length, 1, '아직 안 떴어도 또 띄우지 않는다');
  const p = await x.newTab('c');
  assert.deepEqual([p.action, p.firstInput, p.reason], ['run', null, null]);
  await x.next();
  const v = x.view('c');
  assert.deepEqual([v.running, v.wrapper, v.starting, v.parked, v.status], [true, true, false, false, 'idle']);
  assert.deepEqual(x.mon.slotOn('c'), { ok: false, status: 409, error: 'running' });
  assert.deepEqual(
    x.evs().filter((e) => e[1] === 'c'),
    [
      ['켜기', 'c', ''],
      ['띄움', 'c', 'Fable'],
    ],
  );
});

test('켜기: 평소 프롬프트의 셸 탭 → 그 탭을 깨워 같은 대화로 띄운다 (새 탭 없음 · 이어서 진행 메시지 없음 · 로그는 띄움)', async (t) => {
  const x = world(t);
  const cwd = path.join(x.ws, 'b');
  writeJsonl(transcriptPath(x.home, cwd, x.sid.b), [L.user(T0 - 3600e3, cwd, x.sid.b)]);
  x.state.resumeOnRestart = 'all';
  await x.mon.tick();
  assert.deepEqual([x.view('b').conv, x.view('c').conv, x.view('a').conv], [true, false, false], '지난 대화가 있는 꺼진 세션만 (새 대화로 켜기를 보일지)');
  assert.deepEqual(x.mon.slotOn('b'), { ok: true });
  await x.next(1000);
  assert.deepEqual([x.calls.launches, x.calls.kills, x.sent], [[], [], [[301, F24]]]);
  const p = await x.press('b', 301);
  assert.deepEqual([p.action, p.sessionId, p.firstInput], ['run', x.sid.b, null]);
  assert.deepEqual(p.args.slice(0, 2), ['--resume', x.sid.b]);
  assert.deepEqual(p.args.slice(-3), ['fable', '--settings', '{"enableWorkflows":true}'], '끝에 첫 메시지가 붙지 않는다');
  await x.next();
  assert.deepEqual([x.view('b').running, x.view('b').wrapper, x.view('b').starting], [true, true, false]);
  assert.ok(x.evs().some((e) => e[0] === '띄움' && e[1] === 'b') && !x.evs().some((e) => e[0] === '재시작' && e[1] === 'b'));
  await x.next(300e3);
  assert.ok(!x.evs().some((e) => e[0] === '다시 시도'), '떴으면 다시 시도하지 않는다');
});

test('새 대화로 켜기: 새 ID 로 띄운다 (--session-id) — 지난 대화를 잇지 않는다 · 기록은 그대로', async (t) => {
  const x = world(t);
  const cwd = path.join(x.ws, 'b');
  const file = transcriptPath(x.home, cwd, x.sid.b);
  writeJsonl(file, [L.user(T0 - 3600e3, cwd, x.sid.b)]);
  await x.mon.tick();
  assert.deepEqual(x.mon.slotOn('b', { newConversation: true }), { ok: true });
  const sid = x.state.slots.b.sessionId;
  assert.ok(sid && sid !== x.sid.b);
  await x.next(1000);
  const p = await x.press('b', 301);
  assert.deepEqual([p.sessionId, p.firstInput], [sid, null]);
  assert.ok(p.args.includes('--session-id') && !p.args.includes('--resume') && !p.args.includes(x.sid.b));
  assert.ok(require('node:fs').existsSync(file), '지난 대화 기록은 지우지 않는다');
  assert.deepEqual(x.evs().find((e) => e[0] === '켜기'), ['켜기', 'b', '새 대화']);
});

test('끄고 바로 켜기: 탭이 그대로라 그 탭에서 바로 다시 뜬다 · claude 가 끝나기 전에 켜도 띄우는 프로그램이 받아 다시 띄운다', async (t) => {
  const x = world(t);
  await x.mon.tick();
  await x.mon.slotOff('a');
  await x.afterKill('a', 200, 300); // 탭은 평소 프롬프트
  await x.next(1000);
  assert.deepEqual(x.mon.slotOn('a'), { ok: true });
  await x.next(1000);
  assert.deepEqual([x.calls.launches, x.sent], [[], [[300, F24]]], '새 탭이 아니라 그 탭에서');
  const p = await x.press('a', 300);
  assert.deepEqual([p.action, p.sessionId], ['run', x.sid.a], '같은 대화로');

  // 끈 claude 가 아직 끝났다고 알리기 전에 켜기 → 끝나면 띄우는 프로그램이 다시 띄우라는 의도를 받는다 (키는 넣지 않는다)
  const y = world(t);
  await y.mon.tick();
  await y.mon.slotOff('a');
  await y.next(1000);
  assert.deepEqual(y.mon.slotOn('a'), { ok: true });
  await y.next(1000);
  assert.deepEqual([(await y.afterKill('a', 200, 300)).action, y.sent, y.calls.launches], ['run', [], []]);
});

test('켜기 (dry-run): 띄우지 않고 할 일만 남긴다', async (t) => {
  const x = world(t, { dryRun: true });
  await x.mon.tick();
  assert.deepEqual(x.mon.slotOn('c'), { ok: true });
  assert.deepEqual(x.mon.slotOn('b'), { ok: true });
  await x.next(1000);
  await x.next(1000);
  assert.deepEqual([x.calls.launches.length, x.sent, x.state.slots.b.restartIntent, (x.state.slots.c || {}).launchReason], [1, [], undefined, undefined], '가짜 띄우기는 불렸지만(실제 launcher 는 dry-run 에서 실행하지 않는다) 의도 · 키는 없다');
  assert.deepEqual(
    x.evs().filter((e) => e[0].includes('dry-run')),
    [
      ['켜기 (dry-run)', 'c', '새 탭'],
      ['켜기 (dry-run)', 'b', ''],
    ],
  );
});

test('전체 끄기: 떠 있는 것 · 꺼 둔 것은 아닌 것 모두 — 보호 슬롯은 빼고 · 탭은 그대로 · 로그 한 줄 · 안 된 것은 경고', async (t) => {
  const x = world(t);
  await x.mon.tick();
  assert.deepEqual(await x.mon.slotsOff(), { ok: true, done: ['a', 'b', 'c'], failed: [] });
  assert.deepEqual([x.calls.kills, x.sent], [[100], []], '떠 있는 claude 만 끈다 · 키도 안 넣는다');
  assert.deepEqual(['a', 'b', 'c', 'p'].map((id) => x.saved(id).parked), [true, true, true, undefined], '보호 슬롯은 그대로');
  assert.deepEqual(
    x.evs().filter((e) => /끄기/.test(e[0])),
    [['전체 끄기', null, 'a b c']],
    '슬롯마다 한 줄씩 남기지 않는다',
  );
  await x.afterKill('a', 200, 300);
  await x.next();
  assert.deepEqual(
    x.mon.snap.slots.map((v) => [v.id, v.tab, v.parked]),
    [
      ['a', true, true],
      ['b', true, true],
      ['c', false, true],
      ['p', false, false],
    ],
    '탭이 있던 것은 그 자리에 그대로',
  );
  assert.deepEqual(await x.mon.slotsOff(), { ok: true, done: [], failed: [] }, '더 끌 것이 없다');
  assert.equal(x.evs().filter((e) => e[0] === '전체 끄기').length, 1);

  // 대상 확인이 안 되는 세션은 그대로 두고 나머지만
  const bad = world(t);
  bad.procs.set(100, { start: start(999), name: 'claude', ppid: 200 });
  await bad.mon.tick();
  assert.deepEqual(await bad.mon.slotsOff(), { ok: true, done: ['b', 'c'], failed: [{ id: 'a', error: '시작 시각 다름' }] });
  assert.deepEqual([bad.calls.kills, bad.saved('a').parked], [[], undefined]);
  assert.deepEqual(bad.evs().at(-1), ['끄기 안 됨', 'a', '시작 시각 다름']);
});

test('전체 켜기: 꺼진 세션 모두 (꺼 둔 것도) — 탭이 없는 것들은 한 번에 슬롯 순서대로 · 탭이 있는 것은 그 탭에서 · 로그 한 줄', async (t) => {
  const x = world(t);
  x.mon.slots = x.mon.slots.map((s) => (s.id === 'c' ? { ...s, parked: true } : s));
  await x.mon.tick();
  assert.deepEqual(x.mon.slotsOn(), { ok: true, done: ['b', 'c', 'p'], failed: [] }, '떠 있는 a 는 빼고');
  assert.equal(x.saved('c').parked, undefined, '꺼 둠을 푼다');
  assert.deepEqual(x.mon.slotsOn(), { ok: true, done: [], failed: [] }, '켜는 중인 것은 또 받지 않는다');
  await x.next(1000);
  assert.deepEqual(x.calls.launches, [['c', 'p']], '새 탭은 한 번에 (창 하나 · 슬롯 순서)');
  assert.deepEqual([x.sent, x.calls.kills], [[[301, F24]], []], '프롬프트에 있는 탭은 깨운다');
  assert.equal((await x.press('b', 301)).action, 'run');
  await x.newTab('c');
  await x.newTab('p');
  await x.next();
  assert.deepEqual(x.mon.snap.slots.map((v) => [v.id, v.running, v.wrapper]), [
    ['a', true, true],
    ['b', true, true],
    ['c', true, true],
    ['p', true, true],
  ]);
  assert.deepEqual(
    x.evs().filter((e) => /켜기/.test(e[0])),
    [['전체 켜기', null, 'b c p']],
  );
  assert.equal(x.calls.launches.length, 1);
});

test('켜기를 잇달아 눌러도 한 점검에서 한 번에 띄운다 — 누른 순서가 아니라 슬롯 순서', async (t) => {
  const x = world(t);
  await x.mon.tick();
  x.mon.slotOn('p');
  x.mon.slotOn('c');
  await x.next(1000);
  assert.deepEqual(x.calls.launches, [['c', 'p']]);
});

test('보호 슬롯: 하나씩은 끌 수 있다 (켜기로 되돌린다) · 전체 끄기에서는 빠진다 · 빼기는 그대로 안 된다', async (t) => {
  const x = world(t);
  x.mon.slots = x.mon.slots.map((s) => (s.id === 'a' ? { ...s, protected: true } : s)); // 떠 있는 a 도 보호 슬롯으로
  await x.mon.tick();
  assert.deepEqual(await x.mon.slotsOff(), { ok: true, done: ['b', 'c'], failed: [] }, '전체 끄기는 보호 슬롯(a · p)을 건드리지 않는다');
  assert.deepEqual(x.calls.kills, []);
  assert.deepEqual(await x.mon.removeSlot('a', { stopSession: true }), { ok: false, status: 403, error: 'protected' });
  assert.deepEqual(await x.mon.slotOff('a'), { ok: true, stopped: true }, '하나씩은 끈다');
  assert.deepEqual([x.calls.kills, x.saved('a').parked, x.saved('a').protected], [[100], true, true]);
  assert.deepEqual(await x.mon.slotOff('p'), { ok: true, stopped: false }, '꺼져 있던 보호 슬롯은 꺼 둠으로');
  assert.equal(x.saved('p').parked, true);
  await x.afterKill('a', 200, 300);
  await x.next();
  assert.deepEqual(x.mon.slotOn('a'), { ok: true });
  assert.equal(x.saved('a').parked, undefined);
});

/* ───── 코드 리뷰 (cf23b18..HEAD · 2026-11-26) 재현 ───── */

test('① 탭을 띄우는 동안 다른 세션의 켜기를 눌러도 사라지지 않는다 (재시작 대기열이 켜기를 집지 않는다)', async (t) => {
  let release;
  const x = world(t, {
    launch: async (w, c, list) => {
      w.calls.launches.push(list.map((s) => s.id));
      if (w.calls.launches.length === 1) await new Promise((r) => (release = r)); // 첫 wt 가 오래 걸린다
      return { dryRun: false };
    },
  });
  await x.mon.tick();
  x.mon.slotOn('c');
  x.setNow(x.getNow() + 1000);
  const ticking = x.mon.tick(); // c 의 탭을 띄우는 중 (wt 를 기다림)
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(x.mon.slotOn('p'), { ok: true }, '띄우는 중에 다른 세션 켜기');
  release();
  await ticking;
  assert.ok(!x.evs().some((e) => e[0] === '재시작 보류'), '「재시작 보류 · 탭 없음」으로 사라지지 않는다');
  await x.next(1000);
  assert.deepEqual(x.calls.launches, [['c'], ['p']]);
});

test('② 켜기를 누른 뒤 점검 전에 설정을 저장해도 켜기가 남는다 (재시작을 거둘 때 켜기는 남김)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  assert.deepEqual(x.mon.slotsOn(), { ok: true, done: ['b', 'c', 'p'], failed: [] });
  assert.deepEqual((await x.mon.updateAllSettings({ effort: 'max' })).changed, ['a', 'b', 'c', 'p']);
  await x.next(1000);
  assert.deepEqual([x.calls.launches, x.sent], [[['c', 'p']], [[301, F24]]], '모두 그대로 뜬다');
  // 끄기 · 빼기는 켜기까지 거둔다
  x.mon.restarter.start('c');
  x.mon.restarter.drop('c');
  assert.equal(x.mon.restarter.pendingOf('c'), null);
});

test('③ 탭을 띄웠는데 아직 닿기 전에 끄면, 그 탭은 와서 claude 없이 기다린다 (꺼 둔 세션이 돌지 않는다) · 그 사이에 다시 켜면 그 탭을 쓴다 (탭이 둘이 되지 않게)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  x.mon.slotOn('c');
  await x.next(1000);
  assert.deepEqual([x.calls.launches, x.view('c').starting], [[['c']], true]);
  assert.deepEqual(await x.mon.slotsOff(), { ok: true, done: ['a', 'b', 'c'], failed: [] }, '전체 끄기가 띄우는 중인 c 도 끈다');
  assert.deepEqual([x.state.slots.c.stopIntent, x.saved('c').parked], [undefined, true]);
  assert.equal((await x.newTab('c')).action, 'prompt', '와서 기다린다 — claude 는 안 뜬다');
  await x.next();
  assert.deepEqual([x.view('c').running, x.view('c').tab, x.view('c').starting, x.view('c').parked], [false, true, false, true], '탭 자리는 그대로 · 켜는 중이 아니다');
  assert.deepEqual(x.mon.slotOn('c'), { ok: true });
  await x.next(1000);
  assert.deepEqual([x.calls.launches, x.sent], [[['c']], [[x.state.slots.c.shellPid, F24]]], '켜면 그 탭에서');

  // 끄고 탭이 닿기 전에 다시 켬 → 꺼 둠만 푼다 · 오는 탭이 그대로 뜬다
  const y = world(t);
  await y.mon.tick();
  y.mon.slotOn('c');
  await y.next(1000);
  await y.mon.slotOff('c');
  assert.deepEqual(y.mon.slotOn('c'), { ok: true });
  await y.next(1000);
  assert.deepEqual(y.calls.launches, [['c']], '탭을 하나 더 띄우지 않는다');
  assert.equal((await y.newTab('c')).action, 'run');

  // 꺼 둔 탭이 막 닿은 직후 (다음 점검 전) 켜기 → 그 탭을 깨운다 (닿았으니 「오는 중」이 아니다)
  const z = world(t);
  await z.mon.tick();
  z.mon.slotOn('c');
  await z.next(1000);
  await z.mon.slotOff('c');
  assert.equal((await z.newTab('c')).action, 'prompt');
  assert.deepEqual(z.mon.slotOn('c'), { ok: true });
  await z.next(1000);
  assert.deepEqual([z.calls.launches, z.sent], [[['c']], [[z.state.slots.c.shellPid, F24]]]);
});

test('④ 다른 길(재부팅 · 배치 · 빠진 세션 띄우기)로 띄운 탭이 닿기 전에는 켜기 · 빠진 세션 띄우기가 또 띄우지 않는다', async (t) => {
  const x = world(t);
  await x.mon.tick();
  assert.deepEqual(await x.mon.launchMissing('boot'), { launched: ['c', 'p'] });
  await x.next(1000);
  assert.deepEqual([x.view('c').starting, x.view('c').tab], [true, false], '아직 닿지 않음 — 켜는 중으로 보인다');
  assert.deepEqual(x.mon.slotOn('c'), { ok: true, already: true });
  assert.deepEqual(x.mon.slotsOn().done, ['b'], '전체 켜기도 c · p 는 건너뛴다');
  assert.deepEqual(await x.mon.launchMissing('missing'), { launched: [] }, '배치를 또 돌려도');
  await x.next(1000);
  assert.deepEqual(x.calls.launches, [['c', 'p']], '탭은 한 번만');
  await x.newTab('c');
  await x.newTab('p');
  await x.next();
  assert.deepEqual([x.view('c').starting, x.view('c').running, x.mon.launchedAt.size], [false, true, 0], '닿아서 뜨면 기록을 지운다');
});

test('④ 점검이 도는 사이에 탭이 닿아 뜨는 중이면 켜기가 탭을 또 열지 않는다 (그 점검의 목록에는 아직 탭이 없다 · FINDINGS 10.87)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  await x.mon.launchMissing('boot');
  await x.next(1000);
  const stale = x.mon.snap; // 탭이 닿기 전에 만든 목록
  assert.equal((await x.newTab('c')).action, 'run');
  assert.deepEqual(x.mon.slotOn('c'), { ok: true, already: true }, '닿아서 뜨는 중이다');
  x.mon.restarter.start('c'); // 그 전에 눌러 대기열에 있던 켜기
  await x.mon.restarter.tick(stale);
  assert.deepEqual(x.calls.launches, [['c', 'p']], '탭은 한 번만');
  await x.next();
  assert.deepEqual([x.view('c').running, x.view('c').starting, x.mon.launchedAt.has('c')], [true, false, false], '점검에 보이면 켜는 중이 아니다');
});

test('④ 탭은 보이는데 claude 가 아직 세션 목록에 없을 때도 켜는 중이다 — 켜기가 뜨는 탭에 의도를 남기지 않는다 (남으면 2분 동안 재시작이 막히고 · 끝낸 claude 가 저절로 다시 뜬다 · FINDINGS 10.87)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  await x.mon.launchMissing('boot');
  await x.next(1000);
  await x.newTab('c');
  const st = x.state.slots.c;
  const tab = { ...x.mon.snap, slots: x.mon.snap.slots.map((v) => (v.id === 'c' ? { ...v, tab: true, wrapper: true, running: false } : v)) }; // 탭만 보이는 점검
  for (const phase of ['띄우라고 답함', '뜸 · 목록에 아직 없음']) {
    if (phase !== '띄우라고 답함') {
      delete st.pendingLaunch;
      Object.assign(st, { claudePid: st.claudePid || 4242, claudeStartedAt: x.mon.now() });
    }
    assert.equal(x.mon.restarter.launchingOf('c'), true, phase);
    x.mon.restarter.start('c');
    await x.mon.restarter.tick(tab);
    assert.deepEqual([st.restartIntent, x.mon.restarter.inflight.size, x.calls.launches.length], [undefined, 0, 1], phase);
  }
  st.wrapperPid = null; // 그 탭이 닫혔다 → 켜기가 새로 띄울 수 있다
  assert.equal(x.mon.restarter.launchingOf('c'), false);
});

test('⑧ 새 대화로 켜기는 이미 켜는 중이면 받지 않는다 (옛 대화로 뜨는데 성공이라고 하지 않게)', async (t) => {
  const x = world(t);
  await x.mon.tick();
  x.mon.slotOn('c');
  assert.deepEqual(x.mon.slotOn('c', { newConversation: true }), { ok: false, status: 409, error: 'starting' });
  assert.deepEqual(x.mon.slotOn('c'), { ok: true, already: true });
});

test('⑪ dry-run 켜기는 의도를 지우지도 저장하지도 않는다', async (t) => {
  const x = world(t, { dryRun: true });
  await x.mon.tick();
  x.state.slots.c = { restartIntent: { reason: '시험', requestedAt: T0 } };
  x.mon.slotOn('c');
  const saves = x.calls.saves;
  await x.next(1000);
  assert.deepEqual(x.state.slots.c.restartIntent, { reason: '시험', requestedAt: T0 });
  assert.ok(x.evs().some((e) => e[0] === '켜기 (dry-run)' && e[1] === 'c'));
  assert.equal(x.mon.launchedAt.has('c'), false, '실제로 띄우지 않았으니 띄우는 중이 아니다');
  assert.ok(x.calls.saves >= saves);
});

test('꺼 둔 세션도 재부팅 · 배치 때 탭 자리는 연다 — 탭은 claude 없이 기다린다 · 그 탭에서 사람이 claude 를 치면 켠 것 (2026-11-26 탭 순서)', async (t) => {
  const x = world(t);
  x.mon.slots = x.mon.slots.map((s) => (s.id === 'c' ? { ...s, parked: true } : s));
  x.state.resumePromptOnBoot = true;
  await x.mon.tick();
  assert.deepEqual(await x.mon.launchMissing('boot'), { launched: ['c', 'p'] }, '슬롯 순서대로 — 꺼 둔 c 도 탭은 연다');
  await x.next(1000);
  assert.deepEqual([x.view('c').starting, x.view('p').starting], [false, true], '꺼 둔 c 는 켜는 중이 아니다');
  const pc = await x.newTab('c');
  assert.equal(pc.action, 'prompt', '꺼 둔 세션은 claude 를 띄우지 않는다 (재부팅 후 이어서 진행도 없다)');
  assert.equal(x.state.slots.c.launchReason, undefined, '옛 이유는 쓰고 지운다');
  // 그 탭에서 사람이 claude 를 친다 → 켠 것으로 본다
  const pm = await x.press('c', x.state.slots.c.shellPid);
  assert.deepEqual([pm.action, x.saved('c').parked], ['run', undefined]);
  assert.deepEqual(x.evs().find((e) => e[0] === '켜기' && e[1] === 'c'), ['켜기', 'c', '탭에서']);
});

test('전체 재시작: 떠 있는 관리 세션 모두 (보호 슬롯도) · 쉬는 세션은 바로 · 작업 중인 세션은 쉴 때(기본) 또는 지금 · 꺼진 세션은 빼고 · 로그 한 줄', async (t) => {
  const x = world(t);
  await x.mon.tick();
  const b = await x.press('b', 301); // b 도 띄운다 (작업 중)
  x.session(b.cp, 'b', { sessionId: b.sessionId, status: 'busy' });
  const p = await x.newTab('p'); // 보호 슬롯도 떠 있다
  await x.mon.tick();
  assert.deepEqual(['a', 'b', 'c', 'p'].map((id) => [x.view(id).running, x.view(id).busy]), [[true, false], [true, true], [false, false], [true, false]], '시험 준비');

  // 쉴 때 (기본): 쉬는 a · p 는 바로 · 작업 중인 b 는 기다린다 · 꺼진 c 는 대상이 아니다
  assert.deepEqual(await x.mon.restartAll(), { ok: true, queued: ['a', 'b', 'p'], waiting: ['b'] });
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100, p.cp], '한 점검에서 한꺼번에');
  assert.deepEqual(x.evs().filter((e) => /재시작/.test(e[0])), [['전체 재시작', null, 'a b p · 쉴 때 1']]);
  assert.equal(x.state.slots.a.restartIntent.reason, '수동 재시작');
  // b 가 쉬게 되면 그때
  x.session(b.cp, 'b', { sessionId: b.sessionId, status: 'idle' });
  await x.next();
  assert.deepEqual(x.calls.kills, [100, p.cp, b.cp]);

  // 지금: 작업 중이어도 바로
  const y = world(t);
  await y.mon.tick();
  const yb = await y.press('b', 301);
  y.session(yb.cp, 'b', { sessionId: yb.sessionId, status: 'busy' });
  await y.mon.tick();
  assert.deepEqual(await y.mon.restartAll({ when: 'now' }), { ok: true, queued: ['a', 'b'], waiting: [] });
  await y.mon.tick();
  assert.deepEqual(y.calls.kills, [100, yb.cp]);

  // 대상이 없으면 · 없는 묶음이면
  const z = world(t);
  z.alive.delete(100);
  await z.mon.tick();
  assert.deepEqual(await z.mon.restartAll(), { ok: false, status: 409, error: 'none' });
  assert.deepEqual(await z.mon.restartAll({ group: 'nope' }), { ok: false, status: 404, error: 'group' });
  assert.deepEqual(z.calls.kills, []);
});

test('전체 압축 (SPEC 8.1 · 2026-11-30): 떠 있는 관리 세션 모두에 「지금 압축」 — 쉬는 세션은 바로 · 작업 중은 쉴 때(기본) 또는 지금 · 이미 압축 중 · 한도로 멈춘 세션은 빼고 · 로그 한 줄', async (t) => {
  const x = world(t);
  await x.mon.tick();
  const b = await x.press('b', 301); // b 도 띄운다 (작업 중)
  x.session(b.cp, 'b', { sessionId: b.sessionId, status: 'busy' });
  const p = await x.newTab('p');
  await x.mon.tick();

  assert.deepEqual(await x.mon.restartAll({ compact: true }), { ok: true, queued: ['a', 'b', 'p'], waiting: ['b'] });
  await x.mon.tick();
  assert.deepEqual(x.calls.kills, [100, p.cp], '쉬는 세션은 한 점검에서 한꺼번에');
  assert.deepEqual(x.evs().filter((e) => /압축/.test(e[0])), [['전체 압축', null, 'a b p · 쉴 때 1']]);
  assert.deepEqual([x.state.slots.a.restartIntent.reason, x.state.slots.a.restartIntent.firstInput], ['압축', 'compact'], '세션 하나의 지금 압축과 같은 일');
  x.session(b.cp, 'b', { sessionId: b.sessionId, status: 'idle' });
  await x.next();
  assert.deepEqual(x.calls.kills, [100, p.cp, b.cp], 'b 는 쉬게 된 뒤에');

  // 지금: 작업 중이어도 바로
  const y = world(t);
  await y.mon.tick();
  const yb = await y.press('b', 301);
  y.session(yb.cp, 'b', { sessionId: yb.sessionId, status: 'busy' });
  await y.mon.tick();
  assert.deepEqual(await y.mon.restartAll({ compact: true, when: 'now' }), { ok: true, queued: ['a', 'b'], waiting: [] });
  await y.mon.tick();
  assert.deepEqual(y.calls.kills, [100, yb.cp]);

  // 이미 압축 중인 세션은 뺀다 (압축을 끊고 다시 하지 않는다) — 재시작은 그대로 대상이다
  const z = world(t);
  await z.mon.tick();
  z.state.slots.a.compactWatch = { deadline: T0 + 300_000 };
  await z.mon.tick();
  assert.equal(z.view('a').compacting, true, '시험 준비');
  assert.deepEqual(await z.mon.restartAll({ compact: true }), { ok: false, status: 409, error: 'none' });
  assert.deepEqual((await z.mon.restartAll()).queued, ['a']);
});
