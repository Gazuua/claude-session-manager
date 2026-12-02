'use strict';
/* 백그라운드 셸 (status "shell") — 누가 · 무엇을 돌리는지 (FINDINGS 10.22 · SPEC 18) */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { shellTasks, evalCommand, describe, describeScript, redact } = require('../src/claude/shell-cmd.js');
const { parseTable } = require('../src/win/proc.js');
const { buildConfig } = require('../src/config.js');
const { initSlots } = require('../src/slots.js');
const { fakeHome, sessionFile, tmp, uuid } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');

// 실제로 본 Bash 도구 백그라운드 명령줄 (2026-11-12 · Claude Code 2.1.322 · 줄인 것)
const BASH =
  '"C:\\Program Files\\Git\\bin\\bash.exe" -c "source /c/Users/user/.claude/shell-snapshots/snapshot-bash-1794439273964-cggn8r.sh 2>/dev/null || true && export TEMP=\'C:\\Users\\user\\AppData\\Local\\Temp\' && shopt -u extglob 2>/dev/null || true && eval \'node -e \\"setTimeout(() => {}, 90000)\\"\' < /dev/null && pwd -P >| /c/Users/user/AppData/Local/Temp/claude-7755-cwd"';
const PS_LAUNCH =
  'C:\\WINDOWS\\System32\\cmd.exe /d /s /c ""C:\\WINDOWS\\System32\\chcp.com" 65001 >nul & "C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$__claudeCodeScript = $env:CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT; Invoke-Expression -Command $__claudeCodeScript""';

/** 가짜 프로세스 표 — start 는 실제 표처럼 µs 까지 (끝자리 0 · CIM CreationDate) */
function table(rows) {
  return new Map(rows.map(([pid, ppid, name, cmdline, startMs, start]) => [pid, { pid, ppid, name, cmdline, startMs, ...(start ? { start } : {}) }]));
}

test('eval 안의 명령을 꺼낸다 (\\" · \'\\\'\' 풀기)', () => {
  assert.equal(evalCommand(BASH), 'node -e "setTimeout(() => {}, 90000)"');
  assert.equal(evalCommand("bash -c \"eval 'echo '\\''hi'\\'' && sleep 5' < /dev/null\""), "echo 'hi' && sleep 5");
  // 실제로 본 모양: 명령 속 작은따옴표 → '\"'\"' (2026-11-12)
  assert.equal(evalCommand(`bash -c "eval 'node -e \\"require('\\"'\\"'./src/proc.js'\\"'\\"')\\"' < /dev/null"`), `node -e "require('./src/proc.js')"`);
  assert.equal(evalCommand(PS_LAUNCH), null);
});

test('로그용 글자: 경로는 끝 이름만 · 비밀은 가림 · 120자', () => {
  assert.equal(describe('"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\user\\x\\scratchpad\\status-sampler.js 7200'), 'node …/status-sampler.js 7200');
  assert.equal(describeScript('node "C:/Users/user/AppData/Local/Temp/claude/x/scratchpad/status-sampler.js" 7200'), 'node "…/status-sampler.js" 7200');
  assert.equal(describeScript('cd /c/Users/user/.workspace/app && ./bin/run.sh ~/x/y.log'), 'cd …/app && …/run.sh …/y.log');
  assert.equal(describeScript("sed -i 's/a b/c/' x.js && echo a/b"), "sed -i 's/a b/c/' x.js && echo a/b", 'sed 식 · a/b 는 경로가 아니다');
  assert.equal(redact('curl -H "Authorization: Bearer abc.def" https://x'), 'curl -H "Authorization: ***" https://x');
  assert.equal(redact('app --token abc123 --password=hunter2 api_key: zz'), 'app --token *** --password=*** api_key: ***');
  assert.equal(redact('export KEY=sk-ant-api03-AAAAbbbbCCCC'), 'export KEY=***');
  assert.equal(redact(`x ${'a'.repeat(40)} y`), 'x *** y');
  assert.equal(describeScript(`sleep 1 && ${'echo hello '.repeat(30)}`).length, 120);
});

