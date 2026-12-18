'use strict';
/* 세션 탭에 입력 보내기 — 작업 재개 · 마치고 중단 · 즉시 중단 (사용자 요청 2026-11-12 · SPEC 18.1) · 셸 탭 깨우기 (SPEC 10)
 * - 그 탭의 콘솔에 붙어 입력 이벤트를 쓴다 = 그 탭에서 글을 치고 Enter / Esc 를 누른 것과 같다
 *   (탭의 셸 · 래퍼 · claude 는 같은 콘솔을 쓴다 · claude 가 도는 동안 셸 · 래퍼는 입력을 읽지 않는다)
 * - 대상 확인 — 하나라도 다르면 쓰지 않는다
 *     셸 탭:   그 탭의 셸 pid · 실제 시작 시각 = 등록 값 · 이름 pwsh · 명령줄에 bin\tab.ps1 과 -Slot <id>
 *     래퍼 탭: 래퍼 pid · 실제 시작 시각 = 등록 값 · 이름 node · 명령줄에 bin\tab.js 와 --slot <id>
 * - 보내는 글은 설정의 정해진 문장만 (대시보드에서 아무 글이나 보낼 수 없다) · 한 줄 · base64 로 넘긴다 (스크립트에 글이 끼어들지 않게)
 * - 글 → 0.3초 쉼 → Enter (한 덩어리로 들어가 붙여넣기로 보이지 않게) · Esc 는 Claude Code 의 「중단」
 * - 깨우는 키(F24)는 키보드에 없는 키다: 탭의 PowerShell 이 프롬프트가 비어 있을 때만 claude 를 실행한다 (bin/tab.ps1)
 *   다른 프로그램이 앞에서 돌고 있으면 그 프로그램에는 아무것도 들어가지 않는다 (FINDINGS 10.33) */
const { queryProcesses, runPowerShell, SHELL_NAME_RE } = require('./proc.js');
const { RESET } = require('../lib/term.js');

const TAB_PS1_RE = /[\\/]bin[\\/]tab\.ps1\b/i;
const slotArg = (flag, id) => new RegExp(`${flag}\\s+"?${id}"?(\\s|$)`, 'i');
/** 그 프로세스(이름 · 명령줄)가 그 슬롯 탭의 셸인가: PowerShell · 명령줄에 bin\tab.ps1 과 -Slot <id> */
const isSlotShell = (p, id) => !!p && SHELL_NAME_RE.test(p.name) && TAB_PS1_RE.test(p.cmdline || '') && slotArg('-Slot', id).test(p.cmdline || '');

/** 대상 래퍼 확인 (래퍼 탭) */
async function verifyWrapper({ slot, st, query = queryProcesses }) {
  if (!st || !Number.isInteger(st.wrapperPid) || !st.wrapperStart) return { ok: false, why: '래퍼 없음' };
  let m;
  try {
    m = await query([st.wrapperPid], { cmdline: true });
  } catch {
    return { ok: false, why: '프로세스 확인 실패' };
  }
  const p = m.get(st.wrapperPid);
  if (!p) return { ok: false, why: '래퍼 없음' };
  if (p.start !== st.wrapperStart) return { ok: false, why: '시작 시각 다름' };
  if (!/^node$/i.test(p.name)) return { ok: false, why: '이름 다름' };
  const cl = p.cmdline || '';
  if (!/[\\/]bin[\\/]tab\.js\b/i.test(cl) || !slotArg('--slot', slot.id).test(cl)) return { ok: false, why: '명령줄 다름' };
  return { ok: true, pid: st.wrapperPid };
}

/** 대상 셸 확인 (셸 탭): 그 슬롯 탭의 PowerShell 인가 */
async function verifyShellTab({ slot, st, query = queryProcesses }) {
  if (!st || !Number.isInteger(st.shellPid) || !st.shellStart) return { ok: false, why: '셸 없음' };
  let m;
  try {
    m = await query([st.shellPid], { cmdline: true });
  } catch {
    return { ok: false, why: '프로세스 확인 실패' };
  }
  const p = m.get(st.shellPid);
  if (!p) return { ok: false, why: '셸 없음' };
  if (p.start !== st.shellStart) return { ok: false, why: '시작 시각 다름' };
  if (!SHELL_NAME_RE.test(p.name)) return { ok: false, why: '이름 다름' };
  const cl = p.cmdline || '';
  if (!TAB_PS1_RE.test(cl) || !slotArg('-Slot', slot.id).test(cl)) return { ok: false, why: '명령줄 다름' };
  return { ok: true, pid: st.shellPid };
}

