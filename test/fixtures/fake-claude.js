'use strict';
/* 가짜 claude (테스트 전용): 받은 인자 · 폴더 · 환경 변수 일부를 기록하고, FAKE_CLAUDE_PLAN 에 적힌 대로 끝난다
 *   FAKE_CLAUDE_PLAN = "exit:0,wait,exit:3" — n 번째 실행이 n 번째 동작 (wait = FAKE_CLAUDE_GO 폴더에 <n> 파일이 생기면 코드 1 로 끝남)
 *   FAKE_CLAUDE_LOG  = 기록 파일 (한 줄에 JSON 하나) */
const fs = require('node:fs');
const path = require('node:path');

const log = process.env.FAKE_CLAUDE_LOG;
const n = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0;
const plan = (process.env.FAKE_CLAUDE_PLAN || 'exit:0').split(',');
const step = plan[Math.min(n, plan.length - 1)];
const env = {};
for (const k of ['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_EFFORT_LEVEL']) env[k] = process.env[k] ?? null;
fs.appendFileSync(log, `${JSON.stringify({ n, pid: process.pid, argv: process.argv.slice(2), cwd: process.cwd(), env, path: process.env.Path ?? process.env.PATH ?? null, step })}\n`);

if (step.startsWith('exit:')) process.exit(Number(step.slice(5)));
if (step === 'wait') {
  const go = path.join(process.env.FAKE_CLAUDE_GO, String(n));
  const t = setInterval(() => {
    if (fs.existsSync(go)) {
      clearInterval(t);
      process.exit(1); // taskkill /F 로 끝난 것처럼
    }
  }, 50);
}
