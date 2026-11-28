'use strict';
/* 프로세스 표 셈 (SPEC 14.15 · 자원 화면) — 값만 받아 값만 돌려준다
 * 표 한 줄 = { pid, ppid, name, mem(바이트), cpu(누적 100ns), start(뜬 시각 · FILETIME) } · 표 = { ticks(잰 시각 · 100ns), rows } */

/** 표 → { byPid, kids } (kids = 부모 pid → 자식들)
 *  자식은 부모보다 늦게 떴어야 한다 — 부모가 끝난 뒤 그 pid 를 다시 쓴 남은 자식으로 치지 않는다 */
function indexTable(rows) {
  const byPid = new Map();
  for (const r of rows) byPid.set(r.pid, r);
  const kids = new Map();
  for (const r of rows) {
    const p = byPid.get(r.ppid);
    if (!p || p === r || (p.start && r.start && r.start < p.start)) continue;
    if (!kids.has(r.ppid)) kids.set(r.ppid, []);
    kids.get(r.ppid).push(r);
  }
  return { byPid, kids };
}

/** 뿌리와 그 아래 모든 프로세스 (뿌리가 없으면 빈 목록) */
function treeOf({ byPid, kids }, rootPid) {
  const root = byPid.get(rootPid);
  if (!root) return [];
  const out = [];
  const seen = new Set();
  const stack = [root];
  while (stack.length) {
    const r = stack.pop();
    if (seen.has(r.pid)) continue;
    seen.add(r.pid);
    out.push(r);
    for (const k of kids.get(r.pid) || []) stack.push(k);
  }
  return out;
}

/** 두 표 사이에 프로세스마다 쓴 CPU — PC 전체 대비 % (작업 관리자와 같은 셈 · 코어 하나를 다 쓰면 100 / 코어 수)
 *  같은 프로세스(pid · 뜬 시각이 같음)만 센다 · 잴 수 없으면 null */
function cpuShare(prev, cur, cores) {
  if (!prev || !cur || !(cores > 0)) return null;
  const dt = cur.ticks - prev.ticks;
  if (!(dt > 0)) return null;
  const old = new Map();
  for (const r of prev.rows) old.set(r.pid, r);
  const share = new Map();
  for (const r of cur.rows) {
    const o = old.get(r.pid);
    if (!o || o.start !== r.start || r.cpu < o.cpu) continue;
    share.set(r.pid, ((r.cpu - o.cpu) / (dt * cores)) * 100);
  }
  return share;
}

/** 프로세스들의 합 { cpu(% · 잴 수 없으면 null), mem(바이트), n } */
function sumOf(rows, share) {
  let mem = 0;
  let cpu = 0;
  for (const r of rows) {
    mem += r.mem;
    if (share) cpu += share.get(r.pid) || 0;
  }
  return { cpu: share ? Math.round(cpu * 10) / 10 : null, mem, n: rows.length };
}

/** 이름으로 묶기 → [{ name, n, cpu, mem }] (chrome 24개 → 한 줄) */
function byName(rows, share) {
  const g = new Map();
  for (const r of rows) {
    const k = r.name || '?';
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(r);
  }
  return [...g].map(([name, list]) => ({ name, ...sumOf(list, share) }));
}

/** 많이 쓰는 것만: 메모리 큰 순 n개 + CPU 큰 순 n개 (겹치면 한 번) — 메모리 큰 순으로 */
function topOf(groups, n) {
  const mem = [...groups].sort((a, b) => b.mem - a.mem).slice(0, n);
  const cpu = [...groups].sort((a, b) => (b.cpu || 0) - (a.cpu || 0)).slice(0, n);
  return [...new Set([...mem, ...cpu])].sort((a, b) => b.mem - a.mem);
}

module.exports = { indexTable, treeOf, cpuShare, sumOf, byName, topOf };
