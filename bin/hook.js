'use strict';
/* Claude Code 훅 → 데몬 (SPEC 8.4): 세션이 압축을 시작할 때 Claude Code 가 이것을 부른다 (PreCompact)
 *   세션 폴더의 설정에 데몬이 넣어 둔다 (src/claude/local-settings.js ensureHook · src/engine/hooks.js)
 *   node bin/hook.js csm-hook <포트> <데이터 폴더>      ← 훅 입력(JSON)은 stdin
 * 데몬에 알리는 것은 사건 이름 · 세션 id · 종류(manual · auto)뿐이다 — 기록 파일 경로 · 압축 지시문은 보내지 않는다
 * 무슨 일이 있어도 아무것도 찍지 않고 0 으로 끝난다 (Claude Code 2.1.337 · FINDINGS 10.72):
 *   PreCompact 훅이 찍은 글은 압축 지시문에 붙는다 · 끝 코드 2 는 압축을 막는다
 * 데몬이 없으면 그냥 끝난다 (그 압축은 전처럼 「작업 중」으로 보인다) */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const WAIT_MS = 1500; // 데몬의 답을 기다리는 시간
const MAX_INPUT = 1024 * 1024;
const done = () => process.exit(0);
setTimeout(done, WAIT_MS + 1000); // 입력이 안 닫히거나 연결이 멎어도 끝난다

const port = Number(process.argv[3]);
const dataDir = process.argv[4] || '';
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('error', done);
process.stdin.on('data', (d) => {
  if (input.length < MAX_INPUT) input += d;
});
process.stdin.on('end', () => {
  try {
    const j = JSON.parse(input);
    if (j.agent_id) return done(); // 부속 에이전트의 압축 — 그 세션이 압축하는 것이 아니다
    const token = fs.readFileSync(path.join(dataDir, 'internal-token'), 'utf8').trim();
    const body = Buffer.from(JSON.stringify({ event: String(j.hook_event_name || ''), sessionId: String(j.session_id || ''), trigger: String(j.trigger || '') }));
    const headers = { Host: `127.0.0.1:${port}`, 'Content-Type': 'application/json', 'Content-Length': body.length, 'X-CSM-Token': token };
    const req = http.request({ host: '127.0.0.1', port, path: '/internal/hook', method: 'POST', timeout: WAIT_MS, headers }, (res) => {
      res.resume();
      res.on('end', done);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', done);
    req.end(body);
  } catch {
    done();
  }
});
