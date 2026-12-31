/* 미리 보기 셈 (SPEC 6.5 · 8.2 · 8.3 · 14.4): 모델 · 설정을 바꾸면 어느 세션이 어떻게 되는가 — 확인 창 · 전체 설정 창이 보여 준다 (값과 글자만 · 보내지 않는다)
 *   적용      = 떠 있는 세션에 명령을 넣어 바꾼다 (다시 띄우지 않는다 · 서버가 세션마다 정한 v.live · SPEC 8.3)
 *   다시 시작  = 그 밖의 떠 있는 세션 (이 방식 전에 띄운 것 · 손으로 띄운 것 · 백그라운드로 넘어간 것)
 *   먼저 압축  = 모델이 바뀌고 문맥이 크다 (8.2) · 다시 띄우기 · 끄기 전 (8.3)
 * actions.js 에서 나눔 (파일 하나 500줄 · 2026-12-05) — 서버의 판단(재시작기)과 같은 규칙을 화면에서 미리 센다 */
import { data, scopeSlots, scopeWhole } from './state.js';
import { esc, tokens } from './fmt.js';
import { KEEP } from './dialogs.js';

/** 자동 압축 ↔ 한 줄 고르기 값 (auto · 200k · 500k · 1m · off — 설정 창 셋 · PC 표의 고르기 칸이 같이 쓴다)
 *  idle = 쉴 때 압축 (on · 100k · off · SPEC 6.6) — 안 주면 보내지 않는다 (서버가 그 세션 것 그대로) */
export const acKey = (ac) => (ac && ac.enabled === false ? 'off' : (ac && ac.window) || 'auto');
export const idleKey = (ac) => (ac && ac.idle) || 'on';
export const acOf = (k, idle) => ({ ...(k === 'off' ? { enabled: false, window: 'auto' } : { enabled: true, window: k }), ...(idle ? { idle } : {}) });

const num = (n) => `<span class="num">${n}</span>`;

/** 그 세션들이 어떻게 되는가: 「세션 3개 적용」 · 「세션 2개 다시 시작」 · 섞였으면 「세션 3개 적용 · 2개 다시 시작」 · 없으면 '' */
function applyText(list) {
  const live = list.filter((v) => v.live).length;
  const re = list.length - live;
  if (!list.length) return '';
  if (!re) return `세션 ${num(live)}개 적용`;
  return live ? `세션 ${num(live)}개 적용 · ${num(re)}개 다시 시작` : `세션 ${num(re)}개 다시 시작`;
}

/** 「지금」 적용이 하던 일을 끊나 (서버 slot-actions.js cutsNow 와 같다): 다시 띄워야 하는 세션이 작업 중일 때만 — 명령을 넣는 세션은 끊지 않고 넣는다 (SPEC 8.3) */
export const cutsNow = (v) => !!v.busy && !v.live;
/** 걸려 있는 한도로 멈췄나 (v.held · 풀린 한도의 「멈춤」은 압축할 수 있다) */
const stuck = (v) => !!v.stopped && v.held !== false;

const preText = (n) => (n ? ` · 먼저 압축 ${num(n)}개` : '');
/** 지금 떠 있는 모델과 다른 모델(fam)로 바꿀 때 먼저 압축하는가 (SPEC 8.2 · 서버 재시작기 wantsPreCompact 와 같다) */
const preCompactFor = (v, fam) => {
  const pc = data.status.caps.preCompact;
  if (!pc || !v.launched || !v.launched.model || v.launched.model === fam) return false;
  if (!v.running || !v.wrapper || stuck(v)) return false;
  if (v.launched.model === 'fable' && data.status.mode.limited) return false; // 한도로 막힌 Fable 로는 압축할 수 없다
  if (v.compacted) return false; // 마지막 응답 뒤에 이미 압축했다
  return !!(v.actual && v.actual.ctx >= pc.minTokens);
};
/** 다시 띄우기 · 끄기 전에 먼저 압축하는가 (SPEC 8.3 · 서버 재시작기 compactFirst 와 같다): 관리 탭에 떠 있는 세션이 쉬는 중이고 문맥이 크다 (압축은 손으로 띄운 세션에도 친다) */
const compactsFirst = (v) => {
  const pc = data.status.caps.preCompact;
  if (!pc || !data.status.caps.live || !v.running || !v.wrapper || v.bg || v.busy || v.status === 'ask' || v.compacted || v.compacting || stuck(v)) return false;
  if (v.launched && v.launched.model === 'fable' && data.status.mode.limited) return false; // 막혀 있는 Fable 로는 압축할 수 없다
  return !!(v.actual && v.actual.ctx >= pc.minTokens);
};
/** 확인 창의 그 글자: 「 · 먼저 압축 434k」 · 아니면 '' */
export const firstCompactText = (v) => (compactsFirst(v) ? ` · 먼저 압축 ${num(tokens(v.actual.ctx))}` : '');

/** 슬롯 모델 → 띄울 모델 (자동 = 지금 모드) */
const familyOf = (policy) => (policy === 'auto' ? data.status.mode.mode : policy);
/** 모델 전환을 따르는 세션: 「자동」이고 데몬이 다루는 탭에 떠 있다 */
const autoSlots = () => data.status.slots.filter((v) => v.model === 'auto' && v.wrapper);
/** 모델을 따로 정해 둔 세션 (「자동」이 아님 — 모델 전환을 따르지 않는다) */
const fixedText = () => {
  const n = data.status.slots.filter((v) => v.model !== 'auto').length;
  return n ? `<br>고정 세션 ${num(n)}개 제외` : '';
};
/** 모델 전환 확인 창의 영향 줄 (SPEC 7.2 · 14.4): 「세션 8개 적용 · 쉴 때부터 · 먼저 압축 2개」 + 고정 세션 */
export function modeDetail(target) {
  const list = autoSlots();
  const pre = list.filter((v) => preCompactFor(v, target)).length;
  return `${list.length ? `${applyText(list)} · ` : ''}쉴 때부터${preText(pre)}${fixedText()}`;
}

