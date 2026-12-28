'use strict';
/* 백그라운드로 넘어간 대화 (Claude Code 의 /bg · 빈 입력창의 ← · SPEC 10.5 · FINDINGS 10.70 · 사용자 신고 2026-12-04)
 *   「백그라운드 세션을 실수로 띄웠더니 전원 버튼도 사라지고 제어가 불가능 · 켤 때 --continue 가 아니라 새 세션으로 시작」
 *   - 그 폴더의 bg 세션을 슬롯의 세션으로 잘못 잡지 않는다 (미리 띄워 둔 빈 세션 · 따로 시킨 작업) · 이 슬롯의 대화가 넘어간 것만 그 슬롯의 세션이다
 *   - 넘어간 대화도 끄고 · 다시 띄울 수 있다 (작업을 멈추고 claude stop · 탭에서 잇는다) · 그 탭에는 글을 넣지 않는다
 *   - 이어 갈 대화는 넘어간 쪽 (거기서 일이 더 진행됐을 때)
 * 탭 안의 일(셸 · 띄우는 프로그램 · claude)과 Claude Code 의 백그라운드 세션은 시험이 흉내 낸다. 끄기 · 멈추기 · 입력 · 띄우기는 가짜 (test/kit.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sessionFile, uuid, writeJsonl, appendJsonl, transcriptPath, fakeHome, L } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');
const { readSessionFiles, liveKey, matchSlots } = require('../src/claude/registry.js');
const { continuedIn, chainOf, resolveSession } = require('../src/claude/projects.js');
const { sessionFor } = require('../src/claude/launchplan.js');
const { verifyBg, verifyEnd } = require('../src/win/kill.js');
const { stopJob } = require('../src/claude/jobs.js');

const T0 = Date.parse('2026-12-05T04:00:00Z');
const start = (pid) => `1344090000000${String(pid).padStart(5, '0')}`;
const SPEC = { modelKey: 'fable', model: 'fable', effort: null, autocompact: { enabled: true, window: 'auto' }, live: 1 };
const shellCmd = (id) => `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo -NoExit -File C:\\x\\bin\\tab.ps1 -Slot ${id} -Config C:\\x\\config.json -Node C:\\n\\node.exe`;
const JOB = 'abcd1234';
const moved = (to) => ({ type: 'continued-in', continuedInSessionId: to });

/** 기록: 주고받은 말 + (넘어갔으면) 표지와 그 뒤의 짧은 줄들 */
function talk(home, cwd, sid, { to = null, after = [] } = {}) {
  const f = transcriptPath(home, cwd, sid);
  writeJsonl(f, [L.user(T0 - 60e3, cwd, sid), L.assistant(T0 - 50e3, 'claude-fable-5-2'), ...(to ? [moved(to), { type: 'cost-state', totalCostUSD: 1 }, L.lastPrompt()] : []), ...after]);
  return f;
}

/** a = 셸 탭(300)의 띄우는 프로그램(200) 아래 claude(100) · b = 셸 탭(301)이 평소 프롬프트 · c = 탭 없음 */
function world(t, { live = false } = {}) {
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
    ],
    config: { dryRun: false, restartGapSec: 0, idleDebounceSec: 0, liveInput: live },
    now: T0,
    procQuery: async (pids) => new Map(pids.filter((p) => procs.has(p) && alive.has(p)).map((p) => [p, procs.get(p)])),
    procTable: async () => new Map([...procs].filter(([p]) => alive.has(p))),
    kill: async (pid) => {
      w.calls.kills.push(pid);
      alive.delete(pid);
    },
    bgStop: async (job) => {
      w.calls.stops.push(job);
      for (const [pid, p] of procs) if (p.job === job) alive.delete(pid);
    },
  });
  const sid = { a: uuid(), b: uuid(), c: uuid() };
  w.state.slots.a = { shellPid: 300, shellStart: start(300), wrapperPid: 200, wrapperStart: start(200), claudePid: 100, claudeStartedAt: T0 - 3600e3, sessionId: sid.a, launchedSpec: SPEC };
  w.state.slots.b = { shellPid: 301, shellStart: start(301), sessionId: sid.b, launchedSpec: SPEC };
  w.state.slots.c = { sessionId: sid.c, launchedSpec: SPEC };
  w.mon.liveness.check = async (es) => new Map(es.map((e) => [liveKey(e), { alive: alive.has(e.pid), verified: true, ppid: (procs.get(e.pid) || {}).ppid ?? 1 }]));
  w.mon.nudger.exists = (pid) => alive.has(pid);
  const dir = (id) => path.join(w.ws, id);
  /** 탭의 claude (대화형 세션) */
  const front = (pid, id, extra = {}) => sessionFile(w.home, { pid, sessionId: sid[id], cwd: dir(id), status: 'idle', startedAt: T0 - 3600e3, procStart: start(pid), extra });
  /** Claude Code 의 백그라운드 세션 (작업자 프로세스 아래 claude) */
  const back = (pid, id, { job = JOB, sessionId = uuid(), status = 'idle', spare = false, at = T0 - 60e3 } = {}) => {
    procs.set(pid, { start: start(pid), name: 'claude', ppid: 900, job });
    alive.add(pid);
    return sessionFile(w.home, { pid, sessionId, cwd: dir(id), status, startedAt: at, procStart: start(pid), extra: { kind: 'bg', jobId: job, nameSource: 'auto', ...(spare ? { spare: true, agent: 'claude' } : {}) } });
  };
  return { ...w, sid, dir, front, back, alive, procs, view: (id) => w.mon.viewById(id) };
}

