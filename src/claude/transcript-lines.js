'use strict';
/* 기록 한 줄 → 작은 기록 → 요약 (값만 받아 값만 돌려준다 · 파일은 transcripts.js)
 * Claude Code 의 기록 형식이 바뀌면 고칠 곳은 여기다 (자동 업데이트 채널 latest · CLAUDE.md 환경 메모)
 * - 대화 내용은 꺼내지 않는다. 줄마다 정해 둔 필드만: 종류 · 시각 · 모델 · effort · 문맥 크기(usage 합) · 한도 오류 종류 ·
 *   /model · /effort 결과 이름 · 압축 숫자. session-owner · last-prompt · api-request · attachment 줄은 파싱조차 하지 않는다
 * - Fable 한도: 문구(text) · apiError · rateLimitType(둘 다 그때 모델이 Fable 일 때만) 세 규칙 (SPEC 7.4 · FINDINGS 10.9 · 10.35)
 *   + 압축(/compact)이 Fable 한도로 실패한 줄 (compactErr — 그 세션이 멈춘 것은 아니다 · 압축만 안 됐다)
 * - 쉴 때 압축: 압축 줄은 trigger auto 그대로 · 바로 뒤의 Claude Code 알림 줄(informational)이 정해 둔 문구로 시작하는지만 본다 (FINDINGS 10.46)
 * - 형식 점검 (formatCheck · SPEC 14.12): 버전마다 응답 줄에서 모델 · 문맥을 읽었는지 · 모르는 압축 · 오류 종류 — 자동 업데이트로 형식이 바뀌면 알아채게 */
const { modelFamily, modelLabel } = require('./models.js');

// 문구는 버전마다 바뀌었다: "You've reached your Fable limit. Run /usage-credits …" (11-11) → "You've hit your Fable limit · resets Nov 28, 1pm …" (2.1.332 · 11-26)
// → 동사에 기대지 않고 「Fable limit」만 본다 (API 오류 줄 · /compact 오류 줄 안의 Claude Code 문구다 — 대화 내용이 아니다)
const FABLE_TEXT_RE = /\bFable limit\b/;
// Fable 주간 한도의 rateLimitType (11-11 · 11-26 둘 다 이 값) — 문구가 또 바뀌어도 잡게 · 그때 모델이 Fable 일 때만 (reduce)
const FABLE_RATE_TYPE = 'seven_day_overage_included';
// 이 글자가 든 줄만 파싱한다 (JSON 안의 같은 글자는 \" 로 escape 돼 있어 걸리지 않는다) · 표지가 통째로 안 맞게 바뀌면 transcripts.js noteMiss 가 알린다
// 'local-command-stdout>Set ' = 2.1.335 의 /model · /effort 결과 (user 줄 · 아래 classify) · 'local-command-stdout>Ultracode ' = /effort ultracode [off] 결과
const MARKERS = ['"type":"assistant"', '"subtype":"local_command"', '"subtype":"compact_boundary"', '"subtype":"turn_duration"', '"subtype":"informational"', 'local-command-stdout>Set ', 'local-command-stdout>Ultracode '].map((s) => Buffer.from(s));
// 쉴 때 압축 뒤에 Claude Code 가 붙이는 알림 (2.1.332 · 쉬는 동안 · 자리 비운 사이 써 둔 요약) — 압축 줄 자체는 trigger auto 다 (FINDINGS 10.46)
const IDLE_NOTES = ['Compacted while idle, before the prompt cache expired', 'Compacted using a summary written while you were away'];
const IDLE_NOTE_GAP_MS = 60_000; // 압축 줄과 알림 줄 사이 (실제 0.3초)
// 아는 값 (2.1.332 의 claude.exe) — 이 밖의 값이 보이면 형식 점검이 알린다
const COMPACT_TRIGGERS = ['manual', 'auto', 'idle', 'precompute', 'plugin'];
const API_ERRORS = ['authentication_failed', 'oauth_org_not_allowed', 'account_on_hold', 'verification_required', 'billing_error', 'rate_limit', 'overloaded', 'invalid_request', 'model_not_found', 'server_error', 'unknown', 'max_output_tokens', 'cloud_credential_error'];
const VER_RE = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
const oddOf = (v) => (typeof v === 'string' ? v.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 24) || '?' : typeof v);

