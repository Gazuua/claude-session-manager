// PC 트레이 C# — 메뉴 색 · 그리기 · Win32 (배율 · 둥근 모서리 · 앞으로 가져오기 허락 · 전체 화면 확인 · 아이콘 그리기)
//   bin/tray.ps1 이 뜰 때 bin/tray/*.cs 를 한 번에 컴파일한다 (Add-Type -Path · 한 어셈블리) · 원본: hyper_hq tools/tray.ps1 · main 5de5fcc9
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;
namespace CSMTray {
  // 색 = 디자인 시스템 토큰 (라이트): 바탕 --paper · 올림 --s3 · 테두리 · 구분선 --rule · 글자 --ink · 흐림 --ink4
  public class Colors : ProfessionalColorTable {
    public static readonly Color Paper = ColorTranslator.FromHtml("#ffffff");
    public static readonly Color Hover = ColorTranslator.FromHtml("#ebe9e3");
    public static readonly Color Rule = ColorTranslator.FromHtml("#e7e4dc");
    public static readonly Color Ink = ColorTranslator.FromHtml("#1f1e1c");
    public static readonly Color Dim = ColorTranslator.FromHtml("#918e86");
    public override Color ToolStripDropDownBackground { get { return Paper; } }
    public override Color ImageMarginGradientBegin { get { return Paper; } }
    public override Color ImageMarginGradientMiddle { get { return Paper; } }
    public override Color ImageMarginGradientEnd { get { return Paper; } }
    public override Color MenuBorder { get { return Rule; } }
    public override Color MenuItemBorder { get { return Hover; } }
    public override Color MenuItemSelected { get { return Hover; } }
    public override Color MenuItemSelectedGradientBegin { get { return Hover; } }
    public override Color MenuItemSelectedGradientEnd { get { return Hover; } }
    public override Color SeparatorDark { get { return Rule; } }
    public override Color SeparatorLight { get { return Paper; } }
  }
  public class Renderer : ToolStripProfessionalRenderer {
    public Renderer() : base(new Colors()) { RoundedEdges = false; }
    // 상태 줄(못 누름) · 흐린 줄은 올려도 칠하지 않는다
    protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
      if ((e.Item.Tag as string) == "status" || !e.Item.Enabled) return;
      base.OnRenderMenuItemBackground(e);
    }
    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) {
      e.TextColor = e.Item.Enabled ? Colors.Ink : Colors.Dim;
      if (!e.Item.Enabled) {
        TextRenderer.DrawText(e.Graphics, e.Text, e.TextFont, e.TextRectangle, Colors.Dim, e.TextFormat);
        return;
      }
      base.OnRenderItemText(e);
    }
  }
  public static class Win {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int v, int size);
    [StructLayout(LayoutKind.Sequential)] struct PT { public int X, Y; }
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(PT p, int flags);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr mon, int type, out uint x, out uint y);
    // 화면마다 (-4 per-monitor v2 → -3 v1 → -2 시스템): 창을 그 화면의 지금 배율로 직접 그린다
    //   시스템(-2)만이면 프로세스가 뜰 때의 배율로 그리고, 그 뒤 배율이 다르면 (화면 설정 · 다른 화면 · 원격) Windows 가 그림째 늘려 흐리다 (FINDINGS 10.62)
    public static void DpiAware() {
      try {
        foreach (int v in new int[] { -4, -3, -2 }) if (SetProcessDpiAwarenessContext(new IntPtr(v))) break;
      } catch (EntryPointNotFoundException) { try { SetProcessDPIAware(); } catch { } }
      // 프로세스 값이 이미 정해져 못 바꿨어도 이 스레드가 만드는 창은 화면마다
      try { if (SetThreadDpiAwarenessContext(new IntPtr(-4)) == IntPtr.Zero) SetThreadDpiAwarenessContext(new IntPtr(-3)); } catch { }
    }
    // 주 화면(알림 영역 · 알림 창이 있는 곳)의 지금 배율 — 뜰 때 값(GetDeviceCaps)이 아니다 · DpiTest = 그 값으로 (-TestDpi · 시험)
    public static int DpiTest;
    public static int Dpi() {
      if (DpiTest > 0) return DpiTest;
      try {
        PT p; p.X = 0; p.Y = 0;
        uint x, y;
        if (GetDpiForMonitor(MonitorFromPoint(p, 1), 0, out x, out y) == 0 && x >= 48) return (int)x; // 1 = 없으면 주 화면 · 0 = 보이는 배율
      } catch { }
      using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) return (int)Math.Round(g.DpiX);
    }
    // Windows 11: 둥근 모서리 (떠 있는 메뉴 · 그 밖에서는 아무 일도 안 함)
    public static void Round(IntPtr h) {
      int v = 2;
      try { DwmSetWindowAttribute(h, 33, ref v, 4); } catch { }
    }
    // 세션 탭으로 가기 (SPEC 14.7): 방금 눌린 트레이가 다른 프로세스(데몬이 띄운 bin/focus-tab.ps1)에게 앞으로 가져오기를 허락한다 (다음 입력까지)
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
    public static bool AllowFg() { try { return AllowSetForegroundWindow(-1); } catch { return false; } }
    // 지금 띄워도 되나 — 전체 화면(2) · D3D 전체 화면(3) · 발표 모드(4) · 스토어 앱 전체 화면(7) 이면 기다린다
    [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
    public static bool CanShow() {
      try {
        int st;
        if (SHQueryUserNotificationState(out st) != 0) return true;
        return st != 2 && st != 3 && st != 4 && st != 7;
      } catch { return true; }
    }
    // 아이콘을 알림 영역처럼 그린다 (HICON 그대로 · -Render 용)
    [DllImport("user32.dll")] static extern bool DrawIconEx(IntPtr hdc, int x, int y, IntPtr h, int w, int hh, int step, IntPtr br, int flags);
    public static void DrawIcon(Graphics g, Icon i, int x, int y, int w, int h) {
      IntPtr hdc = g.GetHdc();
      try { DrawIconEx(hdc, x, y, i.Handle, w, h, 0, IntPtr.Zero, 3); } finally { g.ReleaseHdc(hdc); }
    }
  }
}
