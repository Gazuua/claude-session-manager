'use strict';
/* Claude Code 의 백그라운드 세션 (claude --bg · /bg · 빈 입력창의 ← · FINDINGS 10.70) — 데몬은 멈추기만 한다: `claude stop <작업 번호>`
 * 멈춰도 대화는 남는다 (Claude Code 가 기록을 지우지 않는다 · 그 sessionId 로 --resume 하면 탭에서 이어진다) · 떠 있는 채로는 --resume 이 바로 끝난다 (코드 1)
 * 프로세스를 끄는 것이 아니라 Claude Code 에 맡긴다 (끄는 곳은 win/kill.js 하나 · 멈출 대상 확인도 거기 verifyEnd)
 * data/probe 에서 · 세션 환경 변수를 뺀 채로 (세션을 만들지 않는다 · auth.js 와 같다) · 작업 번호는 16진수 8자리만 넘긴다 */
const path = require('node:path');
const { cleanEnv } = require('../lib/env.js');
const { execClaude } = require('./exec.js');
const { JOB_RE } = require('./registry.js');

/** 그 작업을 멈춘다 → Claude Code 의 답 한 줄 · 못 하면 code 를 단 오류 (없는 번호 · 이미 끝남은 끝 코드 1) */
function stopJob(cfg, jobId, { run = execClaude, timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    if (typeof jobId !== 'string' || !JOB_RE.test(jobId)) return reject(Object.assign(new Error('job'), { code: 'job' }));
    const opts = { cwd: path.join(cfg.dataDir, 'probe'), env: cleanEnv(process.env), windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 };
    run(cfg.claudePath, [...cfg.claudePrefixArgs, 'stop', jobId], opts, (err, stdout) => (err ? reject(Object.assign(new Error('stop'), { code: err.killed ? 'timeout' : String(err.code || 'error') })) : resolve(String(stdout || '').trim().slice(0, 80))));
  });
}

module.exports = { stopJob };
