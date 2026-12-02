'use strict';
/* 계정 한도 (SPEC 7.7 · 사용자 지적 2026-12-01 「5시간 한도 걸리면 그건 그냥 다 걸린 거지 1개 세션에만 뜨면 이상하다」)
 * 한도는 계정의 일이다 — 세션 한도(5시간) · 주간 한도 · Fable 한도. 두 가지를 가른다:
 *   - 지금 걸려 있는 한도 (accountLimits) → 화면의 이상 한 줄 · 세션마다 따로 띄우지 않는다
 *   - 그 한도 오류로 멈춘 세션 (화면용 상태의 stopped) → 그 세션 줄의 「멈춤」 · 한도가 풀린 뒤에도 이어서 시킬 때까지 남는다
 * 값만 받아 값만 돌려준다 */

const WINDOW = { fiveHour: 5 * 3600_000, sevenDay: 7 * 86400_000 };
const LIMIT_NAME = { fiveHour: '세션 한도', sevenDay: '주간 한도', fable: 'Fable 한도', other: '한도' };
// 한도 오류 뒤 이만큼 지나서 받은 응답 = 그 한도가 풀렸다 (더 이른 응답은 한도에 걸리기 전에 보낸 요청이 늦게 끝난 것일 수 있다)
const OK_AFTER_MS = 5 * 60_000;

/** 한도 오류 기록 → 어느 한도인가: fable · fiveHour · sevenDay · other (rateLimitType 의 앞머리 — five_hour · seven_day…) */
function limitKind(lim) {
  if (lim.fable) return 'fable';
  const type = String(lim.rateLimitType || '');
  return type.startsWith('five_hour') ? 'fiveHour' : type.startsWith('seven_day') ? 'sevenDay' : 'other';
}

/** 계정의 지금 (상태 파일 → 한도가 풀렸는지 볼 값): Fable 복귀 예정 · 마지막으로 응답을 받은 때 · 그중 Fable 로 */
const acctOf = (st) => ({ fableUntil: (st && st.fableBlockedUntil) || null, okAt: (st && st.lastOkAt) || null, fableOkAt: (st && st.lastFableOkAt) || null });

/** 그 한도가 풀렸나 — lim = { kind, t, resetsAt } · acct = acctOf
 *  그 뒤에 어느 세션이든 응답을 받았다 (세션 · 주간 한도는 어느 모델이든 · Fable 한도는 Fable 로) — 초기화권은 초기화 시각을 그대로 둔 채 푼다 (FINDINGS 10.66)
 *  기록의 초기화 시각이 지났다 · 시각을 모르면 그 주기만큼 지난 뒤 (모르는 종류는 바로) · Fable 은 복귀 예정 시각 */
function limitOver(lim, t, acct = {}) {
  const ok = lim.kind === 'fable' ? acct.fableOkAt : WINDOW[lim.kind] ? acct.okAt : null;
  if (ok && ok > lim.t + OK_AFTER_MS) return true;
  if (lim.kind === 'fable') return !(acct.fableUntil && t < acct.fableUntil);
  if (lim.resetsAt) return t >= lim.resetsAt;
  return !WINDOW[lim.kind] || t - lim.t >= WINDOW[lim.kind];
}

/** 지금 걸려 있는 계정 한도들 (세션 · 주간 · 그 밖 · Fable 순): [{ kind, until, slots }]
 *  - 세션 · 주간: 사용량이 100% 이거나 (statusline 값 · 초기화 전) 그 한도로 멈춘 세션이 있고 아직 안 풀렸다
 *  - 그 밖 · Fable: 그 한도로 멈춰 있는 세션이 있을 때 (Fable 한도는 다른 모델로 넘어가 돌고 있으면 볼 일이 아니다)
 *  until = 풀리는 때 (오류에 적힌 초기화 시각 → 없으면 사용량의 초기화 시각 · Fable 은 복귀 예정 · 모르면 null) · slots = 그 한도로 멈춘 세션 수
 *  mode = 화면용 모드 (fableBlockedUntil · okAt · fableOkAt — engine/mode.js) */
function accountLimits({ usage = null, mode = null, slots = [], now }) {
  const acct = { fableUntil: (mode && mode.fableBlockedUntil) || null, okAt: (mode && mode.okAt) || null, fableOkAt: (mode && mode.fableOkAt) || null };
  const cut = (kind) => slots.filter((v) => v.stopped && v.stopped.kind === kind && !limitOver(v.stopped, now, acct));
  const last = (list) => Math.max(0, ...list.map((v) => v.stopped.resetsAt || 0)) || null;
  const out = [];
  for (const kind of ['fiveHour', 'sevenDay']) {
    const u = usage && usage[kind];
    const full = !!u && u.pct != null && u.pct >= 100 && !!u.resetsAt && u.resetsAt > now;
    const list = cut(kind);
    if (full || list.length) out.push({ kind, until: last(list) || (full ? u.resetsAt : null), slots: list.length });
  }
  const other = cut('other');
  if (other.length) out.push({ kind: 'other', until: last(other), slots: other.length });
  const fable = cut('fable');
  if (fable.length) out.push({ kind: 'fable', until: acct.fableUntil, slots: fable.length });
  return out;
}

module.exports = { accountLimits, acctOf, limitKind, limitOver, LIMIT_NAME, WINDOW, OK_AFTER_MS };
