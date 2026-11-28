'use strict';
/* 이 PC 의 CPU · 메모리 (SPEC 14.15 · 계기판): node 의 os 값만 읽는다 (프로세스를 띄우지 않는다)
 * CPU = 지난 표본부터 지금까지 코어들이 일한 비율 (os.cpus 의 누적 시간 차) · 메모리 = 쓰는 양 / 전체
 * 표본은 timer 로 (기본 5초 · unref — 데몬 종료를 막지 않는다) · 첫 표본 전에는 cpu 가 null */
const os = require('node:os');

/** 코어들의 누적 시간 → { idle, total } */
function cpuTimes(cpus) {
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

/** 두 표본 사이에 일한 비율 (0 ~ 100 · 잴 수 없으면 null) */
function cpuPct(a, b) {
  if (!a || !b) return null;
  const total = b.total - a.total;
  if (!(total > 0)) return null;
  const busy = total - (b.idle - a.idle);
  return Math.max(0, Math.min(100, Math.round((busy / total) * 100)));
}

class PcStat {
  constructor({ src = os, now = () => Date.now() } = {}) {
    this.src = src;
    this.now = now;
    this.prev = null;
    this.cpu = null;
    this.at = 0;
    this.timer = null;
  }

  sample() {
    let cur;
    try {
      cur = cpuTimes(this.src.cpus());
    } catch {
      return; // 못 읽으면 지난 값 그대로
    }
    const pct = cpuPct(this.prev, cur);
    if (pct !== null) this.cpu = pct;
    this.prev = cur;
    this.at = this.now();
  }

  start(ms = 5000) {
    if (this.timer) return;
    this.sample();
    this.timer = setInterval(() => this.sample(), ms);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** 화면에 줄 값: { cpu: 0~100 | null, mem: 0~100, memUsed, memTotal (바이트), at } — 못 읽으면 null */
  view() {
    try {
      const total = this.src.totalmem();
      const used = total - this.src.freemem();
      if (!(total > 0)) return null;
      return { cpu: this.cpu, mem: Math.max(0, Math.min(100, Math.round((used / total) * 100))), memUsed: used, memTotal: total, at: this.at };
    } catch {
      return null;
    }
  }
}

module.exports = { PcStat, cpuTimes, cpuPct };
