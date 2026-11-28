/* 관제 (SPEC 14.2): 상태 묶음 → 볼 일 목록 · 종합 등 · 등 색 · 게이지 값
 * 값만 받아 값만 돌려준다 (그리지 않고 · 다른 모듈을 모른다 — 시험은 node 로 · test/watch.test.js)
 * 새 기능은 여기 볼 일 하나를 더한다 — 세션 화면에 카드를 새로 만들지 않는다 (DESIGN 7) */

/** 세션 한 줄의 등: bad(빨강 · 이상) · ask · pend(강조색 · 내 차례 · 적용 대기) · run(초록) · idle(빈 고리) · off */
export function lampOf(v) {
  if (v.starting) return 'pend';
  if (v.stall || v.status === 'limit' || v.status === 'glimit' || v.status === 'check') return 'bad';
  if (v.status === 'ask') return 'ask';
  if (v.status === 'pending') return 'pend';
  if (v.status === 'busy' || v.status === 'shell') return 'run';
  return v.status === 'off' ? 'off' : 'idle';
}

/** 볼 일 목록 — 빨강(이상)이 앞 · 그 안에서는 세션 순서
 *  { lv: 'bad' | 'todo', kind, slot?, … } · kind: stall · limit · check · outage · login · daemon · return · ask */
export function alertsOf(s) {
  if (!s) return [];
  const bad = [];
  const todo = [];
  for (const v of s.slots || []) {
    if (v.stall) bad.push({ lv: 'bad', kind: 'stall', slot: v.id, what: v.stall.kind, since: v.stall.at });
    else if (v.status === 'limit' || v.status === 'glimit') bad.push({ lv: 'bad', kind: 'limit', slot: v.id, fable: v.status === 'limit', since: v.since });
    else if (v.status === 'check') bad.push({ lv: 'bad', kind: 'check', slot: v.id });
    if (v.status === 'ask') todo.push({ lv: 'todo', kind: 'ask', slot: v.id, reason: v.ask ? v.ask.reason : '', since: v.since, rc: !!v.rc });
  }
  if (s.outage) bad.push({ lv: 'bad', kind: 'outage', since: s.outage.since, slots: s.outage.slots });
  if (s.daemon && s.daemon.procCheck && s.daemon.procCheck !== 'ok') bad.push({ lv: 'bad', kind: 'daemon' });
  if (s.mode && s.mode.returnDue) bad.push({ lv: 'bad', kind: 'return' });
  const l = s.login;
  if (l && l.level) (l.level === 'soon' ? todo : bad).push({ lv: l.level === 'soon' ? 'todo' : 'bad', kind: 'login', level: l.level, expiresAt: l.expiresAt || null });
  return bad.concat(todo);
}

/** 종합 등: 볼 일이 없으면 good · 이상이 섞였으면 bad · 아니면 warn — n = 볼 일 수 */
export function masterOf(items) {
  if (!items.length) return { lv: 'good', n: 0 };
  return { lv: items.some((a) => a.lv === 'bad') ? 'bad' : 'warn', n: items.length };
}

/** 게이지 색 단계: '' (평소 · 회색) · warn (강조색) · bad (빨강) */
export const levelOf = (pct, warn, bad) => (pct >= bad ? 'bad' : pct >= warn ? 'warn' : '');
export const USE_LV = [50, 80]; // 사용량 (statusline 과 같은 단계 · SPEC 14.9)
export const PC_LV = [75, 90]; // CPU · 메모리

/** 사용량 게이지의 눈금: 그 주기가 지난 만큼 (0 ~ 100) — 채움이 눈금을 앞서면 빨리 쓰는 중 · 모르면 null */
export const USE_WINDOW = { fiveHour: 5 * 3600_000, sevenDay: 7 * 86400_000 };
export function elapsedPct(resetsAt, now, windowMs) {
  if (!resetsAt || !windowMs) return null;
  const left = resetsAt - now;
  if (left <= 0 || left > windowMs) return null;
  return Math.round((1 - left / windowMs) * 100);
}

/** 문맥 막대: 채움 % (기준 = ctxMax) · 곧 압축이면 warn (쉴 때 압축 10분 안 · 기준의 90% 이상) */
export function ctxOf(v, now) {
  const ctx = v.actual && v.actual.ctx;
  if (!v.running || !ctx || !v.ctxMax) return null;
  const pct = Math.max(0, Math.min(100, (ctx / v.ctxMax) * 100));
  const soon = !!v.idleCompactAt && v.idleCompactAt - now < 10 * 60_000;
  return { pct, lv: soon || pct >= 90 ? 'warn' : '' };
}
