'use strict';
/* 계정 한도 (SPEC 7.7 · lib/limits.js): 한도는 계정의 일 — 걸려 있는 한도는 한 줄 · 그 한도로 멈춘 세션은 「멈춤」
 * 풀린 뒤에는 멈춘 세션을 재개할 수 있다 (engine/commands.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { accountLimits, acctOf, limitKind, limitOver, LIMIT_NAME, OK_AFTER_MS } = require('../src/lib/limits.js');
const { cmdsFor } = require('../src/engine/commands.js');

const H = 3600_000;
const NOW = 1_800_000_000_000;
const cut = (kind, o = {}) => ({ status: kind === 'fable' ? 'limit' : 'glimit', stopped: { kind, t: NOW - 60_000, resetsAt: null, ...o } });

test('한도 오류가 어느 한도인가: Fable · 세션(five_hour…) · 주간(seven_day…) · 그 밖', () => {
  assert.equal(limitKind({ fable: true, rateLimitType: 'seven_day_overage_included' }), 'fable');
  assert.equal(limitKind({ fable: false, rateLimitType: 'five_hour' }), 'fiveHour');
  assert.equal(limitKind({ fable: false, rateLimitType: 'seven_day' }), 'sevenDay');
  assert.equal(limitKind({ fable: false, rateLimitType: 'seven_day_opus' }), 'sevenDay');
  assert.equal(limitKind({ fable: false, rateLimitType: null }), 'other');
  assert.deepEqual(Object.values(LIMIT_NAME), ['세션 한도', '주간 한도', 'Fable 한도', '한도']);
});

test('한도가 풀렸나: 오류에 적힌 초기화 시각 · 없으면 그 주기만큼 지난 뒤 · Fable 은 복귀 예정 시각', () => {
  assert.equal(limitOver({ kind: 'fiveHour', t: NOW, resetsAt: NOW + H }, NOW + H - 1), false);
  assert.equal(limitOver({ kind: 'fiveHour', t: NOW, resetsAt: NOW + H }, NOW + H), true);
  assert.equal(limitOver({ kind: 'fiveHour', t: NOW, resetsAt: null }, NOW + 5 * H - 1), false);
  assert.equal(limitOver({ kind: 'fiveHour', t: NOW, resetsAt: null }, NOW + 5 * H), true);
  assert.equal(limitOver({ kind: 'sevenDay', t: NOW, resetsAt: null }, NOW + 6 * 24 * H), false);
  assert.equal(limitOver({ kind: 'other', t: NOW, resetsAt: null }, NOW), true, '모르는 종류에 시각도 없으면 걸려 있다고 보지 않는다');
  assert.equal(limitOver({ kind: 'fable', t: NOW }, NOW, { fableUntil: NOW + H }), false);
  assert.equal(limitOver({ kind: 'fable', t: NOW }, NOW + H, { fableUntil: NOW + H }), true);
  assert.equal(limitOver({ kind: 'fable', t: NOW }, NOW, { fableUntil: null }), true);
});

test('지금 걸려 있는 계정 한도: 사용량 100% 이거나 그 한도로 멈춘 세션이 있다 — 한도마다 하나 · 멈춘 세션 수 · 풀리는 때', () => {
  const none = accountLimits({ usage: { fiveHour: { pct: 99.4, resetsAt: NOW + H }, sevenDay: { pct: 64, resetsAt: NOW + 100 * H } }, slots: [{ status: 'idle', stopped: null }], now: NOW });
  assert.deepEqual(none, []);
  // 사용량만 100% (멈춘 세션이 없어도 계정은 막혀 있다)
  assert.deepEqual(accountLimits({ usage: { fiveHour: { pct: 100, resetsAt: NOW + 17 * 60_000 }, sevenDay: null }, slots: [], now: NOW }), [{ kind: 'fiveHour', until: NOW + 17 * 60_000, slots: 0 }]);
  // 초기화 시각이 지난 사용량 값 (reset) · 값 없음
  assert.deepEqual(accountLimits({ usage: { fiveHour: { pct: null, resetsAt: null, reset: true }, sevenDay: null }, slots: [], now: NOW }), []);
  assert.deepEqual(accountLimits({ usage: null, slots: [], now: NOW }), []);
  // 멈춘 세션 셋이어도 한 줄 · 풀리는 때는 오류에 적힌 시각이 먼저
  const three = accountLimits({
    usage: { fiveHour: { pct: 100, resetsAt: NOW + 20 * 60_000 }, sevenDay: { pct: 64, resetsAt: NOW + 100 * H } },
    slots: [cut('fiveHour', { resetsAt: NOW + 17 * 60_000 }), cut('fiveHour', { resetsAt: NOW + 17 * 60_000 }), cut('fiveHour'), { status: 'idle', stopped: null }],
    now: NOW,
  });
  assert.deepEqual(three, [{ kind: 'fiveHour', until: NOW + 17 * 60_000, slots: 3 }]);
  // 사용량 파일이 없어도 (요금제 · statusline 없음) 멈춘 세션의 오류로 안다
  assert.deepEqual(accountLimits({ slots: [cut('sevenDay', { resetsAt: NOW + 30 * H })], now: NOW }), [{ kind: 'sevenDay', until: NOW + 30 * H, slots: 1 }]);
  // 풀린 한도로 멈춰 있는 세션은 걸려 있는 한도가 아니다 (그 세션의 「멈춤」만 남는다)
  assert.deepEqual(accountLimits({ slots: [cut('fiveHour', { resetsAt: NOW - 1 })], now: NOW }), []);
  // Fable 한도: 그 한도로 멈춰 있는 세션이 있을 때만 (다른 모델로 넘어가 돌고 있으면 볼 일이 아니다) · 풀리는 때 = 복귀 예정
  assert.deepEqual(accountLimits({ mode: { limited: true, fableBlockedUntil: NOW + 50 * H }, slots: [{ status: 'busy', stopped: null }], now: NOW }), []);
  assert.deepEqual(accountLimits({ mode: { fableBlockedUntil: NOW + 50 * H }, slots: [cut('fable'), cut('fable')], now: NOW }), [{ kind: 'fable', until: NOW + 50 * H, slots: 2 }]);
  assert.deepEqual(accountLimits({ mode: { fableBlockedUntil: NOW - 1 }, slots: [cut('fable')], now: NOW }), []);
  // 여럿이 같이 걸리면 세션 · 주간 · 그 밖 · Fable 순
  const all = accountLimits({
    usage: { fiveHour: { pct: 100, resetsAt: NOW + H }, sevenDay: { pct: 100, resetsAt: NOW + 30 * H } },
    mode: { fableBlockedUntil: NOW + 50 * H },
    slots: [cut('fable'), cut('other', { resetsAt: NOW + 2 * H })],
    now: NOW,
  });
  assert.deepEqual(all.map((l) => l.kind), ['fiveHour', 'sevenDay', 'other', 'fable']);
});

test('작업 명령: 한도가 걸려 있는 동안 멈춘 세션에는 못 보낸다 · 풀린 뒤에는 재개할 수 있다', () => {
  const v = (stopped, status = 'glimit') => ({ running: true, wrapper: true, status, busy: false, shell: null, ask: null, stopped });
  assert.deepEqual(cmdsFor(v({ kind: 'fiveHour', t: NOW - 60_000, resetsAt: NOW + H }), NOW), [], '걸려 있는 동안');
  assert.deepEqual(cmdsFor(v({ kind: 'fiveHour', t: NOW - 6 * H, resetsAt: NOW - H }), NOW), ['resume'], '풀린 뒤');
  assert.deepEqual(cmdsFor(v({ kind: 'fable', t: NOW - 60_000 }, 'limit'), NOW, { fableUntil: NOW + H }), []);
  assert.deepEqual(cmdsFor(v({ kind: 'fable', t: NOW - 60_000 }, 'limit'), NOW + H, { fableUntil: NOW + H }), ['resume']);
  assert.deepEqual(cmdsFor(v(null, 'glimit'), NOW), [], '어느 한도인지 모르면(옛 상태) 전처럼 막는다');
  assert.deepEqual(cmdsFor(v(null, 'idle'), NOW), ['resume']);
  assert.deepEqual(cmdsFor({ ...v(null, 'check') }, NOW), []);
});

test('초기화권: 초기화 시각은 그대로인 채 풀린다 — 한도 오류 뒤 5분 넘어 어느 세션이든 응답을 받았으면 풀린 것 (FINDINGS 10.66)', () => {
  const t0 = NOW - 2 * H;
  const week = { kind: 'sevenDay', t: t0, resetsAt: NOW + 70 * H };
  assert.equal(limitOver(week, NOW, {}), false, '초기화 시각 전');
  assert.equal(limitOver(week, NOW, { okAt: t0 + 60_000 }), false, '한도 직후의 응답은 그 전에 보낸 요청이 늦게 끝난 것일 수 있다');
  assert.equal(limitOver(week, NOW, { okAt: t0 + OK_AFTER_MS + 1 }), true);
  assert.equal(limitOver({ kind: 'fiveHour', t: t0, resetsAt: NOW + H }, NOW, { okAt: NOW - 1000 }), true);
  // Fable 한도는 Fable 로 받은 응답만 (다른 모델은 Fable 한도 중에도 돈다)
  const fable = { kind: 'fable', t: t0 };
  assert.equal(limitOver(fable, NOW, { fableUntil: NOW + 50 * H, okAt: NOW - 1000 }), false);
  assert.equal(limitOver(fable, NOW, { fableUntil: NOW + 50 * H, fableOkAt: NOW - 1000 }), true);
  // 어느 한도인지 모르면 (모델마다의 한도일 수 있다) 다른 응답으로 풀렸다고 보지 않는다
  assert.equal(limitOver({ kind: 'other', t: t0, resetsAt: NOW + H }, NOW, { okAt: NOW - 1000 }), false);
  // 상태 파일 → acct
  assert.deepEqual(acctOf({ fableBlockedUntil: 5, lastOkAt: 6, lastFableOkAt: 7 }), { fableUntil: 5, okAt: 6, fableOkAt: 7 });
  assert.deepEqual(acctOf({}), { fableUntil: null, okAt: null, fableOkAt: null });
  // 화면: 걸려 있는 한도에서 빠지고 · 멈춘 세션은 재개할 수 있다
  const slots = [cut('sevenDay', { t: t0, resetsAt: NOW + 70 * H }), { status: 'busy', stopped: null }];
  assert.deepEqual(accountLimits({ slots, now: NOW }).map((l) => l.kind), ['sevenDay']);
  assert.deepEqual(accountLimits({ slots, mode: { okAt: NOW - 1000 }, now: NOW }), []);
  const v = { running: true, wrapper: true, status: 'glimit', busy: false, shell: null, ask: null, stopped: slots[0].stopped };
  assert.deepEqual(cmdsFor(v, NOW, acctOf({})), []);
  assert.deepEqual(cmdsFor(v, NOW, acctOf({ lastOkAt: NOW - 1000 })), ['resume']);
});
