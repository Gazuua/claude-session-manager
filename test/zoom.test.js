'use strict';
// PC 화면 배율 (web/js/zoom.js · 사용자 요청 2026-12-07 「hyper hq 처럼」 · SPEC 14.3 · DESIGN 2.6)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const WEB = path.join(__dirname, '..', 'web');
const read = (rel) => fs.readFileSync(path.join(WEB, rel), 'utf8');

/** 요소의 style (CSSOM 흉내) */
function fakeStyle() {
  const props = {};
  return {
    props,
    zoom: '',
    setProperty: (k, v) => (props[k] = v),
    removeProperty: (k) => delete props[k],
  };
}

let Z;
const els = { pc: { style: fakeStyle() }, toast: { style: fakeStyle() }, uizV: { textContent: '', title: '', classList: { on: false, toggle(_c, v) { this.on = v; } } } };
const root = { style: fakeStyle() };
const store = { 'csm.zoom': '1.2' };
test.before(async () => {
  globalThis.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] };
  globalThis.document = { getElementById: (id) => els[id] || null, documentElement: root, styleSheets: [] };
  Z = await import(pathToFileURL(path.join(WEB, 'js', 'zoom.js')).href);
});
test.after(() => {
  delete globalThis.localStorage;
  delete globalThis.document;
});

test('배율 범위: 70 ~ 180% · 0.01 단위 · 이상한 값은 100%', () => {
  assert.deepEqual([0.5, 2, 1.15, 1.2000001, 'x', null].map(Z.clampZoom), [0.7, 1.8, 1.15, 1.2, 1, 1]);
});

test('@media 의 폭 · 높이 기준에 배율을 곱한다 (쓸 수 있는 폭 = 창 ÷ 배율 · 짝인 조건 사이에 틈이 없다) — 폭이 없는 조건은 그대로', () => {
  assert.equal(Z.scaleQuery('(max-width: 800px)', 1.2), '(max-width: 960px)');
  assert.equal(Z.scaleQuery('(min-width: 601px)', 1.2), '(min-width: 721px)', '600 → 720 의 다음');
  assert.equal(Z.scaleQuery('(width > 600px)', 1.5), '(width > 900px)');
  assert.equal(Z.scaleQuery('(max-width: 800px)', 1), '(max-width: 800px)');
  assert.equal(Z.scaleQuery('(prefers-reduced-motion: reduce)', 1.3), '(prefers-reduced-motion: reduce)');
});

test('화면 단위(vh · vw · dvh)를 배율로 나눈다 — 이미 --uiz 로 쓴 값 · 이름 속의 글자는 그대로', () => {
  assert.equal(Z.unzoom('86vh'), 'calc(86vh / var(--uiz, 1))');
  assert.equal(Z.unzoom('min(420px, 92vw)'), 'min(420px, calc(92vw / var(--uiz, 1)))');
  assert.equal(Z.unzoom('calc(100dvh - 20px)'), 'calc(calc(100dvh / var(--uiz, 1)) - 20px)');
  assert.equal(Z.unzoom('calc(100vh / var(--uiz, 1))'), 'calc(100vh / var(--uiz, 1))');
  assert.equal(Z.unzoom('slide-5vh 0.2s'), 'slide-5vh 0.2s');
});

