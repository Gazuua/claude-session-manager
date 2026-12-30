'use strict';
/* 자원 (SPEC 14.15): 프로세스 표 셈(lib/proctree.js) · 도우미에 묻기(win/usage.js) · 볼 때만 읽기(engine/resources.js)
 * 실제 도우미는 띄우지 않는다 (test/helper.test.js 가 본다) — 가짜 표로 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { indexTable, treeOf, cpuShare, sumOf, byName, topOf } = require('../src/lib/proctree.js');
const { usageProbe } = require('../src/win/usage.js');
const { Resources } = require('../src/engine/resources.js');

const GB = 2 ** 30;
const row = (pid, ppid, name, mem, cpu, start) => ({ pid, ppid, name, mem, cpu, start });

test('세션의 프로세스: 뿌리와 그 아래 전부 · 부모보다 먼저 뜬 것은 자식이 아니다 (pid 가 다시 쓰인 남)', () => {
  const rows = [
    row(10, 1, 'claude', 100, 0, 1000),
    row(11, 10, 'node', 50, 0, 1100),
    row(12, 11, 'bash', 20, 0, 1200),
    row(13, 10, 'old', 999, 0, 500), // 부모(10)보다 먼저 떴다 → 옛 부모의 자식이었다
    row(20, 1, 'chrome', 300, 0, 900),
    row(21, 20, 'chrome', 200, 0, 950),
    row(30, 30, 'self', 1, 0, 10), // 자기가 부모 (pid 0 · System Idle 같은 것)
  ];
  const idx = indexTable(rows);
  assert.deepEqual(treeOf(idx, 10).map((r) => r.pid).sort(), [10, 11, 12]);
  assert.deepEqual(treeOf(idx, 20).map((r) => r.pid).sort(), [20, 21]);
  assert.deepEqual(treeOf(idx, 30).map((r) => r.pid), [30], '자기를 가리켜도 돌지 않는다');
  assert.deepEqual(treeOf(idx, 999), [], '표에 없는 뿌리');
  assert.equal(sumOf(treeOf(idx, 10), null).mem, 170);
});

test('CPU: 두 표 사이에 쓴 시간 / (흐른 시간 × 코어 수) — 같은 프로세스(pid · 뜬 시각)만', () => {
  const prev = { ticks: 0, rows: [row(1, 0, 'a', 0, 1000, 5), row(2, 0, 'b', 0, 0, 5), row(3, 0, 'reused', 0, 9000, 5)] };
  const cur = { ticks: 10_000, rows: [row(1, 0, 'a', 0, 5000, 5), row(2, 0, 'b', 0, 0, 5), row(3, 0, 'new', 0, 100, 77), row(4, 0, 'fresh', 0, 500, 9)] };
  const share = cpuShare(prev, cur, 4);
  assert.equal(share.get(1), 10, '4000 / (10000 × 4) = 10% — 코어 넷 가운데 0.4개');
  assert.equal(share.get(2), 0);
  assert.equal(share.has(3), false, 'pid 는 같아도 뜬 시각이 다르면 다른 프로세스');
  assert.equal(share.has(4), false, '지난 표에 없던 것은 다음부터');
  assert.equal(cpuShare(null, cur, 4), null, '표가 하나뿐');
  assert.equal(cpuShare(cur, cur, 4), null, '시간이 안 흘렀다');
  assert.deepEqual(sumOf(cur.rows, share), { cpu: 10, mem: 0, n: 4 });
  assert.equal(sumOf(cur.rows, null).cpu, null, '아직 못 쟀으면 null (0 이 아니다)');
});

test('이름으로 묶기 · 많이 쓰는 것만: 메모리 큰 것 + CPU 큰 것 (겹치면 한 번)', () => {
  const rows = [row(1, 0, 'chrome', 300, 0, 1), row(2, 0, 'chrome', 200, 0, 1), row(3, 0, 'node', 100, 0, 1), row(4, 0, 'idle', 5, 0, 1), row(5, 0, 'busy', 1, 0, 1)];
  const share = new Map([[1, 1], [2, 2], [3, 0.5], [5, 40]]);
  const g = byName(rows, share);
  assert.deepEqual(g.find((x) => x.name === 'chrome'), { name: 'chrome', cpu: 3, mem: 500, n: 2 });
  assert.deepEqual(topOf(g, 2).map((x) => x.name), ['chrome', 'node', 'busy'], '메모리 둘(chrome · node) + CPU 둘(busy · chrome) — 메모리 큰 순');
});

test('도우미에 묻기 (win/usage.js): 표의 줄 → 이름 붙은 값 · 못 읽으면 null', async () => {
  const asked = [];
  let answer = { ticks: 5000, rows: [[10, 1, 'claude', 100, 7, 3], [11, 10, 'x'.repeat(80), 50, 1, 4]] };
  const probe = usageProbe({ ask: async (op) => (asked.push(op), answer) });
  assert.deepEqual(await probe.table(), { ticks: 5000, rows: [row(10, 1, 'claude', 100, 7, 3), row(11, 10, 'x'.repeat(60), 50, 1, 4)] });
  answer = { gpu: 3.5, gpuMem: 1024, rx: 10, tx: null };
  assert.deepEqual(await probe.counters(), answer);
  assert.deepEqual(asked, ['usage', 'counters']);
  answer = null;
  assert.deepEqual([await probe.table(), await probe.counters()], [null, null]);
});

/** 가짜 묻기: 준 표를 차례로 돌려준다 */
function fakeProbe(tables, counters = { gpu: 12, gpuMem: 1.5 * GB, rx: 1000, tx: 200 }) {
  const asked = [];
  return { asked, table: async () => (asked.push('p'), tables.shift() || null), counters: async () => (asked.push('g'), counters) };
}
const PCV = { cpu: 20, mem: 50, memUsed: 8 * GB, memTotal: 16 * GB, cores: 4, memHotAt: 0, disks: [], at: 1 };
// pid 0 = System Idle Process (쉬는 시간 — CPU 시간이 가장 많다 · 프로세스 표에서는 뺀다)
const table = (ticks, cpuA) => ({ ticks, rows: [row(0, 0, 'System Idle Process', 8192, ticks * 3, 0), row(10, 1, 'claude', 1 * GB, cpuA, 5), row(11, 10, 'node', 0.5 * GB, 0, 6), row(50, 1, 'chrome', 2 * GB, 0, 2)] });

