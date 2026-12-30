'use strict';
/* 자원 값 읽기 (SPEC 14.15 · 자원 화면): 도우미(win/helper.js)에 물어본다 — 읽기만 · 이름과 숫자만 (명령줄 ✗)
 * 못 읽으면 null (화면은 지난 값을 30초까지 쓰고 그 뒤에는 비운다 · engine/resources.js) */

const usageProbe = (helper) => ({
  /** 프로세스 표 → { ticks(100ns), rows: [{ pid, ppid, name, mem(바이트), cpu(누적 100ns), start }] } */
  table: async () => {
    const r = await helper.ask('usage');
    return r && Array.isArray(r.rows) ? { ticks: r.ticks, rows: r.rows.map(([pid, ppid, name, mem, cpu, start]) => ({ pid, ppid, name: name.slice(0, 60), mem, cpu, start })) } : null;
  },
  /** GPU · 네트워크 → { gpu(%), gpuMem(바이트), rx, tx(바이트/초) } — 못 읽은 값은 null */
  counters: () => helper.ask('counters'),
});

module.exports = { usageProbe };
