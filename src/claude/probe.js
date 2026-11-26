'use strict';
/* Fable 가용성 확인 (SPEC 13 · CLAUDE.md): 비어 있는 전용 폴더 data/probe/ 에서 · 기록을 남기지 않는 print 모드로
 *   claude -p --model fable --no-session-persistence --strict-mcp-config --disable-slash-commands --tools "" --output-format json "Reply with exactly: OK"
 * 판정: is_error false → available · api_error model_requires_usage_credits → blocked · 그 밖(네트워크 · 시간 초과 · 형식) → unknown
 * 막혀 있을 때는 1초 안에 끝나고 사용량 0 (FINDINGS 6) · 풀려 있으면 사용량을 조금 쓴다 → 필요할 때만 부른다
 * dry-run 이면 실행하지 않는다 */
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { cleanEnv } = require('../lib/env.js');

function probeArgs(cfg) {
  return ['-p', '--model', cfg.models.fable, '--no-session-persistence', '--strict-mcp-config', '--disable-slash-commands', '--tools', '', '--output-format', 'json', 'Reply with exactly: OK'];
}

function judge(stdout) {
  let j;
  try {
    j = JSON.parse(String(stdout).trim());
  } catch {
    return { result: 'unknown', detail: 'format' };
  }
  if (j && j.is_error === false) return { result: 'available', detail: 'ok' };
  // 막힘: 11-11 은 model_requires_usage_credits · 2.1.332 는 usage_limit_reached + "You've hit your Fable limit" (FINDINGS 10.35)
  //   --model fable 로 묻는 것이라 어떤 사용량 한도든 지금 Fable 을 쓸 수 없다는 뜻이다
  if (j && (j.api_error === 'model_requires_usage_credits' || j.api_error === 'usage_limit_reached')) return { result: 'blocked', detail: j.api_error };
  if (j && j.is_error === true && typeof j.result === 'string' && /\bFable limit\b/.test(j.result.slice(0, 160))) return { result: 'blocked', detail: 'text' };
  return { result: 'unknown', detail: (j && (j.api_error || j.subtype)) || 'error' };
}

function runClaude(cfg, args, cwd, timeoutMs) {
  return new Promise((resolve) => {
    execFile(cfg.claudePath, [...cfg.claudePrefixArgs, ...args], { cwd, env: cleanEnv(process.env), windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) =>
      resolve({ err, stdout: stdout || '' }),
    );
  });
}

/** @returns {Promise<{result: 'available'|'blocked'|'unknown', detail: string, ms: number, at: number}>} */
async function probeFable(cfg, { run = runClaude, now = Date.now } = {}) {
  const at = now();
  if (cfg.dryRun) return { result: 'unknown', detail: 'dry-run', ms: 0, at };
  const dir = path.join(cfg.dataDir, 'probe');
  fs.mkdirSync(dir, { recursive: true });
  const { err, stdout } = await run(cfg, probeArgs(cfg), dir, cfg.probe.timeoutSec * 1000);
  const ms = now() - at;
  if (err && !stdout) return { result: 'unknown', detail: err.killed ? 'timeout' : err.code || 'error', ms, at };
  return { ...judge(stdout), ms, at };
}

module.exports = { probeFable, probeArgs, judge };
