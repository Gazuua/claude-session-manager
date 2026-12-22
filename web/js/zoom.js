/* PC 화면 배율 (사용자 요청 2026-12-07 「hyper hq 처럼」 · DESIGN 2.6 · SPEC 14.3)
 * 원본: ..\hyper_hq\apps\web\app\src\shared\ui-zoom.js (main 85574493) — 배율 칸 [− 100% +] · Ctrl + 휠 · Ctrl + = / − / 0
 *  - 기기마다 값 하나 (localStorage csm.zoom · 기본 100%) — 원본은 화면마다 따로 기억하지만 이 프로젝트는 화면이 넷뿐이라 하나로. 숫자 누르기 · Ctrl 0 = 100%
 *  - 틀(#pc · 사이드바 · 화면 머리 · 본문 · 창)과 토스트에 CSS zoom. 폰 틀이면 1 (폰은 기기의 글자 크기를 따른다 · theme.js --fs-k)
 *    요소의 style 로 건다 (CSSOM) — 원본처럼 <style> 을 더하면 이 화면의 CSP(style-src 'self')가 막는다
 *  - 배율 때문에 어긋나는 것 둘을 여기서 한 번에 (원본 디자인 6.2.2):
 *    @media 의 폭 · 높이 기준에 배율을 곱한다 (쓸 수 있는 폭 = 창 ÷ 배율 · 원본 scaleMedia 그대로)
 *    화면 단위(vh · vw)를 배율로 나눈다 (`86vh` → `calc(86vh / var(--uiz, 1))` · 원본은 빌드가 바꾼다 — scopeCss.ts zoomUnits · 이 프로젝트는 빌드가 없어 읽은 뒤 한 번)
 *  - 폰 · PC 를 가르는 것은 창 폭 그대로다 (state.js isPhone — 스크립트의 matchMedia 는 여기서 바꾸지 않는다)
 *  - 코드에서 잴 때: getBoundingClientRect · clientX 는 보이는 px, style 에 넣는 값은 배율 전 px (reorder.js 가 나눈다) */
const KEY = 'csm.zoom';
const MIN = 0.7;
const MAX = 1.8;
export const clampZoom = (v) => Math.round(Math.min(MAX, Math.max(MIN, Number(v) || 1)) * 100) / 100;

function readSaved() {
  try {
    const v = localStorage.getItem(KEY);
    return v === null ? 1 : clampZoom(v);
  } catch {
    return 1;
  }
}

let saved = readSaved(); // 이 기기의 PC 배율
let pc = false; // 지금 PC 틀인가 (frame.js 가 알린다)
let z = 1; // 걸어 둔 배율

/** 조건 글자의 폭 · 높이 기준에 배율을 곱한다: (max-width: 800px) → 120% 면 (max-width: 960px).
 *  아래쪽 경계(min-… · >)는 「그 앞 값의 다음」으로 — 짝인 조건 사이에 틈이 생기지 않게 (원본 그대로) */
export const scaleQuery = (text, zoom) =>
  zoom === 1
    ? text
    : text.replace(/(\b(min|max)-(?:width|height)\s*:\s*|\b(?:width|height)\s*([<>])=?\s*)(\d*\.?\d+)px/g, (_m, head, mm, op, n) => {
        const lower = mm === 'min' || op === '>';
        return `${head}${lower ? Math.round((n - 1) * zoom) + 1 : Math.round(n * zoom)}px`;
      });

