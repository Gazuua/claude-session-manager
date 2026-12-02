// PC 트레이 C# — 알림 창 글자 (GDI 로 크게 그려 줄이기 · 글꼴 · 레이어 창 API)
//   bin/tray.ps1 이 뜰 때 bin/tray/*.cs 를 한 번에 컴파일한다 (Add-Type -Path · 한 어셈블리) · 원본: hyper_hq tools/tray.ps1 · main 5de5fcc9
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
namespace CSMTray {
  // 글자 = GDI 로 K배 크게 그려서 줄인다 (FINDINGS 10.63 — GDI 가 그 크기에 바로 그린 회색조 글자는 획이 뭉개져 브라우저가 그린 같은 글자보다 흐리다)
  //   줄이기 = 세로는 고르게 · 가로는 화면의 부화소(R · G · B)까지 (브라우저 · Windows 의 ClearType 과 같은 방식 — Windows 설정을 따른다 · 꺼져 있으면 회색조)
  //   굵기마다 이름이 붙은 글꼴 — 가변 글꼴의 SemiBold 를 GDI 는 「Pretendard Variable SemiBold」로 본다
  public static class Gdi {
    public const int K = 6; // 한 픽셀을 가로 6 × 세로 6 으로 (부화소 하나에 가로 둘)
    static readonly int[] Fir = { 8, 77, 86, 77, 8 }; // 부화소 다섯에 걸친 무게 (합 256 · 색 번짐을 누른다)
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint p, out uint v, uint f);
    // Windows 의 글자 다듬기 설정: 0 회색조 · 1 ClearType RGB · 2 ClearType BGR
    public static int Lcd() {
      try {
        uint on, type, order;
        if (!SystemParametersInfo(0x004A, 0, out on, 0) || on == 0) return 0;
        if (!SystemParametersInfo(0x200A, 0, out type, 0) || type != 2) return 0;
        if (!SystemParametersInfo(0x2012, 0, out order, 0)) return 1;
        return order == 0 ? 2 : 1;
      } catch { return 0; }
    }
    // K배로 그린 것(24비트 · 폭 w×K · 높이 h×K)을 w × h 로
    public static Bitmap Shrink(Bitmap big, int w, int h, int lcd) {
      Bitmap res = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format24bppRgb);
      int W = w * K, per = K / 3;
      System.Drawing.Imaging.BitmapData sd = big.LockBits(new Rectangle(0, 0, W, h * K), System.Drawing.Imaging.ImageLockMode.ReadOnly, System.Drawing.Imaging.PixelFormat.Format24bppRgb);
      byte[] sb = new byte[sd.Stride * sd.Height];
      Marshal.Copy(sd.Scan0, sb, 0, sb.Length);
      big.UnlockBits(sd);
      System.Drawing.Imaging.BitmapData dd = res.LockBits(new Rectangle(0, 0, w, h), System.Drawing.Imaging.ImageLockMode.WriteOnly, System.Drawing.Imaging.PixelFormat.Format24bppRgb);
      byte[] db = new byte[dd.Stride * h];
      int[] col = new int[W * 3]; // 열마다 K줄의 합 (채널 B · G · R)
      for (int y = 0; y < h; y++) {
        Array.Clear(col, 0, col.Length);
        for (int j = 0; j < K; j++) {
          int row = (y * K + j) * sd.Stride;
          for (int i = 0; i < W * 3; i++) col[i] += sb[row + i];
        }
        for (int x = 0; x < w; x++) for (int c = 0; c < 3; c++) {
          int acc = 0, div;
          if (lcd == 0) {
            for (int q = 0; q < K; q++) acc += col[(x * K + q) * 3 + c];
            div = K * K;
          } else {
            // 이 채널의 부화소 자리 (메모리 순서 c: 0 B · 1 G · 2 R) 를 가운데로 부화소 다섯
            int at = x * K + (lcd == 1 ? 2 - c : c) * per;
            for (int d = -2; d <= 2; d++) for (int q = 0; q < per; q++) {
              int X = at + d * per + q;
              acc += Fir[d + 2] * col[(X < 0 ? 0 : X >= W ? W - 1 : X) * 3 + c];
            }
            div = 256 * per * K;
          }
          db[y * dd.Stride + x * 3 + c] = (byte)((acc + div / 2) / div);
        }
      }
      Marshal.Copy(db, 0, dd.Scan0, db.Length);
      res.UnlockBits(dd);
      return res;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class LOGFONT {
      public int lfHeight, lfWidth, lfEscapement, lfOrientation, lfWeight;
      public byte lfItalic, lfUnderline, lfStrikeOut, lfCharSet, lfOutPrecision, lfClipPrecision, lfQuality, lfPitchAndFamily;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string lfFaceName;
    }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int W, H; public SIZE(int w, int h) { W = w; H = h; } }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; public POINT(int x, int y) { X = x; Y = y; } }
    [StructLayout(LayoutKind.Sequential)] public struct BLEND { public byte Op, Flags, Alpha, Format; }
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateFontIndirect(LOGFONT lf);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
    [DllImport("gdi32.dll")] static extern int SetTextColor(IntPtr dc, int c);
    [DllImport("gdi32.dll")] static extern int SetBkMode(IntPtr dc, int m);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int DrawText(IntPtr dc, string s, int n, ref RECT r, uint f);
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern bool GetTextExtentExPoint(IntPtr dc, string s, int n, int max, out int fit, int[] dx, out SIZE sz);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("user32.dll")] public static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, ref POINT at, ref SIZE size, IntPtr src, ref POINT from, int key, ref BLEND blend, int flags);
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern int AddFontResourceEx(string f, uint fl, IntPtr r);
    public static string Face = "Malgun Gothic", FaceBold = "Malgun Gothic";
    public static int WeightBold = 700;
    public static bool Pretendard;
    // 이 프로세스에만 (FR_PRIVATE) — 설치하지 않는다
    public static bool LoadFont(string ttf) {
      try {
        if (string.IsNullOrEmpty(ttf) || !System.IO.File.Exists(ttf) || AddFontResourceEx(ttf, 0x10, IntPtr.Zero) <= 0) return false;
      } catch { return false; }
      Face = "Pretendard Variable"; FaceBold = "Pretendard Variable SemiBold"; WeightBold = 600; Pretendard = true;
      return true;
    }
    public static IntPtr Font(bool bold, int px) {
      LOGFONT lf = new LOGFONT();
      lf.lfHeight = -px; lf.lfWeight = bold ? WeightBold : 400; lf.lfCharSet = 1; lf.lfQuality = 4; lf.lfFaceName = bold ? FaceBold : Face; // 회색조로 크게 (→ Shrink · GDI 의 ClearType 은 메모리 그림에서 글자 색 · 굵기가 틀어진다)
      return CreateFontIndirect(lf);
    }
    public static int Width(IntPtr dc, IntPtr font, string s) {
      if (s.Length == 0) return 0;
      IntPtr old = SelectObject(dc, font);
      int fit; SIZE sz;
      GetTextExtentExPoint(dc, s, s.Length, 0, out fit, null, out sz);
      SelectObject(dc, old);
      return sz.W;
    }
    public static int Fit(IntPtr dc, IntPtr font, string s, int max) {
      IntPtr old = SelectObject(dc, font);
      int fit; SIZE sz;
      GetTextExtentExPoint(dc, s, s.Length, max, out fit, null, out sz);
      SelectObject(dc, old);
      return fit;
    }
    // 한 줄 · 넘치면 … · 세로 가운데
    public static void Draw(IntPtr dc, IntPtr font, string s, Rectangle r, Color c, bool right) {
      IntPtr old = SelectObject(dc, font);
      SetBkMode(dc, 1);
      SetTextColor(dc, c.R | (c.G << 8) | (c.B << 16));
      RECT rc; rc.L = r.Left; rc.T = r.Top; rc.R = r.Right; rc.B = r.Bottom;
      DrawText(dc, s, -1, ref rc, 0x20u | 0x04u | 0x800u | 0x8000u | (right ? 0x02u : 0u)); // SINGLELINE · VCENTER · NOPREFIX · END_ELLIPSIS
      SelectObject(dc, old);
    }
    // 두 줄까지: 띄어쓰기에서 끊고 (없으면 글자에서) 마지막 줄은 …
    public static string[] Lines(IntPtr dc, IntPtr font, string text, int width, int max) {
      List<string> res = new List<string>();
      string rest = (text ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
      while (rest.Length > 0 && res.Count < max) {
        if (res.Count == max - 1) { res.Add(rest); break; }
        int fit = Fit(dc, font, rest, width);
        if (fit >= rest.Length) { res.Add(rest); break; }
        if (fit < 1) fit = 1;
        int sp = rest.LastIndexOf(' ', fit);
        int cut = sp > fit / 2 ? sp : fit;
        res.Add(rest.Substring(0, cut).TrimEnd());
        rest = rest.Substring(cut).TrimStart();
      }
      return res.ToArray();
    }
  }
}
