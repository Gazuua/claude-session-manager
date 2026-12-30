'use strict';
/* GPU · 네트워크 (도우미 안에서 · SPEC 14.17): 성능 카운터(PDH) — 읽기만
 * 이름은 영어 그대로 (PdhAddEnglishCounter — 표시 언어를 타지 않는다) · 비율은 앞서 모은 것과의 차 · 없는 카운터는 null */
const { dll, mem, ptr, wide } = require('./ffi.js');

const pdh = dll('pdh.dll', {
  PdhOpenQueryW: ['u32', 'pointer', 'pointer', 'pointer'],
  PdhAddEnglishCounterW: ['u32', 'pointer', 'pointer', 'pointer', 'pointer'],
  PdhCollectQueryData: ['u32', 'pointer'],
  PdhGetFormattedCounterArrayW: ['u32', 'pointer', 'u32', 'pointer', 'pointer', 'pointer'],
});
const DOUBLE = 0x200 | 0x8000; // PDH_FMT_DOUBLE | PDH_FMT_NOCAP100
const MORE = 0x800007d2; // PDH_MORE_DATA
const PATHS = {
  gpu: '\\GPU Engine(*engtype_3D)\\Utilization Percentage',
  gpuMem: '\\GPU Adapter Memory(*)\\Dedicated Usage',
  rx: '\\Network Interface(*)\\Bytes Received/sec',
  tx: '\\Network Interface(*)\\Bytes Sent/sec',
};

let query = null;
let counters = {};
let at = 0; // 마지막으로 모은 때

function open() {
  const h = mem(8);
  if (pdh.PdhOpenQueryW(null, null, ptr(h)) !== 0) return false;
  query = h.readBigUInt64LE(0);
  for (const [k, p] of Object.entries(PATHS)) {
    const c = mem(8);
    const w = wide(p);
    counters[k] = pdh.PdhAddEnglishCounterW(query, ptr(w), null, ptr(c)) === 0 ? c.readBigUInt64LE(0) : null;
  }
  return true;
}

/** 그 카운터의 모든 항목의 합 (읽을 수 있는 것만) · 못 읽으면 null */
function sum(c) {
  if (!c) return null;
  const size = mem(4);
  const count = mem(4);
  let b = null;
  for (let i = 0; i < 3; i++) {
    const st = pdh.PdhGetFormattedCounterArrayW(c, DOUBLE, ptr(size), ptr(count), b && ptr(b)) >>> 0;
    if (st === 0) break;
    if (st !== MORE) return null;
    b = mem(size.readUInt32LE(0) + 4096); // 그새 늘어날 수 있다
    size.writeUInt32LE(b.length, 0);
    if (i === 2) return null;
  }
  if (!b) return 0; // 항목이 없다
  let s = 0;
  for (let i = 0, n = count.readUInt32LE(0); i < n; i++) {
    const o = i * 24; // { 이름 주소, 상태, 값(double) }
    if (b.readUInt32LE(o + 8) <= 1) s += b.readDoubleLE(o + 16); // PDH_CSTATUS_VALID_DATA · NEW_DATA
  }
  return s;
}

const wait = new Int32Array(new SharedArrayBuffer(4));

/** → { gpu(%), gpuMem(바이트), rx, tx(바이트/초) } — 앞서 모은 것이 없거나 10초 넘게 묵었으면 지금 두 번 (오래 묵은 평균을 지금 값처럼 내놓지 않게) */
function read(now = Date.now()) {
  if (query === null && !open()) return { gpu: null, gpuMem: null, rx: null, tx: null };
  if (now - at > 10_000 || now < at) {
    pdh.PdhCollectQueryData(query);
    Atomics.wait(wait, 0, 0, 250);
  }
  pdh.PdhCollectQueryData(query);
  at = Date.now();
  const v = Object.fromEntries(Object.entries(counters).map(([k, c]) => [k, sum(c)]));
  const pos = (x, f) => (x === null ? null : f(Math.max(0, x)));
  return { gpu: pos(v.gpu, (x) => Math.min(100, Math.round(x * 10) / 10)), gpuMem: pos(v.gpuMem, Math.round), rx: pos(v.rx, Math.round), tx: pos(v.tx, Math.round) };
}

module.exports = { read };
