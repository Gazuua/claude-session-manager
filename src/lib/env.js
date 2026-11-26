'use strict';
/* claude 에 넘길 환경 변수 (FINDINGS 10.11 · 10.16)
 * 이 데몬이나 래퍼를 Claude Code 세션 안에서 띄우면 그 세션의 변수(CLAUDECODE · CLAUDE_CODE_SESSION_ID ·
 * CLAUDE_CODE_CHILD_SESSION · 메시지 소켓 · 토큰 …)를 물려받는다. 그대로 넘기면 새 claude 가 「그 세션의 자식」이 된다 → 뺀다.
 * WT 도 wt.exe 를 부른 쪽의 환경 변수를 새 탭에 넘긴다 (FINDINGS 10.16).
 * 래퍼 · probe · 업데이트 · 시험 도구가 모두 이것을 쓴다. 사용자가 영구로 정해 둔 것(CLAUDE_CODE_EFFORT_LEVEL 등)은 남긴다 */
const SESSION_VARS = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_(ENTRYPOINT|EXECPATH|CHILD_SESSION|SESSION_ID|SESSION_ATTENDED|BRIDGE_SESSION_ID|MESSAGING_SOCKET|MESSAGING_TOKEN|SSE_PORT|IDE_[A-Z0-9_]+))$/i;

function cleanEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (!SESSION_VARS.test(k)) out[k] = v;
  return out;
}

module.exports = { cleanEnv };