test('볼 때만 읽는다: 아무도 안 보면 읽지 않는다 · 자원 화면이면 표 + 카운터 · 화면만 열려 있으면 표만', async () => {
  let now = 100_000;
  const probe = fakeProbe([table(0, 0), table(20_000_000, 8_000_000), table(40_000_000, 8_000_000)]);
  const res = new Resources({ pc: { view: () => PCV, history: () => ({ step: 30, end: 0, cpu: [], mem: [] }) }, probe, roots: () => new Map([['a', 10], ['gone', 77]]), cores: 4, now: () => now });
  assert.equal(res.step(), null, '아무도 안 본다');
  assert.deepEqual(probe.asked, []);
  assert.equal(res.slotUsage(), null);

  res.touch(false); // 화면이 열려 있다 (/api/status)
  await res.step();
  assert.deepEqual(probe.asked, ['p'], '표만');
  assert.deepEqual(res.slotUsage(), { a: { cpu: null, mem: 1.5 * GB } }, '표 하나로는 CPU 를 못 잰다 · 표에 없는 세션은 뺀다');
  assert.equal(res.step(), null, '방금 읽었다');
  now += 1000;
  res.touch(false);
  await res.step(); // 처음 둘은 1초 사이로
  assert.deepEqual(res.slotUsage(), { a: { cpu: 10, mem: 1.5 * GB } }, '0.8초 / (2초 × 코어 4) = 10%');
  now += 2000;
  res.touch(false);
  assert.equal(res.step(), null, '화면만 열려 있을 때는 5초마다');

  now += 3000;
  res.touch(true); // 자원 화면 (/api/pc)
  await res.step();
  assert.deepEqual(probe.asked, ['p', 'p', 'p', 'g'], '자원 화면이면 카운터까지');
  const v = res.view();
  assert.deepEqual(v.pc.gpu, { pct: 12, mem: 1.5 * GB });
  assert.deepEqual(v.pc.net, { rx: 1000, tx: 200 });
  assert.deepEqual(v.slotUse, { a: { cpu: 0, mem: 1.5 * GB } });
  assert.deepEqual(v.rest, { cpu: 20, mem: 6.5 * GB }, '세션이 아닌 나머지 = PC 값 − 세션들');
  assert.deepEqual(v.procs.map((p) => [p.name, p.n]), [['chrome', 1], ['claude', 1], ['node', 1]], '쉬는 시간(pid 0)은 프로세스가 아니다');

  now += 31_000; // 그 뒤로 못 읽었다
  assert.equal(res.slotUsage(), null, '오래된 값은 내놓지 않는다');
  assert.equal(res.view().pc.gpu, null);
  assert.equal(res.view().procs, null);
  assert.equal(res.step(), null);
  assert.equal(probe.asked.length, 4, '아무도 안 보면 더 읽지 않는다');
});

