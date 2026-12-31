'use strict';
/* 떠 있는 세션에 넣은 명령의 확인 (SPEC 8.3 · 2026-12-04): 넣은 /model · /effort 가 기록에 결과 줄로 적혔는가
 * 키를 넣는 것만으로는 먹었는지 모른다 — 확인 창이 늦게 떠 Enter 가 빈 입력으로 감 · 쳐 둔 글에 붙어 메시지로 감 · 별칭이 바뀜
 * → 결과 줄을 보고서야 띄운 사양을 바꾼다 (engine/live.js) · 기한까지 안 보이면 다시 띄워 맞춘다
 *   - /model <별칭> → 「Set model to `Opus 5.5` …」 (계열로 견준다) · /effort <단계> → 「Set effort level to max …」 (FINDINGS 10.69)
 *   - 결과 줄을 기다리지 않는 것: Ultracode · /effort auto (결과 형식을 본 적이 없다) · 폴더 설정 파일 (데몬이 쓴 것)
 * 같은 줄로 「탭에서 바꿈」(SPEC 6.5)도 가른다: 넣은 값과 같고 넣은 때부터 기한 안에 적힌 줄만 데몬의 것 — 그 밖은 사람이 탭에서 친 것
 * 작업 중에 친 것은 그 차례가 끝나야 기록에 적힌다 (2.1.358 · FINDINGS 10.89) → 넣을 때 화면에서 결과 글을 보면(seenOf) 그것으로 확인하고 · 못 봤으면 차례가 끝날 때까지 기다린다
 * 값만 받아 값만 돌려준다 */
const { modelFamily, FAMILY_LABEL } = require('../claude/models.js');

const ACK_MS = 20_000; // 넣은 /model · /effort 가 기록에 적히기를 기다리는 시간 (넣기를 마친 때부터 · 실제로는 1초 안)

/** 넣을 명령의 값 → 슬롯 상태 liveTyped (넣은 것만 바꾼다 — 모델과 effort 는 따로 넣을 수 있다)
 *  typed: { model: 계열 키 | null, effort: 단계 · 'auto' | null } · at: 넣기 시작한 때 · until: 확인 기한
 *  past = 그 앞에 넣은 것들 (다섯까지): 한 차례 안에서 두 번 바꾸면 결과 줄 둘이 차례가 끝날 때 한꺼번에 적힌다 — 앞의 것도 데몬의 것이다 (2026-12-31) */
function typedState(prev, typed, at, until) {
  const out = prev && typeof prev === 'object' ? { ...prev } : {};
  const put = (k, v) => {
    const { past = [], ...last } = out[k] || {};
    const old = out[k] && last.at !== at ? [...past, last].slice(-5) : past; // 같은 때 = 같은 넣기의 기한만 다시 잡는 것
    out[k] = { ...v, at, until, ...(old.length ? { past: old } : {}) };
  };
  if (typed.model) put('model', { key: typed.model });
  if (typed.effort) put('effort', { level: typed.effort });
  if (typeof typed.ultra === 'boolean') put('ultra', { on: typed.ultra }); // /effort ultracode [off] (2026-12-05 — 탭에서 켜고 끈 것과 가른다)
  return out;
}

const KEY = { model: 'model', effort: 'effort', ultra: 'ultra' };
const same = (w, r) => !!w && Number.isFinite(r.t) && r.t >= w.at && (r.k === 'ultra' ? !!r.on === w.on : r.k === 'model' ? modelFamily(r.label) === w.key : r.level === w.level);

/** 그 줄(r: { k: 'model', t, label } · { k: 'effort', t, level } · { k: 'ultra', t, on })이 마지막으로 넣은 값과 같고 넣은 뒤에 적혔나 — 기한은 보지 않는다 */
function sameAsTyped(st, r) {
  const typed = st && st.liveTyped;
  return !!typed && !!KEY[r.k] && same(typed[KEY[r.k]], r);
}

/** 데몬이 넣은 명령의 결과 줄인가 (「탭에서 바꿈」이 아니다): 넣은 값과 같고 · 넣은 때부터 기한 안에 적혔다 */
function daemonLine(st, r) {
  const w = st && st.liveTyped && KEY[r.k] ? st.liveTyped[KEY[r.k]] : null;
  return !!w && [w, ...(w.past || [])].some((x) => same(x, r) && r.t <= x.until);
}

/** 결과 줄을 기다릴 값 (넣은 것 가운데 결과 형식을 아는 것) → { model, effort } | null */
function ackNeed(typed) {
  const need = { model: typed.model || null, effort: typed.effort && typed.effort !== 'auto' ? typed.effort : null };
  return need.model || need.effort ? need : null;
}

/** 그 명령을 넣은 뒤 화면에 뜨는 결과 글의 앞부분 (win/prompt.js said) · 모르는 것은 null */
const seenOf = {
  model: (key) => (FAMILY_LABEL[key] ? `Set model to ${FAMILY_LABEL[key]}` : null),
  effort: (level) => (level === 'auto' ? 'Effort level set to auto' : `Set effort level to ${level}`),
  ultra: (on) => `Ultracode ${on ? 'on' : 'off'}`,
};

/** 확인 (점검마다): 기다리는 결과 줄이 모두 보였나 → null(기다리는 것 없음) · 'ok' · 'wait' · { missing: ['모델' · 'effort'] } (기한이 지났다)
 *  summary: 그 세션 기록의 요약 (처음 훑은 줄도 들어 있다 — 데몬이 그사이 다시 떠도 본다) */
function ackState(st, summary, t) {
  const la = st && st.liveApply;
  if (!la || !la.need) return null;
  const s = summary || {};
  const missing = [];
  if (la.need.model && !(s.lastModelCmd && sameAsTyped(st, { k: 'model', ...s.lastModelCmd }))) missing.push('모델');
  if (la.need.effort && !(s.lastEffortCmd && sameAsTyped(st, { k: 'effort', ...s.lastEffortCmd }))) missing.push('effort');
  if (!missing.length) return 'ok';
  return t > la.deadline ? { missing } : 'wait';
}

module.exports = { ACK_MS, seenOf, typedState, sameAsTyped, daemonLine, ackNeed, ackState };
