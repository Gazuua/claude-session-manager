'use strict';
/* 백그라운드 셸 (FINDINGS 10.20 · 10.22 · SPEC 18): 턴이 끝났는데 뒤에서 셸이 도는 세션은 세션 목록 status 가 "shell" 이다
 * 그 세션(claude pid) 아래에서 셸이 무엇을 돌리는지 프로세스 표로 찾아 짧게 적는다 — 읽기만 · 끄지 않는다
 * - Claude Code 의 Bash 도구: bash.exe -c "… && eval '<명령>' < /dev/null && pwd -P >| …" → eval 안의 명령
 * - PowerShell 도구: cmd.exe → powershell.exe 가 명령을 환경 변수로 받고 바로 지운다 → 명령줄로는 안 보임 → 그 아래에서 도는 프로그램
 * - 비밀이 섞일 수 있어 가린다 (토큰 · 비밀번호 · 키 · 인증 헤더 · 긴 무작위 글자) · 경로는 끝 이름만 · 120자까지 */

const { startedBefore } = require('../win/proc.js');

const SHELL_RE = /^(bash|sh|zsh|dash|cmd|powershell|pwsh)(\.exe)?$/i;
const SKIP_RE = /^(conhost|openconsole)(\.exe)?$/i;
const MAX = 120;

/** bash -c 스크립트에서 eval '…' 안의 명령
 *  Windows 명령줄이라 안의 " 는 \" 로 온다 · 명령 속 작은따옴표는 Claude Code 가 '"'"' 로 감싼다 (명령줄에서는 '\"'\"') · '\'' 도 받는다 */
function evalCommand(cmdline) {
  const m = /\beval '((?:[^']|'\\''|'\\"'\\"'|'"'"')*)'/.exec(String(cmdline || ''));
  if (!m) return null;
  return m[1]
    .replace(/'\\"'\\"'/g, "'")
    .replace(/'"'"'/g, "'")
    .replace(/'\\''/g, "'")
    .replace(/\\"/g, '"');
}

/** 명령줄을 낱말로 (큰따옴표 · 작은따옴표 묶음을 지킨다 · 따옴표는 그대로 둔다) */
function words(s) {
  return String(s || '').match(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g) || [];
}

/** 경로처럼 보이면 끝 이름만 (C:\…\a\b.js · /c/…/b.js · ./x/y · ~/x · "…" 안도)
 *  드라이브 문자 · / · ./ · ../ · ~/ · \\ 로 시작하는 것만 경로로 본다 (sed 's/a/b/' 같은 글자는 그대로) · 빈칸은 드라이브 경로에서만 */
function shortPath(w) {
  const q = /^(["'])(.*)\1$/.exec(w);
  const inner = q ? q[2] : w;
  const drive = /^[A-Za-z]:[\\/]/.test(inner);
  if (!drive && !/^(?:\/|\.{1,2}[\\/]|~[\\/]|\\\\)/.test(inner)) return w;
  if (!drive && /\s/.test(inner)) return w;
  const parts = inner.split(/[\\/]+/).filter(Boolean);
  if (parts.length < 2) return w;
  const base = `…/${parts[parts.length - 1]}`;
  return q ? `${q[1]}${base}${q[1]}` : base;
}

/** 비밀로 보이는 값을 가린다 */
function redact(s) {
  return String(s)
    .replace(/\b(Authorization|Proxy-Authorization|Cookie|X-[\w-]*(?:Token|Key|Secret|Auth))\s*:\s*[^'"\n]+/gi, '$1: ***')
    .replace(/((?:--?|\b)(?:token|access[-_]?token|password|passwd|pwd|secret|client[-_]?secret|api[-_]?key|apikey|access[-_]?key|auth|bearer)(?:\s*[=:]\s*|\s+))("[^"]*"|'[^']*'|\S+)/gi, '$1***')
    .replace(/\b(?:sk|pk|rk|ghp|gho|ghs|ghu|xox[abprs])[-_][A-Za-z0-9_-]{8,}/g, '***')
    .replace(/[A-Za-z0-9+/_-]{32,}={0,2}/g, '***');
}

/** 실행 파일 이름 (경로 · .exe 뺌) */
function exeName(cmdline, name) {
  const w = words(cmdline)[0] || name || '';
  const inner = w.replace(/^["']|["']$/g, '');
  return (inner.split(/[\\/]/).pop() || name || '').replace(/\.exe$/i, '');
}

/** 명령 한 줄을 로그용으로: 경로는 끝 이름만 · 비밀 가림 · 120자 */
function describe(cmd) {
  const ws = words(cmd);
  if (!ws.length) return '';
  const first = exeName(ws[0]);
  const rest = ws.slice(1).map(shortPath);
  const s = redact([first, ...rest].join(' ').replace(/\s+/g, ' ').trim());
  return s.length > MAX ? `${s.slice(0, MAX - 1)}…` : s;
}

/** bash 의 eval 명령처럼 셸 문장 그대로인 것: 낱말마다 경로만 줄이고 가린다 */
function describeScript(script) {
  const s = redact(words(script).map(shortPath).join(' ').replace(/\s+/g, ' ').trim());
  return s.length > MAX ? `${s.slice(0, MAX - 1)}…` : s;
}

/**
 * claude 아래의 백그라운드 셸들
 * @param {number} claudePid
 * @param {Map<number, {name: string, ppid: number|null, cmdline?: string, start?: string|null, startMs?: number}>} table 프로세스 표 (proc.processTable)
 * @returns {{pid: number, start: string|null, shell: string, what: string, since: number|null}[]}
 */
function shellTasks(claudePid, table) {
  const kids = new Map();
  for (const [pid, p] of table) {
    if (startedBefore(p, table.get(p.ppid))) continue; // 부모보다 먼저 떴다 = 끝난 부모의 pid 를 다시 쓴 남의 자식 (2026-12-02 리뷰)
    if (!kids.has(p.ppid)) kids.set(p.ppid, []);
    kids.get(p.ppid).push(pid);
  }
  const out = [];
  for (const pid of kids.get(claudePid) || []) {
    const s = table.get(pid);
    if (!SHELL_RE.test(s.name)) continue; // MCP 서버 같은 것은 셸이 아니다
    const ev = evalCommand(s.cmdline);
    // 셸 아래에서 셸이 아닌 첫 프로그램들 (셸 · 콘솔 호스트는 건너 내려간다)
    const progs = [];
    let shellName = exeName(s.cmdline, s.name);
    const walk = (p, depth) => {
      for (const c of kids.get(p) || []) {
        const cp = table.get(c);
        if (SKIP_RE.test(cp.name)) continue;
        if (SHELL_RE.test(cp.name)) {
          if (/^(powershell|pwsh)/i.test(cp.name)) shellName = cp.name.replace(/\.exe$/i, '');
          if (depth < 6) walk(c, depth + 1);
          continue;
        }
        progs.push(cp);
      }
    };
    walk(pid, 0);
    let what;
    if (ev) what = describeScript(ev);
    else if (progs.length) what = progs.map((p) => describe(p.cmdline || p.name)).join(' · ');
    else what = '명령 안 보임';
    out.push({ pid, start: s.start || null, shell: shellName, what, since: s.startMs || null });
  }
  return out;
}

module.exports = { SHELL_RE, shellTasks, evalCommand, describe, describeScript, redact };
