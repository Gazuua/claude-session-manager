/* 테마 (DESIGN 2.2 · hyper_hq theme.ts 와 같은 규칙): 시스템 · 라이트 · 다크 — 기기마다 (localStorage csm.theme · 기본 시스템)
 * 첫 그림 전에 <html data-theme> 를 정해 깜빡이지 않게 · app.js 가 window.csmTheme 로 바꾼다 */
(function () {
  var KEY = 'csm.theme';
  function pref() {
    try {
      var v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : 'system';
    } catch (e) {
      return 'system';
    }
  }
  function sysDark() {
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function apply() {
    var p = pref();
    var t = p === 'system' ? (sysDark() ? 'dark' : 'light') : p;
    document.documentElement.setAttribute('data-theme', t);
    var meta = document.querySelector('meta[name="theme-color"]');
    // 브라우저의 위 막대: 화면 맨 위와 같은 면 — 폰은 종이(--paper · 위 띠) · PC 는 바탕
    var phone = !!(window.matchMedia && window.matchMedia('(max-width: 700px)').matches);
    if (meta && document.body) meta.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue(phone ? '--paper' : '--bg').trim());
    // 안드로이드 앱 (SPEC 14.14): 상태 표시줄 · 아래 줄의 바탕과 글자 색을 이 테마에 맞춘다
    try {
      if (window.csmApp && window.csmApp.theme) window.csmApp.theme(t);
    } catch (e) {
      // 앱이 아니면 없다
    }
  }
  function set(p) {
    try {
      if (p === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, p);
    } catch (e) {
      // 저장이 막혀도 이번에는 바뀜
    }
    apply();
  }
  apply();
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var on = function () {
      if (pref() === 'system') apply();
    };
    if (mq.addEventListener) mq.addEventListener('change', on);
  }
  window.csmTheme = { pref: pref, set: set, apply: apply };

  /* 폰 글자 크기 (2026-12-07 · hyper_hq 85574493 과 같은 길 · DESIGN 2.3): 앱(v1.2.6~)이 폰 설정의 글자 배율을 알려 주면 글자 토큰에 곱한다 (tokens.css --fs-k)
   * 앱은 WebView 확대를 끄고(textZoom 100) 있어서 이렇게 해야 폰 설정을 따른다 · 칸 폭 · 줄바꿈 기준도 커진 글자로 그린다
   * 첫 그림 전에 건다 · 앱이 다시 보일 때 다시 묻는다 (설정을 바꾸고 돌아옴) · 옛 앱 · 브라우저는 1 */
  function fontScale() {
    try {
      if (!window.csmApp || !window.csmApp.fontScale) return;
      var k = Number(window.csmApp.fontScale());
      if (k >= 0.5 && k <= 3) document.documentElement.style.setProperty('--fs-k', String(Math.round(k * 100) / 100));
    } catch (e) {
      // 앱이 아니면 없다
    }
  }
  fontScale();
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) fontScale();
  });
})();
