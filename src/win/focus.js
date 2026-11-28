'use strict';
/* 세션 탭으로 가기 (SPEC 14.7 · 사용자 승인 2026-11-28): bin/focus-tab.ps1 을 부른다 (Windows PowerShell 5.1 · UI Automation)
 * - 탭 제목(슬롯 이름)이 꼭 같은 Windows Terminal 탭을 골라 그 창을 앞으로 — 입력은 보내지 않는다
 * - 앞으로 가져오기는 방금 눌린 트레이가 허락해 둔 뒤에만 된다 (AllowSetForegroundWindow) — 그래서 트레이의 내부 API 로만 부른다
 * - 셸을 거치지 않는다 (execFile) · 10초 넘으면 버림
 * - dry-run 에서도 한다 (아무것도 바꾸지 않는다 · 연습 데몬으로 시험)
 * @returns {Promise<'ok'|'notfound'|'error'>} */
const path = require('node:path');
const { execFile } = require('node:child_process');

const TITLE_RE = /^[A-Za-z0-9_-]{1,40}$/;

function execFileP(file, args, opts) {
  return new Promise((resolve) => {
    execFile(file, args, opts, (err, stdout) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(stdout || '') }));
  });
}

async function focusTab(cfg, title, { run = execFileP, wtPid = 0 } = {}) {
  if (!TITLE_RE.test(String(title))) return 'error';
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(cfg.root, 'bin', 'focus-tab.ps1'), '-Title', title];
  if (Number.isInteger(wtPid) && wtPid > 0) args.push('-WtPid', String(wtPid));
  const r = await run(ps, args, { timeout: 10_000, windowsHide: true });
  const word = r.out.trim().split(/\s+/)[0];
  return word === 'ok' || word === 'notfound' ? word : 'error';
}

module.exports = { focusTab, TITLE_RE };
