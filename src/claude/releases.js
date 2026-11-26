'use strict';
/* Claude Code 업데이트 (사용자 요청 2026-11-12 · SPEC 14.3 · FINDINGS 10.24)
 * - 최신 버전: GET https://downloads.claude.ai/claude-code-releases/<채널> — Claude Code 업데이트가 쓰는 주소 · 버전 글자만 받는다 (보내는 정보 없음)
 *   채널은 ~/.claude/settings.json 의 autoUpdatesChannel (읽기만 · 없으면 latest)
 * - 설치 버전: claude --version · 업데이트: claude update — 둘 다 data/probe 에서 · 세션 환경 변수를 뺀 채로 (세션을 만들지 않는다)
 * - 결과는 출력을 믿지 않고 다시 읽은 설치 버전으로 판단한다. 출력은 버전 · 상태 낱말만 남긴다
 * - Windows 에서는 세션이 떠 있는 동안 claude.exe 가 잠겨 업데이트가 실패할 수 있다 (claude 안의 windows_running_exe_lock) */
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { cleanEnv } = require('../lib/env.js');

const RELEASES = 'https://downloads.claude.ai/claude-code-releases';
const VER_RE = /^\d+\.\d+\.\d+$/;

/** 버전 비교 (숫자 세 마디) */
function cmpVer(a, b) {
  const x = String(a || '').split('.').map(Number);
  const y = String(b || '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

/** 업데이트 채널 (settings.json 읽기만) */
function updateChannel(claudeHome) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(claudeHome, 'settings.json'), 'utf8'));
    return typeof j.autoUpdatesChannel === 'string' && /^[a-z]{1,20}$/.test(j.autoUpdatesChannel) ? j.autoUpdatesChannel : 'latest';
  } catch {
    return 'latest';
  }
}

function httpsGet(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: timeoutMs, headers: { 'user-agent': 'claude-session-manager' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(Object.assign(new Error(`http ${res.statusCode}`), { code: `http${res.statusCode}` }));
      }
      let s = '';
      res.setEncoding('utf8');
      res.on('data', (d) => {
        s += d;
        if (s.length > 200) req.destroy(Object.assign(new Error('too long'), { code: 'format' }));
      });
      res.on('end', () => resolve(s));
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'timeout' })));
    req.on('error', reject);
  });
}

/** 최신 버전 */
function fetchLatest(channel = 'latest', { get = httpsGet, timeoutMs = 8000 } = {}) {
  if (!/^[a-z]{1,20}$/.test(channel)) return Promise.reject(Object.assign(new Error('channel'), { code: 'channel' }));
  return get(`${RELEASES}/${channel}`, timeoutMs).then((body) => {
    const v = String(body).trim();
    if (!VER_RE.test(v)) throw Object.assign(new Error('format'), { code: 'format' });
    return v;
  });
}

function runClaude(cfg, args, { run = execFile, timeoutMs }) {
  return new Promise((resolve) => {
    run(cfg.claudePath, args, { cwd: path.join(cfg.dataDir, 'probe'), env: cleanEnv(process.env), windowsHide: true, timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) =>
      resolve({ err, out: `${stdout || ''}\n${stderr || ''}` }),
    );
  });
}

/** 설치 버전 (claude --version → "2.1.322 (Claude Code)") */
async function installedVersion(cfg, opts = {}) {
  const { err, out } = await runClaude(cfg, ['--version'], { timeoutMs: 20000, ...opts });
  const m = /^\s*(\d+\.\d+\.\d+)\b/m.exec(out);
  if (!m) throw Object.assign(new Error('version'), { code: err ? err.code || 'error' : 'format' });
  return m[1];
}

/** claude update → { ok, code, locked, upToDate } (출력에서 상태 낱말만) */
async function runUpdate(cfg, opts = {}) {
  const { err, out } = await runClaude(cfg, ['update'], { timeoutMs: 5 * 60_000, ...opts });
  return {
    ok: !err,
    code: err ? (err.code ?? err.signal ?? 'error') : 0,
    locked: /exe(cutable)? is locked|running executable|EBUSY|being used by another process/i.test(out),
    upToDate: /up to date/i.test(out),
  };
}

module.exports = { RELEASES, cmpVer, updateChannel, fetchLatest, installedVersion, runUpdate };
