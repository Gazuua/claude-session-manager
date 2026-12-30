'use strict';
/* 「cmd /k claude」 탭의 cmd 를 종료 코드 0 으로 끝낸다 (한 번 하고 끝나는 프로세스 안에서만 — bin/win-once.js · 기존 탭 교체 전용 · win/kill.js exitZero)
 * WT 는 종료 코드 0 이면 탭을 닫는다 (FINDINGS 10.16) · 같은 핸들로 확인하고 끝낸다 (pid 재사용 틈 없음): 실행 파일 이름 cmd.exe · 실제 시작 시각 */
const { dll, mem, ptr } = require('./ffi.js');

const k32 = dll('kernel32.dll', {
  OpenProcess: ['i64', 'u32', 'i32', 'u32'],
  QueryFullProcessImageNameW: ['i32', 'i64', 'u32', 'pointer', 'pointer'],
  GetProcessTimes: ['i32', 'i64', 'pointer', 'pointer', 'pointer', 'pointer'],
  TerminateProcess: ['i32', 'i64', 'u32'],
  CloseHandle: ['i32', 'i64'],
});

/** @param o.start 확인할 때 본 시작 시각 (FILETIME 글자) */
function exitZero({ pid, start }) {
  const h = k32.OpenProcess(0x0001 | 0x1000, 0, pid); // PROCESS_TERMINATE | QUERY_LIMITED
  if (!h) throw new Error('open');
  try {
    const name = mem(2048);
    const len = mem(4);
    len.writeUInt32LE(1024, 0);
    if (!k32.QueryFullProcessImageNameW(h, 0, ptr(name), ptr(len))) throw new Error('name');
    if (!/\\cmd\.exe$/i.test(name.toString('utf16le', 0, len.readUInt32LE(0) * 2))) throw new Error('name');
    const t = [mem(8), mem(8), mem(8), mem(8)];
    if (!k32.GetProcessTimes(h, ...t.map((b) => ptr(b)))) throw new Error('times');
    if (String(t[0].readBigInt64LE(0)) !== start) throw new Error('start');
    if (!k32.TerminateProcess(h, 0)) throw new Error('terminate');
  } finally {
    k32.CloseHandle(h);
  }
}

module.exports = { exitZero };
