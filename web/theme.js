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
    if (meta && document.body) meta.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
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
})();
