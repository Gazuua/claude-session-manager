'use strict';
/* 실행 사양 (SPEC 6): 슬롯 설정 + 모드 → claude 를 띄울 옵션
 * 비교(적용 대기 판단)는 모델 · effort · 자동 압축(쉴 때 압축 포함)만 — 세션 지정 · 첫 입력은 띄울 때마다 다르다 */
const crypto = require('node:crypto');
const { FAMILY_LABEL, MODE_KEYS } = require('./models.js');
const { normAc } = require('../slots.js');

/** 모델 정책 → 목표 모델 키 (auto 는 모드를 따른다 — 모드 = fable · opus · sonnet · 모르는 값이면 fable) */
const targetModelKey = (slot, mode) => (slot.model === 'auto' ? (MODE_KEYS.includes(mode) ? mode : 'fable') : slot.model);

function computeSpec(slot, mode, cfg) {
  const modelKey = targetModelKey(slot, mode);
  const effort = slot.effort === 'auto' ? (cfg.effortDefaults[modelKey] ?? null) : slot.effort;
  const ac = normAc(slot.autocompact || {});
  const enabled = ac.enabled;
  // 쉴 때 압축은 자동 압축이 켜져 있어야 돈다 (Claude Code) — 꺼져 있으면 null
  return { modelKey, model: cfg.models[modelKey], effort, autocompact: { enabled, window: enabled ? ac.window : null, idle: enabled ? ac.idle : null } };
}

function sameSpec(a, b) {
  if (!a || !b) return false;
  return (
    a.model === b.model &&
    (a.effort ?? null) === (b.effort ?? null) &&
    !!a.autocompact?.enabled === !!b.autocompact?.enabled &&
    (a.autocompact?.window ?? null) === (b.autocompact?.window ?? null) &&
    idleOf(a.autocompact) === idleOf(b.autocompact)
  );
}
/** 쉴 때 압축 값 (이 기능 전에 띄운 세션의 사양에는 없다 = Claude Code 기본 on) */
const idleOf = (ac) => (ac && ac.enabled !== false ? ac.idle || 'on' : null);

/** 자동 압축 옵션 (FINDINGS 8절 11 · 12번) · 쉴 때 압축 끔 = 그 세션에만 idleCompaction false (settings.json 은 그대로 · FINDINGS 10.44) */
function autocompactArgs(ac) {
  if (!ac || ac.enabled === false) return ['--settings', JSON.stringify({ autoCompactEnabled: false })];
  const a = [];
  if (ac.idle === 'off') a.push('--settings', JSON.stringify({ idleCompaction: false }));
  if (ac.window && ac.window !== 'auto') a.push('--autocompact', ac.window);
  return a;
}

/** 그 claude 에게만 넘길 환경 변수 (래퍼가 정해 둔 이름 · 값만 받는다 · bin/tab.js)
 *  - CLAUDE_CODE_EFFORT_LEVEL: 이 변수가 --effort 옵션보다 앞선다 (FINDINGS 10.12) → effort 를 정했으면 같은 값으로
 *  - CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: 쉴 때 압축 기준 (Claude Code 기본 20만 · 10만 아래는 Claude Code 가 10만으로 올린다 · FINDINGS 10.44)
 *  - CLAUDE_CODE_DISABLE_TERMINAL_TITLE: 설정 tabTitle 이 slot 일 때만 — claude 가 탭 제목을 못 바꾼다 (탭 이름 = 슬롯 이름)
 *    기본(claude)은 넘기지 않는다: Claude Code 가 제목에 상태 표시(쉼 ✳ · 작업 중 ◐◑)와 세션 이름을 쓴다 (SPEC 14.7 · FINDINGS 10.54) */
function launchEnv(spec, cfg = null) {
  const env = {};
  if (cfg && cfg.tabTitle === 'slot') env.CLAUDE_CODE_DISABLE_TERMINAL_TITLE = '1';
  if (spec.effort) env.CLAUDE_CODE_EFFORT_LEVEL = spec.effort;
  if (spec.autocompact && spec.autocompact.idle === '100k') env.CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS = '100000';
  return env;
}

/** session: { resumeId, name? } | { continueLast: true } | { newId, name? } (SPEC 6.4) */
function buildArgs(spec, session, firstInput, cfg) {
  const a = [];
  if (session && session.resumeId) a.push('--resume', session.resumeId);
  else if (session && session.continueLast) a.push('--continue');
  else if (session && session.newId) a.push('--session-id', session.newId);
  if (session && session.name) a.push('--name', session.name); // 이름 없는 대화의 이름 = 슬롯 이름 (탭 제목에 쓰인다 · launchplan.js)
  a.push('--model', spec.model);
  if (spec.effort) a.push('--effort', spec.effort);
  a.push(...autocompactArgs(spec.autocompact));
  a.push(...cfg.extraClaudeArgs);
  if (firstInput) a.push(firstInput);
  return a;
}

const resumePrompt = (cfg, reason) => cfg.resumePrompt.replaceAll('{reason}', reason);
const newSessionId = () => crypto.randomUUID();

/** 로그 · 탭 글자: Opus · max · 이어서 진행 */
const launchText = (spec, firstInput) =>
  [FAMILY_LABEL[spec.modelKey] || spec.model, spec.effort, firstInput === 'resume' ? '이어서 진행' : firstInput === 'compact' ? '압축' : null].filter(Boolean).join(' · ');

module.exports = { targetModelKey, computeSpec, sameSpec, launchEnv, buildArgs, resumePrompt, newSessionId, launchText };
