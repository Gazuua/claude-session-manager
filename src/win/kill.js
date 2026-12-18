'use strict';
/* 프로세스 끄기 — 이 데몬에서 프로세스를 끄는 곳은 여기 하나뿐이다 (test/safety.test.js 가 지킨다 · SPEC 8 · 수용 기준 A8)
 * - 끄기 전 확인: 관리 슬롯의 것인지 (세션 목록 pid · 실제 시작 시각 · cwd = 슬롯 폴더 · 이름 · 부모) — 하나라도 다르면 끄지 않는다
 *   부모는 pid 만 보지 않는다: 자식보다 늦게 뜬 「부모」는 끝난 부모의 pid 를 다시 쓴 남이다 (startedBefore · 2026-12-02 리뷰)
 *   · verifyTarget       래퍼 탭의 claude (재시작 · 빼기)
 *   · verifyLegacyTarget 래퍼 없이 뜬 기존 탭 (교체 · SPEC 11)
 *   · verifyEnd          재시작 · 끄기 · 빼기의 대상: 탭의 claude · 백그라운드로 넘어간 대화면 그 작업 (verifyBg — 끄지 않고 claude stop 으로 멈춘다 · SPEC 10.5)
 *   · verifyShell        세션의 백그라운드 셸 (대시보드 셸 종료 · SPEC 18)
 * - 끄는 방법: taskkill /PID <pid> /T /F (하위 프로세스도 같이 · 의도된 동작)
 *   예외 하나: 기존 탭 교체에서 「cmd /k claude」 탭의 cmd 는 종료 코드 0 으로 (exitZero · 탭이 닫히게 · FINDINGS 10.16) */
const { execFile } = require('node:child_process');
const { queryProcesses, runPowerShell, startUs, startedBefore, SHELL_NAME_RE } = require('./proc.js');
const { readSessionFile, JOB_RE } = require('../claude/registry.js');
const { normDir } = require('../lib/paths.js');
const { SHELL_RE } = require('../claude/shell-cmd.js');
const { slotPath } = require('../slots.js');

const isPid = (v) => Number.isInteger(v) && v > 0;

/** 끌 대상 확인 — 하나라도 다르면 끄지 않는다
 *  부모는 둘 중 하나여야 한다: 등록된 래퍼(띄우는 프로그램 · node bin/tab.js) · 또는 셸 탭의 등록된 셸(손으로 띄운 claude · SPEC 10)
 *  셸이 부모일 때는 그 셸을 다시 본다 (실제 시작 시각 = 등록 값 · 이름 pwsh — pid 재사용 막기) */
async function verifyTarget({ cfg, slot, st, query = queryProcesses, readSession = readSessionFile }) {
  const pid = st && st.claudePid;
  if (!Number.isInteger(pid) || pid <= 0) return { ok: false, why: '등록된 claude 없음' };
  const hasShell = isPid(st.shellPid) && !!st.shellStart;
  if (!isPid(st.wrapperPid) && !hasShell) return { ok: false, why: '래퍼 없음' };
  const sess = readSession(cfg.claudeHome, pid);
  if (!sess || sess.pid !== pid) return { ok: false, why: '세션 목록에 없음' };
  if (sess.entrypoint !== 'cli') return { ok: false, why: '대화형 아님' };
  if (normDir(sess.cwd) !== normDir(slotPath(cfg, slot))) return { ok: false, why: '폴더 다름' };
  let real;
  try {
    real = (await query([pid])).get(pid);
  } catch {
    return { ok: false, why: '프로세스 확인 실패' };
  }
  if (!real) return { ok: false, why: '프로세스 없음' };
  if (real.start !== sess.procStart) return { ok: false, why: '시작 시각 다름' };
  if (!/^claude$/i.test(real.name)) return { ok: false, why: '이름 다름' };
  if (isPid(st.wrapperPid) && real.ppid === st.wrapperPid) return { ok: true, pid, sessionId: sess.sessionId };
  if (hasShell && real.ppid === st.shellPid) {
    let sh;
    try {
      sh = (await query([st.shellPid])).get(st.shellPid);
    } catch {
      return { ok: false, why: '프로세스 확인 실패' };
    }
    if (!sh || sh.start !== st.shellStart || !SHELL_NAME_RE.test(sh.name) || startedBefore(real, sh)) return { ok: false, why: '셸 다름' };
    return { ok: true, pid, sessionId: sess.sessionId, byHand: true };
  }
  return { ok: false, why: '부모 다름' };
}