/* ───── 세션 목록 · 기록 (값만) ───── */

test('세션 목록: 백그라운드 세션의 값(작업 번호 · 맡겨 둔 작업 · 빈 세션)을 모양이 맞을 때만 읽는다', (t) => {
  const home = fakeHome(t);
  sessionFile(home, { pid: 11, sessionId: uuid(), cwd: 'C:\\w\\a', extra: { kind: 'bg', jobId: JOB, spare: true } });
  sessionFile(home, { pid: 12, sessionId: uuid(), cwd: 'C:\\w\\a', extra: { parkedJobId: JOB } });
  sessionFile(home, { pid: 13, sessionId: uuid(), cwd: 'C:\\w\\a', extra: { kind: 'bg', jobId: '../../x; rm', parkedJobId: 7, spare: 'yes' } });
  const by = new Map(readSessionFiles(home).entries.map((e) => [e.pid, e]));
  assert.deepEqual([by.get(11).kind, by.get(11).jobId, by.get(11).spare], ['bg', JOB, true]);
  assert.equal(by.get(12).parkedJobId, JOB);
  assert.deepEqual([by.get(13).jobId, by.get(13).parkedJobId, by.get(13).spare], [undefined, undefined, undefined], '모양이 다른 값은 버린다 (명령 인자로 넘어가지 않게)');
});

test('슬롯 짝짓기: 미리 띄워 둔 빈 세션 · 따로 시킨 백그라운드 작업은 슬롯의 세션이 아니다 — 이 슬롯의 대화가 넘어간 것만', () => {
  const ws = 'C:\\w';
  const slots = [{ id: 'a', dir: 'a' }, { id: 'b', dir: 'b' }, { id: 'c', dir: 'c' }, { id: 'd', dir: 'd' }];
  const e = (pid, dir, o = {}) => ({ pid, sessionId: `s${pid}`, cwd: `${ws}\\${dir}`, entrypoint: 'cli', kind: 'interactive', startedAt: pid, ...o });
  const entries = [
    e(1, 'a', { parkedJobId: JOB }), // 탭의 claude 가 제 대화를 맡겼다
    e(2, 'a', { kind: 'bg', jobId: JOB }), // 그 작업
    e(3, 'a', { kind: 'bg', jobId: 'ffff0000', spare: true }), // 미리 띄워 둔 빈 세션 (가장 늦게 떴다)
    e(4, 'b', { kind: 'bg', jobId: '11110000' }), // b 의 대화에서 갈라져 나온 것 (탭의 claude 는 끝났다)
    e(5, 'b', { kind: 'bg', jobId: '22220000' }), // 따로 시킨 작업
    e(6, 'c', { kind: 'bg', jobId: '33330000' }), // c 와 상관없는 작업뿐
    e(7, 'd', { parkedJobId: '44440000' }), // 맡겨 둔 작업이 없어졌다
  ];
  const live = new Map(entries.map((x) => [liveKey(x), { alive: true }]));
  const asked = [];
  const { bySlot, tabs, bg, warnings } = matchSlots(slots, entries, live, ws, (id) => (asked.push(id), id === 'b' ? ['sX', 's4'] : ['sZ']));
  assert.deepEqual([bySlot.get('a').pid, tabs.get('a').pid, bg.get('a')], [2, 1, 'tab'], '상태는 넘어간 쪽 · 탭의 claude 는 따로');
  assert.deepEqual([bySlot.get('b').pid, tabs.has('b'), bg.get('b')], [4, false, 'only']);
  assert.deepEqual([bySlot.has('c'), bg.has('c')], [false, false], '상관없는 작업만 있는 폴더는 꺼진 것이다 (전에는 「기존 탭」이 됐다)');
  assert.deepEqual([bySlot.get('d').pid, bg.get('d')], [7, 'lost']);
  assert.deepEqual(asked, ['b', 'c'], '이어진 대화는 탭의 세션이 없고 bg 세션이 있는 폴더만 묻는다');
  assert.deepEqual(warnings, [], 'bg 세션은 「같은 폴더 세션 n개」로 세지 않는다');
});