/** 화면 단위 길이를 배율로 나눈다 (원본 scopeCss.ts unzoom) — 이미 --uiz 로 손수 쓴 값은 그대로 */
const VIEW_UNIT = /(?<![\w.#]-?)(-?\d*\.?\d+)([dsl]?v(?:h|w|min|max))\b/g;
export const unzoom = (value) => (value.includes('--uiz') ? value : value.replace(VIEW_UNIT, 'calc($1$2 / var(--uiz, 1))'));

function walk(rules, fn) {
  for (const r of rules) {
    fn(r);
    if (r.cssRules) walk(r.cssRules, fn);
  }
}
function eachRule(fn) {
  for (const s of document.styleSheets || []) {
    try {
      walk(s.cssRules, fn);
    } catch {
      // 다른 출처의 스타일은 읽을 수 없다
    }
  }
}

/** 화면 단위 → 배율로 나눔: 스타일을 처음 읽었을 때 한 번 (규칙의 값을 바꿔 둔다 · --uiz 가 없는 곳은 1 이라 그대로) */
let unzoomed = false;
function unzoomSheets() {
  if (unzoomed) return;
  unzoomed = true;
  eachRule((r) => {
    if (!r.style || !r.selectorText) return;
    for (let i = 0; i < r.style.length; i++) {
      const p = r.style[i];
      const v = r.style.getPropertyValue(p);
      if (!/\dv/.test(v)) continue;
      const nv = unzoom(v);
      if (nv !== v) r.style.setProperty(p, nv, r.style.getPropertyPriority(p));
    }
  });
}

const mediaOrig = new Map(); // CSSMediaRule → { 원래 조건 · 걸어 둔 배율 } (배율을 바꿀 때마다 곱이 쌓이지 않게 늘 원래에서 다시)
function scaleMedia() {
  eachRule((r) => {
    if (typeof CSSMediaRule === 'undefined' || !(r instanceof CSSMediaRule)) return;
    let m = mediaOrig.get(r);
    if (!m) {
      m = { orig: r.media.mediaText, z: 1 };
      mediaOrig.set(r, m);
    }
    if (m.z === z) return;
    const next = scaleQuery(m.orig, z);
    if (next !== scaleQuery(m.orig, m.z)) r.media.mediaText = next; // 폭 · 높이 기준이 없는 조건(prefers-…)은 건드리지 않는다
    m.z = z;
  });
}

/** 배율 칸의 숫자 · 툴팁 */
function paintBox() {
  const v = document.getElementById('uizV');
  if (!v) return;
  v.textContent = `${Math.round(saved * 100)}%`;
  v.title = saved === 1 ? '배율' : '누르면 100%';
  v.classList.toggle('uiz-own', saved !== 1);
}

/** 한 요소의 사용자 지정 속성 (빈 값 = 지움) */
const setVar = (el, k, v) => {
  if (!el || !el.style || !el.style.setProperty) return;
  if (v) el.style.setProperty(k, v);
  else el.style.removeProperty(k);
};
function apply() {
  const next = pc ? saved : 1;
  if (next !== 1) unzoomSheets();
  z = next;
  const v = z === 1 ? '' : String(z);
  // 토스트는 틀 밖(index.html)이라 따로 · --uiz = 화면 단위를 나눌 값 · --uiz-doc = 문서(배율 밖)가 쓰는 배율 (굴릴 때 붙는 머리만큼 띄우기 · base.css scroll-padding-top)
  for (const el of [document.getElementById('pc'), document.getElementById('toast')]) {
    if (!el || !el.style) continue;
    el.style.zoom = v;
    setVar(el, '--uiz', v);
  }
  setVar(document.documentElement, '--uiz-doc', v);
  scaleMedia();
  paintBox();
}

function save(v) {
  saved = clampZoom(v);
  try {
    if (saved === 1) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(saved));
  } catch {
    // 막혀 있으면 이번만
  }
  apply();
}
const step = (d) => save(saved + d * 0.1);
/** Ctrl + 휠: 마우스 한 눈금(50 넘게) = 한 단계 · 터치패드 벌리기는 작은 값이 여러 번 온다 → 모아서 한 눈금마다 (하나하나 세면 끝까지 튄다 · 2026-12-22 리뷰) */
const NOTCH = 50;
let turned = 0;
let turnedAt = 0;
export function turn(dy, mode = 0, t = Date.now()) {
  if (t - turnedAt > 400 || dy * turned < 0) turned = 0;
  turnedAt = t;
  turned += mode ? Math.sign(dy) * NOTCH : dy;
  if (Math.abs(turned) < NOTCH) return 0;
  const d = turned < 0 ? 1 : -1;
  turned = 0;
  return d;
}

/** 틀이 바뀌었다 (frame.js buildFrame): PC 틀이면 기기의 배율 · 폰이면 1 · 배율 칸은 새로 그려졌으니 다시 채운다 */
export function setZoomFrame(isPc) {
  pc = isPc;
  apply();
}
/** 누름 · 휠 · 키 (main.js 가 한 번) — 폰 틀에서는 브라우저에 맡긴다 */
export function bindZoom() {
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('#uiz button');
    if (!b) return;
    e.stopPropagation();
    if (b.id === 'uizV') save(1);
    else step(Number(b.dataset.uiz));
  });
  window.addEventListener(
    'wheel',
    (e) => {
      if (!pc || !e.ctrlKey) return;
      e.preventDefault();
      const d = turn(e.deltaY, e.deltaMode);
      if (d) step(d);
    },
    { passive: false },
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (!pc || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === '=' || e.key === '+') step(1);
      else if (e.key === '-' || e.key === '_') step(-1);
      else if (e.key === '0') save(1);
      else return;
      e.preventDefault();
    },
    true,
  );
  // 다른 탭(같은 기기의 다른 창)에서 바꿨다
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      saved = readSaved();
      apply();
    }
  });
}