/** 그 슬롯 탭의 콘솔에 붙을 대상: 셸 탭이면 셸 · 아니면 래퍼 */
function verifyTab(o) {
  const st = o.st;
  return st && Number.isInteger(st.shellPid) && st.shellStart ? verifyShellTab(o) : verifyWrapper(o);
}

const KEYS = { f24: 0x87 }; // 깨우는 키 (VK_F24)

/** PowerShell 스크립트 (같은 핸들로 쓰기 · 붙었다가 바로 뗀다) */
function inputScript(pid, { text = '', enter = false, esc = false, key = null } = {}) {
  if (!Number.isInteger(pid) || pid <= 4) throw new Error('pid');
  if (typeof text !== 'string' || /[\r\n]/.test(text) || text.length > 1000) throw new Error('text');
  if (key !== null && !Object.hasOwn(KEYS, key)) throw new Error('key');
  const b64 = Buffer.from(text, 'utf8').toString('base64');
  return [
    '$ErrorActionPreference = "Stop"',
    "Add-Type -TypeDefinition @'",
    'using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Threading;',
    'public static class CsmInput {',
    '  [DllImport("kernel32.dll", SetLastError = true)] static extern bool FreeConsole();',
    '  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(uint pid);',
    '  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sa, uint disp, uint flags, IntPtr tmpl);',
    '  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool WriteConsoleInputW(IntPtr h, INPUT_RECORD[] recs, uint n, out uint written);',
    '  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);',
    '  [DllImport("user32.dll")] static extern uint MapVirtualKeyW(uint code, uint mapType);',
    '  [StructLayout(LayoutKind.Explicit, CharSet = CharSet.Unicode)] public struct INPUT_RECORD { [FieldOffset(0)] public ushort EventType; [FieldOffset(4)] public KEY_EVENT_RECORD KeyEvent; }',
    '  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct KEY_EVENT_RECORD { public int bKeyDown; public ushort wRepeatCount; public ushort wVirtualKeyCode; public ushort wVirtualScanCode; public char UnicodeChar; public uint dwControlKeyState; }',
    '  static INPUT_RECORD[] Keys(string s, ushort vk) {',
    '    var list = new List<INPUT_RECORD>();',
    '    foreach (char c in s) for (int down = 1; down >= 0; down--) {',
    '      var r = new INPUT_RECORD(); r.EventType = 1;',
    '      r.KeyEvent.bKeyDown = down; r.KeyEvent.wRepeatCount = 1; r.KeyEvent.wVirtualKeyCode = vk; r.KeyEvent.UnicodeChar = c;',
    '      list.Add(r);',
    '    }',
    '    return list.ToArray();',
    '  }',
    // 글자가 없는 키 하나 (깨우는 키): 가상 키와 스캔 코드만
    '  static INPUT_RECORD[] Bare(ushort vk) {',
    '    var recs = Keys("\\0", vk);',
    '    for (int i = 0; i < recs.Length; i++) recs[i].KeyEvent.wVirtualScanCode = (ushort)MapVirtualKeyW(vk, 0);',
    '    return recs;',
    '  }',
    '  static bool Write(IntPtr h, INPUT_RECORD[] recs) { uint w; return WriteConsoleInputW(h, recs, (uint)recs.Length, out w) && w == recs.Length; }',
    '  public static string Send(uint pid, string text, bool enter, bool esc, ushort key) {',
    '    FreeConsole();',
    '    if (!AttachConsole(pid)) return "attach " + Marshal.GetLastWin32Error();',
    '    IntPtr h = CreateFileW("CONIN$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);',
    '    if (h == new IntPtr(-1)) { int e = Marshal.GetLastWin32Error(); FreeConsole(); return "conin " + e; }',
    '    try {',
    '      if (esc && !Write(h, Keys("\\u001b", 0x1B))) return "write " + Marshal.GetLastWin32Error();',
    '      if (text.Length > 0 && !Write(h, Keys(text, 0))) return "write " + Marshal.GetLastWin32Error();',
    '      if (key != 0 && !Write(h, Bare(key))) return "write " + Marshal.GetLastWin32Error();',
    '      if (enter) { Thread.Sleep(300); if (!Write(h, Keys("\\r", 0x0D))) return "write " + Marshal.GetLastWin32Error(); }',
    '      return "ok";',
    '    } finally { CloseHandle(h); FreeConsole(); }',
    '  }',
    '}',
    "'@",
    `$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))`,
    `[CsmInput]::Send(${pid}, $t, $${enter ? 'true' : 'false'}, $${esc ? 'true' : 'false'}, ${key ? KEYS[key] : 0})`,
  ].join('\n');
}

