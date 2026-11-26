# 샌드박스 탭 시험 도구 (개발용 · 제품 코드 아님) — Phase 2 · 3 의 WT 시험에서 쓴다
#   keys  -TargetPid <래퍼 pid> -Text "q{enter}"  그 탭의 콘솔 입력에 글자를 넣는다 ({enter} = Enter)
#   ctrlc -TargetPid <래퍼 pid>                 그 탭의 콘솔에 Ctrl+C 신호를 보낸다
#   windows                                     WT 창 핸들 · 제목 목록
#   shot  -Hwnd <핸들> -Out <png>               창 하나만 찍는다 (PrintWindow)
# 안전: keys · ctrlc 는 대상이 샌드박스 래퍼(node … bin\tab.js --slot slot-a|slot-b --config …config.dev.json)일 때만 한다.
#       hyper_hq 등 다른 탭의 콘솔에는 붙지 않는다.
param(
  [Parameter(Mandatory = $true)][ValidateSet('keys', 'ctrlc', 'windows', 'shot')][string]$Cmd,
  [int]$TargetPid,
  [string]$Text,
  [long]$Hwnd,
  [string]$Out
)
$ErrorActionPreference = 'Stop'

function Assert-SandboxWrapper([int]$p) {
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$p"
  if (-not $proc) { throw "프로세스 없음: $p" }
  $cl = [string]$proc.CommandLine
  if ($proc.Name -ne 'node.exe' -or $cl -notmatch '\\bin\\tab\.js' -or $cl -notmatch 'config\.dev\.json' -or $cl -notmatch '--slot slot-[ab]\b') {
    throw "샌드박스 래퍼가 아님 (거부): pid $p"
  }
}

Add-Type -ReferencedAssemblies System.Drawing @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class CsmCon {
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AttachConsole(uint pid);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetConsoleCtrlHandler(IntPtr h, bool add);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool GenerateConsoleCtrlEvent(uint ev, uint group);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sa, uint disp, uint flags, IntPtr tmpl);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool WriteConsoleInputW(IntPtr h, INPUT_RECORD[] recs, uint n, out uint written);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [StructLayout(LayoutKind.Explicit, CharSet=CharSet.Unicode)] public struct INPUT_RECORD { [FieldOffset(0)] public ushort EventType; [FieldOffset(4)] public KEY_EVENT_RECORD KeyEvent; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct KEY_EVENT_RECORD { public int bKeyDown; public ushort wRepeatCount; public ushort wVirtualKeyCode; public ushort wVirtualScanCode; public char UnicodeChar; public uint dwControlKeyState; }

  public static string Keys(uint pid, string text) {
    FreeConsole();
    if (!AttachConsole(pid)) return "attach failed " + Marshal.GetLastWin32Error();
    IntPtr h = CreateFileW("CONIN$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
    var list = new List<INPUT_RECORD>();
    foreach (char c in text) {
      ushort vk = c == '\r' ? (ushort)0x0D : (char.IsLetterOrDigit(c) ? (ushort)char.ToUpperInvariant(c) : (ushort)0);
      for (int down = 1; down >= 0; down--) {
        var r = new INPUT_RECORD(); r.EventType = 1;
        r.KeyEvent.bKeyDown = down; r.KeyEvent.wRepeatCount = 1; r.KeyEvent.wVirtualKeyCode = vk; r.KeyEvent.UnicodeChar = c;
        list.Add(r);
      }
    }
    uint w; bool ok = WriteConsoleInputW(h, list.ToArray(), (uint)list.Count, out w);
    CloseHandle(h); FreeConsole();
    return ok ? ("wrote " + w) : ("write failed " + Marshal.GetLastWin32Error());
  }

  public static string CtrlC(uint pid) {
    FreeConsole();
    if (!AttachConsole(pid)) return "attach failed " + Marshal.GetLastWin32Error();
    SetConsoleCtrlHandler(IntPtr.Zero, true); // 이 도구 자신은 무시
    bool ok = GenerateConsoleCtrlEvent(0, 0);
    System.Threading.Thread.Sleep(800);
    FreeConsole();
    SetConsoleCtrlHandler(IntPtr.Zero, false);
    return ok ? "sent" : ("failed " + Marshal.GetLastWin32Error());
  }

  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  public static List<string> Windows() {
    var res = new List<string>();
    EnumWindows((h, p) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      var cls = new StringBuilder(256); GetClassNameW(h, cls, 256);
      if (cls.ToString() == "CASCADIA_HOSTING_WINDOW_CLASS" && IsWindowVisible(h)) {
        var t = new StringBuilder(512); GetWindowTextW(h, t, 512);
        res.Add(h.ToInt64() + "\t" + pid + "\t" + t.ToString());
      }
      return true;
    }, IntPtr.Zero);
    return res;
  }

  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  public static string Shot(long hwnd, string path) {
    IntPtr h = new IntPtr(hwnd); RECT r; GetWindowRect(h, out r);
    int w = r.R - r.L, ht = r.B - r.T;
    if (w <= 0 || ht <= 0) return "bad rect";
    using (var bmp = new System.Drawing.Bitmap(w, ht)) {
      using (var g = System.Drawing.Graphics.FromImage(bmp)) { IntPtr dc = g.GetHdc(); PrintWindow(h, dc, 2); g.ReleaseHdc(dc); }
      bmp.Save(path, System.Drawing.Imaging.ImageFormat.Png);
    }
    return "saved " + w + "x" + ht;
  }
}
"@

switch ($Cmd) {
  'keys' { Assert-SandboxWrapper $TargetPid; [CsmCon]::Keys([uint32]$TargetPid, $Text.Replace('{enter}', "`r")) }
  'ctrlc' { Assert-SandboxWrapper $TargetPid; [CsmCon]::CtrlC([uint32]$TargetPid) }
  'windows' { [CsmCon]::Windows() }
  'shot' { [CsmCon]::Shot($Hwnd, $Out) }
}
