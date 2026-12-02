// PC 트레이 C# — 알림 창 묶음 (쌓기 · 자리 · 남는 시간 · 배율 · -Render 보기)
//   bin/tray.ps1 이 뜰 때 bin/tray/*.cs 를 한 번에 컴파일한다 (Add-Type -Path · 한 어셈블리) · 원본: hyper_hq tools/tray.ps1 · main 5de5fcc9
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Windows.Forms;
namespace CSMTray {
  public static class Stack {
    static readonly List<Card> cards = new List<Card>(); // 보이는 것 · 오래된 것부터
    static readonly List<Card> held = new List<Card>(); // 전체 화면이 끝나기를 기다림
    static readonly List<Card> leaving = new List<Card>(); // 사라지는 중
    static Timer life, anim;
    static readonly System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew();
    public static float Scale = 1f;
    public static string IconDir = "";
    public static int LifeSec = 20; // 남지 않는 것이 떠 있는 시간
    public static Action<string, string> Open; // 누르면 (그 화면 주소 · 슬롯 — 있으면 그 세션 탭으로)
    public const int Max = 4;
    public static IntPtr FTitle, FBody, FSmall;
    static float fontScale;
    static readonly Dictionary<string, Bitmap> icons = new Dictionary<string, Bitmap>();
    public static long Now() { return clock.ElapsedMilliseconds; }
    public static int Count { get { return cards.Count + held.Count; } }
    public static void Fonts(float s) {
      if (FTitle != IntPtr.Zero && fontScale == s) return;
      foreach (IntPtr f in new IntPtr[] { FTitle, FBody, FSmall }) if (f != IntPtr.Zero) Gdi.DeleteObject(f);
      FTitle = Gdi.Font(true, (int)Math.Round(15 * s) * Gdi.K);
      FBody = Gdi.Font(false, (int)Math.Round(14 * s) * Gdi.K);
      FSmall = Gdi.Font(false, (int)Math.Round(12 * s) * Gdi.K);
      fontScale = s;
    }
    // 아이콘 = 흰 선 PNG (tools/make-icons.js) · 그 크기 이상 중 가장 작은 것
    public static Bitmap IconFor(string name, int px) {
      int[] sizes = { 20, 25, 30, 35, 40 };
      int pick = 40;
      foreach (int n in sizes) if (n >= px) { pick = n; break; }
      string k = name + "-" + pick;
      Bitmap b;
      if (icons.TryGetValue(k, out b)) return b;
      try {
        string f = System.IO.Path.Combine(IconDir, k + ".png");
        b = System.IO.File.Exists(f) ? new Bitmap(new System.IO.MemoryStream(System.IO.File.ReadAllBytes(f))) : null;
      } catch { b = null; }
      icons[k] = b;
      return b;
    }
    static List<Card> All() { List<Card> a = new List<Card>(cards); a.AddRange(held); return a; }
    // 주 화면의 지금 배율로 — 바뀌었으면 떠 있는 카드도 그 배율로 다시 그리고 자리를 다시 잡는다 (새 카드가 올 때 · 떠 있는 동안 1초마다)
    public static bool Rescale() {
      float s = Win.Dpi() / 96f;
      if (s == Scale) return false;
      Scale = s;
      foreach (Card c in leaving.ToArray()) Dispose(c);
      foreach (Card c in All()) c.Rescale(s);
      Layout();
      return true;
    }
    public static void Add(string title, string body, string time, string url, string key, int kind, bool sticky, string icon, string slot) {
      Rescale();
      Card c = new Card(title, body, time, url, key, kind, sticky, icon, Scale, Palette.Of(Palette.DarkNow()));
      c.Slot = slot ?? "";
      c.Picked += delegate { string u = c.Url, sl = c.Slot; Close(c); if (Open != null && (u.Length > 0 || sl.Length > 0)) Open(u, sl); };
      c.Dismissed += delegate { Close(c); };
      if (c.Key.Length > 0) foreach (Card o in All()) if (o.Key == c.Key) Close(o, true);
      held.Add(c);
      if (life == null) {
        life = new Timer();
        life.Interval = 1000;
        life.Tick += delegate { Tick(); };
      }
      life.Start();
      Flush();
    }
    // 꼬리표가 prefix 로 시작하는데 live 에 없으면 닫는다 (그새 답한 답 대기)
    public static int Keep(string prefix, string[] live) {
      HashSet<string> set = new HashSet<string>(live ?? new string[0]);
      int n = 0;
      foreach (Card c in All()) if (c.Key.StartsWith(prefix, StringComparison.Ordinal) && !set.Contains(c.Key)) { Close(c); n++; }
      return n;
    }
    // 닫기: 보이던 것은 흐려지며 (now = 바로) · 남은 것은 자리를 옮긴다
    public static void Close(Card c) { Close(c, false); }
    public static void Close(Card c, bool now) {
      bool shown = cards.Remove(c);
      held.Remove(c);
      if (shown && c.Out && !now) {
        c.Leaving = true;
        leaving.Add(c);
        c.MoveTo(c.X + 16 * Scale, c.Y, 0, 180);
      } else Dispose(c);
      if (shown) Layout();
    }
    static void Dispose(Card c) {
      leaving.Remove(c);
      try { c.Close(); c.Dispose(); } catch { }
    }
    public static void Clear() { foreach (Card c in All()) Close(c, true); foreach (Card c in leaving.ToArray()) Dispose(c); }
    static void Flush() {
      if (held.Count == 0 || !Win.CanShow()) return;
      List<Card> fresh = new List<Card>(held);
      held.Clear();
      cards.AddRange(fresh);
      while (cards.Count > Max) {
        Card old = cards[0];
        fresh.Remove(old);
        Close(old);
      }
      Layout();
    }
    // 새것이 아래 · 카드 사이 8px · 작업 표시줄 위 16px
    static void Layout() {
      Rectangle wa = Screen.PrimaryScreen.WorkingArea;
      int m = (int)Math.Round(16 * Scale), gap = (int)Math.Round(8 * Scale);
      int bottom = wa.Bottom - m;
      for (int i = cards.Count - 1; i >= 0; i--) {
        Card c = cards[i];
        int x = wa.Right - m - c.Box.Width - c.Box.X, y = bottom - c.Box.Height - c.Box.Y;
        if (!c.Out) c.Open(x, y);
        else if (Math.Abs(c.Y - y) > 0.5 || Math.Abs(c.X - x) > 0.5 || c.A < 255) c.MoveTo(x, y, 255, 220);
        bottom -= c.Box.Height + gap;
      }
    }
    public static void Animate() {
      if (anim == null) {
        anim = new Timer();
        anim.Interval = 15;
        anim.Tick += delegate { Frame(); };
      }
      if (!anim.Enabled) anim.Start();
    }
    static void Frame() {
      long now = Now();
      bool any = false;
      foreach (Card c in cards.ToArray()) if (c.Moving) { c.Step(now); any |= c.Moving; }
      foreach (Card c in leaving.ToArray()) {
        if (c.Step(now)) Dispose(c);
        else any = true;
      }
      if (!any) anim.Stop();
    }
    static void Tick() {
      Rescale();
      Flush();
      foreach (Card c in cards.ToArray()) {
        if (c.Sticky) continue;
        if (c.Over()) { if (c.Remain < 5) c.Remain = 5; continue; }
        if (--c.Remain <= 0) Close(c);
      }
      if (Count == 0) life.Stop();
    }
    // -Render: 화면에 띄우지 않고 그림으로 (라이트 · 다크 나란히 · 바탕 = --bg · 첫 카드는 올린 모양)
    public static Bitmap Preview(string[] titles, string[] bodies, string[] times, int[] kinds, string[] iconNames) {
      List<Bitmap> cols = new List<Bitmap>();
      foreach (bool dark in new bool[] { false, true }) {
        Palette p = Palette.Of(dark);
        List<Bitmap> imgs = new List<Bitmap>();
        int w = 0, h = 0, gap = (int)Math.Round(8 * Scale), pad = (int)Math.Round(16 * Scale);
        for (int i = 0; i < titles.Length; i++) {
          using (Card c = new Card(titles[i], bodies[i], times[i], "", "", kinds[i], false, iconNames[i], Scale, p)) {
            if (i == 0) { c.Hover = true; c.OverX = false; }
            Bitmap b = c.Compose();
            imgs.Add(b);
            w = Math.Max(w, c.Box.Width);
            h += c.Box.Height + gap;
          }
        }
        int M = (imgs[0].Width - w) / 2;
        Bitmap col = new Bitmap(w + 2 * pad + 2 * M, h - gap + 2 * pad + 2 * M);
        using (Graphics g = Graphics.FromImage(col)) {
          g.Clear(p.Bg);
          int y = pad;
          foreach (Bitmap b in imgs) {
            g.DrawImageUnscaled(b, pad, y);
            y += b.Height - 2 * M + gap;
            b.Dispose();
          }
        }
        cols.Add(col);
      }
      Bitmap all = new Bitmap(cols[0].Width + cols[1].Width, Math.Max(cols[0].Height, cols[1].Height));
      using (Graphics g = Graphics.FromImage(all)) {
        g.DrawImageUnscaled(cols[0], 0, 0);
        g.DrawImageUnscaled(cols[1], cols[0].Width, 0);
      }
      foreach (Bitmap b in cols) b.Dispose();
      return all;
    }
  }
}
