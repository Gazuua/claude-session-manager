'use strict';
/* 이 PC 의 CPU · 메모리 (lib/pcstat.js · SPEC 14.2 계기판): 값만 넣고 값만 본다 (가짜 os) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { PcStat, cpuTimes, cpuPct } = require('../src/lib/pcstat.js');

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
  assert.deepEqual(pc.view(), { cpu: null, mem: 63, memUsed: 10, memTotal: 16, at: 0 });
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