/* ───── 전체 설정 (바뀌는 세션 · 적용 · 다시 시작 · 먼저 압축) ───── */

/** effort 「자동」이 그 모델에서 무엇이 되는지 (서버 config effortDefaults · SPEC 6.2) */
const effortOf = (policy, fam) => (policy === 'auto' ? ((data.status.caps.effortDefaults || {})[fam] ?? null) : policy);
/** 전체 설정을 저장하면 그 슬롯이 무엇이 되는지 */
export function afterOf(v, f) {
  const model = f.model === KEEP ? v.model : f.model;
  const fam = familyOf(model);
  const ac = { ...(f.ac === KEEP ? v.autocompact : acOf(f.ac)), idle: f.idle === KEEP ? idleKey(v.autocompact) : f.idle };
  return { fam, effort: effortOf(f.effort === KEEP ? v.effort : f.effort, fam), ac, uc: f.uc === KEEP ? !!v.ultracode : f.uc === 'on' };
}
/** 모델 칸으로 그 세션이 바뀌는가: 모든 세션이 대상이면 모드가 바뀌거나 · 따로 정해 둔 세션이 「자동」으로 돌아온다 */
const modelChanges = (v, f) => (scopeWhole() && f.model !== 'auto' ? v.model !== 'auto' || data.status.mode.mode !== f.model : v.model !== f.model);
/** 설정이 바뀌는 세션 (지금 다루는 범위 안에서 — 전체 · 묶음 · 고른 세션들) */
export const allChanged = (f) =>
  scopeSlots().filter((v) => (f.model !== KEEP && modelChanges(v, f)) || (f.effort !== KEEP && v.effort !== f.effort) || (f.ac !== KEEP && acKey(v.autocompact) !== f.ac) || (f.idle !== KEEP && (f.ac === KEEP ? v.autocompact.enabled !== false : f.ac !== 'off') && idleKey(v.autocompact) !== f.idle) || (f.uc !== KEEP && !!v.ultracode !== (f.uc === 'on')));
/** 떠 있는 세션에 닿는가: 관리 탭으로 떠 있고 · 띄운 사양과 바뀐 뒤의 목표가 다르다 (서버 sameSpec 과 같은 비교) — 명령을 넣거나(v.live) 다시 띄운다 */
export function touches(v, a) {
  const l = v.launched;
  if (!v.wrapper || !l) return false;
  const la = l.autocompact || {};
  const idleL = la.enabled ? la.idle || 'on' : null;
  return l.model !== a.fam || (l.effort || null) !== (a.effort || null) || !!la.enabled !== !!a.ac.enabled || (la.window || null) !== (a.ac.enabled ? a.ac.window || 'auto' : null) || idleL !== (a.ac.enabled ? a.ac.idle || 'on' : null) || !!l.ultracode !== a.uc;
}
/** 전체 설정 창의 요약: 바뀌는 세션 이름 · 「세션 n개 적용 · m개 다시 시작 · 쉴 때부터」 · 먼저 압축 · 지금이면 끊기는 세션 */
export function allSummary(f) {
  const ch = allChanged(f);
  if (!ch.length) return '바뀌는 세션 없음';
  const re = ch.filter((v) => touches(v, afterOf(v, f)));
  const pre = re.filter((v) => preCompactFor(v, afterOf(v, f).fam)).length;
  const busy = f.apply === 'now' ? re.filter(cutsNow).length : 0;
  const waits = re.some((v) => !v.live || v.launched.model !== afterOf(v, f).fam); // 모델이 그대로인 명령 넣기 세션은 작업 중에도 바로다 (서버 when.js)
  const when = f.apply === 'now' ? '지금' : waits ? '쉴 때부터' : '바로';
  return `${ch.map((v) => esc(v.title)).join(' · ')}<br>${re.length ? `${applyText(re)} · ${when}` : '켤 때부터'}${preText(pre)}${busy ? `<br><span class="st-bad">작업 중 ${num(busy)}개 · 지금 끊김</span>` : ''}`;
}

/** 「쉴 때 · 지금」을 물을 까닭이 있는가 (SPEC 8.3 · 14.4 · model = 고른 모델): 꺼진 세션은 켤 때 · 명령을 넣는 세션은 바로 들어간다 — 그때는 묻지 않는다
 *  묻는 때 = 다시 띄워야 하는 세션 · 작업 중인 세션의 모델을 바꿀 때 (지금 = 하던 일부터 새 모델 · 쉴 때 = 하던 일은 지금 모델로 마치고)
 *  — 먼저 압축할 만큼 문맥이 크면 어느 쪽이든 차례가 끝난 뒤라 묻지 않는다 */
export function asksWhen(v, model = v.model) {
  if (!v.running) return false;
  if (!v.live) return true;
  const fam = familyOf(model);
  return !!v.busy && v.shell == null && !!v.launched && v.launched.model !== fam && !preCompactFor(v, fam);
}