/** 백그라운드로 넘어간 대화(Claude Code 의 bg 세션 · FINDINGS 10.70)를 멈추기 전 확인 — 그 프로세스를 끄지 않고 작업 번호로 멈춘다 (claude/jobs.js stopJob)
 *  세션 목록과 pid · 실제 시작 시각 · cwd = 슬롯 폴더 · kind bg · 작업 번호가 같아야 한다 (미리 띄워 둔 빈 세션 spare 는 아니다) · 이름 claude */
async function verifyBg({ cfg, slot, entry, query = queryProcesses, readSession = readSessionFile }) {
  if (!entry || !isPid(entry.pid) || entry.kind !== 'bg' || !JOB_RE.test(entry.jobId || '')) return { ok: false, why: '백그라운드 세션 없음' };
  const sess = readSession(cfg.claudeHome, entry.pid);
  if (!sess || sess.pid !== entry.pid || sess.procStart !== entry.procStart) return { ok: false, why: '세션 목록과 다름' };
  if (sess.entrypoint !== 'cli' || sess.kind !== 'bg' || sess.spare === true || sess.jobId !== entry.jobId) return { ok: false, why: '백그라운드 세션 아님' };
  if (normDir(sess.cwd) !== normDir(slotPath(cfg, slot))) return { ok: false, why: '폴더 다름' };
  let real;
  try {
    real = (await query([entry.pid])).get(entry.pid);
  } catch {
    return { ok: false, why: '프로세스 확인 실패' };
  }
  if (!real) return { ok: false, why: '프로세스 없음' };
  if (real.start !== sess.procStart) return { ok: false, why: '시작 시각 다름' };
  if (!/^claude$/i.test(real.name)) return { ok: false, why: '이름 다름' };
  return { ok: true, job: entry.jobId, sessionId: sess.sessionId };
}

/** 끝낼 대상 (재시작 · 끄기 · 빼기 — 하나라도 다르면 아무것도 하지 않는다) → { ok, pid: 끌 claude | null, job: 멈출 작업 번호 | null, sessionId: 이어 갈 대화 }
 *  bg = 그 슬롯의 대화가 백그라운드로 넘어갔는가 (engine/views.js · registry.js matchSlots): 없으면 탭의 claude 하나 (verifyTarget 그대로)
 *    tab  = 탭의 claude 가 그 작업을 보여 주는 중 → 작업을 멈추고 그 claude 도 끈다      only = 탭 없이 돈다 → 작업만 멈춘다
 *    lost = 맡겨 둔 작업이 없어졌다 → 탭의 claude 만 끈다
 *  이어 갈 대화는 슬롯이 아는 ID 다 (띄울 때 넘어간 쪽을 따라간다 · claude/launchplan.js sessionFor) */
async function verifyEnd({ cfg, slot, st, bg = null, entry = null, query = queryProcesses, readSession = readSessionFile }) {
  if (!bg) return verifyTarget({ cfg, slot, st, query, readSession });
  const out = { ok: true, pid: null, job: null, sessionId: (st && st.sessionId) || null };
  if (bg !== 'lost') {
    const b = await verifyBg({ cfg, slot, entry, query, readSession });
    if (!b.ok) return b;
    out.job = b.job;
  }
  if (bg !== 'only') {
    const t = await verifyTarget({ cfg, slot, st, query, readSession });
    if (!t.ok) return t;
    out.pid = t.pid;
    if (t.byHand) out.byHand = true; // 손으로 띄운 claude (끈 뒤 탭 정리 · nudge.js tidy)
  }
  return out;
}

/** 기존 탭(래퍼 없이 뜬 탭 · SPEC 11 기존 탭 교체)의 끌 대상 확인
 *  claude: 세션 목록과 PID · cwd · 시작 시각 · entrypoint 일치 · 이름 claude
 *  부모가 cmd.exe 이고 명령줄이 「cmd /k claude …」 → cmd 째로 끈다 (탭이 정리됨) · 부모가 PowerShell → claude 만 끈다 (탭은 사용자 것)
 *  그 부모의 부모가 Windows Terminal 이어야 한다 (다른 곳에서 띄운 claude 는 건드리지 않는다) */
