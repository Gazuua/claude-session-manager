'use strict';
/* 실행 사양 (SPEC 6): 슬롯 설정 + 모드 → claude 를 띄울 옵션
 * 비교(적용 대기 판단)는 모델 · effort · 자동 압축(쉴 때 압축 포함) · Ultracode 만 — 세션 지정 · 첫 입력은 띄울 때마다 다르다 */
const crypto = require('node:crypto');
const { FAMILY_LABEL } = require('./models.js');
const { MODEL_KEYS } = require('../config.js');
const { normAc } = require('../slots.js');

/** 모델 정책 → 목표 모델 키 (auto 는 모드를 따른다 — 모드 = fable · opus · sonnet · 모르는 값이면 fable) */
const targetModelKey = (slot, mode) => (slot.model === 'auto' ? (MODEL_KEYS.includes(mode) ? mode : 'fable') : slot.model);

function computeSpec(slot, mode, cfg) {
  const modelKey = targetModelKey(slot, mode);
  const effort = slot.effort === 'auto' ? (cfg.effortDefaults[modelKey] ?? null) : slot.effort;
  const ac = normAc(slot.autocompact || {});
  const enabled = ac.enabled;
  // 쉴 때 압축은 자동 압축이 켜져 있어야 돈다 (Claude Code) — 꺼져 있으면 null
  return { modelKey, model: cfg.models[modelKey], effort, autocompact: { enabled, window: enabled ? ac.window : null, idle: enabled ? ac.idle : null }, ultracode: !!slot.ultracode };
}

function sameSpec(a, b) {
  if (!a || !b) return false;
  return (
    a.model === b.model &&
    (a.effort ?? null) === (b.effort ?? null) &&
    !!a.autocompact?.enabled === !!b.autocompact?.enabled &&
    (a.autocompact?.window ?? null) === (b.autocompact?.window ?? null) &&
    idleOf(a.autocompact) === idleOf(b.autocompact) &&
    !!a.ultracode === !!b.ultracode // 이 칸 전에 띄운 세션의 사양에는 없다 = 꺼짐 (데몬을 새로 띄워도 다시 뜨지 않는다)
  );
}
/** 쉴 때 압축 값 (이 기능 전에 띄운 세션의 사양에는 없다 = Claude Code 기본 on) */
const idleOf = (ac) => (ac && ac.enabled !== false ? ac.idle || 'on' : null);

/** 떠 있는 세션에 명령을 넣어 바꿀 수 있게 띄웠다는 표시 (launchedSpec.live · 2026-12-03 · engine/live.js)
 *  effort 를 환경 변수 없이 · 자동 압축을 폴더 설정 파일로 · 동적 워크플로를 켜고 띄운 세션만 — 그전에 띄운 세션 · 손으로 띄운 세션은 다시 띄워 바꾼다 */
const LIVE = 1;

/** 그 세션에만 줄 Claude Code 설정 (--settings 하나로 · settings.json 은 그대로)
 *  동적 워크플로는 늘 켠다 — 떠 있는 세션에 `/effort ultracode` 를 넣으려면 켜져 있어야 한다 (FINDINGS 10.67 · 10.69 · 켜 두기만으로는 동작이 바뀌지 않는다)
 *  자동 압축 · 쉴 때 압축은 여기가 아니라 폴더 설정 파일로 (claude/local-settings.js — 옵션은 그 파일보다 앞서서, 옵션으로 띄우면 떠 있는 동안 못 바꾼다) */
function settingsOf(spec) {
  return ['--settings', JSON.stringify({ enableWorkflows: true, ...(spec.ultracode ? { ultracode: true } : {}) })];
}

const EFFORTS = /^(low|medium|high|xhigh|max)$/;
/** 사용자 환경 변수의 effort (이 PC 는 max · FINDINGS 10.11) — effort 를 정하지 않은 세션에 --effort 로 넘긴다
 *  claude 에는 이 환경 변수를 넘기지 않는다 (bin/tab.js): 있으면 탭 · 데몬이 넣은 /effort 가 「Not applied」로 무시된다 (2.1.335 · FINDINGS 10.69) */
const envEffort = (env = process.env) => (EFFORTS.test(env.CLAUDE_CODE_EFFORT_LEVEL || '') ? env.CLAUDE_CODE_EFFORT_LEVEL : null);
/** 실제로 넘기는 effort: 정한 값 · 없으면 사용자 환경 변수 · 그것도 없으면 null (모델 기본) */
const effortOf = (spec, env = process.env) => spec.effort || envEffort(env);

/** 그 claude 에게만 넘길 환경 변수 (래퍼가 정해 둔 이름 · 값만 받는다 · bin/tab.js)
 *  - effort 는 환경 변수로 넘기지 않는다 (2026-12-03 — 넘기면 /effort 가 안 먹는다 · --effort 로만 · effortOf)
 *  - 쉴 때 압축 기준도 아니다 — 폴더 설정 파일의 env 로 (claude/local-settings.js · 떠 있는 동안 바꿀 수 있게)
 *  - CLAUDE_CODE_DISABLE_TERMINAL_TITLE: 설정 tabTitle 이 slot 일 때만 — claude 가 탭 제목을 못 바꾼다 (탭 이름 = 슬롯 이름)
 *    기본(claude)은 넘기지 않는다: Claude Code 가 제목에 상태 표시(쉼 ✳ · 작업 중 ◐◑)와 세션 이름을 쓴다 (SPEC 14.7 · FINDINGS 10.54) */
function launchEnv(spec, cfg = null) {
  const env = {};
  if (cfg && cfg.tabTitle === 'slot') env.CLAUDE_CODE_DISABLE_TERMINAL_TITLE = '1';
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
  const effort = effortOf(spec);
  if (effort) a.push('--effort', effort);
  a.push(...settingsOf(spec));
  a.push(...cfg.extraClaudeArgs);
  if (firstInput) a.push(firstInput);
  return a;
}

const resumePrompt = (cfg, reason) => cfg.resumePrompt.replaceAll('{reason}', reason);
const newSessionId = () => crypto.randomUUID();

/** 로그 · 탭 글자: Opus · max · Ultracode · 이어서 진행 */
const launchText = (spec, firstInput) =>
  [FAMILY_LABEL[spec.modelKey] || spec.model, spec.effort, spec.ultracode ? 'Ultracode' : null, firstInput === 'resume' ? '이어서 진행' : firstInput === 'compact' ? '압축' : null].filter(Boolean).join(' · ');

module.exports = { LIVE, targetModelKey, computeSpec, sameSpec, launchEnv, buildArgs, resumePrompt, newSessionId, launchText, effortOf, envEffort };