test('이어 갈 대화: 넘어간 표지를 따라간다 — 넘어간 쪽에서 일한 적이 없으면 원래 것 · 표지 뒤로 대화가 이어졌으면 원래 것', (t) => {
  const home = fakeHome(t);
  const cwd = 'C:\\w\\a';
  const [x, y, z, n] = [uuid(), uuid(), uuid(), uuid()];
  const fx = talk(home, cwd, x, { to: y });
  assert.equal(continuedIn(fx), y);
  assert.deepEqual(chainOf(home, x), [x, y], '넘어간 쪽에 기록이 없어도 사슬에는 든다 (떠 있는 백그라운드 세션을 알아본다)');
  assert.equal(resolveSession(home, x), x, '넘어간 쪽에 기록이 없다 → 원래 대화');
  // 넘어간 쪽에 이름표 줄만 (보낸 뒤 아무 일도 안 시킴 — 실제 210바이트)
  writeJsonl(transcriptPath(home, cwd, y), [{ type: 'ai-title', aiTitle: 't' }, { type: 'agent-name', agentName: 'n' }]);
  assert.equal(resolveSession(home, x), x, '이름표 줄뿐이면 대화가 없는 것이다');
  // 넘어간 쪽에서 일했다 → 대화 전체가 든 기록
  talk(home, cwd, y, { to: z });
  assert.equal(resolveSession(home, x), y, '또 넘어간 곳(z)은 기록이 없어 거기서 멈춘다');
  talk(home, cwd, z);
  assert.equal(resolveSession(home, x), z);
  assert.deepEqual(chainOf(home, x), [x, y, z]);
  // 원래 대화를 다시 열어 말을 이었다 → 넘어간 것으로 보지 않는다
  appendJsonl(fx, [L.user(T0, cwd, x), L.assistant(T0 + 1000, 'claude-fable-5-2')]);
  assert.equal(continuedIn(fx), null);
  assert.equal(resolveSession(home, x), x);
  // 표지가 없는 보통 대화 · 없는 파일
  assert.equal(continuedIn(talk(home, cwd, n)), null);
  assert.equal(continuedIn(path.join(home, 'none.jsonl')), null);
  assert.deepEqual(chainOf(home, 'not-a-uuid'), []);
  // 서로를 가리켜도 돌지 않는다
  const [p, q] = [uuid(), uuid()];
  talk(home, cwd, p, { to: q });
  talk(home, cwd, q, { to: p });
  assert.deepEqual(chainOf(home, p), [p, q]);
  // 대화 내용에 같은 글자가 있어도 표지로 보지 않는다 (JSON 안에서는 따옴표가 \" 다)
  const s = uuid();
  writeJsonl(transcriptPath(home, cwd, s), [{ ...L.user(T0, cwd, s), message: { role: 'user', content: `{"type":"continued-in","continuedInSessionId":"${y}"}` } }]);
  assert.equal(continuedIn(transcriptPath(home, cwd, s)), null);
});

test('띄울 대화 (sessionFor): 아는 대화가 백그라운드로 넘어가 거기서 이어졌으면 그쪽을 --resume — 원래 ID 로 이으면 옛 대화가 뜬다', (t) => {
  const home = fakeHome(t);
  const cfg = { claudeHome: home, workspace: 'C:\\w' };
  const slot = { id: 'a', dir: 'a' };
  const [x, y] = [uuid(), uuid()];
  talk(home, 'C:\\w\\a', x, { to: y });
  assert.deepEqual(sessionFor(cfg, slot, { sessionId: x }), { resumeId: x });
  talk(home, 'C:\\w\\a', y);
  assert.deepEqual(sessionFor(cfg, slot, { sessionId: x }), { resumeId: y });
  // 기록이 아예 없는 아는 ID 는 전과 같이 그 ID 로 새 대화
  const fresh = uuid();
  assert.deepEqual(sessionFor(cfg, slot, { sessionId: fresh }), { newId: fresh });
});

