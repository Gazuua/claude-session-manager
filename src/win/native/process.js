'use strict';
/* 프로세스 읽기 (도우미 안에서 · SPEC 14.17) — 읽기만 한다: 여는 권한은 PROCESS_QUERY_LIMITED_INFORMATION 하나 (끌 수 없다)
 * 표 = NtQuerySystemInformation(SystemProcessInformation) 한 번 (WMI 를 안 깨운다 · 핸들을 안 연다)
 * 명령줄 = NtQueryInformationProcess(ProcessCommandLineInformation) — 달라고 할 때만 · 못 읽으면 '' */
const { dll, mem, ptr } = require('./ffi.js');

const nt = dll('ntdll.dll', {
  NtQuerySystemInformation: ['i32', 'u32', 'pointer', 'u32', 'pointer'],
  NtQueryInformationProcess: ['i32', 'pointer', 'u32', 'pointer', 'u32', 'pointer'],
});
const k32 = dll('kernel32.dll', { OpenProcess: ['pointer', 'u32', 'i32', 'u32'], CloseHandle: ['i32', 'pointer'] });

const SHORT = 0xc0000004; // STATUS_INFO_LENGTH_MISMATCH — 자리가 모자람
const LIMITED = 0x1000; // PROCESS_QUERY_LIMITED_INFORMATION
const need = mem(8);
let buf = mem(1 << 20);

/** 프로세스 표 → [{ pid, ppid, name(확장자까지), mem(작업 집합), cpu(누적 100ns), start(FILETIME BigInt) }] */
function table() {
  for (let i = 0; ; i++) {
    const st = nt.NtQuerySystemInformation(5, ptr(buf), buf.length, ptr(need)) >>> 0;
    if (st === 0) break;
    if (st !== SHORT || i >= 3) throw new Error(`프로세스 표 ${st.toString(16)}`);
    buf = mem(Math.max(buf.length * 2, need.readUInt32LE(0) + (1 << 16)));
  }
  const base = ptr(buf);
  const rows = [];
  for (let at = 0; ; ) {
    const len = buf.readUInt16LE(at + 56);
    const pid = Number(buf.readBigUInt64LE(at + 80));
    const from = len ? Number(buf.readBigUInt64LE(at + 64) - base) : 0; // 이름은 같은 자리 안에 있다
    rows.push({
      pid,
      ppid: Number(buf.readBigUInt64LE(at + 88)),
      name: len ? buf.toString('utf16le', from, from + len) : pid === 0 ? 'System Idle Process' : pid === 4 ? 'System' : '',
      mem: Number(buf.readBigUInt64LE(at + 144)),
      cpu: Number(buf.readBigInt64LE(at + 40) + buf.readBigInt64LE(at + 48)),
      start: buf.readBigInt64LE(at + 32),
    });
    const next = buf.readUInt32LE(at);
    if (!next) return rows;
    at += next;
  }
}

/** 명령줄 (권한이 없거나 끝났으면 '') */
function cmdline(pid) {
  const h = k32.OpenProcess(LIMITED, 0, pid);
  if (!h) return '';
  try {
    let b = mem(4096);
    for (let i = 0; i < 2; i++) {
      const st = nt.NtQueryInformationProcess(h, 60, ptr(b), b.length, ptr(need)) >>> 0;
      if (st === 0) {
        const from = Number(b.readBigUInt64LE(8) - ptr(b));
        return b.toString('utf16le', from, from + b.readUInt16LE(0));
      }
      if (st !== SHORT) return '';
      b = mem(need.readUInt32LE(0) + 64);
    }
    return '';
  } finally {
    k32.CloseHandle(h);
  }
}

module.exports = { table, cmdline };