const num = (v) => (Number.isFinite(v) ? v : 0);
const str = (v) => (typeof v === 'string' ? v : null);

// 모델에 요청을 보낸 줄 (파싱하지 않는다 · 도구 결과가 다 모인 뒤에 적힌다) — 도구를 기다리나 · 응답을 기다리나를 가른다 (멈춘 세션 SPEC 14.10)
const REQUEST = Buffer.from('"type":"api-request"');
const isRequest = (buf) => buf.indexOf(REQUEST) !== -1;

function wanted(buf) {
  for (const m of MARKERS) if (buf.indexOf(m) !== -1) return true;
  return false;
}

/** 줄(Buffer) → JSON · 볼 필요 없는 줄은 null · 파싱 실패는 undefined (형식이 바뀌었거나 줄이 깨짐) */
function parseLine(buf) {
  if (!wanted(buf)) return null;
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    return undefined;
  }
}

function limitRecord(j, t) {
  const content = j.message && Array.isArray(j.message.content) ? j.message.content : [];
  const first = content.find((c) => c && c.type === 'text');
  const text = first && typeof first.text === 'string' ? first.text : '';
  const ri = (j.apiErrorParams && j.apiErrorParams.rate_limit_info) || {};
  const base = {
    t,
    resetsAt: Number.isFinite(ri.resetsAt) && ri.resetsAt > 0 ? ri.resetsAt * 1000 : null,
    rateLimitType: str(ri.rateLimitType),
    apiError: str(j.apiError),
    error: str(j.error),
  };
  if (FABLE_TEXT_RE.test(text.slice(0, 160))) return { k: 'limit', fable: true, rule: 'text', ...base };
  if (j.apiError === 'model_requires_usage_credits') return { k: 'limit', fable: null, rule: 'apiError', ...base }; // 모델이 Fable 일 때만 (reduce)
  if (j.error === 'rate_limit' && base.rateLimitType === FABLE_RATE_TYPE) return { k: 'limit', fable: null, rule: 'rateLimitType', ...base }; // 모델이 Fable 일 때만 (reduce)
  if (j.error === 'rate_limit') return { k: 'limit', fable: false, rule: 'rate_limit', ...base };
  return { k: 'err', ...base };
}

