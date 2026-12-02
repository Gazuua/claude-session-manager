'use strict';
/* 모델 이름 (SPEC 6.1 · 사용자 요청 2026-11-28): 계열(fable · opus · sonnet)마다 가장 최근에 본 실제 버전 이름 — 「Fable 5.2」 · 「Opus 5.5」
 * 별칭으로 띄우므로 버전은 응답을 받아야 안다 → 관리 중인 세션의 기록에서 본 모델 ID 를 계열마다 적어 둔다 (state.modelSeen · 기록 요약이 지워져도 남는다)
 * 화면은 모델을 가리킬 때 이 이름을 쓴다 (다시 띄운 뒤 아직 응답이 없는 세션 · 모델 고르기 · 설정 칸)
 * 본 적이 없는 계열은 정해 둔 이름 (claude/models.js DEFAULT_MODEL_NAME · 「Sonnet 5.5」) — 한 번 응답을 보면 그때부터는 본 이름이다
 * 새 버전이 나오면: 별칭으로 띄우므로 새 버전으로 뜨고 → 그 응답의 이름이 더 새로 본 것이라 이름이 바뀐다 (스스로 따라간다) */
const { modelLabel, modelFamily, FAMILY_LABEL, DEFAULT_MODEL_NAME } = require('../claude/models.js');
const { MODEL_KEYS } = require('../config.js');

/** 응답 줄의 모델 ID 하나를 적는다 (그 계열에서 더 새로 본 것이면) → 이름이 바뀌었는가
 *  버전이 없는 이름(별칭 그대로)은 적지 않는다 */
function noteModel(st, id, t) {
  const fam = modelFamily(id);
  const label = modelLabel(id);
  if (!fam || !label || !/\d/.test(label) || !Number.isFinite(t)) return false;
  const seen = st.modelSeen || (st.modelSeen = {});
  const cur = seen[fam];
  if (cur && cur.t >= t) return false;
  const changed = !cur || cur.label !== label;
  seen[fam] = { label, t };
  return changed;
}

/** 저장해 둔 기록 요약들에서 훑는다 (데몬이 뜰 때 · 지금은 안 쓰는 계열의 이름도 여기서 나온다) */
function seedModels(st) {
  for (const tr of Object.values((st && st.transcripts) || {})) {
    const a = tr && tr.summary && tr.summary.lastAssistant;
    if (a && a.model) noteModel(st, a.model, a.t);
  }
}

/** 화면에 줄 이름: { fable: 'Fable 5.2', opus: 'Opus 5.5', sonnet: 'Sonnet 5.5' } — 본 이름 · 없으면 정해 둔 이름 */
function modelNames(st) {
  const out = {};
  for (const k of MODEL_KEYS) out[k] = (st && st.modelSeen && st.modelSeen[k] && st.modelSeen[k].label) || DEFAULT_MODEL_NAME[k] || FAMILY_LABEL[k];
  return out;
}

module.exports = { noteModel, seedModels, modelNames };