test('자원 화면의 주기 (SPEC 14.15): 화면이 고른 대로 (1 · 2 · 5초 · 기본 1초) · 여럿이 보면 가장 빠른 쪽 · 빠른 쪽이 그만 보면 남은 쪽으로', async () => {
  let now = 500_000;
  const tables = Array.from({ length: 40 }, (_, i) => table(i * 10_000_000, i * 1000));
  const probe = fakeProbe(tables);
  const res = new Resources({ pc: { view: () => PCV, history: () => null }, probe, cores: 4, now: () => now });
  const count = () => probe.asked.filter((k) => k === 'p').length;
  /** ms 동안 250ms 마다 (보는 쪽이 touch 한 뒤) step — 읽은 횟수 */
  const run = async (ms, touch) => {
    const n0 = count();
    for (let i = 0; i < ms / 250; i++) {
      now += 250;
      touch();
      await res.step();
    }
    return count() - n0;
  };
  await run(2000, () => res.touch(true)); // 처음 둘 (CPU 가 나올 때까지)
  assert.equal(await run(4000, () => res.touch(true)), 4, '기본 1초');
  assert.equal(await run(4000, () => res.touch(true, 1000)), 4);
  assert.equal(res.every, 1000);
  // 다른 화면이 5초로 같이 본다 — 빠른 쪽 그대로
  assert.equal(
    await run(4000, () => {
      res.touch(true, 1000);
      res.touch(true, 5000);
    }),
    4,
  );
  // 빠른 쪽이 그만 봤다: 10초가 지나면 남은 쪽의 주기로
  await run(10_000, () => res.touch(true, 5000));
  assert.equal(res.every, 5000);
  assert.equal(await run(10_000, () => res.touch(true, 5000)), 2, '5초마다');
  assert.equal(await run(4000, () => res.touch(true, 2000)), 2, '더 빠른 것은 바로 따른다');
  res.touch(true, 50);
  assert.equal(res.every, 1000, '1초보다 빠르게는 읽지 않는다');
  res.touch(true, 'x');
  assert.equal(res.every, 1000);
});

test('묻는 것이 없어도(도우미 없음) PC 값은 준다 · timer 는 데몬 종료를 막지 않는다', () => {
  const res = new Resources({ pc: { view: () => PCV, history: () => null }, probe: null });
  res.start();
  assert.equal(res.timer, null, '읽을 것이 없으면 돌지 않는다');
  assert.deepEqual(res.view(), { pc: { ...PCV, gpu: null, net: null }, hist: null, slotUse: null, rest: null, procs: null, at: 0 });
  const live = new Resources({ pc: null, probe: fakeProbe([]) });
  live.start(60_000);
  assert.equal(live.timer.hasRef(), false);
  live.stop();
  assert.equal(live.timer, null);
});