/** JSON 한 줄 → 필요한 것만 담은 작은 기록 (없으면 null) */
function classify(j) {
  if (!j || typeof j !== 'object') return null;
  const t = Date.parse(j.timestamp);
  if (!Number.isFinite(t)) return null;
  if (j.type === 'assistant') {
    if (j.isSidechain === true) return null; // 부속 에이전트의 줄은 이 세션의 모델 · 문맥이 아니다
    if (j.isApiErrorMessage === true) return limitRecord(j, t);
    const model = j.message && j.message.model;
    if (typeof model !== 'string' || !model || model === '<synthetic>') return null;
    const u = (j.message && j.message.usage) || {};
    const ctx = num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens);
    const content = j.message && Array.isArray(j.message.content) ? j.message.content : [];
    const tool = content.some((c) => c && c.type === 'tool_use'); // 도구 호출 (종류만 · 멈춘 세션 SPEC 14.10)
    // 프롬프트 캐시 길이 (쉴 때 압축은 1시간 캐시일 때만 · SPEC 6.6) — 이번 요청이 캐시를 새로 썼을 때만 안다
    const cc = u.cache_creation || {};
    const ttl = num(cc.ephemeral_1h_input_tokens) > 0 ? '1h' : num(cc.ephemeral_5m_input_tokens) > 0 ? '5m' : null;
    return { k: 'a', t, model, effort: str(j.effort), ctx: ctx || null, tool, ttl };
  }
  // 2.1.335: /model · /effort 의 결과가 system 줄이 아니라 user 줄의 <local-command-stdout> 로 적힌다 (FINDINGS 10.69 · 「… and saved as your default for new sessions」)
  if (j.type === 'user' && j.message && typeof j.message.content === 'string' && j.message.content.startsWith('<local-command-stdout>Set ')) {
    const out = j.message.content.slice(0, 300);
    const m = /^<local-command-stdout>Set model to `([^`]{1,40})`/.exec(out);
    if (m) return { k: 'model', t, label: m[1] };
    const e = /^<local-command-stdout>Set effort level to ([a-z]{2,8})\b/.exec(out);
    return e ? { k: 'effort', t, level: e[1] } : null;
  }
  // /effort ultracode · /effort ultracode off 의 결과 (2.1.335: 「Ultracode on (this session only): …」 · 「Ultracode off. Effort stays …」 · FINDINGS 10.69) — 그 세션에만 켜고 꺼진다
  if (j.type === 'user' && j.message && typeof j.message.content === 'string' && j.message.content.startsWith('<local-command-stdout>Ultracode ')) {
    const u = /^<local-command-stdout>Ultracode (on|off)\b/.exec(j.message.content.slice(0, 60));
    return u ? { k: 'ultra', t, on: u[1] === 'on' } : null;
  }
  if (j.type === 'system') {
    if (j.subtype === 'local_command' && j.commandRun && typeof j.commandRun.command === 'string') {
      const out = typeof j.content === 'string' ? j.content : '';
      if (j.commandRun.command === 'model') {
        const m = /(?:Set model to|Kept model as) `([^`]{1,40})`/.exec(out);
        return m ? { k: 'model', t, label: m[1] } : null; // 고르지 않고 닫았으면 바뀐 것 없음
      }
      if (j.commandRun.command === 'effort') {
        const m = /Set effort level to ([a-z]{2,8})\b/.exec(out);
        if (m) return { k: 'effort', t, level: m[1] };
        const u = /^(?:<local-command-stdout>)?Ultracode (on|off)\b/.exec(out); // 2.1.358: Ultracode 의 결과도 이 줄로 (FINDINGS 10.89)
        return u ? { k: 'ultra', t, on: u[1] === 'on' } : null;
      }
      // /compact 실패 (2.1.332: commandOutcome.kind = failed · stderr "Error during compaction: <이유>" · FINDINGS 10.35) — 이유가 Fable 한도인지만 본다
      if (j.commandRun.command === 'compact') {
        const failed = (j.commandOutcome && j.commandOutcome.kind === 'failed') || /Error during compaction/.test(out);
        if (failed) return { k: 'compactErr', t, fable: FABLE_TEXT_RE.test(out.slice(0, 300)) };
        // 압축할 것이 없다 (2.1.332: 방금 압축해 새 메시지가 없으면 stdout "Not enough messages to compact." — 압축 줄은 생기지 않는다 · FINDINGS 10.60)
        return /Not enough messages to compact/.test(out.slice(0, 200)) ? { k: 'compactNone', t } : null;
      }
      return null;
    }
    if (j.subtype === 'compact_boundary') {
      const m = j.compactMetadata || {};
      // idle · precompute: 코드에는 있는 값 (2.1.332 의 쉴 때 압축은 auto 로 적고 알림 줄을 붙인다 → idleNote · FINDINGS 10.46)
      const trigger = m.trigger === 'manual' || m.trigger === 'auto' ? m.trigger : m.trigger === 'idle' || m.trigger === 'precompute' ? 'idle' : 'other';
      return { k: 'compact', t, trigger, pre: num(m.preTokens) || null, post: num(m.postTokens) || null };
    }
    if (j.subtype === 'turn_duration') return { k: 'turn', t };
    if (j.subtype === 'informational' && typeof j.content === 'string' && IDLE_NOTES.some((p) => j.content.startsWith(p))) return { k: 'idleNote', t };
  }
  return null;
}