test('멈출 대상 확인 (verifyBg · verifyEnd): 세션 목록 · 폴더 · 작업 번호 · 프로세스가 맞아야 한다', async (t) => {
  const w = world(t);
  w.front(100, 'a', { parkedJobId: JOB });
  const ent = w.back(500, 'a');
  const base = { cfg: w.cfg, slot: { id: 'a', dir: 'a' }, query: w.mon.procQuery };
  const entry = readSessionFiles(w.home).entries.find((e) => e.pid === 500);
  assert.deepEqual(await verifyBg({ ...base, entry }), { ok: true, job: JOB, sessionId: ent.sessionId });
  assert.equal((await verifyBg({ ...base, entry: { ...entry, jobId: 'zz' } })).ok, false);
  assert.equal((await verifyBg({ ...base, entry: { ...entry, kind: 'interactive' } })).ok, false);
  assert.equal((await verifyBg({ ...base, slot: { id: 'b', dir: 'b' }, entry })).why, '폴더 다름');
  assert.equal((await verifyBg({ ...base, entry: { ...entry, procStart: start(1) } })).why, '세션 목록과 다름');
  assert.equal((await verifyBg({ ...base, entry, readSession: () => ({ ...ent, spare: true }) })).why, '백그라운드 세션 아님');
  w.procs.get(500).name = 'node';
  assert.equal((await verifyBg({ ...base, entry })).why, '이름 다름');
  w.procs.get(500).name = 'claude';
  // 끝낼 대상: 탭이 보여 주는 중 = 작업 + 탭의 claude · 탭 없이 = 작업만 · 작업이 없어졌다 = 탭의 claude 만 · 넘어가지 않았다 = 전과 같다
  const st = w.state.slots.a;
  assert.deepEqual(await verifyEnd({ ...base, st, bg: 'tab', entry }), { ok: true, pid: 100, job: JOB, sessionId: st.sessionId });
  assert.deepEqual(await verifyEnd({ ...base, st, bg: 'only', entry }), { ok: true, pid: null, job: JOB, sessionId: st.sessionId });
  assert.deepEqual(await verifyEnd({ ...base, st, bg: 'lost', entry: null }), { ok: true, pid: 100, job: null, sessionId: st.sessionId });
  assert.equal((await verifyEnd({ ...base, st, bg: null })).pid, 100);
  assert.equal((await verifyEnd({ ...base, st, bg: 'tab', entry: null })).ok, false, '작업을 확인하지 못하면 탭의 claude 도 끄지 않는다');
});

test('작업 멈추기 (claude stop): 번호는 16진수 8자리만 넘긴다 · 못 하면 오류', async () => {
  const seen = [];
  const cfg = { claudePath: 'C:\\x\\claude.exe', claudePrefixArgs: [], dataDir: 'C:\\d' };
  const run = (file, args, opts, cb) => (seen.push([file, args, opts.cwd]), cb(null, 'stopped abcd1234\n'));
  assert.equal(await stopJob(cfg, JOB, { run }), 'stopped abcd1234');
  assert.deepEqual(seen, [['C:\\x\\claude.exe', ['stop', JOB], path.join('C:\\d', 'probe')]]);
  for (const bad of ['', 'ABCD1234', 'abcd12345', '--all', 'a b', null]) await assert.rejects(stopJob(cfg, bad, { run }), { code: 'job' });
  assert.equal(seen.length, 1, '모양이 다른 번호는 부르지 않는다');
  await assert.rejects(stopJob(cfg, JOB, { run: (f, a, o, cb) => cb(Object.assign(new Error('x'), { code: 1 })) }), { code: '1' });
});

/* ───── 감시와 함께 ───── */