/** 콘솔에 쓰기 (확인은 부르는 쪽이 먼저 · verifyTab) */
function sendInput(pid, opts, { run = runPowerShell } = {}) {
  let script;
  try {
    script = inputScript(pid, opts);
  } catch (e) {
    return Promise.reject(e);
  }
  return run(script, 30000).then((out) => {
    const r = String(out).trim();
    if (r !== 'ok') throw Object.assign(new Error(`input ${r || 'none'}`), { code: r || 'none' });
  });
}

/** 터미널 모드 되돌리기 (SPEC 10.3): 손으로 띄운 claude 를 데몬이 끈 뒤 그 탭 콘솔에 붙어
 *  - 화면 쪽: 정해진 글(lib/term.js RESET — bin/tab.js 와 같은 것)을 쓴다 → 마우스 추적 · 포커스 알림 · 키보드 확장이 풀린다
 *  - 입력 쪽: claude 가 켜 둔 VT 입력 · 마우스 · 창 입력을 끄고 보통 입력(처리 · 줄 · 되울림)으로 (bin/tab.js 의 raw 켰다 끄기와 같다)
 *  claude 가 래퍼 없이 강제로 끝나면 이것이 남아 마우스를 움직일 때마다 이스케이프 글이 프롬프트에 쳐진다 → 깨우는 키(F24)도 「치는 중」으로 보고 안 먹는다 (FINDINGS 10.75)
 *  쓰는 글은 고정이다 (밖에서 받지 않는다) · 대상 확인은 부르는 쪽이 먼저 (verifyShellTab) */
function resetScript(pid) {
  if (!Number.isInteger(pid) || pid <= 4) throw new Error('pid');
  const b64 = Buffer.from(RESET, 'utf8').toString('base64');
  return [
    '$ErrorActionPreference = "Stop"',
    "Add-Type -TypeDefinition @'",
    'using System; using System.Runtime.InteropServices;',
    'public static class CsmReset {',
    '  [DllImport("kernel32.dll", SetLastError = true)] static extern bool FreeConsole();',
    '  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(uint pid);',
    '  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sa, uint disp, uint flags, IntPtr tmpl);',
    '  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetConsoleMode(IntPtr h, out uint mode);',
    '  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetConsoleMode(IntPtr h, uint mode);',
    '  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool WriteConsoleW(IntPtr h, string s, uint n, out uint written, IntPtr reserved);',
    '  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);',
    '  static readonly IntPtr BAD = new IntPtr(-1);',
    '  public static string Run(uint pid, string seq) {',
    '    FreeConsole();',
    '    if (!AttachConsole(pid)) return "attach " + Marshal.GetLastWin32Error();',
    '    try {',
    '      IntPtr o = CreateFileW("CONOUT$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);',
    '      if (o == BAD) return "conout " + Marshal.GetLastWin32Error();',
    '      try {',
    '        uint m; if (GetConsoleMode(o, out m)) SetConsoleMode(o, m | 0x1 | 0x4);', // 처리 출력 · VT 처리 (pwsh 가 켜 두는 값)
    '        uint w; if (!WriteConsoleW(o, seq, (uint)seq.Length, out w, IntPtr.Zero)) return "write " + Marshal.GetLastWin32Error();',
    '      } finally { CloseHandle(o); }',
    '      IntPtr i = CreateFileW("CONIN$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);',
    '      if (i == BAD) return "conin " + Marshal.GetLastWin32Error();',
    '      try {',
    '        uint m; if (GetConsoleMode(i, out m)) SetConsoleMode(i, (m & ~0x218u) | 0x7u);', // VT 입력(0x200) · 마우스(0x10) · 창(0x8) 끔 · 처리 · 줄 · 되울림 켬
    '      } finally { CloseHandle(i); }',
    '      return "ok";',
    '    } finally { FreeConsole(); }',
    '  }',
    '}',
    "'@",
    `$s = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))`,
    `[CsmReset]::Run(${pid}, $s)`,
  ].join('\n');
}

/** 그 탭의 터미널 모드를 되돌린다 (확인은 부르는 쪽이 먼저 · verifyShellTab) */
function resetConsole(pid, { run = runPowerShell } = {}) {
  let script;
  try {
    script = resetScript(pid);
  } catch (e) {
    return Promise.reject(e);
  }
  return run(script, 30000).then((out) => {
    const r = String(out).trim();
    if (r !== 'ok') throw Object.assign(new Error(`reset ${r || 'none'}`), { code: r || 'none' });
  });
}

module.exports = { verifyWrapper, verifyShellTab, verifyTab, isSlotShell, inputScript, sendInput, resetScript, resetConsole };
