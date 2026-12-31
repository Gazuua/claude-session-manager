'use strict';
/* Windows 도우미 (SPEC 14.17): 데몬 쪽 창구(win/helper.js — 가짜 프로세스로) · 앞문(win/proc.js reader) · 진짜 도우미(bin/win-helper.js — 읽기만 물어본다)
 * 도우미가 할 수 있는 것은 정해진 여섯뿐이고, 부르는 Windows 함수의 목록도 여기서 지킨다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { isBuiltin } = require('node:module');
const { PassThrough } = require('node:stream');
const { WinHelper } = require('../src/win/helper.js');
const { reader, queryProcesses } = require('../src/win/proc.js');

const ROOT = path.join(__dirname, '..');
const soon = (ms = 15) => new Promise((r) => setTimeout(r, ms));
function fakeChild() {
  const c = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), asked: [], ended: false });
  c.stdin.on('data', (d) => c.asked.push(...String(d).trim().split('\n').map((l) => JSON.parse(l))));
  c.stdin.on('end', () => (c.ended = true));
  c.say = (o) => c.stdout.write(`${typeof o === 'string' ? o : JSON.stringify(o)}\n`);
  return c;
}
function world(o = {}) {
  const w = { made: [], now: 0, log: [] };
  w.h = new WinHelper({ script: 'C:\\x\\win-helper.js', now: () => w.now, onDown: (why) => w.log.push(`안 됨 ${why}`), onUp: () => w.log.push('다시'), spawnFn: (file, args, opts) => (w.made.push(Object.assign(fakeChild(), { file, args, opts })), w.made.at(-1)), ...o });
  return w;
}

test('묻기: 띄워 둔 하나에 한 줄로 · 번호로 짝짓는다 (답이 뒤바뀌어 와도) · 오류는 null 과 까닭 · 잡음은 버린다', async () => {
  const w = world();
  const a = w.h.ask('query', { pids: [1] });
  const b = w.h.ask('counters');
  await soon();
  assert.equal(w.made.length, 1);
  const [c] = w.made;
  assert.equal(c.file, process.execPath, 'PowerShell 이 아니라 지금 node');
  assert.deepEqual(c.args, ['--disable-warning=ExperimentalWarning', '--max-semi-space-size=2', '--max-old-space-size=24', 'C:\\x\\win-helper.js']);
  assert.deepEqual([c.opts.shell, c.opts.windowsHide], [undefined, true]);
  assert.deepEqual(c.asked, [{ pids: [1], id: 1, op: 'query' }, { id: 2, op: 'counters' }]);
  c.say('잡음');
  c.say({ id: 99, r: 'x' });
  c.say({ id: 2, r: { gpu: 1 } });
  c.say({ id: 1, error: '표 못 읽음' });
  assert.deepEqual([await a, await b], [null, { gpu: 1 }]);
  assert.equal(w.h.lastError, '표 못 읽음');
  assert.equal(w.h.fails, 0, '오류 답은 도우미가 죽은 것이 아니다');
  w.h.close();
  await soon();
  assert.equal(c.ended, true, '입력을 닫는다 (스스로 끝난다)');
  assert.equal(await w.h.ask('counters'), null);
  assert.equal(w.made.length, 1, '닫은 뒤에는 다시 띄우지 않는다');
});

test('안 될 때: 답이 없으면 버리고 · 죽으면 다시 띄우기를 늦춘다 (5초 → 5분) · 세 번째에 한 번 알리고 · 되면 다시 알린다', async () => {
  const w = world();
  assert.equal(await w.h.ask('counters', {}, 20), null, '답이 없다');
  await soon();
  assert.equal(w.made[0].ended, true, '버린다 — 입력을 닫는다');
  assert.equal(await w.h.ask('counters'), null);
  assert.equal(w.made.length, 1, '바로 다시 띄우지 않는다');
  w.now = 5001;
  const p = [w.h.ask('query'), w.h.ask('counters')];
  w.made[1].emit('exit', 1);
  assert.deepEqual(await Promise.all(p), [null, null], '기다리던 것 모두');
  assert.deepEqual(w.log, []);
  w.now += 9000;
  assert.equal(await w.h.ask('query'), null, '두 번째 실패 뒤에는 10초');
  w.now += 2000;
  const q = w.h.ask('query');
  w.made[2].say({ fatal: 'Node v26.0.0 에 node:ffi 없음 (26.1 이상)' });
  await soon();
  w.made[2].emit('exit', 1);
  assert.equal(await q, null);
  assert.deepEqual(w.log, ['안 됨 Node v26.0.0 에 node:ffi 없음 (26.1 이상)']);
  for (let i = 3; i < 9; i++) {
    w.now += 300_001;
    const r = w.h.ask('query');
    w.made[i].emit('exit', 1);
    await r;
  }
  assert.equal(w.log.length, 1, '되풀이해 알리지 않는다');
  assert.ok(w.h.retryAt - w.now <= 300_000, '5분까지만 늦춘다');
  w.now += 300_001;
  const ok = w.h.ask('query');
  w.made[9].say({ id: 13, r: [] });
  w.made[9].say({ id: w.h.seq, r: [] });
  assert.deepEqual(await ok, []);
  assert.deepEqual(w.log.slice(1), ['다시']);
  const none = world({ spawnFn: () => { throw new Error('ENOENT'); } });
  assert.equal(await none.h.ask('query'), null, '못 띄워도 조용히 null');
});

test('프로세스 읽기의 앞문: 도우미의 답을 전과 같은 모양으로 · 못 물으면 PowerShell 로 (끌 대상 확인이 쓴다)', async () => {
  const asked = [];
  let answer = [[10, '134428861361870687', 'pwsh', 4, 'pwsh -File x']];
  const helper = { ask: async (op, a) => (asked.push([op, a]), answer) };
  const slow = [];
  const r = reader(helper, { query: async (...a) => (slow.push(['query', ...a]), new Map([[1, { start: '1' }]])), table: async () => (slow.push(['table']), new Map()) });
  assert.deepEqual([...(await r.query([10, 10, -1, 'x'], { cmdline: true }))], [[10, { start: '134428861361870687', name: 'pwsh', ppid: 4, cmdline: 'pwsh -File x' }]]);
  assert.deepEqual(asked, [['query', { pids: [10], cmdline: true }]]);
  assert.deepEqual(Object.keys((await r.query([10])).get(10)), ['start', 'name', 'ppid'], '달라고 하지 않은 명령줄은 없다');
  answer = [[10, '134428861361870687', 'pwsh.exe', 4, 'c'], [0, '0', 'System Idle Process', 0, '']];
  const t = await r.table();
  assert.deepEqual(t.get(10), { start: '134428861361870680', name: 'pwsh.exe', ppid: 4, startMs: 1798412536187, cmdline: 'c' }, '시작은 µs 까지');
  assert.deepEqual([t.get(0).start, t.get(0).startMs], [null, null]);
  assert.equal((await r.query([])).size, 0);
  assert.deepEqual(slow, []);
  answer = null;
  assert.deepEqual([...(await r.query([10], { cmdline: true })).keys()], [1]);
  await r.table();
  assert.deepEqual(slow, [['query', [10], { cmdline: true }], ['table']]);
});

const real = { skip: process.platform !== 'win32' || !isBuiltin('node:ffi') ? 'node:ffi 없음' : false };

test('진짜 도우미: PowerShell 로 읽은 것과 같다 (이 프로세스 · 부모) · 없는 것은 답에 없다 · 모르는 물음은 오류 · 입력이 닫히면 끝난다', real, async (t) => {
  const h = new WinHelper();
  t.after(() => h.close());
  const pids = [process.pid, process.ppid];
  const [mine, slow] = await Promise.all([reader(h, { query: () => assert.fail('도우미가 답해야 한다') }).query([...pids, 4_000_000_001], { cmdline: true }), queryProcesses(pids, { cmdline: true })]);
  assert.deepEqual([...mine.keys()].sort(), [...pids].sort());
  for (const pid of pids) assert.deepEqual(mine.get(pid), slow.get(pid), `pid ${pid}`);
  assert.equal(mine.get(process.pid).ppid, process.ppid);
  const all = await reader(h).table();
  assert.match(all.get(process.pid).name, /^node\.exe$/i);
  assert.ok(Math.abs(all.get(process.pid).startMs - (Date.now() - process.uptime() * 1000)) < 2000);
  const u = await h.ask('usage');
  const me = u.rows.find((x) => x[0] === process.pid);
  assert.ok(me[3] > 1e6 && me[4] > 0 && !/exe$/.test(me[2]), JSON.stringify(me));
  const g = await h.ask('counters');
  assert.deepEqual(Object.keys(g), ['gpu', 'gpuMem', 'rx', 'tx']);
  for (const [k, v] of Object.entries(g)) assert.ok(v === null || (v >= 0 && (k !== 'gpu' || v <= 100)), `${k} ${v}`); // 못 읽은 값은 null (0 이 아니다)
  assert.equal(await h.ask('kill', { pid: 1 }), null);
  assert.equal(h.lastError, 'op');
  assert.equal(await h.ask('focus', { title: 'no-such-tab-9f2', name: null }), 'notfound');
  assert.deepEqual(await h.ask('arrange', { items: [{ title: 'x', name: null }], idleMs: 2 ** 31 }), { result: 'busy', moves: 0, missing: 0 }, '손이 멎은 적이 없으면 아무것도 안 한다');
  const { child } = h;
  const gone = new Promise((r) => child.on('exit', r));
  h.close();
  assert.equal(await gone, 0);
});

test('탭 차례: 관리하는 탭이 차지한 자리들 안에서만 슬롯 순서로 — 관리하지 않는 탭은 그 자리', real, () => {
  const { goalOf } = require('../src/win/native/tabs.js');
  assert.deepEqual(goalOf(['a', 'x', 'b', 'c'], ['c', 'b', 'a']), ['c', 'x', 'b', 'a']);
  assert.deepEqual(goalOf(['a', 'b'], ['b', 'z', 'a']), ['b', 'a'], '다른 창에 있는 것은 세지 않는다');
  assert.deepEqual(goalOf(['x'], ['a']), ['x']);
});

const code = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

test('도우미가 부르는 Windows 함수는 이 목록뿐 — 끄기 · 입력 · 쓰기 · 바깥 연결이 없다', () => {
  const mine = ['ffi.js', 'process.js', 'counters.js', 'uia.js', 'tabs.js'];
  const got = {};
  for (const f of mine) for (const m of code(`src/win/native/${f}`).matchAll(/dll\('([\w.]+)', \{([\s\S]*?)\n?\}\);/g)) got[m[1]] = [...(got[m[1]] || []), ...[...m[2].matchAll(/(\w+): \[/g)].map((x) => x[1])].sort();
  assert.deepEqual(got, {
    'kernel32.dll': ['CloseHandle', 'GetCurrentThreadId', 'GetTickCount', 'OpenProcess'],
    'ntdll.dll': ['NtQueryInformationProcess', 'NtQuerySystemInformation'],
    'ole32.dll': ['CoCreateInstance', 'CoInitializeEx'],
    'oleaut32.dll': ['DispCallFunc', 'SafeArrayDestroy', 'SysAllocStringLen', 'SysFreeString'],
    'pdh.dll': ['PdhAddEnglishCounterW', 'PdhCollectQueryData', 'PdhGetFormattedCounterArrayW', 'PdhOpenQueryW'],
    'shell32.dll': ['SHQueryUserNotificationState'],
    'user32.dll': ['AttachThreadInput', 'BringWindowToTop', 'FindWindowExW', 'GetForegroundWindow', 'GetLastInputInfo', 'GetWindowThreadProcessId', 'IsGUIThread', 'IsHungAppWindow', 'IsIconic', 'SetForegroundWindow', 'ShowWindow'],
  });
  const P = code('src/win/native/process.js');
  assert.deepEqual([...P.matchAll(/OpenProcess\((\w+),/g)].map((m) => m[1]), ['LIMITED'], '여는 권한은 하나');
  assert.match(P, /const LIMITED = 0x1000;/, 'PROCESS_QUERY_LIMITED_INFORMATION — 이것으로는 끌 수 없다');
  const main = code('bin/win-helper.js');
  assert.deepEqual([...main.matchAll(/^ {2}(\w+): \(/gm)].map((m) => m[1]), ['usage', 'counters', 'query', 'procs', 'focus', 'arrange']);
  assert.deepEqual([...main.matchAll(/native\/([\w-]+\.js)/g)].map((m) => m[1]).sort(), ['counters.js', 'process.js', 'tabs.js'], '끄기 · 입력 모듈은 읽지 않는다 (win-once.js 만)');
  for (const f of ['bin/win-helper.js', ...mine.map((x) => `src/win/native/${x}`)]) assert.doesNotMatch(code(f), /child_process|node:(net|http|https|fs|dgram)|fetch\(|writeFile/, f);
});

test('탭 메뉴에서 누르는 것: 이름이 꼭 같은 「탭 이동 › 왼쪽으로 이동」 둘뿐 · 손이 멎었을 때만 · 보던 탭으로 키보드를 되돌린다', () => {
  const T = code('src/win/native/tabs.js');
  assert.match(T, /MOVE = \['탭 이동', 'Move tab'\]/);
  assert.match(T, /LEFT = \['왼쪽으로 이동', 'Move left'\]/);
  assert.deepEqual([...T.matchAll(/U\.(expand|invoke|showMenu)\(/g)].map((m) => m[1]), ['showMenu', 'expand', 'invoke'], '누르는 곳은 한 번씩뿐');
  assert.match(T, /U\.expand\(s, waitItem\(s, win, MOVE\)\);\s+U\.invoke\(s, waitItem\(s, win, LEFT\)\);/);
  assert.doesNotMatch(T, /닫기|Close/, '탭을 닫는 길이 없다');
  assert.match(T, /if \(!quiet\(idleMs\)\) return \{ result: 'busy'/);
  assert.match(T, /const other = U\.isSelected\(s, picked\.el\) && /, '이미 고른 탭이면 옆 탭을 거쳐서 (키보드가 탭 머리에 남았다 · FINDINGS 10.83)');
});

test('한 번 하고 끝나는 프로세스(bin/win-once.js): 하는 일 다섯 · 틀린 물음은 오류 · 콘솔 · 끄기 함수는 저마다 한 모듈에', real, async () => {
  const { runOnce } = require('../src/win/once.js');
  assert.deepEqual([...code('bin/win-once.js').matchAll(/^ {2}(\w+): \(/gm)].map((m) => m[1]), ['input', 'command', 'reset', 'exitZero', 'path']);
  await assert.rejects(runOnce({ op: 'zz', pid: 10 }), (e) => e.code === 'op');
  for (const pid of [undefined, 4, '10', 1.5]) await assert.rejects(runOnce({ op: 'input', pid, text: 'x' }), (e) => e.code === 'pid');
  await assert.rejects(runOnce({ op: 'exitZero', pid: process.pid, start: '1' }), (e) => e.code === 'name', 'cmd.exe 가 아니면 끄지 않는다');
  await assert.rejects(runOnce({ op: 'path' }, { spawnFn: () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } }), (e) => e.code === 'ENOENT');
  const E = code('src/win/native/exit-zero.js');
  assert.ok(E.indexOf("Error('name')") < E.indexOf('TerminateProcess(h, 0)') && E.indexOf("Error('start')") < E.indexOf('TerminateProcess(h, 0)'), '이름 · 시작 시각을 본 뒤에 · 코드 0');
  assert.equal(E.match(/OpenProcess\(/g).length, 1, '같은 핸들로 확인하고 끝낸다');
});
