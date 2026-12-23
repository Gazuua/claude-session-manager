'use strict';
// 이 프로젝트의 색 (web/tone.css · DESIGN 2.2 · 디자인 v4): 눈대중이 아니라 계산으로 견준다 · 색을 옮겨 적은 곳(앱 · 트레이)이 화면과 같다
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
/** 토큰: 원본(tokens.css) 위에 tone.css 를 덮은 값 */
function tokens(dark) {
  const out = {};
  for (const f of ['web/tokens.css', 'web/tone.css'])
    for (const [, sel, body] of read(f).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const s = sel.trim();
      if (s !== ':root' && !(dark && s === ':root[data-theme="dark"]')) continue;
      for (const [, k, v] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[k] = v.trim();
    }
  return out;
}
function rgb(v, under) {
  const h = /^#([0-9a-f]{6})$/i.exec(v);
  if (h) return [0, 2, 4].map((i) => parseInt(h[1].slice(i, i + 2), 16));
  const [r, g, b, a] = /rgba\(([^)]+)\)/.exec(v)[1].split(',').map(Number);
  return [r, g, b].map((c, i) => c * a + under[i] * (1 - a));
}
const lum = (c) => c.map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

for (const dark of [false, true]) {
  const name = dark ? '다크' : '라이트';
  const t = tokens(dark);
  test(`${name}: 글자는 놓이는 면 어디서나 4.5:1 (고른 줄 · 올린 줄의 덧칠까지) · 점 · 막대는 3:1`, () => {
    // 덧칠이 놓이는 면: 고름(--sel)은 종이 위의 줄에만 · 떠 있는 것에는 올림(--hover)까지 · 바탕(레일)에는 먹색 글자뿐
    for (const [face, overs] of Object.entries({ bg: [null], paper: [null, 'hover', 'sel'], s2: [null, 'hover', 'sel'], float: [null, 'hover'] })) {
      const base = rgb(t[face]);
      for (const over of overs) {
        const bg = over ? rgb(t[over], base) : base;
        for (const ink of ['ink', 'ink2', 'ink3', 'pen', 'red']) {
          if (ink === 'pen' && face === 's2' && over) continue; // 옆 칸의 고른 줄 · 올린 줄에는 강조색 글자를 두지 않는다
          const r = ratio(rgb(t[ink]), bg);
          assert.ok(r >= 4.5, `--${ink} / --${face}${over ? ` + --${over}` : ''} = ${r.toFixed(2)}`);
        }
        assert.ok(ratio(rgb(t.green), bg) >= 3, `--green / --${face}`);
      }
    }
    for (const [fg, bg] of [['ink3', 'tag'], ['pri-fg', 'pri'], ['tip-fg', 'tip-bg'], ['on-accent', 'pen'], ['pen', 'pen-soft']]) assert.ok(ratio(rgb(t[fg]), rgb(t[bg])) >= 4.5, `--${fg} / --${bg} = ${ratio(rgb(t[fg]), rgb(t[bg])).toFixed(2)}`);
    // 막대: 채움(--ink4 · --ink2 · --red)이 바탕(--s3)과 갈린다 · 경고가 평소보다 진하다
    for (const face of ['paper', 's2']) assert.ok(ratio(rgb(t.ink4), rgb(t[face])) >= 3, `막대 / --${face}`);
    assert.ok(ratio(rgb(t.ink2), rgb(t.s3)) > ratio(rgb(t.ink4), rgb(t.s3)) + 1.5, '경고 단계가 평소와 갈린다');
  });
  test(`${name}: 면은 밝기로 갈린다 — 바탕 < 카드 ≤ 떠 있는 것 · 세그먼트의 고른 칸이 트랙보다 떠 보인다`, () => {
    const l = (k) => lum(rgb(t[k]));
    assert.ok(l('bg') < l('paper') && l('paper') <= l('float'));
    assert.ok(l('knob') > lum(rgb(t.sel, rgb(t.paper))) && l('knob') > lum(rgb(t.sel, rgb(t.float))));
  });
}

test('tone.css 는 색만 · 원본에 있는 이름만 (크기 · 새 이름은 두지 않는다) · 라이트에서 고친 면 · 글자는 다크에도 값이 있다', () => {
  const names = (f, sel) => {
    const s = read(f).replace(/\/\*[\s\S]*?\*\//g, '');
    const m = [...s.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((x) => x[1].trim() === sel);
    return [...m[2].matchAll(/--([\w-]+):/g)].map((x) => x[1]);
  };
  const base = new Set(names('web/tokens.css', ':root'));
  const light = names('web/tone.css', ':root');
  const dark = names('web/tone.css', ':root[data-theme="dark"]');
  for (const k of [...light, ...dark]) assert.ok(base.has(k) && !/^(fs|sp|h|r|lh|row)(-|$)/.test(k), k);
  assert.deepEqual(light.filter((k) => !dark.includes(k)), [], '라이트만 고치면 다크에 원본의 누런 값이 남는다');
});

test('색을 옮겨 적은 곳: 안드로이드 앱 · PC 트레이 (알림 창 · 메뉴)', () => {
  const [l, d] = [tokens(false), tokens(true)];
  const xml = (f) => Object.fromEntries([...read(f).matchAll(/<color name="(\w+)">(#[0-9a-f]{6})<\/color>/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const res = 'android/app/src/main/res/';
  for (const f of ['values/colors.xml', 'values-night/colors.xml']) for (const [, c] of read(res + f).matchAll(/<!--([\s\S]*?)-->/g)) assert.ok(!c.includes('--'), `${f}: XML 주석에 -- 를 쓰면 앱이 안 만들어진다`);
  assert.deepEqual([xml(`${res}values/colors.xml`).bg, xml(`${res}values/colors.xml`).pen], [l.paper, l.pen], '폰은 화면 전체가 종이 한 장 (위 · 아래 막대도)');
  assert.deepEqual([xml(`${res}values-night/colors.xml`).bg, xml(`${res}values-night/colors.xml`).pen], [d.paper, d.pen]);
  const cs = read('bin/tray/Card.cs');
  const [dk, lt] = /if \(dark\) \{([\s\S]*?)\} else \{([\s\S]*?)\n {6}\}/.exec(cs).slice(1);
  const pal = (s) => Object.fromEntries([...s.matchAll(/p\.(\w+) = H\("(#[0-9a-f]{6})"\)/g)].map((m) => [m[1], m[2]]));
  const want = (t) => ({ Float: t.float, Rule: t.rule, Ink: t.ink, Ink2: t.ink2, Ink4: t.ink4, Pen: t.pen, PenSoft: t['pen-soft'], Red: t.red, RedSoft: t['red-soft'], Neutral: t.s3, Hover: t.s3, Bg: t.bg });
  assert.deepEqual(pal(dk), want(d));
  assert.deepEqual(pal(lt), want(l));
  const menu = Object.fromEntries([...read('bin/tray/Menu.cs').matchAll(/Color (\w+) = ColorTranslator\.FromHtml\("(#[0-9a-f]{6})"\)/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(menu, { Paper: l.paper, Hover: l.s3, Rule: l.rule, Ink: l.ink, Dim: l.ink4 });
});
