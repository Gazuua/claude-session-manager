'use strict';
/* Claude Code 로그인 (사용자 요청 2026-11-28 · SPEC 14.2 · FINDINGS 10.37)
 * claude auth status --json → 로그인했는지(loggedIn) · 로그인이 끝나는 시각(loginExpiresAt)만 꺼낸다
 *   그 밖의 값(메일 · 조직 · 요금제 …)은 받아도 남기지 않는다
 * data/probe 에서 · 세션 환경 변수를 뺀 채로 (세션을 만들지 않는다 · releases.js 와 같다) */
const path = require('node:path');
const { execFile } = require('node:child_process');
const { cleanEnv } = require('../lib/env.js');

/** 출력(JSON) → { loggedIn, expiresAt(ms · 없으면 null) } · 형식이 다르면 null */
function parseAuth(stdout) {
  let j;
  try {
    j = JSON.parse(String(stdout).trim());
  } catch {
    return null;
  }
  if (!j || typeof j !== 'object' || typeof j.loggedIn !== 'boolean') return null;
  const t = typeof j.loginExpiresAt === 'string' ? Date.parse(j.loginExpiresAt) : NaN;
  return { loggedIn: j.loggedIn, expiresAt: Number.isFinite(t) ? t : null };
}

/** 로그인 상태 — 로그아웃이면 끝 코드가 0 이 아닐 수 있어 출력을 먼저 본다 · 못 읽으면 code 를 단 오류 */
function authStatus(cfg, { run = execFile, timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const opts = { cwd: path.join(cfg.dataDir, 'probe'), env: cleanEnv(process.env), windowsHide: true, timeout: timeoutMs, maxBuffer: 256 * 1024 };
    run(cfg.claudePath, [...cfg.claudePrefixArgs, 'auth', 'status', '--json'], opts, (err, stdout) => {
      const r = parseAuth(stdout || '');
      if (r) return resolve(r);
      reject(Object.assign(new Error('auth'), { code: err ? (err.killed ? 'timeout' : String(err.code || 'error')) : 'format' }));
    });
  });
}

module.exports = { authStatus, parseAuth };
