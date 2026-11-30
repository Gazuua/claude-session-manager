'use strict';
/* 세션 탭으로 가기 (SPEC 14.7 · 사용자 승인 2026-11-28): bin/focus-tab.ps1 을 부른다 (Windows PowerShell 5.1 · UI Automation)
 * - 그 슬롯의 Windows Terminal 탭을 골라 그 창을 앞으로 — 입력은 보내지 않는다
 *   탭 찾기: 제목이 슬롯 이름과 꼭 같은 탭 (claude 가 꺼져 있을 때 · tabTitle: slot) → 없으면 제목이 「상태 표시 + 세션 이름」인 탭 (Claude Code 가 쓴 제목 · ✳ · ◐◑)
 *   세션 이름은 세션 목록의 값 그대로 — base64 로 넘긴다 (- 로 시작하는 이름이 옵션으로 읽히지 않게 · 스크립트 안에서는 견주기만 한다)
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

/** 탭 제목에서 찾을 세션 이름: 한 줄 · 120자까지 · 아니면 쓰지 않는다 */
const nameArg = (name) => (typeof name === 'string' && name.trim() && name.length <= 120 && !/[\u0000-\u001f\u007f]/.test(name) ? Buffer.from(name.trim(), 'utf8').toString('base64') : null);

async function focusTab(cfg, title, { run = execFileP, wtPid = 0, name = null } = {}) {
  if (!TITLE_RE.test(String(title))) return 'error';
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(cfg.root, 'bin', 'focus-tab.ps1'), '-Title', title];
  if (Number.isInteger(wtPid) && wtPid > 0) args.push('-WtPid', String(wtPid));
  const b64 = nameArg(name);
  if (b64) args.push('-NameB64', b64);
  const r = await run(ps, args, { timeout: 10_000, windowsHide: true });
  const word = r.out.trim().split(/\s+/)[0];
  return word === 'ok' || word === 'notfound' ? word : 'error';
}

module.exports = { focusTab, nameArg, TITLE_RE };
