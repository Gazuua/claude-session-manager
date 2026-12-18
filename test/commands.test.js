'use strict';
/* 세션 명령: 작업 재개 · 마치고 중단 · 즉시 중단 (사용자 요청 2026-11-12 · SPEC 18.1)
 * - 입력은 그 슬롯 래퍼의 콘솔에 · 대상 확인 · 정해진 글만
 * - 실제 입력 시험은 창 없는 콘솔(conhost --headless)에 띄운 이 테스트의 node 로 (WT · 세션은 건드리지 않음) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { verifyWrapper, verifyShellTab, verifyTab, inputScript, sendInput, resetScript, resetConsole } = require('../src/win/console-input.js');
const { RESET } = require('../src/lib/term.js');
const { processTable } = require('../src/win/proc.js');
const { sessionFile, tmp, uuid } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

const WIN = process.platform === 'win32';
const WSTART = '134389000000000200';
const wrapperRow = (over = {}) => ({ start: WSTART, name: 'node', ppid: 1, cmdline: '"C:\\Program Files\\nodejs\\node.exe" C:\\x\\bin\\tab.js --slot a --config C:\\x\\config.json', ...over });

test('터미널 모드 되돌리기 스크립트: 고정 글(bin/tab.js 와 같은 RESET)만 base64 로 · pid 검사 · 콘솔 붙기 실패는 오류 코드까지 (FINDINGS 10.75)', () => {
  assert.throws(() => resetScript(4));
  assert.throws(() => resetScript('1234'));
  const s = resetScript(1234);
  assert.ok(s.includes(Buffer.from(RESET, 'utf8').toString('base64')));
  assert.ok(s.trimEnd().endsWith('[CsmReset]::Run(1234, $s)'));
  assert.ok(s.includes('"attach " + Marshal.GetLastWin32Error()'));
  assert.ok(RESET.includes('\x1b[?1003l') && RESET.includes('\x1b[?1004l'), '마우스 추적 · 포커스 알림 해제');
  assert.ok(inputScript(1234, { key: 'f24' }).includes('"attach " + Marshal.GetLastWin32Error()'), '입력도 붙기 실패의 오류 코드를 돌려준다');
});

test('입력 스크립트: pid · 한 줄 · 길이를 검사하고 글은 base64 로만 넣는다', () => {
  assert.throws(() => inputScript(4, { text: 'x' }));
  assert.throws(() => inputScript(1234, { text: 'a\nb' }));
  assert.throws(() => inputScript(1234, { text: 'x'.repeat(1001) }));
  const s = inputScript(1234, { text: "'); Remove-Item C:\\ #", enter: true });
  assert.ok(!s.includes('Remove-Item'), '글이 스크립트에 그대로 들어가지 않는다');
  assert.ok(s.trimEnd().endsWith('[CsmInput]::Send(1234, $t, $true, $false, 0)'));
  assert.ok(inputScript(1234, { esc: true }).trimEnd().endsWith('[CsmInput]::Send(1234, $t, $false, $true, 0)'));
  // 깨우는 키 (SPEC 10): 정해 둔 이름만 · 글자 없는 키 하나 (F24 = 0x87)
  assert.ok(inputScript(1234, { key: 'f24' }).trimEnd().endsWith('[CsmInput]::Send(1234, $t, $false, $false, 135)'));
  assert.throws(() => inputScript(1234, { key: 'enter' }), '모르는 키');
  assert.throws(() => inputScript(1234, { key: 'constructor' }));
});

test('래퍼 확인: pid · 시작 시각 · 이름 node · 명령줄의 tab.js 와 그 슬롯', async () => {
  const slot = { id: 'a' };
  const st = { wrapperPid: 200, wrapperStart: WSTART };
  const q = (row) => async () => new Map(row ? [[200, row]] : []);
  assert.deepEqual(await verifyWrapper({ slot, st, query: q(wrapperRow()) }), { ok: true, pid: 200 });
  assert.equal((await verifyWrapper({ slot, st, query: q(wrapperRow({ start: '134389000000000999' })) })).why, '시작 시각 다름');
  assert.equal((await verifyWrapper({ slot, st, query: q(wrapperRow({ name: 'claude' })) })).why, '이름 다름');
  assert.equal((await verifyWrapper({ slot, st, query: q(wrapperRow({ cmdline: 'node C:\\x\\bin\\tab.js --slot ab --config c' })) })).why, '명령줄 다름', '다른 슬롯의 래퍼');
  assert.equal((await verifyWrapper({ slot, st, query: q(wrapperRow({ cmdline: 'node evil.js --slot a' })) })).why, '명령줄 다름');
  assert.equal((await verifyWrapper({ slot, st, query: q(null) })).why, '래퍼 없음');
  assert.equal((await verifyWrapper({ slot, st: {}, query: q(wrapperRow()) })).why, '래퍼 없음');
});

test('셸 탭 확인 (SPEC 10): pid · 시작 시각 · 이름 pwsh · 명령줄의 tab.ps1 과 그 슬롯 — 셸 탭이면 셸 · 아니면 래퍼', async () => {
  const slot = { id: 'a' };
  const st = { shellPid: 300, shellStart: WSTART };
  const shellRow = (over = {}) => ({ start: WSTART, name: 'pwsh', ppid: 1, cmdline: '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo -NoExit -File C:\\x\\bin\\tab.ps1 -Slot a -Config C:\\x\\config.json -Node C:\\n\\node.exe', ...over });
  const q = (row) => async () => new Map(row ? [[300, row]] : []);
  assert.deepEqual(await verifyShellTab({ slot, st, query: q(shellRow()) }), { ok: true, pid: 300 });
  assert.equal((await verifyShellTab({ slot, st, query: q(shellRow({ start: '134389000000000999' })) })).why, '시작 시각 다름');
  assert.equal((await verifyShellTab({ slot, st, query: q(shellRow({ name: 'cmd' })) })).why, '이름 다름');
  assert.equal((await verifyShellTab({ slot, st, query: q(shellRow({ cmdline: 'pwsh -NoExit -File C:\\x\\bin\\tab.ps1 -Slot ab -Config c' })) })).why, '명령줄 다름', '다른 슬롯의 탭');
  assert.equal((await verifyShellTab({ slot, st, query: q(shellRow({ cmdline: 'pwsh -NoExit' })) })).why, '명령줄 다름', '사용자가 연 보통 PowerShell');
  assert.equal((await verifyShellTab({ slot, st, query: q(null) })).why, '셸 없음');
  assert.equal((await verifyShellTab({ slot, st: { shellPid: 300 }, query: q(shellRow()) })).why, '셸 없음', '시작 시각을 모르는 셸');
  assert.equal((await verifyShellTab({ slot, st, query: async () => Promise.reject(new Error('x')) })).why, '프로세스 확인 실패');
  // 고르기: 셸이 등록돼 있으면 셸 · 아니면 래퍼
  const both = { ...st, wrapperPid: 200, wrapperStart: WSTART };
  const all = async () => new Map([[300, shellRow()], [200, wrapperRow()]]);
  assert.deepEqual(await verifyTab({ slot, st: both, query: all }), { ok: true, pid: 300 });
  assert.deepEqual(await verifyTab({ slot, st: { wrapperPid: 200, wrapperStart: WSTART }, query: all }), { ok: true, pid: 200 });
});

/** 창 없는 콘솔에서 날것 입력을 받아 파일에 쓰는 node (Enter 또는 Esc 를 받으면 끝) */
async function rawReader(t) {
  const dir = tmp(t, 'csm-in-');
  const out = path.join(dir, 'got.txt');
  const ready = path.join(dir, 'ready');
  const script = path.join(dir, 'reader.js');
  fs.writeFileSync(
    script,
    [
      "const fs = require('fs');",
      'process.stdin.setRawMode(true);',
      "process.stdin.setEncoding('utf8');",
      "let got = '';",
      "process.stdin.on('data', (d) => { got += d; if (/[\\r\\u001b]/.test(d)) { fs.writeFileSync(process.argv[2], got); process.exit(0); } });",
      "fs.writeFileSync(process.argv[3], '1');", // 날것 입력 준비 끝 (시험이 이것을 기다린다 — 정해 둔 시간을 기다리지 않는다)
      'setTimeout(() => process.exit(2), 50000);',
    ].join('\n'),
  );
  // --headless 의 conhost 는 자기 표준 입력을 터미널 연결로 쓴다 → 열린 파이프를 줘야 바로 끝나지 않는다
  const host = spawn('conhost.exe', ['--headless', process.execPath, script, out, ready], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  host.stdout.resume();
  t.after(() => {
    if (host.exitCode === null) host.kill();
  });
  // conhost 아래의 node pid
  let pid = null;
  for (let i = 0; i < 40 && !pid; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const tab = await processTable();
    for (const [p, row] of tab) if (row.ppid === host.pid && /^node(\.exe)?$/i.test(row.name)) pid = p;
  }
  assert.ok(pid, 'reader 가 떴다');
  for (let i = 0; i < 200 && !fs.existsSync(ready); i++) await new Promise((r) => setTimeout(r, 50)); // 날것 입력 준비 (10초까지)
  assert.ok(fs.existsSync(ready), 'reader 가 날것 입력을 준비했다');
  const done = new Promise((r) => host.on('exit', r));
  return { pid, out, done };
}

test('실제: 한글 글 + Enter 가 그 콘솔에 그대로 들어간다', { skip: !WIN, timeout: 60000 }, async (t) => {
  const r = await rawReader(t);
  await sendInput(r.pid, { text: '하던 작업을 이어서 진행해줘. abc', enter: true });
  await r.done;
  assert.equal(fs.readFileSync(r.out, 'utf8'), '하던 작업을 이어서 진행해줘. abc\r');
});

test('실제: Esc 하나', { skip: !WIN, timeout: 60000 }, async (t) => {
  const r = await rawReader(t);
  await sendInput(r.pid, { esc: true });
  await r.done;
  assert.equal(fs.readFileSync(r.out, 'utf8'), '\u001b');
});

test('실제: 터미널 모드 되돌리기 — 프로그램이 켜 둔 마우스 추적 · 붙여넣기 해제가 터미널 쪽 흐름까지 간다 (손으로 띄운 claude 를 끈 뒤 · FINDINGS 10.75)', { skip: !WIN, timeout: 60000 }, async (t) => {
  const dir = tmp(t, 'csm-reset-');
  const script = path.join(dir, 'tui.js');
  // 강제로 끝난 claude 흉내: raw 입력 + 마우스 추적 · 붙여넣기 켬 (스스로 끄지 않는다)
  fs.writeFileSync(script, "process.stdin.setRawMode(true); process.stdout.write('\\x1b[?1003h\\x1b[?1006h\\x1b[?2004h'); setTimeout(() => process.exit(0), 40000);");
  const host = spawn('conhost.exe', ['--headless', process.execPath, script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  t.after(() => {
    if (host.exitCode === null) host.kill();
  });
  let out = '';
  host.stdout.on('data', (d) => (out += d.toString('latin1'))); // 터미널(WT)이 받는 흐름
  let pid = null;
  for (let i = 0; i < 40 && !pid; i++) {
    await new Promise((r) => setTimeout(r, 250));
    for (const [p, row] of await processTable()) if (row.ppid === host.pid && /^node(\.exe)?$/i.test(row.name)) pid = p;
  }
  assert.ok(pid, '프로그램이 떴다');
  for (let i = 0; i < 40 && !out.includes('\x1b[?1003h'); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(out.includes('\x1b[?1003h'), '마우스 추적이 터미널에 켜졌다');
  const at = out.length;
  await resetConsole(pid);
  for (let i = 0; i < 40 && !out.slice(at).includes('\x1b[?2004l'); i++) await new Promise((r) => setTimeout(r, 100));
  const after = out.slice(at);
  for (const s of ['\x1b[?1003l', '\x1b[?1006l', '\x1b[?2004l']) assert.ok(after.includes(s), `${JSON.stringify(s)} 가 터미널에 간다`);
});

/* ───── 모니터 ───── */
function world(t, { status = 'idle', extra = {}, dryRun = false, wrapper = wrapperRow(), input, config = {} } = {}) {
  const w = makeMonitor(t, {
    config: { dryRun, ...config },
    state: { slots: { a: { wrapperPid: 200, wrapperStart: WSTART, claudePid: 100 } } }, // 래퍼가 등록한 claude
    ppid: (pid) => (pid === 100 ? 200 : 1),
    procQuery: async (pids) => new Map(pids.filter((p) => p === 200 && wrapper).map((p) => [p, wrapper])),
    ...(input ? { input } : {}),
  });
  sessionFile(w.home, { pid: 100, sessionId: uuid(), cwd: path.join(w.ws, 'a'), status, extra });
  return { mon: w.mon, events: w.events, sent: w.calls.inputs, cfg: w.cfg, home: w.home };
}
const acts = (ev) =>
  ev
    .read({ limit: 50 })
    .reverse()
    .map((e) => [e.action, e.slot, e.text]);

test('모니터: 쉬는 세션 = 재개만 · 글 + Enter 를 그 래퍼 콘솔로', async (t) => {
  const w = world(t);
  await w.mon.tick();
  assert.deepEqual(w.mon.snap.slots.find((v) => v.id === 'a').cmds, ['resume']);
  assert.deepEqual(w.mon.snap.slots.find((v) => v.id === 'b').cmds, [], '안 떠 있는 슬롯');
  assert.deepEqual(await w.mon.sendCommand('a', 'finish'), { ok: false, status: 409, error: '상태 바뀜' });
  assert.deepEqual(await w.mon.sendCommand('a', 'resume'), { ok: true });
  assert.deepEqual(w.sent, [[200, { text: w.cfg.commandPrompts.resume, enter: true }]]);
  assert.deepEqual(acts(w.events).at(-1), ['작업 재개', 'a', undefined]);
});

test('모니터: 응답 중 = 마치고 중단 · 즉시 중단(Esc) / 답 대기 = 즉시 중단만 / 셸 = 재개만', async (t) => {
  const busy = world(t, { status: 'busy' });
  await busy.mon.tick();
  assert.deepEqual(busy.mon.snap.slots[0].cmds, ['finish', 'stop']);
  await busy.mon.sendCommand('a', 'stop');
  assert.deepEqual(busy.sent, [[200, { esc: true }]]);
  const ask = world(t, { status: 'waiting', extra: { waitingFor: 'dialog open' } });
  await ask.mon.tick();
  assert.deepEqual(ask.mon.snap.slots[0].cmds, ['stop']);
  const shell = world(t, { status: 'shell' });
  await shell.mon.tick();
  assert.deepEqual(shell.mon.snap.slots[0].cmds, ['resume']);
});

test('모니터: 래퍼 확인이 안 되면 보내지 않고 로그 · dry-run 은 로그만 · 입력 실패도 로그', async (t) => {
  const bad = world(t, { wrapper: wrapperRow({ cmdline: 'node other.js' }) });
  await bad.mon.tick();
  assert.deepEqual(await bad.mon.sendCommand('a', 'resume'), { ok: false, status: 409, error: '명령줄 다름' });
  assert.deepEqual(bad.sent, []);
  assert.deepEqual(acts(bad.events).at(-1), ['작업 재개 안 함', 'a', '명령줄 다름']);
  const dry = world(t, { dryRun: true });
  await dry.mon.tick();
  assert.deepEqual(await dry.mon.sendCommand('a', 'resume'), { ok: true, dryRun: true });
  assert.deepEqual(dry.sent, []);
  const fail = world(t, { input: async () => Promise.reject(Object.assign(new Error('x'), { code: 'attach' })) });
  await fail.mon.tick();
  assert.equal((await fail.mon.sendCommand('a', 'resume')).error, 'input');
  assert.deepEqual(acts(fail.events).at(-1), ['작업 재개 실패', 'a', 'attach']);
});

test('모니터: 같은 슬롯에 같은 명령을 보내는 중이면 받지 않는다 — 두 요청이 같은 점검을 보고 둘 다 입력까지 가던 것 (webcode#11 · 2026-12-02)', async (t) => {
  const w = world(t);
  await w.mon.tick();
  const [r1, r2] = await Promise.all([w.mon.sendCommand('a', 'resume'), w.mon.sendCommand('a', 'resume')]);
  assert.deepEqual([r1, r2], [{ ok: true }, { ok: false, status: 409, error: '보내는 중' }]);
  assert.equal(w.sent.length, 1, '글은 한 번만');
  assert.deepEqual(await w.mon.sendCommand('a', 'resume'), { ok: true }, '끝난 뒤에는 다시 받는다');
  assert.equal(w.sent.length, 2);
});

test('모니터 전체: 지금 보낼 수 있는 세션에만', async (t) => {
  const w = world(t, { status: 'busy' });
  await w.mon.tick();
  assert.deepEqual(await w.mon.sendCommandAll('resume'), { ok: false, status: 409, error: '보낼 세션 없음' });
  assert.deepEqual(await w.mon.sendCommandAll('finish'), { ok: true, done: ['a'], failed: [] });
  assert.deepEqual(w.sent, [[200, { text: w.cfg.commandPrompts.finish, enter: true }]]);
  assert.equal((await w.mon.sendCommandAll('rm')).status, 400);
});

test('자동 전환 · 재부팅 후 이어서 진행: 바꾸면 화면이 읽는 묶음에 바로 (다음 점검을 기다리지 않음)', async (t) => {
  const w = world(t);
  await w.mon.tick();
  assert.equal(w.mon.snap.mode.autoSwitch, true);
  let kicked = 0;
  w.mon.kick = () => kicked++;
  w.mon.mode.setAutoSwitch(false);
  w.mon.syncSnapFlags();
  assert.equal(w.mon.snap.mode.autoSwitch, false, '바로 보인다');
  w.mon.setResumeOnBoot(true);
  assert.equal(w.mon.snap.settings.resumePromptOnBoot, true);
  assert.ok(kicked >= 2, '한 번 더 점검도 한다');
});

/* ───── 번호 카드 시작 (SPEC 18.2 · 2026-12-13) ───── */
const CARD = { slot: 'a', text: '카드 {n}번 진행해줘 (화면에서 승인)' };
const cardWorld = (t, o = {}) => world(t, { ...o, config: { cardCommand: o.card === undefined ? CARD : o.card } });

test('번호 카드: 쉬는 세션(셸만 도는 것 포함)의 탭에 정해 둔 문장에 번호만 끼워 친다 · 화면의 명령에는 없다', async (t) => {
  for (const status of ['idle', 'shell']) {
    const w = cardWorld(t, { status });
    await w.mon.tick();
    assert.deepEqual(await w.mon.sendCard('a', 3), { ok: true });
    assert.deepEqual(w.sent, [[200, { text: '카드 3번 진행해줘 (화면에서 승인)', enter: true }]]);
    assert.deepEqual(acts(w.events).at(-1), ['카드 시작', 'a', '3번']);
    assert.deepEqual(w.mon.snap.slots.find((v) => v.id === 'a').cmds, ['resume']);
    assert.equal((await w.mon.sendCommand('a', 'card')).status, 400, '대시보드 명령으로는 못 부른다');
  }
});

test('번호 카드: 글은 어디에도 못 넣는다 — 1 ~ 99999 정수만 · 설정에 적힌 세션만 · 설정이 없으면 꺼짐', async (t) => {
  const w = cardWorld(t);
  await w.mon.tick();
  for (const n of [0, -1, 100000, 1.5, '3', '3\r/clear', null, undefined, [3], { n: 3 }, NaN]) assert.deepEqual(await w.mon.sendCard('a', n), { ok: false, status: 400, error: 'n' }, String(n));
  assert.equal((await w.mon.sendCard('b', 3)).status, 404, '다른 세션');
  assert.equal((await w.mon.sendCard('없음', 3)).status, 404);
  const off = cardWorld(t, { card: null });
  await off.mon.tick();
  assert.equal((await off.mon.sendCard('a', 3)).status, 404, '기본은 꺼짐');
  assert.deepEqual([w.sent, off.sent], [[], []]);
});

test('번호 카드: 응답 중 · 답 대기 · 압축 중 · 한도 · 꺼짐이면 치지 않고 까닭을 준다 · 로그는 안 남긴다', async (t) => {
  const why = async (w) => {
    await w.mon.tick();
    const before = acts(w.events).length;
    const r = await w.mon.sendCard('a', 3);
    await w.mon.sendCard('a', 3);
    assert.deepEqual(w.sent, [], '아무것도 치지 않는다');
    assert.equal(acts(w.events).length, before, '로그 없음');
    assert.deepEqual([r.ok, r.status], [false, 409]);
    return r.why;
  };
  assert.equal(await why(cardWorld(t, { status: 'busy' })), 'busy');
  assert.equal(await why(cardWorld(t, { status: 'waiting', extra: { waitingFor: 'dialog open' } })), 'ask');
  const compact = cardWorld(t);
  compact.mon.state.slots.a.compactWatch = { since: Date.now(), deadline: Date.now() + 60_000 };
  assert.equal(await why(compact), 'busy');
  const off = cardWorld(t, { card: { ...CARD, slot: 'b' } }); // 안 떠 있는 슬롯
  await off.mon.tick();
  assert.deepEqual(await off.mon.sendCard('b', 3), { ok: false, status: 409, why: 'off' });
  // 한도: 점검이 만든 화면 값에 한도로 멈춘 것을 얹어 본다 (걸려 있는 동안)
  const lim = cardWorld(t);
  await lim.mon.tick();
  const view = lim.mon.viewById.bind(lim.mon);
  lim.mon.viewById = (id) => ({ ...view(id), status: 'limit' });
  assert.equal(await why(lim), 'limit');
});

test('번호 카드: 점검 뒤에 질문 창이 떴으면 치기 직전에 다시 보고 안 친다', async (t) => {
  const w = cardWorld(t);
  await w.mon.tick();
  const f = path.join(w.home, 'sessions', '100.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), status: 'waiting', waitingFor: 'permission prompt' }));
  assert.equal((await w.mon.sendCard('a', 3)).why, 'ask');
  assert.deepEqual(w.sent, []);
});

test('번호 카드: 두 부탁이 겹치거나 친 직후(5초)면 busy — 한 번만 친다', async (t) => {
  const w = cardWorld(t);
  await w.mon.tick();
  const [r1, r2] = await Promise.all([w.mon.sendCard('a', 3), w.mon.sendCard('a', 4)]);
  assert.deepEqual([r1, r2], [{ ok: true }, { ok: false, status: 409, why: 'busy' }]);
  assert.equal((await w.mon.sendCard('a', 4)).why, 'busy');
  assert.equal(w.sent.length, 1);
});

test('번호 카드: 탭 확인이 안 되면 off · 로그는 같은 까닭이면 한 번만 · dry-run 은 로그만 · 입력 실패는 500', async (t) => {
  const bad = cardWorld(t, { wrapper: wrapperRow({ cmdline: 'node other.js' }) });
  await bad.mon.tick();
  for (let i = 0; i < 3; i++) assert.deepEqual(await bad.mon.sendCard('a', 3), { ok: false, status: 409, why: 'off' });
  assert.deepEqual(acts(bad.events).filter((e) => e[0].startsWith('카드')), [['카드 시작 안 함', 'a', '명령줄 다름']]);
  const dry = cardWorld(t, { dryRun: true });
  await dry.mon.tick();
  assert.deepEqual(await dry.mon.sendCard('a', 3), { ok: true, dryRun: true });
  const fail = cardWorld(t, { input: async () => Promise.reject(Object.assign(new Error('x'), { code: 'attach' })) });
  await fail.mon.tick();
  assert.deepEqual(await fail.mon.sendCard('a', 3), { ok: false, status: 500, error: 'input' });
  assert.deepEqual([bad.sent, dry.sent], [[], []]);
});