test('PC 틀이면 기기의 배율을 틀 · 토스트에 (CSSOM — <style> 은 CSP 가 막는다) · 폰 틀이면 1 · 숫자 칸', () => {
  Z.setZoomFrame(true);
  assert.deepEqual([els.pc.style.zoom, els.pc.style.props['--uiz'], els.toast.style.zoom, root.style.props['--uiz-doc']], ['1.2', '1.2', '1.2', '1.2']);
  assert.deepEqual([els.uizV.textContent, els.uizV.classList.on], ['120%', true]);
  Z.setZoomFrame(false);
  assert.deepEqual([els.pc.style.zoom, '--uiz' in els.pc.style.props, '--uiz-doc' in root.style.props], ['', false, false], '폰은 기기의 글자 크기를 따른다');
  assert.equal(els.uizV.textContent, '120%', '값은 그대로 (PC 로 돌아오면 다시)');
  assert.doesNotMatch(read('js/zoom.js'), /createElement\(\s*['"]style/, 'CSP style-src self');
});

test('누름 · 휠 · 키: − + 는 10% · 숫자 = 100% · Ctrl = / − / 0 · 폰 틀에서는 브라우저에 맡긴다', () => {
  const on = {};
  const add = (k, fn) => (on[k] = fn);
  globalThis.window = { addEventListener: add };
  document.addEventListener = add;
  try {
    Z.bindZoom();
    Z.setZoomFrame(true);
    const press = (id, d) => on.click({ target: { closest: () => ({ id, dataset: { uiz: d } }) }, stopPropagation() {} });
    press('', '1');
    assert.equal(store['csm.zoom'], '1.3');
    press('', '-1');
    press('', '-1');
    assert.equal(store['csm.zoom'], '1.1');
    let prevented = false;
    on.wheel({ ctrlKey: true, deltaY: -100, preventDefault: () => (prevented = true) });
    assert.deepEqual([store['csm.zoom'], prevented], ['1.2', true]);
    press('uizV');
    assert.equal('csm.zoom' in store, false, '100% 는 지운다');
    on.keydown({ ctrlKey: true, key: '=', preventDefault() {} });
    assert.equal(store['csm.zoom'], '1.1');
    on.keydown({ ctrlKey: true, key: '0', preventDefault() {} });
    assert.equal('csm.zoom' in store, false);
    Z.setZoomFrame(false);
    prevented = false;
    on.keydown({ ctrlKey: true, key: '=', preventDefault: () => (prevented = true) });
    on.wheel({ ctrlKey: true, deltaY: -100, preventDefault: () => (prevented = true) });
    assert.deepEqual(['csm.zoom' in store, prevented], [false, false]);
  } finally {
    delete globalThis.window;
  }
});

test('자리: PC 레일 바닥 (숫자 위 · − + 아래) · 좁은 레일은 숫자만 · 화면 파일 목록 · 순서 끌기는 보이는 px 를 배율로 나눈다', () => {
  const frame = read('js/frame.js');
  assert.match(frame, /<div class="sd-foot"><div class="sd-st">.*?<\/div>\$\{ZOOM_BOX\}<\/div><\/aside>/);
  assert.match(frame, /data-uiz="-1"[^>]*aria-label="축소"/);
  assert.match(frame, /setZoomFrame\(!phone\)/);
  const base = read('base.css');
  assert.match(base, /\.uiz #uizV \{\s*grid-column: 1 \/ -1;/);
  assert.match(base, /@media \(max-width: 800px\) \{[\s\S]*?\.side \.uiz button\[data-uiz\] \{\s*display: none;/);
  assert.match(read('index.html'), /<link rel="modulepreload" href="js\/zoom\.js">/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'server', 'http.js'), 'utf8'), /\['\/js\/zoom\.js', \['js\/zoom\.js', T\.js\]\]/);
  assert.match(read('js/reorder.js'), /const k = list\.currentCSSZoom \|\| 1;[\s\S]*?\/ k\}px/);
});

test('Ctrl + 휠: 마우스 한 눈금 = 한 단계 · 터치패드 벌리기(작은 값 여러 번)는 모아서 한 눈금마다 (리뷰 2026-12-22)', () => {
  let t = 10_000;
  const go = (dy, mode) => Z.turn(dy, mode, (t += 20));
  assert.deepEqual([go(-100), go(120), go(-3, 1)], [1, -1, 1], '마우스 (줄 단위로 주는 것도)');
  const pinch = Array.from({ length: 20 }, () => go(-6));
  assert.equal(pinch.filter((d) => d === 1).length, 2, '120 만큼 벌림 = 두 단계');
  assert.equal(go(6), 0, '방향을 바꾸면 처음부터');
  t += 1000;
  assert.deepEqual([go(-40), (t += 1000) && go(-40)], [0, 0], '한참 뒤의 것은 잇지 않는다');
});
