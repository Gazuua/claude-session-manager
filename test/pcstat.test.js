'use strict';
/* 이 PC 의 CPU · 메모리 · 디스크 (lib/pcstat.js · SPEC 14.2 계기판 · 14.15 자원 화면): 값만 넣고 값만 본다 (가짜 os) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { PcStat, cpuTimes, cpuPct, BUCKETS } = require('../src/lib/pcstat.js');

const core = (busy, idle) => ({ times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } });

test('CPU: 두 표본 사이에 일한 비율 · 잴 수 없으면 null', () => {
  const a = cpuTimes([core(100, 900), core(100, 900)]);
  const b = cpuTimes([core(400, 1600), core(200, 1800)]);
  assert.deepEqual(a, { idle: 1800, total: 2000 });
  assert.equal(cpuPct(a, b), 20, '늘어난 2000 가운데 400 을 일했다');
  assert.equal(cpuPct(null, b), null);
  assert.equal(cpuPct(a, a), null, '시간이 안 흘렀다');
  assert.equal(cpuPct(b, a), null, '거꾸로 간 값 (절전 뒤 등)');
});

test('표본: 첫 표본 전에는 cpu 가 null · 그 뒤로는 지난 표본부터의 값 · 메모리는 읽을 때 값', () => {
  let cpus = [core(100, 900)];
  let free = 6;
  let now = 1000;
  const pc = new PcStat({ src: { cpus: () => cpus, totalmem: () => 16, freemem: () => free }, now: () => now });
  assert.deepEqual(pc.view(), { cpu: null, mem: 63, memUsed: 10, memTotal: 16, cores: 1, memHotAt: 0, disks: [], at: 0 });
  pc.sample();
  assert.equal(pc.view().cpu, null, '표본 하나로는 못 잰다');
  cpus = [core(600, 1400)];
  now = 6000;
  pc.sample();
  assert.equal(pc.view().cpu, 50);
  assert.equal(pc.view().at, 6000);
  free = 4;
  assert.equal(pc.view().mem, 75);
});

test('못 읽으면: 표본은 지난 값 그대로 · 메모리를 못 읽으면 null (계기판에서 빠진다)', () => {
  let fail = false;
  let cpus = [core(0, 100)];
  const src = {
    cpus: () => {
      if (fail) throw new Error('x');
      return cpus;
    },
    totalmem: () => (fail ? 0 : 8),
    freemem: () => 2,
  };
  const pc = new PcStat({ src });
  pc.sample();
  cpus = [core(30, 170)];
  pc.sample();
  assert.equal(pc.view().cpu, 30);
  fail = true;
  pc.sample();
  assert.equal(pc.cpu, 30);
  assert.equal(pc.view(), null);
});

test('timer: start 는 한 번만 · 데몬 종료를 막지 않는다 (unref) · stop 으로 끈다', () => {
  const pc = new PcStat();
  pc.start(60_000);
  const t = pc.timer;
  pc.start(60_000);
  assert.equal(pc.timer, t);
  assert.equal(t.hasRef(), false);
  pc.stop();
  assert.equal(pc.timer, null);
  const v = pc.view();
  assert.ok(v && v.mem >= 0 && v.mem <= 100 && v.memTotal > 0);
});

test('지난 1시간 (SPEC 14.15): 30초 칸마다 평균 · 120칸 · 쉬었던 칸은 비운다 · 지금 채우는 칸까지', () => {
  let busy = 0;
  let idle = 0;
  let now = 30_000 * 1000;
  let free = 50;
  const pc = new PcStat({ src: { cpus: () => [core(busy, idle)], totalmem: () => 100, freemem: () => free }, now: () => now });
  const step = (ms, pct, memFree) => {
    now += ms;
    busy += pct;
    idle += 100 - pct;
    free = memFree;
    pc.sample();
  };
  pc.sample(); // 첫 표본 — CPU 는 아직
  step(10_000, 20, 60);
  step(10_000, 40, 60);
  let h = pc.history();
  assert.equal(h.step, 30);
  assert.equal(h.cpu.length, BUCKETS);
  assert.equal(h.cpu.at(-1), 30, '지금 채우는 칸: (20 + 40) / 2');
  assert.equal(h.mem.at(-1), 43, '(50 + 40 + 40) / 3');
  assert.equal(h.cpu.at(-2), null, '그 앞은 아직 없다');
  step(10_000, 90, 10); // 다음 칸으로 넘어간다
  h = pc.history();
  assert.deepEqual([h.cpu.at(-2), h.cpu.at(-1)], [30, 90]);
  assert.equal(h.end, now);
  step(90_000, 10, 10); // 3칸 건너뜀 (절전)
  h = pc.history();
  assert.deepEqual(h.cpu.slice(-4), [90, null, null, 10], '쉬었던 칸은 비운다 (선이 끊긴다)');
  for (let i = 0; i < 200; i++) step(30_000, 50, 50);
  assert.equal(pc.hist.length, BUCKETS, '120칸까지만 둔다');
  assert.equal(pc.history().cpu.every((v) => v === 50), true);
});

test('메모리가 높은 채로 이어진 시각 (SPEC 14.15 · 화면의 이상 줄): 90% 이상이 처음 된 때 · 내려가면 0', () => {
  let free = 20;
  let now = 1000;
  const pc = new PcStat({ src: { cpus: () => [core(0, 100)], totalmem: () => 100, freemem: () => free }, now: () => now });
  pc.sample();
  assert.equal(pc.view().memHotAt, 0);
  free = 10;
  now = 5000;
  pc.sample();
  assert.equal(pc.view().memHotAt, 5000, '90% 가 된 때');
  free = 4;
  now = 9000;
  pc.sample();
  assert.equal(pc.view().memHotAt, 5000, '이어지는 동안은 처음 시각 그대로');
  free = 30;
  now = 11_000;
  pc.sample();
  assert.equal(pc.view().memHotAt, 0);
});

test('디스크 (SPEC 14.15): 정해 준 드라이브만 · 1분마다 · 못 읽은 것은 뺀다 · 드라이브 글자가 아니면 안 본다', async () => {
  let now = 100_000;
  const asked = [];
  const statfs = async (root) => {
    asked.push(root);
    if (root.startsWith('D:')) throw new Error('ENOENT');
    return { blocks: 1000, bsize: 4096, bavail: 250 };
  };
  const pc = new PcStat({ src: { cpus: () => [core(0, 100)], totalmem: () => 100, freemem: () => 50 }, now: () => now, disks: ['c:', 'C:\\Users\\me\\.workspace', 'D:', '\\\\server\\share', ''], statfs });
  assert.deepEqual(pc.diskRoots, ['C:', 'D:'], '같은 드라이브는 한 번 · 네트워크 경로는 안 본다 (멈출 수 있다)');
  pc.sample();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(asked, ['C:\\', 'D:\\']);
  assert.deepEqual(pc.view().disks, [{ name: 'C:', total: 4096000, free: 1024000 }]);
  now += 30_000;
  pc.sample();
  assert.equal(asked.length, 2, '1분 안에는 다시 읽지 않는다');
  now += 30_000;
  pc.sample();
  assert.equal(asked.length, 4);
  const none = new PcStat({ src: { cpus: () => [core(0, 100)], totalmem: () => 100, freemem: () => 50 }, statfs });
  none.sample();
  assert.equal(asked.length, 4, '드라이브를 안 주면 읽지 않는다');
});
