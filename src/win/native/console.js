'use strict';
/* 다른 탭의 콘솔에 잠깐 붙어서 하는 일 (한 번 하고 끝나는 프로세스 안에서만 — bin/win-once.js · SPEC 14.17)
 * 붙어 있는 동안 그 탭이 닫히면 이 프로세스도 같이 끝난다 → 늘 떠 있는 도우미에서는 하지 않는다
 * - send   글 · Enter · Esc · 깨우는 키를 그 콘솔의 입력에 쓴다 (그 탭에서 친 것과 같다)
 * - command  슬래시 명령: 입력칸이 비어 있는지 화면으로 보고 · 친 글이 그대로 들어갔는지 보고 나서야 Enter (win/prompt.js)
 * - reset  터미널 모드 되돌리기: 화면 쪽은 받은 글(lib/term.js RESET) · 입력 쪽은 VT 입력 · 마우스 · 창 입력을 끄고 보통 입력으로 */
const { dll, mem, ptr, wide } = require('./ffi.js');
const { boxOf, said, asksConfirm } = require('../prompt.js');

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
  GetConsoleScreenBufferInfo: ['i32', 'i64', 'pointer'],
  GetConsoleCursorInfo: ['i32', 'i64', 'pointer'],
  ReadConsoleOutputCharacterW: ['i32', 'i64', 'pointer', 'u32', 'u32', 'pointer'],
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

/** 그 콘솔에 보이는 화면 { lines, cx, cy, cursor } — 입력칸을 찾는 데만 쓴다 (이 프로세스 밖으로 내보내지 않는다) */
function view(h) {
  const info = mem(22); // CONSOLE_SCREEN_BUFFER_INFO: 크기 · 커서 자리 · 색 · 보이는 칸 · 최대 크기
  const cur = mem(8);
  if (!k32.GetConsoleScreenBufferInfo(h, ptr(info)) || !k32.GetConsoleCursorInfo(h, ptr(cur))) throw fail('view');
  const [w, , cx, cy, , , top, , bottom] = Array.from({ length: 11 }, (_, i) => info.readInt16LE(i * 2));
  const lines = [];
  const buf = mem(w * 2);
  const n = mem(4);
  for (let y = top; y <= bottom; y++) {
    if (!k32.ReadConsoleOutputCharacterW(h, ptr(buf), w, y * 65536, ptr(n))) throw fail('view');
    lines.push(buf.toString('utf16le', 0, n.readUInt32LE(0) * 2).trimEnd());
  }
  return { lines, cx, cy: cy - top, cursor: !!cur.readInt32LE(4) };
}

const TYPE_MS = 1500; // 친 글이 입력칸에 보이기를 (보통 0.1초)
/** 슬래시 명령 하나 → done 결과를 화면에서 봤다 · sent 넣었다 (결과는 못 봤다) · draft 쓰던 글이 있다 · covered 다른 창이 떠 있다 (둘은 넣지 않은 것 · 친 글은 지웠다)
 *  seen: 결과 글의 앞부분 · waitMs: 확인 창 · 결과를 기다리는 시간 (확인 창이 뜨면 Enter — 뜬 것을 보고서만 누른다: 그냥 누르면 그사이 뜬 질문의 첫 답을 고른다)
 *  blind: 입력칸을 못 찾아도 넣는다 (쉬는 세션 — 화면 모양이 바뀐 새 버전에서도 전처럼) */
function command({ pid, text, seen = null, waitMs = 0, blind = false }) {
  return attached(pid, () =>
    opened('CONOUT$', (out) =>
      opened('CONIN$', (h) => {
        const first = view(out);
        const box = boxOf(first);
        if (!box && !blind) return 'covered';
        if (box && !box.empty) return 'draft';
        const before = seen ? said(first, seen) : 0; // 앞서 친 같은 명령의 결과가 아직 떠 있을 수 있다 — 늘어난 것만 이번 것이다
        write(h, text);
        sleep(300); // 한 덩어리로 들어가 붙여넣기로 보이지 않게
        if (box) {
          let now = boxOf(view(out));
          for (let ms = 300; (!now || now.text !== text) && ms < TYPE_MS; ms += 100) {
            sleep(100);
            now = boxOf(view(out));
          }
          if (!now || now.text !== text) {
            write(h, '\b'.repeat(text.length)); // 그사이 창이 떴거나 사람이 치기 시작했다 — 친 만큼만 지운다
            return now ? 'draft' : 'covered';
          }
        }
        write(h, '\r', 0x0d);
        for (let ms = 0; ms < waitMs; ms += 100) {
          sleep(100);
          const v = view(out);
          if (asksConfirm(v)) {
            write(h, '\r', 0x0d);
            sleep(300);
          } else if (seen && said(v, seen) > before) return 'done';
        }
        return 'sent';
      }),
    ),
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

module.exports = { send, command, reset, KEYS };
