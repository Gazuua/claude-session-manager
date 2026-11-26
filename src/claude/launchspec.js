'use strict';
/* 실행 사양 (SPEC 6): 슬롯 설정 + 모드 → claude 를 띄울 옵션
 * 비교(적용 대기 판단)는 모델 · effort · 자동 압축만 — 세션 지정 · 첫 입력은 띄울 때마다 다르다 */
const crypto = require('node:crypto');
const { FAMILY_LABEL } = require('./models.js');

/** 모델 정책 → 목표 모델 키 (auto 는 모드를 따른다) */
const targetModelKey = (slot, mode) => (slot.model === 'auto' ? (mode === 'opus' ? 'opus' : 'fable') : slot.model);

function computeSpec(slot, mode, cfg) {
  const modelKey = targetModelKey(slot, mode);
  const effort = slot.effort === 'auto' ? (cfg.effortDefaults[modelKey] ?? null) : slot.effort;
  const ac = slot.autocompact || { enabled: true, window: 'auto' };
  const enabled = ac.enabled !== false;
  return { modelKey, model: cfg.models[modelKey], effort, autocompact: { enabled, window: enabled ? ac.window || 'auto' : null } };
}

function sameSpec(a, b) {
  if (!a || !b) return false;
  return (
    a.model === b.model &&
    (a.effort ?? null) === (b.effort ?? null) &&
    !!a.autocompact?.enabled === !!b.autocompact?.enabled &&
    (a.autocompact?.window ?? null) === (b.autocompact?.window ?? null)
  );
}

/** 자동 압축 옵션 — 둘 다 아직 확인 전이다 (FINDINGS 8절 11 · 12번 · Phase 3 샌드박스에서 확인) */
function autocompactArgs(ac) {
  if (!ac || ac.enabled === false) return ['--settings', JSON.stringify({ autoCompactEnabled: false })];
  if (ac.window && ac.window !== 'auto') return ['--autocompact', ac.window];
  return [];
}

/** session: { resumeId } | { continueLast: true } | { newId } (SPEC 6.4) */
function buildArgs(spec, session, firstInput, cfg) {
  const a = [];
  if (session && session.resumeId) a.push('--resume', session.resumeId);
  else if (session && session.continueLast) a.push('--continue');
  else if (session && session.newId) a.push('--session-id', session.newId);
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

module.exports = { targetModelKey, computeSpec, sameSpec, buildArgs, resumePrompt, newSessionId, launchText };