async function verifyLegacyTarget({ cfg, slot, entry, query = queryProcesses, readSession = readSessionFile }) {
  if (!entry || !Number.isInteger(entry.pid)) return { ok: false, why: '세션 없음' };
  const sess = readSession(cfg.claudeHome, entry.pid);
  if (!sess || sess.pid !== entry.pid || sess.procStart !== entry.procStart) return { ok: false, why: '세션 목록과 다름' };
  if (sess.entrypoint !== 'cli') return { ok: false, why: '대화형 아님' };
  if (normDir(sess.cwd) !== normDir(slotPath(cfg, slot))) return { ok: false, why: '폴더 다름' };
  let real;
  let parent;
  let grand;
  try {
    real = (await query([entry.pid])).get(entry.pid);
    if (!real) return { ok: false, why: '프로세스 없음' };
    if (real.start !== sess.procStart) return { ok: false, why: '시작 시각 다름' };
    if (!/^claude$/i.test(real.name)) return { ok: false, why: '이름 다름' };
    parent = real.ppid ? (await query([real.ppid], { cmdline: true })).get(real.ppid) : null;
    if (!parent) return { ok: false, why: '부모 없음' };
    if (startedBefore(real, parent)) return { ok: false, why: '부모 다름 · 늦게 뜸' };
    grand = parent.ppid ? (await query([parent.ppid])).get(parent.ppid) : null;
  } catch {
    return { ok: false, why: '프로세스 확인 실패' };
  }
  if (!grand || !/^WindowsTerminal$/i.test(grand.name)) return { ok: false, why: 'WT 탭 아님' };
  if (startedBefore(parent, grand)) return { ok: false, why: 'WT 탭 아님 · 늦게 뜸' };
  if (/^cmd$/i.test(parent.name)) {
    if (!/^\s*"?cmd(\.exe)?"?\s+\/k\s+claude\b/i.test(parent.cmdline || '')) return { ok: false, why: 'cmd 명령줄 다름' };
    return { ok: true, killPid: real.ppid, killStart: parent.start, kind: 'cmd', claudePid: entry.pid, sessionId: sess.sessionId };
  }
  if (SHELL_NAME_RE.test(parent.name)) return { ok: true, killPid: entry.pid, kind: 'shell', claudePid: entry.pid, sessionId: sess.sessionId };
  return { ok: false, why: `부모 ${parent.name}` };
}

/** 백그라운드 셸 끄기 전 확인 (대시보드 「셸 종료」 · SPEC 18 · 사용자 요청 2026-11-12)
 *  관리 슬롯 세션의 일부만 끈다: 그 슬롯의 claude 바로 아래 셸과 그 아래
 *  claude: 세션 목록 pid · 시작 시각(procStart) · cwd = 슬롯 폴더 · 대화형 · 이름 claude
 *  셸: 지금 프로세스 표에서 pid 가 있고 · 실제 시작 시각 = 화면에 보낸 값(pid 재사용 막기) · 셸 프로그램 · 부모 = 그 claude (그보다 늦게 뜸)
 *  화면에 보낸 시작 시각은 프로세스 표 것이라 µs 까지다 → µs 로 맞춰 견준다 (startUs · 100ns 째로 견주면 열에 아홉이 「다름」이었다) */
async function verifyShell({ cfg, slot, entry, pid, start, query = queryProcesses, readSession = readSessionFile }) {
  if (!entry || !Number.isInteger(entry.pid)) return { ok: false, why: '세션 없음' };
  if (!Number.isInteger(pid) || pid <= 4 || pid === entry.pid) return { ok: false, why: 'pid' };
  if (typeof start !== 'string' || !/^\d{10,20}$/.test(start)) return { ok: false, why: '시작 시각 없음' };
  const sess = readSession(cfg.claudeHome, entry.pid);
  if (!sess || sess.pid !== entry.pid || sess.procStart !== entry.procStart) return { ok: false, why: '세션 목록과 다름' };
  if (sess.entrypoint !== 'cli') return { ok: false, why: '대화형 아님' };
  if (normDir(sess.cwd) !== normDir(slotPath(cfg, slot))) return { ok: false, why: '폴더 다름' };
  let m;
  try {
    m = await query([entry.pid, pid]);
  } catch {
    return { ok: false, why: '프로세스 확인 실패' };
  }
  const c = m.get(entry.pid);
  if (!c || c.start !== sess.procStart || !/^claude$/i.test(c.name)) return { ok: false, why: 'claude 다름' };
  const s = m.get(pid);
  if (!s) return { ok: false, why: '이미 끝남' };
  if (startUs(s.start) === null || startUs(s.start) !== startUs(start)) return { ok: false, why: '시작 시각 다름' };
  if (!SHELL_RE.test(s.name)) return { ok: false, why: '셸 아님' };
  if (s.ppid !== entry.pid) return { ok: false, why: '부모 다름' };
  if (startedBefore(s, c)) return { ok: false, why: '부모 다름 · 먼저 뜸' };
  return { ok: true, pid, claudePid: entry.pid };
}

