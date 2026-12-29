// 터미널 탭을 슬롯 순서대로 옮기기 (SPEC 14.16 · 사용자 요청 2026-12-30 · FINDINGS 10.82) — bin/focus-tab.ps1 -Serve 가 처음 부를 때 한 번 컴파일한다
// - 옮기는 법: Windows Terminal 의 탭 메뉴 「탭 이동 › 왼쪽으로 이동」을 UI Automation 으로 누른다 (키 · 마우스 입력을 보내지 않는다)
//     wt.exe 명령줄에는 탭을 옮기는 것이 없다 · 메뉴 열기(ShowContextMenu)는 .NET 의 UIAutomationClient 에 없어서 그 하나만 COM 으로 부른다
// - 누르는 것은 이름이 꼭 같은 두 항목뿐이다 — 같은 메뉴에 「탭 닫기」가 있다. 자리(몇째 줄)로 짐작하지 않는다 · 모르는 언어 · 옛 버전이면 nomenu
// - 메뉴가 열리면 터미널 창이 앞으로 나온다 (한 칸에 0.1초) → 손이 멎었을 때만 · 전체 화면(동영상 · 발표 · 게임) · 잠금 중에는 하지 않는다 · 끝나면 고른 탭과 앞 창을 되돌린다
//     옮기는 사이 입력이 들어오면 그 칸까지만 하고 멈춘다 (more — 부른 쪽이 다시 부른다)
// - 관리하지 않는 탭은 그 자리에 둔다 (관리 탭이 차지한 자리들 안에서만 차례를 맞춘다) · 창이 여럿이면 창마다
// 답: ok <옮긴 칸> <못 찾은 탭> · more <옮긴 칸> <못 찾은 탭> · busy · nomenu
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;

public static class CsmTabs {
  static readonly string[] MOVE = { "탭 이동", "Move tab" };
  static readonly string[] LEFT = { "왼쪽으로 이동", "Move left" };
  const int WAIT_MS = 800;    // 메뉴가 뜨고 · 닫히기를 기다리는 시간
  const int BUDGET_MS = 1500; // 한 번에 이만큼만 (그동안 「탭으로 가기」가 기다린다)