test('← 로 넘어간 세션 (탭의 claude 가 그 작업을 보여 준다): 그 슬롯의 세션으로 보인다 — 기존 탭이 아니다 · 전원 · 재시작이 된다 · 글은 넣지 않는다', async (t) => {
  const w = world(t);
  const y = uuid();
  w.front(100, 'a', { parkedJobId: JOB });
  w.back(500, 'a', { sessionId: y, status: 'busy' });
  w.back(501, 'a', { job: 'ffff0000', spare: true, at: T0 - 1000 }); // 미리 띄워 둔 빈 세션 (가장 늦게 떴다 — 전에는 이것이 그 슬롯의 세션으로 잡혔다)
  talk(w.home, w.dir('a'), w.sid.a, { to: y });
  await w.mon.tick();
  const v = w.view('a');
  assert.deepEqual([v.running, v.bg, v.wrapper, v.legacy, v.tab, v.status], [true, 'tab', true, false, true, 'busy'], '상태는 넘어간 세션의 것 (탭의 claude 는 멈춘 채다)');
  assert.deepEqual(v.cmds, [], '작업 명령은 보내지 않는다 (탭이 세션 목록 화면일 수 있다)');
  assert.equal(w.mon.snap.legacy, 0);
  assert.ok(v.actual && v.actual.ctx > 0, '넘어간 쪽에 기록이 없으면 넘어가기 전 기록으로 문맥을 보여 준다');
  assert.equal(w.state.slots.a.sessionId, w.sid.a, '슬롯이 아는 대화는 그대로 (띄울 때 따라간다)');
  assert.deepEqual((await w.mon.sendCommand('a', 'stop')).status, 409);
  // 재시작: 작업을 멈추고 · 탭의 claude 를 끄고 · 의도를 남긴다 (탭이 다시 띄운다)
  assert.equal(w.mon.requestRestart('a', { now: true }).ok, true);
  await w.mon.tick();
  assert.deepEqual(w.calls.stops, [JOB]);
  assert.deepEqual(w.calls.kills, [100]);
  assert.deepEqual(w.calls.inputs.filter(([, o]) => o.text), [], '탭에 글을 넣지 않았다');
  assert.equal(w.state.slots.a.restartIntent.sessionId, w.sid.a);
  // 넘어간 쪽에서 일이 진행됐으면 그 대화로 다시 뜬다
  talk(w.home, w.dir('a'), y);
  const p = await w.mon.plan({ slot: 'a', phase: 'exit', wrapperPid: 200 });
  assert.equal(p.action, 'run');
  assert.deepEqual(p.args.slice(0, 2), ['--resume', y]);
});

test('← 로 넘어간 세션 끄기: 작업을 멈추고 탭의 claude 도 끈다 · 꺼 둔다 — 다시 켜면 넘어간 대화를 잇는다', async (t) => {
  const w = world(t);
  const y = uuid();
  w.front(100, 'a', { parkedJobId: JOB });
  w.back(500, 'a', { sessionId: y });
  talk(w.home, w.dir('a'), w.sid.a, { to: y });
  talk(w.home, w.dir('a'), y);
  await w.mon.tick();
  const r = await w.mon.slotOff('a');
  assert.deepEqual([r.ok, r.stopped], [true, true]);
  assert.deepEqual([w.calls.stops, w.calls.kills], [[JOB], [100]]);
  assert.equal(w.mon.slots.find((s) => s.id === 'a').parked, true);
  // 꺼진 뒤 (세션 파일은 Claude Code 가 지운다)
  fs.unlinkSync(path.join(w.home, 'sessions', '100.json'));
  fs.unlinkSync(path.join(w.home, 'sessions', '500.json'));
  w.mon.report({ slot: 'a', event: 'wrapper-exit', wrapperPid: 200 });
  w.alive.delete(200);
  await w.mon.tick();
  assert.deepEqual([w.view('a').running, w.view('a').status], [false, 'off']);
  assert.equal(w.mon.slotOn('a').ok, true);
  const p = await w.mon.plan({ slot: 'a', phase: 'manual', wrapperPid: 210, shellPid: 300 });
  assert.deepEqual(p.args.slice(0, 2), ['--resume', y], '갈라지기 전의 옛 대화가 아니라 넘어가 이어진 대화');
});

