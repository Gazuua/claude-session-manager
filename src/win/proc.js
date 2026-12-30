'use strict';
/* 프로세스 정보 — 읽기 전용 (데몬은 reader 로: 도우미에 묻고 못 물으면 여기의 PowerShell 로 · 사람이 부르는 bin 도구는 바로 PowerShell). 프로세스를 끄는 코드는 여기 두지 않는다
 * (끄는 곳은 win/kill.js 의 확인을 거친 한 곳뿐 · SPEC 8 · 수용 기준 A8 · test/safety.test.js 가 지킨다) */
const path = require('node:path');
const { execFile } = require('node:child_process');

/** 프로세스가 있는지만 본다.
 *  process.kill(pid, 0) 은 Windows 에서 상태 확인만 한다 (libuv uv__kill: signum 0 = GetExitCodeProcess).
 *  0 말고 다른 신호는 절대 쓰지 않는다 — Windows 에서는 SIGTERM · SIGINT 도 TerminateProcess 다 */
function pidExists(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM'; // 있는데 권한이 없음
  }
}

/** PowerShell 한 번으로 여러 pid 의 실제 시작 시각(FILETIME) · 이름 · 부모 pid 를 읽는다.
 *  Get-Process 의 StartTime.ToFileTime() 은 세션 목록의 procStart 와 같은 값이다 (FINDINGS 10.2)
 *  없는 pid 는 답에 없다 (실패가 아니다 — 끝난 프로세스를 같이 물어도 나머지는 답한다) */
function queryProcesses(pids, { timeoutMs = 20000, run = runPowerShell, cmdline = false } = {}) {
  const ids = [...new Set(pids)].filter((p) => Number.isInteger(p) && p > 0);
  if (!ids.length) return Promise.resolve(new Map());
  const list = ids.join(',');
  const filter = ids.map((p) => `ProcessId=${p}`).join(' OR ');
  const script = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    '$par = @{}',
    '$cmd = @{}',
    `Get-CimInstance Win32_Process -Filter "${filter}" | ForEach-Object { $par[[int]$_.ProcessId] = $_.ParentProcessId; $cmd[[int]$_.ProcessId] = $_.CommandLine }`,
    `foreach ($id in @(${list})) {`,
    '  $p = Get-Process -Id $id',
    // 명령줄은 탭 · 줄바꿈이 들어갈 수 있어 base64(UTF-8)로
    cmdline
      ? '  if ($p) { $c = if ($cmd[$id]) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($cmd[$id])) } else { "" }; "{0}`t{1}`t{2}`t{3}`t{4}" -f $p.Id, $p.StartTime.ToFileTime(), $p.ProcessName, $par[$id], $c }'
      : '  if ($p) { "{0}`t{1}`t{2}`t{3}" -f $p.Id, $p.StartTime.ToFileTime(), $p.ProcessName, $par[$id] }',
    '}',
    'exit 0', // 없는 pid 가 마지막이면 Get-Process 의 실패가 끝 코드 1 로 남아 조회 전체가 실패로 돌아왔다 (2026-12-05 · 있는 것만 답하면 된다)
  ].join('\n');
  return run(script, timeoutMs).then(parseQuery);
}

function parseQuery(out) {
  const m = new Map();
  for (const line of String(out).split(/\r?\n/)) {
    const [id, start, name, ppid, cmd] = line.split('\t');
    if (!/^\d+$/.test(id || '') || !/^\d+$/.test(start || '')) continue;
    const r = { start, name: name || '', ppid: /^\d+$/.test(ppid || '') ? Number(ppid) : null };
    if (cmd !== undefined) r.cmdline = cmd ? Buffer.from(cmd.trim(), 'base64').toString('utf8') : '';
    m.set(Number(id), r);
  }
  return m;
}

/** 시작 시각(FILETIME 글자) → µs 까지의 BigInt · 모르면 null
 *  프로세스 표(CIM CreationDate)는 µs 에서 잘려 끝자리가 0 이고 조회(Get-Process StartTime)는 100ns 까지다
 *  (같은 프로세스가 표 134406405636439840 · 조회 134406405636439847 — 열에 아홉이 다르다 · 2026-12-02 리뷰)
 *  → 둘을 견주거나 앞뒤를 볼 때는 이것으로 µs 에 맞춘다 */
function startUs(ft) {
  return typeof ft === 'string' && /^\d{10,20}$/.test(ft) ? BigInt(ft) / 10n : null;
}

/** 자식이 부모보다 먼저 떴다 = 그 부모의 자식이 아니다 (부모가 끝난 뒤 그 pid 를 다시 쓴 프로세스 · lib/proctree.js 와 같은 규칙)
 *  시작 시각을 모르면 false (가르지 않는다) */
function startedBefore(child, parent) {
  const c = startUs(child && child.start);
  const p = startUs(parent && parent.start);
  return c !== null && p !== null && c < p;
}

/** 프로세스 표 전체 (pid → 이름 · 부모 · 명령줄 · 시작 시각 ms) — 백그라운드 셸 찾기용 (shells.js · 읽기만)
 *  명령줄은 base64(UTF-8) 로 받는다 (탭 · 줄바꿈) · 시작 시각은 µs 까지다 (startUs) */
