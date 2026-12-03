'use strict';
/* 테스트 도구: 임시 폴더 · 가짜 ~/.claude (세션 목록 · 기록) — 줄 모양은 FINDINGS 4 · 10.4 의 실제 형식 (값은 가짜)
 * 일부러 SECRET 이 든 값(계정 · 마지막 입력 · 소켓 경로 · .key)을 넣어 둔다: 화면 · API 로 새면 안 된다 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

// 이 PC 의 사용자 환경 변수(effort max · FINDINGS 10.11)에 시험이 기대지 않게 — 띄울 때 그 값을 --effort 로 넘긴다 (claude/launchspec.js effortOf) · 필요한 시험은 스스로 둔다
delete process.env.CLAUDE_CODE_EFFORT_LEVEL;

function tmp(t, prefix = 'csm-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  // 지우지 못해도 던지지 않는다: 던지면 뒤의 정리(시험이 띄운 프로세스 끝내기 · 서버 닫기)가 돌지 않아 시험이 끝나지 않는다
  // (시험이 실패해 아직 살아 있는 프로세스가 이 폴더를 쥐고 있을 때 · Windows EBUSY)
  t.after(() => {
    try {
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // 임시 폴더가 남는다 (다음 실행과 겹치지 않는다 — 이름이 매번 다르다)
    }
  });
  return d;
}

const uuid = () => crypto.randomUUID();
const iso = (ms) => new Date(ms).toISOString();

const L = {
  user: (ts, cwd, sid) => ({ parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: 'SECRET 질문 내용' }, uuid: uuid(), timestamp: iso(ts), userType: 'external', entrypoint: 'cli', cwd, sessionId: sid, version: '2.1.322' }),
  assistant: (ts, model, { effort = 'max', cc = 3000, cr = 180000, sidechain = false } = {}) => ({
    parentUuid: uuid(),
    isSidechain: sidechain,
    message: { model, role: 'assistant', content: [{ type: 'text', text: 'SECRET 답 내용' }], usage: { input_tokens: 2, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: 10 } },
    requestedModel: model,
    type: 'assistant',
    uuid: uuid(),
    timestamp: iso(ts),
    effort,
    perTurnEffort: effort,
  }),
  fableLimit: (ts, resetsAt = 1794628800, { text = true } = {}) => ({
    parentUuid: uuid(),
    isSidechain: false,
    type: 'assistant',
    timestamp: iso(ts),
    message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: text ? "You've reached your Fable limit. Run /usage-credits to continue or switch models with /model." : 'Usage credits required' }] },
    apiError: 'model_requires_usage_credits',
    apiErrorParams: { rate_limit_info: { status: 'rejected', resetsAt, rateLimitType: 'seven_day_overage_included' } },
    error: 'rate_limit',
    isApiErrorMessage: true,
  }),
  // 2.1.332 (2026-11-26 실제 줄): 문구 hit · apiError usage_limit_reached · 모델 <synthetic> (FINDINGS 10.35) — text 를 주면 그 문구로 (형식이 또 바뀐 경우)
  fableLimitHit: (ts, resetsAt = 1795842000, { text = "You've hit your Fable limit · resets Nov 28, 1pm (Asia/Seoul). /model to switch models." } = {}) => ({
    parentUuid: uuid(),
    isSidechain: false,
    type: 'assistant',
    timestamp: iso(ts),
    message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text }] },
    apiError: 'usage_limit_reached',
    apiErrorParams: { rate_limit_info: { status: 'rejected', resetsAt, rateLimitType: 'seven_day_overage_included', overageStatus: 'rejected', isUsingOverage: false } },
    error: 'rate_limit',
    isApiErrorMessage: true,
  }),
  // /compact 실패 (2.1.332 · commandOutcome.kind = failed · stderr) — why 를 주면 그 이유로
  compactFail: (ts, why = "You've hit your Fable limit · resets Nov 28, 1pm (Asia/Seoul). /model to switch models.") => ({
    type: 'system',
    subtype: 'local_command',
    content: `<local-command-stderr>Error during compaction: ${why}</local-command-stderr>`,
    level: 'info',
    isMeta: false,
    timestamp: iso(ts),
    commandRun: { command: 'compact', args: '' },
    commandOutcome: { kind: 'failed' },
  }),
  // 압축할 것이 없을 때 (2.1.332 · 방금 압축해 새 메시지가 없다 — stdout 한 줄 · 결과 종류 없음 · 압축 줄은 안 생긴다)
  compactNone: (ts) => ({ type: 'system', subtype: 'local_command', content: '<local-command-stdout>Not enough messages to compact.</local-command-stdout>', level: 'info', timestamp: iso(ts), commandRun: { command: 'compact', args: '' } }),
  compactOk: (ts) => ({ type: 'system', subtype: 'local_command', content: '<local-command-stdout>Compacted</local-command-stdout>', level: 'info', timestamp: iso(ts), commandRun: { command: 'compact', args: '' }, commandOutcome: { kind: 'ok' } }),
  generalLimit: (ts) => ({
    type: 'assistant',
    timestamp: iso(ts),
    message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: "You've hit your limit" }] },
    apiErrorParams: { rate_limit_info: { status: 'rejected', resetsAt: 1794600000, rateLimitType: 'five_hour' } },
    error: 'rate_limit',
    isApiErrorMessage: true,
  }),
  modelCmd: (ts, label = 'Opus 5.5', kept = false) => ({
    type: 'system',
    subtype: 'local_command',
    content: kept ? `<local-command-stdout>Kept model as \`${label}\`</local-command-stdout>` : `<local-command-stdout>Set model to \`${label}\` and saved as your default for new sessions</local-command-stdout>`,
    level: 'info',
    timestamp: iso(ts),
    commandRun: { command: 'model', args: 'opus' },
  }),
  effortCmd: (ts, level = 'max') => ({ type: 'system', subtype: 'local_command', content: `<local-command-stdout>Set effort level to ${level} (this session only)</local-command-stdout>`, level: 'info', timestamp: iso(ts), commandRun: { command: 'effort', args: level } }),
  compact: (ts, trigger = 'auto', pre = 967000, post = 20000) => ({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', timestamp: iso(ts), compactMetadata: { trigger, preTokens: pre, postTokens: post, durationMs: 90000 } }),
  turn: (ts) => ({ type: 'system', subtype: 'turn_duration', durationMs: 1000, timestamp: iso(ts) }),
  owner: () => ({ type: 'session-owner', accountUuid: 'SECRET-ACCOUNT', organizationUuid: 'SECRET-ORG', sessionId: 'x' }),
  lastPrompt: () => ({ type: 'last-prompt', lastPrompt: 'SECRET PROMPT TEXT "type":"assistant"', leafUuid: 'x', sessionId: 'x' }),
  blob: (n) => ({ type: 'api-request-blob', sessionId: 'x', hash: 'h', message: 'B'.repeat(n) }),
};

function writeJsonl(file, lines, { trailingNewline = true } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + (trailingNewline ? '\n' : ''));
}
function appendJsonl(file, lines) {
  fs.appendFileSync(file, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
}

function fakeHome(t) {
  const home = tmp(t, 'csm-home-');
  fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  return home;
}

function sessionFile(home, { pid, sessionId, cwd, status = 'idle', entrypoint = 'cli', startedAt = Date.now(), procStart = '134388269599407281', extra = {} }) {
  const j = {
    pid,
    sessionId,
    cwd,
    startedAt,
    procStart,
    version: '2.1.322',
    peerProtocol: 1,
    peerFeatures: ['notify_idle'],
    kind: 'interactive',
    entrypoint,
    pidDomain: 'win32:SECRET-DOMAIN',
    asksForConvertedSkills: false,
    messagingSocketPath: '\\\\.\\pipe\\LOCAL\\SECRET-PIPE',
    name: 'x-1f',
    nameSource: 'derived',
    nameSince: startedAt,
    updatedAt: startedAt,
    status,
    statusUpdatedAt: startedAt,
    bridgeSessionId: 'session_SECRET-BRIDGE',
    ...extra,
  };
  fs.writeFileSync(path.join(home, 'sessions', `${pid}.json`), JSON.stringify(j));
  fs.writeFileSync(path.join(home, 'sessions', `${pid}.deadbeef.key`), 'SECRET-PEER-TOKEN');
  return j;
}

/** 기록 파일 경로 (폴더 이름은 실제 규칙을 흉내만 낸다 — 코드는 이 규칙에 기대지 않는다) */
const transcriptPath = (home, cwd, sid) => path.join(home, 'projects', cwd.replace(/[:\\/._]/g, '-'), `${sid}.jsonl`);

module.exports = { tmp, uuid, iso, L, writeJsonl, appendJsonl, fakeHome, sessionFile, transcriptPath };