/* ───── 요약 (줄을 하나씩 접어 넣는다 · 앞에서 뒤로) ───── */
function emptySummary() {
  return {
    lastAssistant: null, // { t, model, effort, ctx, tool }
    lastFableOk: null, // t
    lastLimit: null, // { t, fable, rule, resetsAt, rateLimitType }
    lastFableLimit: null,
    lastModelCmd: null, // { t, label }
    lastEffortCmd: null, // { t, level }
    lastUltraCmd: null, // { t, on } — /effort ultracode [off] (그 세션에만)
    lastCompact: null, // { t, trigger, pre, post }
    lastTurn: null, // t — 마지막 차례가 끝난 때 · prevTurn = 그 앞 차례가 끝난 때
    prevTurn: null,
    lastTtl: null, // 마지막으로 안 프롬프트 캐시 길이 '1h' · '5m'
    lastErr: null, // { t, apiError, error }
    asked: null, // 마지막 응답 뒤에 다음 요청을 보냈나 (true · false) · 그 줄을 본 적이 없으면 null (transcripts.js)
  };
}

/** 그 시점의 모델 계열 (마지막 응답과 /model 중 늦은 것) */
function familyAt(sum) {
  const a = sum.lastAssistant;
  const c = sum.lastModelCmd;
  if (c && (!a || c.t > a.t)) return modelFamily(c.label);
  return a ? modelFamily(a.model) : null;
}

const later = (prev, t) => !prev || t >= (typeof prev === 'number' ? prev : prev.t);

/** 요약에 기록 하나를 넣는다 → 그 기록 (한도는 Fable 인지 판정을 마친 것) */
function reduce(sum, r) {
  switch (r.k) {
    case 'a':
      if (later(sum.lastAssistant, r.t)) {
        sum.lastAssistant = { t: r.t, model: r.model, effort: r.effort, ctx: r.ctx, tool: !!r.tool };
        if (typeof sum.asked === 'boolean') sum.asked = false;
        if (r.ttl) sum.lastTtl = r.ttl;
      }
      if (modelFamily(r.model) === 'fable' && later(sum.lastFableOk, r.t)) sum.lastFableOk = r.t;
      break;
    case 'limit': {
      const fable = r.fable === null ? familyAt(sum) === 'fable' : r.fable;
      const rec = { k: 'limit', t: r.t, fable, rule: r.rule, resetsAt: r.resetsAt, rateLimitType: r.rateLimitType };
      if (later(sum.lastLimit, r.t)) sum.lastLimit = rec;
      if (fable && later(sum.lastFableLimit, r.t)) sum.lastFableLimit = rec;
      return rec; // 판정이 끝난 기록 (감시가 받는다)
    }
    case 'compactErr':
      // Fable 한도로 압축이 안 됐다 = Fable 이 막혀 있다는 흔적 (처음 뜰 때의 판단 · initialMode) · 마지막 한도(lastLimit)에는 넣지 않는다 — 세션이 멈춘 것은 아니다
      if (r.fable && later(sum.lastFableLimit, r.t)) sum.lastFableLimit = { k: 'limit', t: r.t, fable: true, rule: 'compact', resetsAt: null, rateLimitType: null };
      break;
    case 'err':
      if (later(sum.lastErr, r.t)) sum.lastErr = { t: r.t, apiError: r.apiError, error: r.error };
      break;
    case 'model':
      if (later(sum.lastModelCmd, r.t)) sum.lastModelCmd = { t: r.t, label: r.label };
      break;
    case 'effort':
      if (later(sum.lastEffortCmd, r.t)) sum.lastEffortCmd = { t: r.t, level: r.level };
      break;
    case 'ultra':
      if (later(sum.lastUltraCmd, r.t)) sum.lastUltraCmd = { t: r.t, on: !!r.on };
      break;
    case 'compact':
      if (later(sum.lastCompact, r.t)) sum.lastCompact = { t: r.t, trigger: r.trigger, pre: r.pre, post: r.post };
      break;
    case 'turn':
      if (later(sum.lastTurn, r.t)) {
        if (sum.lastTurn !== r.t) sum.prevTurn = sum.lastTurn;
        sum.lastTurn = r.t;
      }
      break;
    case 'idleNote': {
      // 바로 앞 auto 압축이 쉴 때 압축이었다 → 그 압축을 idle 로 (감시가 로그 · 이미 idle 로 적힌 압축이면 그대로)
      const c = sum.lastCompact;
      if (!c || c.trigger !== 'auto' || r.t < c.t || r.t - c.t > IDLE_NOTE_GAP_MS) break;
      c.trigger = 'idle';
      return { k: 'compact', t: c.t, trigger: 'idle', pre: c.pre, post: c.post, note: true }; // note = 압축 줄은 이미 셌다 (오늘 한 일)
    }
    default:
  }
  return r;
}

