'use strict';
/* 다른 탭의 콘솔에 잠깐 붙어서 하는 일 (한 번 하고 끝나는 프로세스 안에서만 — bin/win-once.js · SPEC 14.17)
 * 붙어 있는 동안 그 탭이 닫히면 이 프로세스도 같이 끝난다 → 늘 떠 있는 도우미에서는 하지 않는다
 * - send   글 · Enter · Esc · 깨우는 키를 그 콘솔의 입력에 쓴다 (그 탭에서 친 것과 같다)
 * - reset  터미널 모드 되돌리기: 화면 쪽은 받은 글(lib/term.js RESET) · 입력 쪽은 VT 입력 · 마우스 · 창 입력을 끄고 보통 입력으로 */
const { dll, mem, ptr, wide } = require('./ffi.js');

const k32 = dll('kernel32.dll', {
  FreeConsole: ['i32'],
  AttachConsole: ['i32', 'u32'],
  SetConsoleCtrlHandler: ['i32', 'pointer', 'i32'],
  CreateFileW: ['i64', 'pointer', 'u32', 'u32', 'pointer', 'u32', 'u32', 'pointer'],
  CloseHandle: ['i32', 'i64'],
  WriteConsoleInputW: ['i32', 'i64', 'pointer', 'u32', 'pointer'],
  WriteConsoleW: ['i32', 'i64', 'pointer', 'u32', 'pointer', 'pointer'],
  GetConsoleMode: ['i32', 'i64', 'pointer'],
  SetConsoleMode: ['i32', 'i64', 'u32'],
  GetLastError: ['u32'],
});
const user = dll('user32.dll', { MapVirtualKeyW: ['u32', 'u32', 'u32'] });

const RW = 0xc0000000; // GENERIC_READ | GENERIC_WRITE
const KEYS = { f24: 0x87 }; // 깨우는 키 (VK_F24)
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const fail = (what) => new Error(`${what} ${k32.GetLastError()}`);

/** 그 콘솔에 붙어서 fn 을 하고 뗀다 */
function attached(pid, fn) {
  k32.SetConsoleCtrlHandler(null, 1); // 붙어 있는 동안 그 탭에서 누른 Ctrl+C 에 끝나지 않게
  k32.FreeConsole();
  if (!k32.AttachConsole(pid)) throw fail('attach');
  try {
    return fn();
  } finally {
    k32.FreeConsole();
  }
}
function opened(name, fn) {
  const n = wide(name);
  const h = k32.CreateFileW(ptr(n), RW, 3, null, 3, 0, null);
  if (h === -1n) throw fail(name.slice(0, -1).toLowerCase());
  try {
    return fn(h);
  } finally {
    k32.CloseHandle(h);
  }
}

/** 글자마다 누름 · 뗌 (INPUT_RECORD 20바이트: 종류 · 누름 · 횟수 · 가상 키 · 스캔 코드 · 글자 · 조합 키) */
function write(h, text, vk = 0, scan = 0) {
  const units = Buffer.from(text, 'utf16le');
  const n = units.length; // 글자 하나 = 2바이트 = 기록 둘
  const b = mem(n * 20);
  for (let i = 0; i < n; i++) {
    const o = i * 20;
    b.writeUInt16LE(1, o); // KEY_EVENT
    b.writeInt32LE(i % 2 ? 0 : 1, o + 4);
    b.writeUInt16LE(1, o + 8);
    b.writeUInt16LE(vk, o + 10);
    b.writeUInt16LE(scan, o + 12);
    b.writeUInt16LE(units.readUInt16LE(i & ~1), o + 14);
  }
  const done = mem(4);
  if (!k32.WriteConsoleInputW(h, ptr(b), n, ptr(done)) || done.readUInt32LE(0) !== n) throw fail('write');
}

function send({ pid, text = '', enter = false, esc = false, key = null }) {
  attached(pid, () =>
    opened('CONIN$', (h) => {
      if (esc) write(h, '\u001b', 0x1b);
      if (text) write(h, text);
      if (key) write(h, '\0', KEYS[key], user.MapVirtualKeyW(KEYS[key], 0));
      if (enter) {
        sleep(300); // 한 덩어리로 들어가 붙여넣기로 보이지 않게
        write(h, '\r', 0x0d);
      }
    }),
  );
}

function reset({ pid, seq }) {
  const mode = mem(4);
  attached(pid, () => {
    opened('CONOUT$', (h) => {
      if (k32.GetConsoleMode(h, ptr(mode))) k32.SetConsoleMode(h, (mode.readUInt32LE(0) | 0x1 | 0x4) >>> 0); // 처리 출력 · VT 처리 (pwsh 가 켜 두는 값)
      const s = wide(seq);
      const done = mem(4);
      if (!k32.WriteConsoleW(h, ptr(s), seq.length, ptr(done), null)) throw fail('write');
    });
    opened('CONIN$', (h) => {
      if (k32.GetConsoleMode(h, ptr(mode))) k32.SetConsoleMode(h, ((mode.readUInt32LE(0) & ~0x218) | 0x1e7) >>> 0); // VT 입력(0x200) · 마우스(0x10) · 창(0x8) 끔 · 처리 · 줄 · 되울림(0x7)과 콘솔의 기본값(0x1e0 삽입 · 빠른 편집 …) 켬 — claude 가 스스로 끝난 뒤와 같다
    });
  });
}

module.exports = { send, reset, KEYS };
