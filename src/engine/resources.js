'use strict';
/* 자원 (SPEC 14.15 · 자원 화면 · 세션 상세의 자원 줄): 누가 볼 때만 프로세스 표를 읽고, 세션 · 이름마다 묶어 준다
 * - 자원 화면을 보는 동안 (/api/pc 를 10초 안에 읽음): 화면이 정한 주기로 (1 · 2 · 5초 · 기본 1초 — 여럿이 보면 가장 빠른 쪽) 프로세스 표 + GPU · 네트워크
 * - 화면만 열려 있을 때 (/api/status 를 20초 안에 읽음): 5초마다 프로세스 표 (세션 상세의 자원 줄)
 * - 아무도 안 보면 읽지 않는다 · 5분 넘게 안 보면 띄워 둔 PowerShell 도 내려 둔다
 * - 세션의 자원 = 그 세션의 claude 와 그 아래 프로세스 전부 (MCP 서버 · 셸 · 빌드) · CPU 는 PC 전체 대비
 * - 값만 준다: 프로세스 이름 · 숫자 (명령줄 없음) · 끄는 길은 없다 */
const os = require('node:os');
const { indexTable, treeOf, cpuShare, sumOf, byName, topOf } = require('../lib/proctree.js');

const FULL_MS = 10_000; // 자원 화면을 보고 있다고 치는 시간
const ANY_MS = 20_000; // 화면이 열려 있다고 치는 시간
const FAST = 1000; // 자원 화면의 기본 주기 (화면이 1 · 2 · 5초 가운데 고른다 · SPEC 14.15)
const SLOW = 5000;
const SLACK = 100; // timer 가 조금 이르게 와도 건너뛰지 않게
const STALE = 30_000; // 이보다 오래된 표는 내놓지 않는다 (지난 값을 지금 값처럼 보이지 않게)
const IDLE_STOP = 300_000;
const TOP = 12;

class Resources {
  /** @param o.pc     PcStat (CPU · 메모리 · 디스크 · 지난 1시간)
   *  @param o.probe  UsageProbe (프로세스 표 · 카운터를 읽어 준다 · 없으면 PC 값만)
   *  @param o.roots  () => Map(슬롯 id → 그 세션 claude 의 pid) */
  constructor({ pc, probe = null, roots = () => new Map(), cores = os.cpus().length, now = () => Date.now() } = {}) {
    this.pc = pc;
    this.probe = probe;
    this.roots = roots;
    this.cores = cores;
    this.now = now;
    this.seen = 0;
    this.seenFull = 0;
    this.every = FAST; // 자원 화면이 바라는 주기
    this.everyAt = 0;
    this.lastP = 0;
    this.busy = false;
    this.prev = null; // 지난 표 (CPU 는 두 표의 차)
    this.table = null; // { at, idx, share, rows }
    this.counters = null; // { at, gpu, gpuMem, rx, tx }
    this.timer = null;
  }

  start(ms = 250) {
    if (this.timer || !this.probe) return;
    this.timer = setInterval(() => this.step(), ms);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.probe) this.probe.stop();
  }

  /** 누가 읽었다 (full = 자원 화면 · every = 그 화면이 바라는 주기 ms)
   *  여럿이 보면 가장 빠른 쪽에 맞춘다 — 빠른 쪽이 그만 보면(10초) 남은 쪽의 주기로 */
  touch(full, every = FAST) {
    const t = this.now();
    this.seen = t;
    if (!full) return;
    this.seenFull = t;
    const ms = Math.max(FAST, Math.min(SLOW, Number(every) || FAST));
    if (ms <= this.every || t - this.everyAt >= FULL_MS) {
      this.every = ms;
      this.everyAt = t;
    }
  }

  /** 읽을 때가 됐으면 읽는다 (한 번에 하나) */
  step() {
    const t = this.now();
    const full = t - this.seenFull < FULL_MS;
    if (!full && !(t - this.seen < ANY_MS)) {
      if (this.probe.running && t - Math.max(this.seen, this.seenFull) > IDLE_STOP) this.probe.stop();
      return null;
    }
    // 처음 둘은 1초 사이로 (CPU 는 두 표가 있어야 나온다)
    const every = !(this.table && this.table.share) ? 1000 : full ? this.every : SLOW;
    if (this.busy || t - this.lastP < every - SLACK) return null;
    this.lastP = t;
    this.busy = true;
    return this.read(full).finally(() => {
      this.busy = false;
    });
  }

  async read(full) {
    const cur = await this.probe.ask('p');
    const t = this.now();
    if (cur && cur.rows.length) {
      const prev = this.prev && t - this.prev.at < STALE ? this.prev.tab : null;
      this.table = { at: t, idx: indexTable(cur.rows), share: cpuShare(prev, cur, this.cores), rows: cur.rows };
      this.prev = { at: t, tab: cur };
    }
    if (!full) return;
    const g = await this.probe.ask('g');
    if (g) this.counters = { at: this.now(), ...g };
  }

  fresh() {
    return this.table && this.now() - this.table.at < STALE ? this.table : null;
  }

  /** 세션마다 { cpu(% · 아직 못 쟀으면 null), mem(바이트) } — 떠 있는 세션만 · 표가 없으면 null */
  slotUsage() {
    const tab = this.fresh();
    if (!tab) return null;
    const out = {};
    for (const [id, pid] of this.roots() || []) {
      const tree = treeOf(tab.idx, pid);
      if (!tree.length) continue;
      const s = sumOf(tree, tab.share);
      out[id] = { cpu: s.cpu, mem: s.mem };
    }
    return out;
  }

  /** 자원 화면 값: { pc, hist, slotUse, rest, procs, at }
   *  pc = PcStat 값 + gpu { pct, mem } · net { rx, tx } (못 읽으면 null) · rest = 세션이 아닌 나머지 · procs = 이름으로 묶은 것 (많이 쓰는 것만) */
  view() {
    const pc = this.pc ? this.pc.view() : null;
    const c = this.counters && this.now() - this.counters.at < STALE ? this.counters : null;
    const tab = this.fresh();
    const usage = this.slotUsage();
    let rest = null;
    if (pc && usage) {
      const list = Object.values(usage);
      const mem = list.reduce((a, u) => a + u.mem, 0);
      const cpu = list.every((u) => u.cpu !== null) && pc.cpu !== null ? Math.max(0, Math.round((pc.cpu - list.reduce((a, u) => a + u.cpu, 0)) * 10) / 10) : null;
      rest = { cpu, mem: Math.max(0, pc.memUsed - mem) };
    }
    return {
      pc: pc && { ...pc, gpu: c && c.gpu !== null ? { pct: Math.round(c.gpu), mem: c.gpuMem } : null, net: c && c.rx !== null ? { rx: c.rx, tx: c.tx } : null },
      hist: this.pc ? this.pc.history() : null,
      slotUse: usage,
      rest,
      // pid 0 (System Idle Process)은 뺀다 — 쉬는 시간이지 쓰는 양이 아니다 (CPU 순으로 세우면 97% 로 맨 위에 왔다 · 폰에서 확인 2026-11-29)
      procs: tab ? topOf(byName(tab.rows.filter((r) => r.pid !== 0), tab.share), TOP) : null,
      at: tab ? tab.at : 0,
    };
  }
}

module.exports = { Resources, FAST, SLOW };