test('claude 아래 셸만 본다: Bash 도구는 eval 명령 · PowerShell 도구는 아래에서 도는 프로그램 · MCP 서버는 빼고', () => {
  const t = table([
    [100, 1, 'claude.exe', 'claude', 1000],
    [101, 100, 'bash.exe', BASH, 2000],
    [102, 101, 'bash.exe', BASH, 2001],
    [103, 102, 'conhost.exe', 'conhost.exe 0x4', 2002],
    [104, 102, 'bash.exe', BASH, 2003],
    [105, 104, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" -e "setTimeout(() => {}, 90000)"', 2004],
    [110, 100, 'cmd.exe', PS_LAUNCH, 3000],
    [111, 110, 'conhost.exe', 'conhost.exe 0x4', 3001],
    [112, 110, 'powershell.exe', 'powershell.exe -NoProfile -Command "$__claudeCodeScript = $env:CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT"', 3002],
    [113, 112, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" C:\\w\\app\\server.js --port 3000', 3003],
    [120, 100, 'node.exe', 'node C:\\mcp\\server.js', 900],
    [130, 100, 'cmd.exe', PS_LAUNCH, 4000],
    [131, 130, 'powershell.exe', 'powershell.exe -NoProfile', 4001],
  ]);
  assert.deepEqual(shellTasks(100, t), [
    { pid: 101, start: null, shell: 'bash', what: 'node -e "setTimeout(() => {}, 90000)"', since: 2000 },
    { pid: 110, start: null, shell: 'powershell', what: 'node …/server.js --port 3000', since: 3000 },
    { pid: 130, start: null, shell: 'powershell', what: '명령 안 보임', since: 4000 },
  ]);
  assert.deepEqual(shellTasks(999, t), []);
});

test('claude 보다 먼저 뜬 셸은 그 claude 의 셸이 아니다 (끝난 부모의 pid 를 다시 씀 · 2026-12-02 리뷰)', () => {
  const t = table([
    [100, 1, 'claude.exe', 'claude', 1000, '134389000000010000'],
    [101, 100, 'bash.exe', BASH, 2000, '134389000000020000'],
    [140, 100, 'bash.exe', `bash -c "eval 'npm run old' < /dev/null"`, 500, '134389000000005000'], // 옛 부모가 남긴 셸
    [141, 140, 'node.exe', 'node old.js', 600, '134389000000006000'],
  ]);
  assert.deepEqual(
    shellTasks(100, t).map((x) => x.pid),
    [101],
  );
});

test('프로세스 표 읽기: FILETIME → ms · 명령줄 base64', () => {
  const b64 = Buffer.from('node "a b.js"', 'utf8').toString('base64');
  const m = parseTable(`12\t4\tnode.exe\t134389114587952048\t${b64}\r\n13\t\tSystem\t\t\r\njunk\n`);
  assert.equal(m.get(12).cmdline, 'node "a b.js"');
  assert.equal(m.get(12).ppid, 4);
  assert.equal(m.get(12).startMs, Number(134389114587952048n / 10000n - 11644473600000n));
  assert.equal(m.get(13).ppid, null);
  assert.equal(m.get(13).startMs, null);
  assert.equal(m.size, 2);
});

test('모니터: 셸로 들어갈 때 · 바뀔 때 · 끝날 때만 로그 · 화면 상태는 「셸」', async (t) => {
  let what = 'node -e "setTimeout(() => {}, 90000)"';
  let queries = 0;
  const k = makeMonitor(t, {
    slots: [{ id: 'a', title: 'a', dir: 'a' }],
    procTable: async () => {
      queries++;
      return table([
        [100, 1, 'claude.exe', 'claude', 0],
        [101, 100, 'bash.exe', `bash -c "eval '${what.replace(/"/g, '\\"')}' < /dev/null"`, k.getNow() - 5000],
      ]);
    },
  });
  const { mon, events, home } = k;
  const later = (ms) => k.setNow(k.getNow() + ms);
  sessionFile(home, { pid: 100, sessionId: uuid(), cwd: path.join(k.ws, 'a'), status: 'shell' });
  const shellEv = () => events.read({ limit: 50 }).filter((e) => e.action.startsWith('백그라운드 셸')).reverse().map((e) => [e.action, e.slot, e.text]);
  let snap = await mon.tick();
  assert.equal(snap.slots[0].status, 'shell');
  assert.equal(snap.slots[0].busy, true, '작업 중으로 본다 (재시작 · 교체는 기다림)');
  assert.equal(snap.slots[0].shell, 'bash · node -e "setTimeout(() => {}, 90000)"');
  assert.equal(snap.counts.shell, 1);
  later(15e3);
  await mon.tick();
  assert.equal(queries, 1, '1분 안에는 다시 읽지 않는다');
  what = 'python worker.py';
  later(60e3);
  await mon.tick();
  later(60e3);
  await mon.tick(); // 같은 내용 → 로그 안 남김
  const f = path.join(home, 'sessions', '100.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), status: 'idle' }));
  later(15e3);
  snap = await mon.tick();
  assert.equal(snap.slots[0].status, 'idle');
  assert.deepEqual(shellEv(), [
    ['백그라운드 셸', 'a', 'bash · node -e "setTimeout(() => {}, 90000)"'],
    ['백그라운드 셸', 'a', 'bash · python worker.py'],
    ['백그라운드 셸 끝', 'a', '3분'],
  ]);
});

test('모니터: 셸 확인 실패 경고는 풀리면 지운다 → 다시 나면 다시 남긴다 (리뷰 2026-12-02 · 전에는 데몬을 다시 띄울 때까지 없었다)', async (t) => {
  let fail = true;
  const k = makeMonitor(t, {
    slots: [{ id: 'a', title: 'a', dir: 'a' }],
    procTable: async () => {
      if (fail) throw Object.assign(new Error('x'), { code: 'ETIMEDOUT' });
      return table([[100, 1, 'claude.exe', 'claude', 0]]);
    },
  });
  sessionFile(k.home, { pid: 100, sessionId: uuid(), cwd: path.join(k.ws, 'a'), status: 'shell' });
  const warns = () => k.events.read({ level: 'warn', limit: 50 }).filter((e) => e.action === '셸 확인 실패').length;
  await k.mon.tick();
  k.setNow(k.getNow() + 61e3);
  await k.mon.tick();
  assert.equal(warns(), 1, '이어지는 동안은 한 번');
  fail = false;
  k.setNow(k.getNow() + 61e3);
  await k.mon.tick();
  fail = true;
  k.setNow(k.getNow() + 61e3);
  await k.mon.tick();
  assert.equal(warns(), 2, '풀렸다가 다시 나면 다시');
});

/* ───── 셸 종료 (대시보드) ───── */
const { verifyShell } = require('../src/win/kill.js');

function shellWorld(t, { dryRun = false } = {}) {
  const home = fakeHome(t);
  const data = tmp(t, 'csm-sk-');
  const WS = 'C:\\w';
  const cfg = buildConfig({ workspace: WS, claudeHome: home, dataDir: data, dryRun, defaultSlots: [{ id: 'a', title: 'a', dir: 'a' }] });
  const CS = '134389000000000107';
  sessionFile(home, { pid: 100, sessionId: uuid(), cwd: path.join(WS, 'a'), status: 'shell', procStart: CS });
  // 조회(Get-Process)는 100ns 까지 — 화면이 보내는 값은 프로세스 표(CIM) 것이라 µs 까지다 (101 → '134389000000001230')
  const procs = new Map([
    [100, { start: CS, name: 'claude', ppid: 50 }],
    [101, { start: '134389000000001237', name: 'bash', ppid: 100 }],
    [120, { start: '134389000000001207', name: 'node', ppid: 100 }],
    [130, { start: '134389000000001303', name: 'bash', ppid: 999 }],
    [140, { start: '134388000000000141', name: 'bash', ppid: 100 }], // claude 보다 먼저 뜸 — 끝난 옛 부모의 pid 를 다시 씀
  ]);
  const query = async (pids) => new Map(pids.filter((p) => procs.has(p)).map((p) => [p, procs.get(p)]));
  return { cfg, home, data, WS, CS, procs, query };
}

test('verifyShell: 그 슬롯 claude 바로 아래 셸 · 시작 시각이 같을 때만', async (t) => {
  const w = shellWorld(t);
  const slot = initSlots(w.cfg)[0];
  const entry = { pid: 100, procStart: w.CS };
  const v = (pid, start, over = {}) => verifyShell({ cfg: w.cfg, slot, entry, pid, start, query: w.query, ...over });
  assert.deepEqual(await v(101, '134389000000001230'), { ok: true, pid: 101, claudePid: 100 }, '표의 값(µs) = 조회 값(100ns)을 µs 로 자른 것');
  assert.deepEqual(await v(101, '134389000000001237'), { ok: true, pid: 101, claudePid: 100 });
  assert.equal((await v(101, '134389000000001240')).why, '시작 시각 다름', '1µs 라도 다르면 남');
  assert.equal((await v(101, '134389000000000999')).why, '시작 시각 다름', 'pid 를 다른 프로세스가 다시 씀');
  assert.equal((await v(120, '134389000000001200')).why, '셸 아님', 'MCP 서버 같은 것은 끄지 않는다');
  assert.equal((await v(130, '134389000000001300')).why, '부모 다름', '다른 세션의 셸');
  assert.equal((await v(140, '134388000000000140')).why, '부모 다름 · 먼저 뜸', 'ppid 는 맞아도 claude 보다 먼저 뜬 셸은 남의 것');
  assert.equal((await v(777, '134389000000000777')).why, '이미 끝남');
  assert.equal((await v(100, w.CS)).why, 'pid', 'claude 자신은 아니다');
  w.procs.set(100, { start: '134389000000000555', name: 'claude', ppid: 50 });
  assert.equal((await v(101, '134389000000001230')).why, 'claude 다름');
  const other = { ...slot, dir: 'b' };
  assert.equal((await verifyShell({ cfg: w.cfg, slot: other, entry, pid: 101, start: '134389000000001230', query: w.query })).why, '폴더 다름');
  assert.equal((await verifyShell({ cfg: w.cfg, slot, entry: null, pid: 101, start: '1343890000000001', query: w.query })).why, '세션 없음');
});

async function shellMonitor(t, w) {
  const k = makeMonitor(t, {
    cfg: w.cfg,
    procQuery: w.query,
    // 실제 표 모양: 시작 시각은 µs 까지 (조회 값 …1237 → 표 …1230)
    procTable: async () =>
      table([
        [100, 50, 'claude.exe', 'claude', 0, '134389000000000100'],
        [101, 100, 'bash.exe', `bash -c "eval 'npm run dev' < /dev/null"`, k.getNow() - 600e3, '134389000000001230'],
      ]),
  });
  await k.mon.tick();
  return { mon: k.mon, events: k.events, kills: k.calls.kills };
}

test('모니터 셸 종료: 화면에 셸 목록 · 확인 뒤 끄고 로그 · 확인이 안 되면 끄지 않고 로그', async (t) => {
  const w = shellWorld(t);
  const { mon, events, kills } = await shellMonitor(t, w);
  const v = mon.snap.slots[0];
  assert.equal(v.status, 'shell');
  assert.deepEqual(v.shells.map((x) => [x.pid, x.start, x.shell, x.what]), [[101, '134389000000001230', 'bash', 'npm run dev']]);
  assert.deepEqual(await mon.killShell('a', { pid: 101, start: '134389000000000999' }), { ok: false, status: 409, error: '시작 시각 다름' });
  assert.deepEqual(kills, []);
  assert.deepEqual(await mon.killShell('a', { pid: 101, start: '134389000000001230' }), { ok: true });
  assert.deepEqual(kills, [101]);
  const ev = events.read({ limit: 20 }).filter((e) => e.action.startsWith('셸 종료')).reverse().map((e) => [e.action, e.slot, e.text]);
  assert.deepEqual(ev, [
    ['셸 종료 안 함', 'a', '시작 시각 다름 · bash · npm run dev · 10분'],
    ['셸 종료', 'a', 'bash · npm run dev · 10분'],
  ]);
  assert.equal((await mon.killShell('zz', { pid: 101, start: '134389000000001230' })).status, 404);
});

test('모니터 셸 종료: dry-run 이면 끄지 않고 로그만', async (t) => {
  const w = shellWorld(t, { dryRun: true });
  const { mon, events, kills } = await shellMonitor(t, w);
  assert.deepEqual(await mon.killShell('a', { pid: 101, start: '134389000000001230' }), { ok: true, dryRun: true });
  assert.deepEqual(kills, []);
  assert.ok(events.read({ limit: 20 }).some((e) => e.action === '셸 종료 (dry-run)'));
});
