'use strict';
/* 사용량 (5시간 · 주간 한도 · SPEC 14.9 · FINDINGS 10.39): statusline 이 남긴 파일 읽기 · 화면 값 · 넘으면 한 주기에 한 번 로그 · 알림 묶음 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseUsage, readUsage } = require('../src/claude/usage.js');
const { groupOf } = require('../src/engine/notify.js');
const { mergeUsage } = require('../src/engine/usage.js');
const { makeMonitor } = require('./kit.js');
const { tmp } = require('./helpers.js');

const T0 = Date.parse('2026-11-28T00:00:00Z');
const HOUR = 3_600_000;
const body = (rl, at = T0 / 1000) => JSON.stringify({ rate_limits: rl, at });

test('parseUsage: 사용률 · 초기화 시각(초 → ms)만 · 없는 한도는 null · 처음 보는 이름도 남긴다 · 형식이 다르면 null', () => {
  const u = parseUsage(body({ five_hour: { used_percentage: 42.5, resets_at: 1796000000 }, seven_day: { used_percentage: 64, resets_at: 1795838400 }, seven_day_opus: { used_percentage: 3 } }));
  assert.deepEqual(u, { fiveHour: { pct: 42.5, resetsAt: 1796000000000 }, sevenDay: { pct: 64, resetsAt: 1795838400000 }, at: T0, src: null, keys: ['five_hour', 'seven_day', 'seven_day_opus'] });
  // 그 세션의 기록 시각 (새 statusline 스크립트 · FINDINGS 10.66)
  assert.equal(parseUsage(JSON.stringify({ rate_limits: { seven_day: { used_percentage: 1, resets_at: 1 } }, at: 2, transcript_at: 1.5 })).src, 1500);
  assert.equal(parseUsage(JSON.stringify({ rate_limits: { seven_day: { used_percentage: 1, resets_at: 1 } }, at: 2, transcript_at: 'x' })).src, null);
  // 2.1.332 · 이 PC 11-28 실제 모양: 주간만
  assert.deepEqual(parseUsage(body({ seven_day: { used_percentage: 64, resets_at: 1795838400 } })).fiveHour, null);
  assert.equal(parseUsage(body({ five_hour: { used_percentage: 'x' } })).fiveHour, null);
  assert.equal(parseUsage('nope'), null);
  assert.equal(parseUsage(JSON.stringify({ at: 1 })), null);
  assert.equal(parseUsage(JSON.stringify({ rate_limits: {} })), null, 'at 없음');
});

test('readUsage: 바뀌었을 때만 읽는다 · 없어지면 비운다 · 처음부터 없으면 그대로', (t) => {
  const dir = tmp(t, 'csm-usage-');
  const f = path.join(dir, 'csm-rate-limits.json');
  assert.equal(readUsage(f, null), null);
  fs.writeFileSync(f, body({ seven_day: { used_percentage: 10, resets_at: 1795838400 } }));
  const a = readUsage(f, null);
  assert.equal(a.usage.sevenDay.pct, 10);
  assert.equal(readUsage(f, a.mtime), null, '그대로');
  fs.rmSync(f);
  assert.deepEqual(readUsage(f, a.mtime), { mtime: null, usage: null });
});

test('감시: 화면 값 · 넘으면(5시간 90% · 주간 80%) 로그 한 번 · 같은 주기는 다시 안 함 · 주기가 끝나면 초기화됨 · 알림 묶음 「사용량」', async (t) => {
  const { mon, home, events, setNow } = makeMonitor(t, { now: T0 });
  const f = path.join(home, 'csm-rate-limits.json');
  const write = (rl) => {
    fs.writeFileSync(f, body(rl));
    const now = new Date(Date.now() + Math.random() * 1000 + 1000);
    fs.utimesSync(f, now, now); // 같은 밀리초에 두 번 써도 바뀐 것으로
  };
  await mon.tick();
  assert.equal(mon.snap.usage, null, '파일이 없으면 화면에 없다');
  const r5 = (T0 + 2 * HOUR) / 1000;
  const r7 = (T0 + 30 * HOUR) / 1000;
  write({ five_hour: { used_percentage: 42, resets_at: r5 }, seven_day: { used_percentage: 79, resets_at: r7 } });
  await mon.tick();
  assert.deepEqual(mon.snap.usage, { fiveHour: { pct: 42, resetsAt: r5 * 1000 }, sevenDay: { pct: 79, resetsAt: r7 * 1000 }, at: T0 });
  const usageEvents = () => events.read({ limit: 50 }).filter((e) => e.action.startsWith('사용량'));
  assert.deepEqual(usageEvents(), []);
  write({ five_hour: { used_percentage: 91, resets_at: r5 }, seven_day: { used_percentage: 80, resets_at: r7 } });
  await mon.tick();
  const ev = usageEvents().map((e) => [e.action, e.level, e.text]);
  assert.deepEqual(ev, [
    ['사용량 · 주간 한도', 'warn', '80% · 초기화 2026-11-29 (일) 15:00'],
    ['사용량 · 세션 한도', 'warn', '91% · 초기화 2026-11-28 (토) 11:00'],
  ]);
  assert.equal(groupOf(events.read({ limit: 1 })[0]), 'usage');
  write({ five_hour: { used_percentage: 95, resets_at: r5 }, seven_day: { used_percentage: 85, resets_at: r7 } });
  await mon.tick();
  assert.equal(usageEvents().length, 2, '같은 주기는 한 번');
  // 세션 한도 주기가 끝남 → 초기화됨 · 새 주기에서 다시 넘으면 또 알린다
  setNow(T0 + 3 * HOUR);
  await mon.tick();
  assert.deepEqual(mon.snap.usage.fiveHour, { pct: null, resetsAt: null, reset: true });
  write({ five_hour: { used_percentage: 92, resets_at: (T0 + 7 * HOUR) / 1000 }, seven_day: { used_percentage: 85, resets_at: r7 } });
  await mon.tick();
  assert.equal(usageEvents().length, 3);
  assert.equal(mon.state.usageWarned.fiveHour, String(T0 + 7 * HOUR));
});

test('옛 값 거르기: 같은 주기에서는 큰 쪽 · 초기화 시각이 뒤면 새 주기 · 앞이면 지난 주기 · 주기가 끝난 값은 버린다 (FINDINGS 10.51)', () => {
  const W = T0 + 100 * HOUR;
  const u = (pct, resetsAt, at, five = null) => ({ fiveHour: five, sevenDay: pct == null ? null : { pct, resetsAt }, at, keys: ['seven_day'] });
  const cur = u(13, W, T0);
  assert.equal(mergeUsage(null, cur, T0), cur, '처음 본 값은 그대로');
  // 쉬던 세션이 옛 값(0%)을 지금 시각으로 썼다 → 값도 · 값의 시각도 그대로
  assert.deepEqual(mergeUsage(cur, u(0, W, T0 + 5000), T0 + 5000), u(13, W, T0));
  assert.deepEqual(mergeUsage(cur, u(13, W + 30_000, T0 + 5000), T0 + 5000), u(13, W + 30_000, T0 + 5000), '같은 값 = 새로 확인됨 (초기화 시각 1분 안은 같은 주기)');
  assert.deepEqual(mergeUsage(cur, u(14.5, W, T0 + 5000), T0 + 5000), u(14.5, W, T0 + 5000));
  // 지난 주기의 값 (초기화 시각이 더 앞) → 버린다 · 새 주기의 값 (더 뒤) → 낮아도 받는다
  assert.deepEqual(mergeUsage(cur, u(100, W - 168 * HOUR, T0 + 5000), T0 + 5000), u(13, W, T0));
  assert.deepEqual(mergeUsage(cur, u(0, W + 168 * HOUR, T0 + 5000), T0 + 5000), u(0, W + 168 * HOUR, T0 + 5000));
  // 믿던 값의 주기가 끝났다 → 온 값 그대로 (낮아도)
  assert.deepEqual(mergeUsage(cur, u(0, W, W + 1000), W + 1000).sevenDay, { pct: 0, resetsAt: W });
  // 온 값에 그 칸이 없다 → 믿던 값을 그 주기가 끝날 때까지 · 끝났으면 비운다
  const five = { pct: 40, resetsAt: T0 + 2 * HOUR };
  const both = u(13, W, T0, five);
  assert.deepEqual(mergeUsage(both, u(13, W, T0 + 5000), T0 + 5000).fiveHour, five);
  assert.equal(mergeUsage(both, u(13, W, T0 + 3 * HOUR), T0 + 3 * HOUR).fiveHour, null);
  assert.deepEqual(mergeUsage(both, u(null, W, T0 + 5000, { pct: 10, resetsAt: T0 + 2 * HOUR }), T0 + 5000), u(13, W, T0, five), '둘 다 옛 값');
  // 초기화 시각이 없는 값은 견줄 수 없다 → 온 값 그대로
  assert.deepEqual(mergeUsage(u(50, null, T0), u(3, null, T0 + 5000), T0 + 5000).sevenDay, { pct: 3, resetsAt: null });
});

test('감시: 쉬던 세션이 옛 값을 덮어써도 화면 값은 그대로 · Fable 복귀를 지시하면 파일의 값부터 다시 (초기화권)', async (t) => {
  const { mon, home } = makeMonitor(t, { now: T0 });
  const f = path.join(home, 'csm-rate-limits.json');
  let n = 0;
  const write = (pct, at) => {
    fs.writeFileSync(f, body({ seven_day: { used_percentage: pct, resets_at: (T0 + 100 * HOUR) / 1000 } }, at / 1000));
    const m = new Date(Date.now() + (n += 2000));
    fs.utimesSync(f, m, m);
  };
  write(13, T0);
  await mon.tick();
  write(0, T0 + 60_000);
  await mon.tick();
  assert.deepEqual(mon.snap.usage.sevenDay, { pct: 13, resetsAt: T0 + 100 * HOUR });
  assert.equal(mon.snap.usage.at, T0, '값의 시각은 받아들인 값이 써진 때');
  write(14, T0 + 120_000);
  await mon.tick();
  assert.equal(mon.snap.usage.sevenDay.pct, 14);
  // 초기화권: 같은 주기 안에서 내려간다 → 사용자가 손으로 Fable 복귀 → 믿던 값을 버리고 파일의 값부터
  write(0, T0 + 180_000);
  await mon.tick();
  assert.equal(mon.snap.usage.sevenDay.pct, 14);
  assert.equal((await mon.mode.manual('fable', { force: true })).ok, true);
  await mon.tick();
  assert.equal(mon.snap.usage.sevenDay.pct, 0);
});

test('사용량 파일이 깨졌으면 경고 한 번 · 화면은 마지막 값', async (t) => {
  const { mon, home, events } = makeMonitor(t, { now: T0 });
  const f = path.join(home, 'csm-rate-limits.json');
  fs.writeFileSync(f, body({ seven_day: { used_percentage: 20, resets_at: (T0 + 9 * HOUR) / 1000 } }));
  await mon.tick();
  fs.writeFileSync(f, '{broken');
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(f, later, later);
  await mon.tick();
  assert.equal(mon.snap.usage.sevenDay.pct, 20);
  assert.equal(events.read({ limit: 20 }).filter((e) => e.action === '사용량 파일 형식').length, 1);
});

test('초기화권: 초기화 시각은 그대로인 채 사용률이 내려간다 — 값에 그 세션의 기록 시각이 있으면 더 늦게 받은 값을 믿는다 (FINDINGS 10.66)', () => {
  const W = T0 + 100 * HOUR;
  const u = (pct, src, at, five = null) => ({ fiveHour: five, sevenDay: { pct, resetsAt: W }, at, src, keys: ['seven_day'] });
  const full = u(100, T0 - 1000, T0);
  // 쉬던 세션이 옛 값을 지금 시각으로 썼다 (기록 시각이 더 앞) → 그대로 · 높아도
  assert.equal(mergeUsage(full, u(40, T0 - 3600e3, T0 + 5000), T0 + 5000), full);
  // 초기화권을 쓴 뒤 일한 세션의 값 → 같은 주기에서 내려가도 받는다
  const after = mergeUsage(full, u(2, T0 + 60e3, T0 + 61e3), T0 + 61e3);
  assert.deepEqual(after, u(2, T0 + 60e3, T0 + 61e3));
  // 그 뒤에 쉬던 세션이 초기화 전 값(100%)을 다시 써도 버린다
  assert.equal(mergeUsage(after, u(100, T0 - 1000, T0 + 70e3), T0 + 70e3), after);
  // 같은 세션이 다시 그렸다 (기록 시각 같음) → 받는다
  assert.equal(mergeUsage(after, u(3, T0 + 60e3, T0 + 80e3), T0 + 80e3).sevenDay.pct, 3);
  // 온 값에 없는 칸은 믿던 값을 그 주기가 끝날 때까지
  const five = { pct: 40, resetsAt: T0 + 2 * HOUR };
  assert.deepEqual(mergeUsage(u(2, T0, T0, five), u(3, T0 + 1000, T0 + 1000), T0 + 1000).fiveHour, five);
  assert.equal(mergeUsage(u(2, T0, T0, five), u(3, T0 + 3 * HOUR, T0 + 3 * HOUR), T0 + 3 * HOUR).fiveHour, null);
  // 믿던 값에 기록 시각이 없다 (옛 스크립트로 받은 값) → 기록 시각이 있는 값을 받는다
  assert.equal(mergeUsage({ ...full, src: undefined }, u(2, T0 + 60e3, T0 + 61e3), T0 + 61e3).sevenDay.pct, 2);
});

test('감시: 옛 statusline 스크립트(기록 시각 없음)라도 100% 를 받은 뒤 5분 넘어 어느 세션이든 응답을 받으면 파일의 값부터 다시 (초기화권)', async (t) => {
  const { mon, home, setNow } = makeMonitor(t, { now: T0 });
  const f = path.join(home, 'csm-rate-limits.json');
  let n = 0;
  const write = (pct, at) => {
    fs.writeFileSync(f, body({ seven_day: { used_percentage: pct, resets_at: (T0 + 100 * HOUR) / 1000 } }, at / 1000));
    const m = new Date(Date.now() + (n += 2000));
    fs.utimesSync(f, m, m);
  };
  write(100, T0);
  await mon.tick();
  write(3, T0 + 60_000); // 초기화권을 쓴 뒤의 값 — 옛 스크립트로는 쉬던 세션의 옛 값과 가를 수 없다
  setNow(T0 + 60_000);
  await mon.tick();
  assert.equal(mon.snap.usage.sevenDay.pct, 100);
  // 한도 직후의 응답은 아직 아니다 (그 전에 보낸 요청이 늦게 끝난 것일 수 있다)
  mon.state.lastOkAt = T0 + 2 * 60_000;
  setNow(T0 + 3 * 60_000);
  await mon.tick();
  assert.equal(mon.snap.usage.sevenDay.pct, 100);
  // 100% 를 받고 5분 넘어 응답을 받았다 = 그 값은 이제 아니다
  mon.state.lastOkAt = T0 + 6 * 60_000;
  setNow(T0 + 6 * 60_000);
  await mon.tick();
  assert.equal(mon.snap.usage.sevenDay.pct, 3);
});
