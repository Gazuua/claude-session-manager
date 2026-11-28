'use strict';
/* 모델 이름: 기록의 ID(claude-opus-5-5) · /model 출력의 이름(Opus 5.5) → 화면 이름 · 계열 */

/** claude-opus-5-5 → Opus 5.5 · claude-fable-5-2[1m] → Fable 5.2 · 모르는 형식은 그대로 */
function modelLabel(id) {
  if (typeof id !== 'string' || !id) return null;
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/i.exec(id);
  if (!m) return id;
  const fam = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
  return m[3] !== undefined && m[3].length <= 2 ? `${fam} ${m[2]}.${m[3]}` : `${fam} ${m[2]}`;
}

/** ID 나 화면 이름에서 계열: fable · opus · sonnet · haiku · null */
function modelFamily(s) {
  if (typeof s !== 'string') return null;
  const m = /(fable|opus|sonnet|haiku)/i.exec(s);
  return m ? m[1].toLowerCase() : null;
}

const FAMILY_LABEL = { fable: 'Fable', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };

/** 아직 응답을 본 적이 없는 계열의 이름 (사용자 지시 2026-11-28 — 「Sonnet」만 두지 말고 버전까지 · 그날의 최신)
 *  이름표일 뿐이다: 띄울 때는 별칭(fable · opus · sonnet)을 넘기므로 새 버전이 나오면 새 버전으로 뜨고, 그 응답을 보면 이름도 그 버전으로 바뀐다 (engine/modelnames.js) */
const DEFAULT_MODEL_NAME = { fable: 'Fable 5.2', opus: 'Opus 5.5', sonnet: 'Sonnet 5.5' };

/** 모드로 고를 수 있는 모델 (SPEC 7 · 「자동」 슬롯이 쓸 모델 · config 의 models 와 같은 이름) — 평소는 fable */
const MODE_KEYS = ['fable', 'opus', 'sonnet'];
/** Fable 한도 때 갈 수 있는 모델 (자동 전환 · 기본 opus) */
const FALLBACK_KEYS = ['opus', 'sonnet'];

module.exports = { modelLabel, modelFamily, FAMILY_LABEL, DEFAULT_MODEL_NAME, MODE_KEYS, FALLBACK_KEYS };