/** taskkill 이 끈 프로세스들 (출력의 줄마다 「PID n (부모 PID m)」 — 말은 Windows 언어를 따르니 숫자만 읽는다) → [{ pid, ppid }] */
function killedOf(stdout) {
  const out = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const n = line.match(/\d+/g);
    if (n && n.length >= 2) out.push({ pid: Number(n[0]), ppid: Number(n[1]) });
  }
  return out;
}

/** 그 프로세스와 그 아래 (taskkill /T /F) — 무엇을 껐는지 데몬 로그에 한 줄 (회사 PC 에서 끈 세션 말고 다른 탭이 같이 죽었는데 무엇이 꺼졌는지 남은 것이 없었다 · FINDINGS 10.75) */
function killTree(pid, { log = (s) => console.log(s) } = {}) {
  return new Promise((resolve, reject) => {
    if (!Number.isInteger(pid) || pid <= 4) return reject(new Error(`잘못된 pid ${pid}`));
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 20000 }, (err, stdout, stderr) => {
      if (err) return reject(Object.assign(err, { stderr: String(stderr || '').slice(0, 200) }));
      const k = killedOf(stdout);
      try {
        log(`taskkill ${pid} · ${k.length}개 · ${k.map((x) => `${x.pid}←${x.ppid}`).join(' ')}`);
      } catch {
        // 로그를 못 남겨도 끈 것은 끈 것이다
      }
      resolve(stdout);
    });
  });
}

/** 기존 탭 교체 전용: 「cmd /k claude」 탭의 cmd 를 종료 코드 0 으로 끝낸다.
 *  WT 는 종료 코드 0 이면 탭을 닫고, taskkill(/F · 코드 1)이면 「프로세스 종료됨」 탭을 남긴다.
 *  남은 탭에서 Enter 를 누르면 claude --continue 가 다시 떠 같은 대화를 두 곳에서 열게 된다 (FINDINGS 10.16)
 *  확인 (같은 핸들로 · pid 재사용 틈 없음): 실행 파일 이름 cmd.exe · 실제 시작 시각 = 확인할 때 본 값 */
function exitZeroScript(pid, start) {
  if (!Number.isInteger(pid) || pid <= 4) throw new Error(`잘못된 pid ${pid}`);
  if (!/^\d{10,20}$/.test(String(start))) throw new Error('시작 시각 없음');
  return [
    '$ErrorActionPreference = "Stop"',
    "Add-Type -TypeDefinition @'",
    'using System; using System.Text; using System.Runtime.InteropServices;',
    'public static class CsmExitZero {',
    '  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);',
    '  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, uint flags, StringBuilder name, ref uint size);',
    '  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetProcessTimes(IntPtr h, out long c, out long e, out long k, out long u);',
    '  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr h, uint code);',
    '  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);',
    '  public static string Run(uint pid, long start) {',
    '    IntPtr h = OpenProcess(0x0001 | 0x1000, false, pid);',
    '    if (h == IntPtr.Zero) return "open";',
    '    try {',
    '      var sb = new StringBuilder(1024); uint n = 1024;',
    '      if (!QueryFullProcessImageName(h, 0, sb, ref n)) return "name";',
    '      if (!sb.ToString().EndsWith("\\\\cmd.exe", StringComparison.OrdinalIgnoreCase)) return "name";',
    '      long c, e, k, u;',
    '      if (!GetProcessTimes(h, out c, out e, out k, out u)) return "times";',
    '      if (c != start) return "start";',
    '      return TerminateProcess(h, 0) ? "ok" : "terminate";',
    '    } finally { CloseHandle(h); }',
    '  }',
    '}',
    "'@",
    `[CsmExitZero]::Run(${pid}, ${start})`,
  ].join('\n');
}

function exitZero(pid, start, { run = runPowerShell } = {}) {
  let script;
  try {
    script = exitZeroScript(pid, start);
  } catch (e) {
    return Promise.reject(e);
  }
  return run(script, 30000).then((out) => {
    const r = String(out).trim();
    if (r !== 'ok') throw Object.assign(new Error(`exitZero ${r || 'none'}`), { code: r || 'none' });
  });
}

module.exports = { verifyTarget, verifyBg, verifyEnd, verifyLegacyTarget, verifyShell, killTree, killedOf, exitZero, exitZeroScript };