/** 요약 → 지금 상태: 모델(마지막 응답 뒤에 /model 이 있으면 그것) · effort · 문맥 · 한도로 멈춤 */
function currentOf(sum) {
  const a = sum.lastAssistant;
  const mc = sum.lastModelCmd;
  const ec = sum.lastEffortCmd;
  let model = null;
  if (mc && (!a || mc.t > a.t)) model = { label: mc.label, family: modelFamily(mc.label), id: null, fromCmd: true };
  else if (a) model = { label: modelLabel(a.model), family: modelFamily(a.model), id: a.model, fromCmd: false };
  // 작업 중에 친 /effort 는 다음 메시지부터다 (FINDINGS 10.89) → 그 차례가 끝났으면 (마지막 응답이 그 차례의 것이면) 친 값
  const typedInTurn = ec && a && sum.lastTurn >= a.t && ec.t <= a.t && ec.t > (sum.prevTurn || Infinity);
  const effort = ec && (!a || ec.t > a.t || typedInTurn) ? ec.level : a ? a.effort : null;
  let ctx = a ? a.ctx : null;
  const c = sum.lastCompact;
  if (c && (!a || c.t > a.t) && c.post) ctx = c.post; // 압축 뒤 아직 응답 전
  // 한도 오류가 마지막 응답 · /model 보다 뒤 = 그 오류에서 멈춰 있음
  const lim = sum.lastLimit;
  const after = Math.max(a ? a.t : 0, mc ? mc.t : 0);
  const stoppedByLimit = lim && lim.t > after ? lim : null;
  return { model, effort, ctx, stoppedByLimit, lastAt: a ? a.t : null, tool: !!(a && a.tool), asked: typeof sum.asked === 'boolean' ? sum.asked : null, ttl: sum.lastTtl || null, compactAt: c ? c.t : null, turnAt: sum.lastTurn || null };
}

/** 형식 점검 (SPEC 14.12): JSON 한 줄 → { ver, what, ok, odd? } | null — 내용은 보지 않고 필드가 있는지 · 아는 값인지만
 *  what: a = 이 세션의 응답 줄 (모델 · usage 를 읽었나) · compact = 압축 줄 (아는 trigger · 숫자) · err = API 오류 줄 (아는 종류) */
function formatCheck(j) {
  if (!j || typeof j !== 'object' || !VER_RE.test(j.version || '')) return null;
  const ver = j.version;
  if (j.type === 'assistant') {
    if (j.isSidechain === true) return null;
    if (j.isApiErrorMessage === true) return API_ERRORS.includes(j.error) || j.error === undefined ? { ver, what: 'err', ok: true } : { ver, what: 'err', ok: false, odd: oddOf(j.error) };
    const msg = j.message || {};
    if (msg.model === '<synthetic>') return null;
    const u = msg.usage;
    return { ver, what: 'a', ok: typeof msg.model === 'string' && !!msg.model && !!u && Number.isFinite(u.input_tokens) };
  }
  if (j.type === 'system' && j.subtype === 'compact_boundary') {
    const m = j.compactMetadata || {};
    if (!COMPACT_TRIGGERS.includes(m.trigger)) return { ver, what: 'compact', ok: false, odd: oddOf(m.trigger) };
    return { ver, what: 'compact', ok: Number.isFinite(m.preTokens) };
  }
  return null;
}

module.exports = { parseLine, isRequest, classify, reduce, emptySummary, currentOf, formatCheck };