function processTable({ timeoutMs = 20000, run = runPowerShell } = {}) {
  const script = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    'Get-CimInstance Win32_Process | ForEach-Object {',
    '  $c = if ($_.CommandLine) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($_.CommandLine)) } else { "" }',
    '  $t = if ($_.CreationDate) { $_.CreationDate.ToFileTime() } else { "" }',
    '  "{0}`t{1}`t{2}`t{3}`t{4}" -f $_.ProcessId, $_.ParentProcessId, $_.Name, $t, $c',
    '}',
  ].join('\n');
  return run(script, timeoutMs).then(parseTable);
}

function parseTable(out) {
  const m = new Map();
  for (const line of String(out).split(/\r?\n/)) {
    const [id, ppid, name, ft, cmd] = line.split('\t');
    if (!/^\d+$/.test(id || '')) continue;
    const startMs = /^\d{10,20}$/.test(ft || '') ? Number(BigInt(ft) / 10000n - 11644473600000n) : null;
    m.set(Number(id), {
      start: /^\d{10,20}$/.test(ft || '') ? ft : null,
      name: name || '',
      ppid: /^\d+$/.test(ppid || '') ? Number(ppid) : null,
      startMs,
      cmdline: cmd ? Buffer.from(cmd.trim(), 'base64').toString('utf8') : '',
    });
  }
  return m;
}

/** 프로세스 읽기의 앞문 (데몬 · SPEC 14.17): 도우미(win/helper.js · 10ms)에 묻고, 못 물으면 PowerShell 로 (0.4초 ~) — 답의 모양은 같다
 *  끌 대상 확인이 이것을 쓴다 → 도우미가 안 되는 PC 에서도 전과 같이 된다 */
function reader(helper, { query = queryProcesses, table = processTable } = {}) {
  return {
    query: async (pids, o = {}) => {
      const ids = [...new Set(pids)].filter((p) => Number.isInteger(p) && p > 0);
      if (!ids.length) return new Map();
      const r = await helper.ask('query', { pids: ids, cmdline: !!o.cmdline });
      if (!Array.isArray(r)) return query(pids, o);
      return new Map(r.map(([pid, start, name, ppid, cmdline]) => [pid, { start, name, ppid, ...(o.cmdline ? { cmdline } : {}) }]));
    },
    table: async (o) => {
      const r = await helper.ask('procs');
      if (!Array.isArray(r)) return table(o);
      return new Map(
        r.map(([pid, start, name, ppid, cmdline]) => {
          const ft = BigInt(start);
          return [pid, { start: ft ? String((ft / 10n) * 10n) : null, name, ppid, startMs: ft ? Number(ft / 10000n - 11644473600000n) : null, cmdline }]; // 시작은 µs 까지 (PowerShell 로 읽은 표와 같다 · startUs)
        }),
      );
    },
  };
}

/** 탭의 셸 프로세스 이름 (PowerShell 7 · Windows PowerShell 5.1 · 확장자 없이) — 셸 탭 확인 · 끌 대상의 부모 확인 · 셸 등록이 같이 쓴다 */
const SHELL_NAME_RE = /^(pwsh|powershell)$/i;

/** Windows PowerShell 5.1 — 늘 있는 것을 자리로 부른다 (PATH 에 기대지 않는다: PATH 가 빈약하거나 바뀌어도 같은 것이 돈다)
 *  PowerShell 7(pwsh)로 바꾸지 않는다: 설치돼 있지 않을 수 있고, 여기 쓰는 것(CIM 조회 · Add-Type)은 5.1 로 충분하며 시작도 빠르다 */
const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/** 5.1 에 넘길 환경 변수: PSModulePath 에서 PowerShell 7 의 모듈 폴더(…\PowerShell\…)를 뺀다
 *  PowerShell 7 아래에서 뜬 프로세스(cmd · bash · node)가 5.1 을 부르면 7 의 모듈 폴더가 앞에 와서 5.1 의 일부 명령이 깨진다
 *  (Get-FileHash · 보안 모듈 등 · app_b 가 실제로 확인 · FINDINGS 10.28) — 여기 쓰는 명령은 해당 없지만 막아 둔다 */
function ps51Env(env = process.env) {
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'psmodulepath');
  if (!key) return env;
  const kept = String(env[key])
    .split(';')
    .filter((p) => p && !/(^|[\\/])PowerShell([\\/]|$)/i.test(p));
  return { ...env, [key]: kept.join(';') };
}

/** env = 그 PowerShell 에 넘길 환경 변수 (기본: 이 프로세스 것 · 시험이 다른 환경에서 읽은 값을 견줄 때) */
function runPowerShell(script, timeoutMs, env = process.env) {
  const enc = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile(
      POWERSHELL,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: ps51Env(env) },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });
}

module.exports = { pidExists, queryProcesses, processTable, reader, parseTable, startUs, startedBefore, runPowerShell, ps51Env, POWERSHELL, SHELL_NAME_RE };
