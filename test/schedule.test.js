'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { nextWeekly, blockedUntil, fmtStamp, tzParts } = require('../src/lib/schedule.js');

const FR = { weekday: 6, time: '13:00', tz: 'Asia/Seoul', bufferMinutes: 2 };
const KST = (s) => Date.parse(`${s}+09:00`);

test('실제 값: resetsAt 1794628800 = 2026-11-14 (토) 13:00 KST (FINDINGS 4)', () => {
  assert.equal(fmtStamp(1794628800 * 1000, 'Asia/Seoul'), '2026-11-14 (토) 13:00');
});

test('다음 토요일 13:00: 감지 시각 기준', () => {
  // 2026-11-11 (수) 11:14 감지 → 11-14 (토) 13:00
  assert.equal(nextWeekly(KST('2026-11-11T11:14:00'), FR), KST('2026-11-14T13:00:00'));
  // 토요일 12:59 → 그날 13:00
  assert.equal(nextWeekly(KST('2026-11-14T12:59:00'), FR), KST('2026-11-14T13:00:00'));
  // 토요일 13:00 정각 · 13:01 → 다음 주
  assert.equal(nextWeekly(KST('2026-11-14T13:00:00'), FR), KST('2026-11-21T13:00:00'));
  assert.equal(nextWeekly(KST('2026-11-14T13:01:00'), FR), KST('2026-11-21T13:00:00'));
  // 일요일 → 그 주 토요일
  assert.equal(nextWeekly(KST('2026-11-15T00:30:00'), FR), KST('2026-11-21T13:00:00'));
  // 해 넘김
  assert.equal(nextWeekly(KST('2026-12-31T20:00:00'), FR), KST('2027-01-02T13:00:00'));
});

test('복귀 예정: resetsAt 이 있으면 그것 · 없으면 다음 토요일 13:00', () => {
  assert.equal(blockedUntil({ t: KST('2026-11-11T11:14:00'), resetsAt: 1794628800000 }, FR), 1794628800000);
  assert.equal(blockedUntil({ t: KST('2026-11-11T11:14:00'), resetsAt: null }, FR), KST('2026-11-14T13:00:00'));
});

test('서머타임이 있는 시간대도 벽시계 기준으로 맞는다', () => {
  // 2026-03-08 미국 서머타임 시작 (뉴욕 일요일 02:00 → 03:00): 일요일 13:00 은 EDT
  const ny = { weekday: 0, time: '13:00', tz: 'America/New_York', bufferMinutes: 0 };
  const t = nextWeekly(Date.parse('2026-03-07T12:00:00-05:00'), ny);
  assert.equal(t, Date.parse('2026-03-08T13:00:00-04:00'));
  const p = tzParts(t, 'America/New_York');
  assert.deepEqual([p.h, p.mi, p.wd], [13, 0, 0]);
});

test('날짜 글자: YYYY-MM-DD (요일) HH:MM · 해를 빼지 않는다', () => {
  assert.equal(fmtStamp(KST('2026-01-04T09:05:00'), 'Asia/Seoul'), '2026-01-04 (일) 09:05');
});