test('/bg 로 넘어간 세션 (탭의 claude 는 끝났다): 탭 없이 도는 것도 그 슬롯의 세션 — 끄면 멈추고 · 다시 띄우면 탭으로 돌아온다 (탭이 없으면 새 탭)', async (t) => {
  const w = world(t);
  const [yb, yc] = [uuid(), uuid()];
  // b: 셸 탭이 평소 프롬프트 · c: 탭이 없다
  w.back(510, 'b', { job: '0000bbbb', sessionId: yb });
  w.back(511, 'b', { job: '0000dddd' }); // 그 폴더에서 따로 시킨 작업 — 건드리지 않는다
  w.back(520, 'c', { job: '0000cccc', sessionId: yc });
  talk(w.home, w.dir('b'), w.sid.b, { to: yb });
  talk(w.home, w.dir('c'), w.sid.c, { to: yc });
  await w.mon.tick();
  const [b, c] = [w.view('b'), w.view('c')];
  assert.deepEqual([b.running, b.bg, b.wrapper, b.legacy, b.tab], [true, 'only', true, false, true]);
  assert.deepEqual([c.running, c.bg, c.wrapper, c.legacy, c.tab], [true, 'only', true, false, false]);
  assert.equal(w.mon.snap.missing, 1, '탭이 없는 슬롯으로 센다 (c)');
  // b 재시작: 작업만 멈춘다 (끌 claude 가 없다) · 의도는 그 탭이 받는다
  assert.equal(w.mon.requestRestart('b', { now: true }).ok, true);
  assert.equal(w.mon.requestRestart('c', { now: true }).ok, true, '탭이 없어도 받는다');
  await w.mon.tick();
  assert.deepEqual(w.calls.stops.sort(), ['0000bbbb', '0000cccc']);
  assert.deepEqual(w.calls.kills, []);
  assert.deepEqual(w.calls.launches, [['c']], '탭이 없던 c 는 새 탭에서 잇는다');
  assert.equal(w.state.slots.c.restartIntent.sessionId, w.sid.c);
  assert.equal(w.alive.has(511), true, '따로 시킨 작업은 그대로');
});

test('탭 없이 도는 세션 끄기 · 전체 끄기: 작업을 멈춘다 (끌 프로세스는 없다)', async (t) => {
  const w = world(t);
  const yb = uuid();
  w.front(100, 'a');
  w.back(510, 'b', { job: '0000bbbb', sessionId: yb });
  talk(w.home, w.dir('b'), w.sid.b, { to: yb });
  await w.mon.tick();
  const r = await w.mon.slotsOff({});
  assert.deepEqual(r.done.sort(), ['a', 'b', 'c']);
  assert.deepEqual([w.calls.stops, w.calls.kills], [['0000bbbb'], [100]]);
});

test('맡겨 둔 작업이 없어진 탭 (세션 목록 화면만 남았다): 글을 넣지 않고 다시 띄운다 — 명령 넣기가 켜져 있어도', async (t) => {
  const w = world(t, { live: true });
  w.front(100, 'a', { parkedJobId: JOB });
  talk(w.home, w.dir('a'), w.sid.a, { to: uuid() });
  await w.mon.tick();
  assert.deepEqual([w.view('a').bg, w.view('a').running, w.view('a').wrapper], ['lost', true, true]);
  // 설정을 바꾼다 (보통은 그 탭에 /effort 를 친다 · SPEC 8.3) → 넘어간 세션은 다시 띄운다
  assert.equal(w.mon.updateSlotSettings('a', { effort: 'high', apply: 'now' }).ok, true);
  await w.mon.tick();
  await w.mon.tick();
  assert.deepEqual(w.calls.inputs.filter(([, o]) => o.text), [], '세션 목록 화면에 글을 넣으면 새 백그라운드 세션이 생긴다 — 넣지 않는다');
  assert.deepEqual(w.calls.kills, [100]);
  assert.deepEqual(w.calls.stops, []);
  assert.ok(w.state.slots.a.restartIntent, '다시 띄운다');
});

test('탭 다시 만들기: 백그라운드로 넘어간 세션이 있으면 하지 않는다 (탭만 닫으면 대화가 백그라운드에 남는다)', async (t) => {
  const w = world(t);
  w.front(100, 'a', { parkedJobId: JOB });
  w.back(500, 'a');
  await w.mon.tick();
  assert.equal(w.mon.scheduleRecreate().ok, true);
  await w.mon.tick();
  assert.equal(w.state.recreatePending, null);
  assert.deepEqual([w.calls.kills, w.calls.stops], [[], []]);
  assert.ok(w.events.read({ limit: 5 }).some((e) => e.action === '다시 만들기 보류' && /백그라운드/.test(e.text)));
});
