// PC 트레이 C# — 알림 창 카드 하나 (색 · 그림자 · 그리기 · 움직임 · 누름)
//   bin/tray.ps1 이 뜰 때 bin/tray/*.cs 를 한 번에 컴파일한다 (Add-Type -Path · 한 어셈블리) · 원본: hyper_hq tools/tray.ps1 · main 5de5fcc9
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;
namespace CSMTray {
  // ───── 알림 창 (로컬 모드 · SPEC 15.1 · 사용자 요청 2026-11-28) ─────
  //   Windows 알림은 잘 안 보인다 → 화면과 같은 디자인 언어의 카드가 슬랙처럼 오른쪽 아래에 미끄러져 들어온다
  //   카드: 바탕 --float · 테두리 --rule · 모서리 12px · 그림자 --sh-pop (창 하나에 픽셀마다 투명도 · UpdateLayeredWindow)
  //     글꼴 = 화면 글꼴 Pretendard (bin/tray-font.js 가 WOFF2 를 풀어 둔 것 · 없으면 맑은 고딕) — 제목 SemiBold 15 · 내용 14 (두 줄까지) · 시각 12
  //     왼쪽 36px 아이콘 = 화면 선 아이콘 (bin/tray/toast): 답 대기 --pen-soft + --pen · 경고 --red-soft + --red · 그 밖 --s3 + --ink2
  //   올리면 시각 자리에 ✕ · 누르면 그 화면 + 닫힘 · 들어올 때 오른쪽에서 미끄러지며 · 닫힐 때 흐려지며 · 쌓인 것은 부드럽게 자리를 옮긴다
  //   새것이 아래 · 4개까지 · 같은 꼬리표는 바꿔 낌 · 답 대기 · 경고는 닫을 때까지 (답 대기는 답하면 Keep 이 닫음) · 그 밖은 20초 (올려 두면 멈춤)
  //   포커스를 뺏지 않는다 (떠도 · 눌러도) · 맨 위 · 작업 표시줄 · Alt+Tab 에 없음 · 전체 화면 동안은 기다림 (Win.CanShow)
  public class Palette {
    public Color Float, Rule, Ink, Ink2, Ink4, Pen, PenSoft, Red, RedSoft, Neutral, Hover, Bg, Shadow;
    public float Sh1, Sh2; // --sh-pop 두 겹의 진하기
    static Color H(string s) { return ColorTranslator.FromHtml(s); }
    public static bool DarkNow() {
      try {
        object v = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1);
        return v is int && (int)v == 0;
      } catch { return false; }
    }
    public static Palette Of(bool dark) {
      Palette p = new Palette();
      if (dark) {
        p.Float = H("#302e2b"); p.Rule = H("#34322e"); p.Ink = H("#edece7"); p.Ink2 = H("#c6c4bc"); p.Ink4 = H("#827f77");
        p.Pen = H("#e2895c"); p.PenSoft = H("#3c2a20"); p.Red = H("#ff94a0"); p.RedSoft = H("#3e2328"); p.Neutral = H("#36342f");
        p.Hover = H("#36342f"); p.Bg = H("#1a1917"); p.Shadow = Color.FromArgb(0, 0, 0); p.Sh1 = 0.45f; p.Sh2 = 0.30f;
      } else {
        p.Float = H("#ffffff"); p.Rule = H("#e8e5de"); p.Ink = H("#1c1b19"); p.Ink2 = H("#4f4d47"); p.Ink4 = H("#8b887f");
        p.Pen = H("#a9532e"); p.PenSoft = H("#f8ede6"); p.Red = H("#a01c36"); p.RedSoft = H("#fbe8eb"); p.Neutral = H("#efede8");
        p.Hover = H("#efede8"); p.Bg = H("#f3f1ec"); p.Shadow = Color.FromArgb(31, 30, 28); p.Sh1 = 0.12f; p.Sh2 = 0.06f;
      }
      return p;
    }
  }
  public class Card : Form {
    public string Title, Body, Time, Url, Key, IconName, Slot = ""; // Slot: 누르면 그 세션 탭으로 (없으면 주소)
    public int Kind; // 0 그 밖 · 1 답 대기 · 2 경고
    public bool Sticky, Hover, OverX, Leaving, Out;
    public int Remain = Stack.LifeSec;
    public int M; // 그림자 자리 (카드 둘레)
    public Rectangle Box { get; private set; } // 카드 (창 안 · 속성 — Form 은 참조로 마샬링해서 구조체 필드를 밖에서 읽으면 경고)
    readonly Palette pal;
    float s;
    Rectangle rAv, rText, rTitle, rTime, rX;
    Rectangle[] rLines;
    string[] lines;
    Bitmap bmp;
    IntPtr hbmp = IntPtr.Zero;
    // 움직임 (창 왼쪽 위 · 투명도 0 ~ 255)
    public double X, Y, A;
    double fx, fy, fa, tx, ty, ta;
    long t0;
    int dur;
    public bool Moving;
    public event EventHandler Picked; // 카드를 누름 (✕ 밖)
    public event EventHandler Dismissed; // ✕ · 오른쪽 단추
    int P(float v) { return (int)Math.Round(v * s); }
    static Rectangle Big(Rectangle r) { return new Rectangle(r.X * Gdi.K, r.Y * Gdi.K, r.Width * Gdi.K, r.Height * Gdi.K); }
    public Card(string title, string body, string time, string url, string key, int kind, bool sticky, string icon, float scale, Palette p) {
      Title = title ?? ""; Body = body ?? ""; Time = time ?? ""; Url = url ?? ""; Key = key ?? ""; Kind = kind; Sticky = sticky; IconName = icon ?? "bell";
      s = scale; pal = p;
      M = P(40);
      FormBorderStyle = FormBorderStyle.None;
      ShowInTaskbar = false;
      StartPosition = FormStartPosition.Manual;
      AutoScaleMode = AutoScaleMode.None;
      Text = "Session Manager";
      Cursor = Cursors.Hand;
      Measure();
      Size = new Size(Box.Width + 2 * M, Box.Height + 2 * M);
    }
    // 배율이 바뀜: 다시 재고 다시 그린다 (자리는 Stack.Layout)
    public void Rescale(float scale) {
      s = scale;
      M = P(40);
      Measure();
      Size = new Size(Box.Width + 2 * M, Box.Height + 2 * M);
      if (Out) Redraw();
    }
    void Measure() {
      int W = P(360), pad = P(14), av = P(36), gap = P(12);
      IntPtr dc = Gdi.CreateCompatibleDC(IntPtr.Zero);
      try {
        Stack.Fonts(s);
        int tw = W - pad - av - gap - pad;
        // 글꼴은 K배 크기다 (Gdi.K) — 재는 것도 그 크기로
        int timeW = Math.Max((Gdi.Width(dc, Stack.FSmall, Time) + Gdi.K - 1) / Gdi.K, P(24));
        lines = Body.Length > 0 ? Gdi.Lines(dc, Stack.FBody, Body, tw * Gdi.K, 2) : new string[0];
        int titleH = P(22), lineH = P(20);
        int textH = titleH + (lines.Length > 0 ? P(1) + lineH * lines.Length : 0);
        int H = Math.Max(pad + av + pad, pad + textH + pad);
        Box = new Rectangle(M, M, W, H);
        rAv = new Rectangle(M + pad, M + pad, av, av);
        int ty0 = lines.Length > 0 ? M + pad : M + (H - titleH) / 2;
        rText = new Rectangle(rAv.Right + gap, ty0, tw, textH);
        rTitle = new Rectangle(0, 0, tw - timeW - P(8), titleH); // rText 안
        rTime = new Rectangle(tw - timeW, 0, timeW, titleH);
        rLines = new Rectangle[lines.Length];
        for (int i = 0; i < lines.Length; i++) rLines[i] = new Rectangle(0, titleH + P(1) + lineH * i, tw, lineH);
        int xs = P(24);
        rX = new Rectangle(rText.Right - xs + P(4), rText.Top + (titleH - xs) / 2, xs, xs);
      } finally { Gdi.DeleteDC(dc); }
    }
    protected override CreateParams CreateParams {
      get {
        CreateParams cp = base.CreateParams;
        cp.ExStyle |= 0x80000 | 0x08000000 | 0x80 | 0x8; // LAYERED · NOACTIVATE · TOOLWINDOW(작업 표시줄 · Alt+Tab 에 없음) · TOPMOST (TopMost 속성은 창을 활성화해서 안 씀)
        return cp;
      }
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override void WndProc(ref Message m) {
      if (m.Msg == 0x21) { m.Result = new IntPtr(3); return; } // WM_MOUSEACTIVATE → MA_NOACTIVATE: 눌러도 포커스를 뺏지 않는다
      base.WndProc(ref m);
    }
    protected override void OnPaintBackground(PaintEventArgs e) { }
    protected override void OnPaint(PaintEventArgs e) { }

    // ── 그리기 (창 전체 = 그림자 + 카드 · 픽셀마다 투명도) ──
    static float[] BoxSizes(float sigma) {
      // 가우스 ≈ 상자 흐림 세 번
      double wIdeal = Math.Sqrt(12 * sigma * sigma / 3 + 1);
      int wl = (int)Math.Floor(wIdeal); if (wl % 2 == 0) wl--;
      int wu = wl + 2;
      double mIdeal = (12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4.0 * wl - 4);
      int m = (int)Math.Round(mIdeal);
      float[] r = new float[3];
      for (int i = 0; i < 3; i++) r[i] = ((i < m ? wl : wu) - 1) / 2f;
      return r;
    }
    static void BlurH(float[] src, float[] dst, int w, int h, int r) {
      float k = 1f / (2 * r + 1);
      for (int y = 0; y < h; y++) {
        int row = y * w; float acc = 0;
        for (int x = -r; x <= r; x++) if (x >= 0 && x < w) acc += src[row + x];
        for (int x = 0; x < w; x++) {
          dst[row + x] = acc * k;
          int a = x + r + 1, b = x - r;
          if (a < w) acc += src[row + a];
          if (b >= 0) acc -= src[row + b];
        }
      }
    }
    static void BlurV(float[] src, float[] dst, int w, int h, int r) {
      float k = 1f / (2 * r + 1);
      for (int x = 0; x < w; x++) {
        float acc = 0;
        for (int y = -r; y <= r; y++) if (y >= 0 && y < h) acc += src[y * w + x];
        for (int y = 0; y < h; y++) {
          dst[y * w + x] = acc * k;
          int a = y + r + 1, b = y - r;
          if (a < h) acc += src[a * w + x];
          if (b >= 0) acc -= src[b * w + x];
        }
      }
    }
    static float[] Gauss(float[] mask, int w, int h, float sigma) {
      float[] a = (float[])mask.Clone(), b = new float[mask.Length];
      foreach (float r in BoxSizes(sigma)) {
        int ri = Math.Max(0, (int)Math.Round(r));
        if (ri == 0) continue;
        BlurH(a, b, w, h, ri);
        BlurV(b, a, w, h, ri);
      }
      return a;
    }
    // 둥근 네모의 덮임 (0 ~ 1 · 가장자리 부드럽게)
    static float[] RoundMask(int w, int h, Rectangle r, float rad) {
      float[] m = new float[w * h];
      float cx = r.Left + r.Width / 2f, cy = r.Top + r.Height / 2f, hx = r.Width / 2f - rad, hy = r.Height / 2f - rad;
      for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
        float qx = Math.Abs(x + 0.5f - cx) - hx, qy = Math.Abs(y + 0.5f - cy) - hy;
        float ox = Math.Max(qx, 0), oy = Math.Max(qy, 0);
        float d = (float)Math.Sqrt(ox * ox + oy * oy) + Math.Min(Math.Max(qx, qy), 0) - rad;
        m[y * w + x] = Math.Min(1f, Math.Max(0f, 0.5f - d));
      }
      return m;
    }
    static GraphicsPath RoundPath(RectangleF r, float rad) {
      GraphicsPath p = new GraphicsPath();
      float d = rad * 2;
      p.AddArc(r.Left, r.Top, d, d, 180, 90);
      p.AddArc(r.Right - d, r.Top, d, d, 270, 90);
      p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
      p.AddArc(r.Left, r.Bottom - d, d, d, 90, 90);
      p.CloseFigure();
      return p;
    }
    public Bitmap Compose() {
      int W = Box.Width + 2 * M, H = Box.Height + 2 * M;
      float rad = P(12);
      // 그림자 --sh-pop: 0 12px 32px · 0 2px 6px (CSS 흐림 = 시그마 × 2)
      float[] mask = RoundMask(W, H, Box, rad);
      float[] g1 = Gauss(mask, W, H, 16 * s), g2 = Gauss(mask, W, H, 3 * s);
      int o1 = P(12), o2 = P(2);
      int[] px = new int[W * H];
      Color sc = pal.Shadow;
      for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        int y1 = y - o1, y2 = y - o2;
        float a1 = y1 >= 0 ? g1[y1 * W + x] * pal.Sh1 : 0, a2 = y2 >= 0 ? g2[y2 * W + x] * pal.Sh2 : 0;
        float a = a1 + a2 * (1 - a1);
        int ai = (int)Math.Round(a * 255);
        if (ai < 4) ai = 0; // 아주 옅은 끝은 버린다 — 투명한 곳은 눌림이 뒤 창으로 간다
        px[y * W + x] = (ai << 24) | (sc.R << 16) | (sc.G << 8) | sc.B;
      }
      Bitmap b = new Bitmap(W, H, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
      System.Drawing.Imaging.BitmapData bd = b.LockBits(new Rectangle(0, 0, W, H), System.Drawing.Imaging.ImageLockMode.WriteOnly, b.PixelFormat);
      for (int y = 0; y < H; y++) Marshal.Copy(px, y * W, new IntPtr(bd.Scan0.ToInt64() + (long)y * bd.Stride), W);
      b.UnlockBits(bd);
      using (Graphics g = Graphics.FromImage(b)) {
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        using (GraphicsPath cp = RoundPath(new RectangleF(Box.X, Box.Y, Box.Width, Box.Height), rad))
        using (SolidBrush fb = new SolidBrush(pal.Float)) g.FillPath(fb, cp);
        using (GraphicsPath bp = RoundPath(new RectangleF(Box.X + 0.5f, Box.Y + 0.5f, Box.Width - 1, Box.Height - 1), rad - 0.5f))
        using (Pen rp = new Pen(pal.Rule, 1f)) g.DrawPath(rp, bp);
        // 아이콘 칸
        Color avBg = Kind == 1 ? pal.PenSoft : Kind == 2 ? pal.RedSoft : pal.Neutral;
        Color avInk = Kind == 1 ? pal.Pen : Kind == 2 ? pal.Red : pal.Ink2;
        using (GraphicsPath ap = RoundPath(new RectangleF(rAv.X, rAv.Y, rAv.Width, rAv.Height), P(10)))
        using (SolidBrush ab = new SolidBrush(avBg)) g.FillPath(ab, ap);
        Bitmap ic = Stack.IconFor(IconName, P(20));
        if (ic != null) {
          int isz = P(20);
          Rectangle ir = new Rectangle(rAv.X + (rAv.Width - isz) / 2, rAv.Y + (rAv.Height - isz) / 2, isz, isz);
          using (System.Drawing.Imaging.ImageAttributes ia = new System.Drawing.Imaging.ImageAttributes()) {
            System.Drawing.Imaging.ColorMatrix cm = new System.Drawing.Imaging.ColorMatrix(new float[][] {
              new float[] { 0, 0, 0, 0, 0 }, new float[] { 0, 0, 0, 0, 0 }, new float[] { 0, 0, 0, 0, 0 }, new float[] { 0, 0, 0, 1, 0 },
              new float[] { avInk.R / 255f, avInk.G / 255f, avInk.B / 255f, 0, 1 } });
            ia.SetColorMatrix(cm);
            g.DrawImage(ic, ir, 0, 0, ic.Width, ic.Height, GraphicsUnit.Pixel, ia);
          }
        }
        // 글자 칸: 카드 바탕 위라 불투명 → GDI 로 K배 크게 그려서 줄여 붙인다 (Gdi.Shrink · 붙일 때는 픽셀 그대로)
        using (Bitmap big = new Bitmap(rText.Width * Gdi.K, rText.Height * Gdi.K, System.Drawing.Imaging.PixelFormat.Format24bppRgb)) {
          using (Graphics tg = Graphics.FromImage(big)) {
            tg.Clear(pal.Float);
            IntPtr dc = tg.GetHdc();
            try {
              Gdi.Draw(dc, Stack.FTitle, Title, Big(rTitle), pal.Ink, false);
              if (!Hover) Gdi.Draw(dc, Stack.FSmall, Time, Big(rTime), pal.Ink4, true);
              for (int i = 0; i < lines.Length; i++) Gdi.Draw(dc, Stack.FBody, lines[i], Big(rLines[i]), pal.Ink2, false);
            } finally { tg.ReleaseHdc(dc); }
          }
          using (Bitmap tb = Gdi.Shrink(big, rText.Width, rText.Height, Gdi.Lcd())) {
            InterpolationMode im = g.InterpolationMode;
            g.InterpolationMode = InterpolationMode.NearestNeighbor;
            g.DrawImage(tb, new Rectangle(rText.X, rText.Y, rText.Width, rText.Height), 0, 0, rText.Width, rText.Height, GraphicsUnit.Pixel);
            g.InterpolationMode = im;
          }
        }
        // ✕ (올렸을 때 · 시각 자리)
        if (Hover) {
          if (OverX) using (SolidBrush hb = new SolidBrush(pal.Hover)) g.FillEllipse(hb, rX);
          using (Pen pn = new Pen(OverX ? pal.Ink : pal.Ink4, Math.Max(1f, 1.4f * s))) {
            pn.StartCap = LineCap.Round; pn.EndCap = LineCap.Round;
            float c = rX.X + rX.Width / 2f, m = rX.Y + rX.Height / 2f, r = 4.5f * s;
            g.DrawLine(pn, c - r, m - r, c + r, m + r);
            g.DrawLine(pn, c - r, m + r, c + r, m - r);
          }
        }
      }
      return b;
    }
    // 그린 것을 창에 (투명도 · 자리) — 다시 그리지 않고 자리 · 투명도만 바꿀 때도
    void Render() {
      if (bmp != null) bmp.Dispose();
      if (hbmp != IntPtr.Zero) Gdi.DeleteObject(hbmp);
      bmp = Compose();
      hbmp = bmp.GetHbitmap(Color.FromArgb(0));
    }
    public void Push() {
      if (hbmp == IntPtr.Zero || !IsHandleCreated) return;
      IntPtr screen = Gdi.GetDC(IntPtr.Zero), mem = Gdi.CreateCompatibleDC(screen);
      IntPtr old = Gdi.SelectObject(mem, hbmp);
      Gdi.POINT at = new Gdi.POINT((int)Math.Round(X), (int)Math.Round(Y)), from = new Gdi.POINT(0, 0);
      Gdi.SIZE size = new Gdi.SIZE(bmp.Width, bmp.Height);
      Gdi.BLEND bl; bl.Op = 0; bl.Flags = 0; bl.Alpha = (byte)Math.Max(0, Math.Min(255, Math.Round(A))); bl.Format = 1;
      Gdi.UpdateLayeredWindow(Handle, screen, ref at, ref size, mem, ref from, 0, ref bl, 2);
      Gdi.SelectObject(mem, old);
      Gdi.DeleteDC(mem);
      Gdi.ReleaseDC(IntPtr.Zero, screen);
    }
    public void Redraw() { Render(); Push(); }
    public void Open(int x, int y) {
      X = x + P(28); Y = y; A = 0;
      Render();
      Bounds = new Rectangle((int)X, (int)Y, bmp.Width, bmp.Height);
      IntPtr made = Handle; // 창을 만든다 (아직 안 보임)
      Push();
      Show();
      Out = true;
      MoveTo(x, y, 255, 260);
    }
    public void MoveTo(double x, double y, double a, int ms) {
      fx = X; fy = Y; fa = A; tx = x; ty = y; ta = a;
      t0 = Stack.Now(); dur = Math.Max(1, ms); Moving = true;
      Stack.Animate();
    }
    // 한 번 움직임 → 끝났나
    public bool Step(long now) {
      double p = Math.Min(1.0, (now - t0) / (double)dur), e = 1 - Math.Pow(1 - p, 3); // ease-out
      X = fx + (tx - fx) * e; Y = fy + (ty - fy) * e; A = fa + (ta - fa) * e;
      Push();
      if (p >= 1) Moving = false;
      return !Moving;
    }
    public bool Over() { return Out && new Rectangle((int)X + Box.X, (int)Y + Box.Y, Box.Width, Box.Height).Contains(Cursor.Position); }
    protected override void OnMouseMove(MouseEventArgs e) {
      base.OnMouseMove(e);
      if (Leaving) return;
      bool h = Box.Contains(e.Location), o = h && rX.Contains(e.Location);
      if (h != Hover || o != OverX) { Hover = h; OverX = o; Redraw(); }
    }
    protected override void OnMouseLeave(EventArgs e) {
      base.OnMouseLeave(e);
      if (Hover && !Leaving) { Hover = false; OverX = false; Redraw(); }
    }
    protected override void OnMouseUp(MouseEventArgs e) {
      base.OnMouseUp(e);
      if (Leaving || !Box.Contains(e.Location)) return;
      EventHandler h = (e.Button == MouseButtons.Left && !rX.Contains(e.Location)) ? Picked : Dismissed;
      if (h != null) BeginInvoke(new MethodInvoker(delegate { h(this, EventArgs.Empty); })); // 닫기는 이 눌림을 다 처리한 뒤에
    }
    protected override void Dispose(bool disposing) {
      if (disposing && bmp != null) { bmp.Dispose(); bmp = null; }
      if (hbmp != IntPtr.Zero) { Gdi.DeleteObject(hbmp); hbmp = IntPtr.Zero; }
      base.Dispose(disposing);
    }
  }
}