  [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint size; public uint tick; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput l);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool on);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);

  // UI Automation COM — 쓰는 것만 (_VtblGap = 건너뛴 자리 수)
  [ComImport, Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IUia {
    void _VtblGap1_3();
    [return: MarshalAs(UnmanagedType.IUnknown)] object ElementFromHandle(IntPtr h);
    void _VtblGap2_16();
    [return: MarshalAs(UnmanagedType.IUnknown)] object CreatePropertyCondition(int id, [MarshalAs(UnmanagedType.Struct)] object value);
  }
  [ComImport, Guid("8471df34-aee0-4a01-a7de-7db9af12c296"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IUiaElement3 {
    void _VtblGap1_1();
    [return: MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_I4)] int[] GetRuntimeId();
    void _VtblGap2_1();
    [return: MarshalAs(UnmanagedType.IUnknown)] object FindAll(int scope, [MarshalAs(UnmanagedType.IUnknown)] object condition);
    void _VtblGap3_84();
    void ShowContextMenu();
  }
  [ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IUiaArray {
    int Length();
    [return: MarshalAs(UnmanagedType.IUnknown)] object GetElement(int i);
  }

  class Tab { public AutomationElement El; public string Id; public string Name; public string Bare; }
  class NoMenu : Exception { }

  static uint LastTick() { var l = new LastInput(); l.size = 8; GetLastInputInfo(ref l); return l.tick; }
  static uint PidOf(IntPtr h) { uint pid; GetWindowThreadProcessId(h, out pid); return pid; }

  /// 앞 창 되돌리기: 그새 사용자가 다른 창으로 갔으면 두고, 터미널(pid)이 앞에 남았을 때만
  ///   Windows 가 드물게 막는다 (스무 번쯤에 한 번 봤다 · FINDINGS 10.82) → 세 번 해도 안 되면 앞 창의 입력 줄에 잠깐 붙어서 (보내는 것은 없다 · 멎은 창에는 붙지 않는다 — 같이 멎는다)
  static void Restore(IntPtr front, uint pid) {
    for (int n = 0; n < 6 && front != IntPtr.Zero; n++) {
      IntPtr h = GetForegroundWindow();
      if (h == front || PidOf(h) != pid) return;
      uint me = GetCurrentThreadId(), to, ignore;
      to = GetWindowThreadProcessId(h, out ignore);
      bool on = n >= 3 && to != me && !IsHungAppWindow(h) && AttachThreadInput(me, to, true);
      try {
        if (on) BringWindowToTop(front);
        SetForegroundWindow(front);
      } finally {
        if (on) AttachThreadInput(me, to, false);
      }
      Thread.Sleep(20);
    }
  }

  /// 지금 해도 되나: 입력이 멎은 지 idleMs · 전체 화면 · 발표 · 게임(2 ~ 4)이나 잠금(1)이 아님
  static bool Quiet(int idleMs) {
    if ((uint)Environment.TickCount - LastTick() < (uint)idleMs) return false;
    int s;
    return SHQueryUserNotificationState(out s) != 0 || s < 1 || s > 4;
  }

  static string IdOf(int[] id) { return string.Join(".", Array.ConvertAll(id, x => x.ToString())); }

  static List<Tab> TabsOf(AutomationElement win) {
    var r = new List<Tab>();
    foreach (AutomationElement t in win.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem))) {
      string n = t.Current.Name ?? "";
      r.Add(new Tab { El = t, Id = IdOf(t.GetRuntimeId()), Name = n, Bare = Regex.Replace(n, @"^\S{1,3}\s+", "") }); // 상태 표시를 뗀 제목 (focus-tab.ps1 과 같다)
    }
    return r;
  }

  static AutomationElement Item(AutomationElement win, string[] names) {
    foreach (string n in names) {
      var e = win.FindFirst(TreeScope.Descendants, new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem), new PropertyCondition(AutomationElement.NameProperty, n)));
      if (e != null) return e;
    }
    return null;
  }

  static AutomationElement WaitItem(AutomationElement win, string[] names) {
    var s = Stopwatch.StartNew();
    do {
      var e = Item(win, names);
      if (e != null) return e;
      Thread.Sleep(8);
    } while (s.ElapsedMilliseconds < WAIT_MS);
    throw new NoMenu();
  }

  static void OpenMenu(IntPtr hwnd, int at, string id) {
    var uia = (IUia)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("e22ad333-b25f-460c-83d0-0581107395c9")));
    var win = (IUiaElement3)uia.ElementFromHandle(hwnd);
    var tabs = (IUiaArray)win.FindAll(4, uia.CreatePropertyCondition(30003, 50019)); // 아래 모두 · 종류 = 탭
    var tab = at < tabs.Length() ? (IUiaElement3)tabs.GetElement(at) : null;
    if (tab == null || IdOf(tab.GetRuntimeId()) != id) throw new InvalidOperationException("tab changed");
    tab.ShowContextMenu();
  }

  static void MoveLeft(AutomationElement win, IntPtr hwnd, int at, string id) {
    OpenMenu(hwnd, at, id);
    ((ExpandCollapsePattern)WaitItem(win, MOVE).GetCurrentPattern(ExpandCollapsePattern.Pattern)).Expand();
    ((InvokePattern)WaitItem(win, LEFT).GetCurrentPattern(InvokePattern.Pattern)).Invoke();
    var s = Stopwatch.StartNew();
    while (Item(win, MOVE) != null && s.ElapsedMilliseconds < WAIT_MS) Thread.Sleep(8); // 메뉴가 닫힌 뒤에 다음 것을
    while (s.ElapsedMilliseconds < WAIT_MS) {
      if (TabsOf(win).FindIndex(t => t.Id == id) == at - 1) return;
      Thread.Sleep(8);
    }
    throw new InvalidOperationException("tab did not move");
  }

  /// spec = 「슬롯 이름:세션 이름 base64」를 슬롯 순서대로 쉼표로
  public static string Arrange(string spec, int idleMs) {
    if (!Quiet(idleMs)) return "busy";
    var titles = new List<string>();
    var names = new List<string>();
    foreach (string x in spec.Split(',')) {
      string[] p = x.Split(':');
      titles.Add(p[0]);
      names.Add(p[1].Length > 0 ? Encoding.UTF8.GetString(Convert.FromBase64String(p[1])) : null);
    }
    var wins = new List<AutomationElement>();
    var tabs = new List<List<Tab>>();
    foreach (AutomationElement w in AutomationElement.RootElement.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ClassNameProperty, "CASCADIA_HOSTING_WINDOW_CLASS"))) { wins.Add(w); tabs.Add(TabsOf(w)); }
    // 슬롯마다 탭 찾기: 슬롯 이름이 먼저 · 없으면 세션 이름 (탭으로 가기와 같은 규칙 · SPEC 14.7) — 한 탭은 한 슬롯에만
    var found = new string[titles.Count];
    var taken = new HashSet<string>();
    foreach (var by in new[] { titles, names })
      for (int i = 0; i < found.Length; i++) {
        string want = by[i];
        if (found[i] != null || string.IsNullOrEmpty(want)) continue;
        foreach (var list in tabs) {
          var hit = list.Find(t => !taken.Contains(t.Id) && (t.Name == want || t.Bare == want));
          if (hit != null) { found[i] = hit.Id; taken.Add(hit.Id); break; }
        }
      }
    int missing = 0, moves = 0;
    foreach (string id in found) if (id == null) missing++;

    IntPtr front = GetForegroundWindow();
    uint input = LastTick();
    var clock = Stopwatch.StartNew();
    bool more = false;
    for (int w = 0; w < wins.Count && !more; w++) {
      var now = tabs[w].ConvertAll(t => t.Id);
      var mine = new List<string>(); // 이 창의 관리 탭을 슬롯 순서대로
      foreach (string id in found) if (id != null && now.Contains(id)) mine.Add(id);
      int k = 0;
      var goal = now.ConvertAll(id => taken.Contains(id) ? mine[k++] : id);
      if (string.Join(" ", goal.ToArray()) == string.Join(" ", now.ToArray())) continue;
      IntPtr hwnd = (IntPtr)wins[w].Current.NativeWindowHandle;
      Tab picked = tabs[w].Find(t => ((SelectionItemPattern)t.El.GetCurrentPattern(SelectionItemPattern.Pattern)).Current.IsSelected);
      try {
        for (int i = 0; i < goal.Count && !more; i++)
          for (int at = now.IndexOf(goal[i]); at > i; at--) {
            if (moves > 0 && (LastTick() != input || clock.ElapsedMilliseconds > BUDGET_MS)) { more = true; break; }
            MoveLeft(wins[w], hwnd, at, goal[i]);
            moves++;
            now.RemoveAt(at);
            now.Insert(at - 1, goal[i]);
          }
      } finally {
        if (picked != null) try { ((SelectionItemPattern)picked.El.GetCurrentPattern(SelectionItemPattern.Pattern)).Select(); } catch { }
        Restore(front, PidOf(hwnd));
      }
    }
    return (more ? "more " : "ok ") + moves + " " + missing;
  }

  /// 부르는 쪽(PowerShell)이 답 하나로 받게
  public static string Run(string spec, int idleMs) {
    try { return Arrange(spec, idleMs); } catch (NoMenu) { return "nomenu"; }
  }
}
