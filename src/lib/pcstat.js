'use strict';
/* 이 PC 의 CPU · 메모리 · 디스크 (SPEC 14.2 계기판 · 14.15 자원 화면): node 값만 읽는다 (프로세스를 띄우지 않는다)
 * CPU = 지난 표본부터 지금까지 코어들이 일한 비율 (os.cpus 의 누적 시간 차) · 메모리 = 쓰는 양 / 전체
 * 표본은 timer 로 (기본 2초 · unref — 데몬 종료를 막지 않는다) · 첫 표본 전에는 cpu 가 null
 * 지난 1시간 = 30초 칸 120개 (칸마다 평균) · 메모리가 90% 이상인 채로 이어진 시작 시각 (→ 화면의 이상 줄)
 * 디스크 = 정해 준 드라이브의 전체 · 남은 양 (1분마다 · 기다리지 않는다) */
const os = require('node:os');
const fs = require('node:fs');

const HOT = 90; // 메모리가 이 이상이면 「높다」 (화면의 PC_LV 와 같다)
const BUCKET_MS = 30_000;
const BUCKETS = 120;
const DISK_MS = 60_000;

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

const statfs = (root) => fs.promises.statfs(root);

class PcStat {
  /** @param o.disks 볼 드라이브 뿌리들 (['C:\\'] · 없으면 디스크는 안 본다) · o.statfs 는 시험용 */
  constructor({ src = os, now = () => Date.now(), disks = [], statfs: stat = statfs } = {}) {
    this.src = src;
    this.now = now;
    this.prev = null;
    this.cpu = null;
    this.at = 0;
    this.timer = null;
    this.hist = []; // [{ t, cpu, mem }] 끝난 칸들 (오래된 것부터)
    this.acc = null; // 지금 채우는 칸 { t, cpu, n, mem, m }
    this.memHotAt = 0;
    this.diskRoots = [...new Set(disks.map((d) => String(d).slice(0, 2).toUpperCase()).filter((d) => /^[A-Z]:$/.test(d)))];
    this.statfs = stat;
    this.disks = [];
    this.diskAt = 0;
  }

  memPct() {
    const total = this.src.totalmem();
    if (!(total > 0)) return null;
    return Math.max(0, Math.min(100, Math.round(((total - this.src.freemem()) / total) * 100)));
  }

  sample() {
    const t = this.now();
    let cur;
    try {
      cur = cpuTimes(this.src.cpus());
    } catch {
      return; // 못 읽으면 지난 값 그대로
    }
    const pct = cpuPct(this.prev, cur);
    if (pct !== null) this.cpu = pct;
    this.prev = cur;
    this.at = t;
    let mem = null;
    try {
      mem = this.memPct();
    } catch {
      mem = null;
    }
    if (mem !== null && mem >= HOT) this.memHotAt = this.memHotAt || t;
    else this.memHotAt = 0;
    this.keep(t, pct, mem);
    if (this.diskRoots.length && t - this.diskAt >= DISK_MS) this.readDisks(t);
  }

  /** 30초 칸에 더한다 · 칸이 바뀌면 지난 칸의 평균을 남긴다 */
  keep(t, cpu, mem) {
    const slot = Math.floor(t / BUCKET_MS) * BUCKET_MS;
    if (this.acc && this.acc.t !== slot) {
      const a = this.acc;
      this.hist.push({ t: a.t, cpu: a.n ? Math.round(a.cpu / a.n) : null, mem: a.m ? Math.round(a.mem / a.m) : null });
      if (this.hist.length > BUCKETS) this.hist.splice(0, this.hist.length - BUCKETS);
      this.acc = null;
    }
    if (!this.acc) this.acc = { t: slot, cpu: 0, n: 0, mem: 0, m: 0 };
    if (cpu !== null) {
      this.acc.cpu += cpu;
      this.acc.n += 1;
    }
    if (mem !== null) {
      this.acc.mem += mem;
      this.acc.m += 1;
    }
  }

  readDisks(t) {
    this.diskAt = t;
    Promise.all(
      this.diskRoots.map((d) =>
        this.statfs(`${d}\\`).then(
          (s) => ({ name: d, total: Number(s.blocks) * Number(s.bsize), free: Number(s.bavail) * Number(s.bsize) }),
          () => null,
        ),
      ),
    ).then((list) => {
      this.disks = list.filter((d) => d && d.total > 0);
    });
  }

  start(ms = 2000) {
    if (this.timer) return;
    this.sample();
    this.timer = setInterval(() => this.sample(), ms);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** 화면에 줄 값: { cpu: 0~100 | null, mem: 0~100, memUsed, memTotal (바이트), cores, memHotAt (0 = 아님), disks: [{ name, total, free }], at } — 못 읽으면 null */
  view() {
    try {
      const total = this.src.totalmem();
      const used = total - this.src.freemem();
      if (!(total > 0)) return null;
      return { cpu: this.cpu, mem: this.memPct(), memUsed: used, memTotal: total, cores: this.src.cpus().length, memHotAt: this.memHotAt, disks: this.disks, at: this.at };
    } catch {
      return null;
    }
  }

  /** 지난 1시간: { step(초), end(마지막 칸의 시각), cpu: [...], mem: [...] } — 오래된 것부터 · 빈 칸은 null · 지금 채우는 칸까지 */
  history() {
    const a = this.acc;
    const rows = a && (a.n || a.m) ? this.hist.concat([{ t: a.t, cpu: a.n ? Math.round(a.cpu / a.n) : null, mem: a.m ? Math.round(a.mem / a.m) : null }]) : this.hist;
    const end = rows.length ? rows[rows.length - 1].t : 0;
    const cpu = [];
    const mem = [];
    // 데몬이 쉬었던 칸(절전)은 비워 둔다 — 시각으로 자리를 잡는다
    for (let i = BUCKETS - 1; i >= 0; i--) {
      const r = rows.find((x) => x.t === end - i * BUCKET_MS);
      cpu.push(r ? r.cpu : null);
      mem.push(r ? r.mem : null);
    }
    return { step: BUCKET_MS / 1000, end, cpu, mem };
  }
}

module.exports = { PcStat, cpuTimes, cpuPct, HOT, BUCKET_MS, BUCKETS };
