'use strict';
// 아래 시트를 끌어내려 닫기 (web/js/sheet.js · 폰 · 디자인 v4)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const WEB = path.join(__dirname, '..', 'web');
const css = fs.readFileSync(path.join(WEB, 'app.css'), 'utf8');
let P;
let S;
let phone = true;
const on = {};
test.before(async () => {
  globalThis.location = { hash: '' };
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  globalThis.window = { matchMedia: () => ({ matches: phone }) };
  globalThis.document = { addEventListener: (t, fn) => (on[t] = fn) };
  S = await import(pathToFileURL(path.join(WEB, 'js', 'state.js')).href);
  P = await import(pathToFileURL(path.join(WEB, 'js', 'sheet.js')).href);
});
test.after(() => ['location', 'localStorage', 'window', 'document'].forEach((k) => delete globalThis[k]));

const box = { style: {} };
/** 누른 요소: 닿는 선택자들 (closest 흉내) */
const at = (...hits) => ({ closest: (sel) => (hits.some((h) => sel.split(', ').includes(h)) ? box : null) });
const touch = (type, y, target, extra = {}) => on[type]({ type, target, touches: type.startsWith('touchend') ? [] : [{ clientY: y }], cancelable: true, preventDefault() {}, ...extra });

test('손잡이 · 머리에서만 시작한다 — 단추 · 스위치 · 입력 칸은 제 일 · 몸은 제 스크롤 · 확인 창은 해당 없음', () => {
  assert.equal(P.dragBox(at('.grab', '.sheet')), box);
  assert.equal(P.dragBox(at('.edm-h', '.edm')), box);
  assert.equal(P.dragBox(at('.ds-h', '.sheet', 'label')), null, '머리의 「전원」');
  assert.equal(P.dragBox(at('.sheet')), null, '몸');
  assert.equal(P.dragBox(at('.modal')), null);
  assert.equal(P.dragBox(null), null);
});

test('90px 를 넘기거나 빠르게 튕기면 닫는다 · 조금 끌면 제자리', () => {
  assert.deepEqual([P.letsGo(90, 900), P.letsGo(89, 900), P.letsGo(40, 50), P.letsGo(20, 10), P.letsGo(0, 1)], [true, false, true, false, false]);
});

test('손가락을 따라 내려오고 · 놓으면 닫거나 돌아온다 · 위로는 안 끌린다 · 보내는 중 · PC 에서는 안 한다', () => {
  let closed = 0;
  P.bindSheet(() => closed++);
  const grab = at('.grab', '.sheet');
  S.ui.layer = { kind: 'sheet' };
  touch('touchstart', 100, grab);
  let kept = 0;
  touch('touchmove', 140, grab, { preventDefault: () => kept++ });
  assert.deepEqual([box.style.transform, kept], ['translateY(40px)', 1], '뒤의 본문이 같이 구르지 않게');
  touch('touchmove', 60, grab);
  assert.equal(box.style.transform, '', '위로는 그대로');
  touch('touchmove', 210, grab);
  touch('touchend', 0, grab);
  assert.equal(closed, 1);
  touch('touchstart', 100, grab);
  touch('touchmove', 300, grab);
  on.touchcancel({ type: 'touchcancel', touches: [] });
  assert.deepEqual([closed, box.style.transform], [1, ''], '전화가 와서 끊긴 끌기는 닫지 않는다');
  for (const set of [() => (S.ui.layer.busy = true), () => ((S.ui.layer.busy = false), (phone = false)), () => ((phone = true), (S.ui.layer = null))]) {
    set();
    touch('touchstart', 100, grab);
    touch('touchmove', 300, grab);
    touch('touchend', 0, grab);
  }
  assert.equal(closed, 1);
});

test('끄는 중에 둘째 손가락이 닿으면 제자리로 (2026-12-23 리뷰 — 내려온 채 남아 저장 단추가 화면 밖이었다)', () => {
  const head = at('.edm-h', '.edm');
  phone = true;
  S.ui.layer = { kind: 'slot' };
  touch('touchstart', 100, head);
  touch('touchmove', 160, head);
  assert.equal(box.style.transform, 'translateY(60px)');
  on.touchstart({ type: 'touchstart', target: head, touches: [{ clientY: 160 }, { clientY: 500 }] });
  assert.equal(box.style.transform, '');
  touch('touchmove', 190, head);
  touch('touchend', 0, head);
  assert.equal(box.style.transform, '', '남은 손가락이 다시 끌지 않는다');
  S.ui.layer = null;
});

test('창마다 진짜 손잡이가 있고 (시트 · 편집 창 · 셸 목록 · 작은 팝업 — ::before 는 끌리지 않는다 · 2026-12-23 리뷰) · 올라오는 움직임은 처음 열 때만 (값이 바뀌어 다시 그릴 때마다 튀지 않게)', () => {
  const dialogs = fs.readFileSync(path.join(WEB, 'js', 'dialogs.js'), 'utf8');
  assert.equal((dialogs.match(/\$\{GRAB\}/g) || []).length, (dialogs.match(/class="(sheet|edm|pop)[ "]/g) || []).length);
  assert.match(css, /\.phone :is\(\.edm, \.pop-bg \.pop\)::before \{\s*content: none;/, '손잡이가 둘로 보이지 않게');
  assert.match(css, /\.pc :is\(\.edm, \.pop\) > \.grab \{\s*display: none;/, 'PC 창은 끌지 않는다');
  assert.match(css, /\.grab \{[^}]*touch-action: none;/);
  assert.match(css, /#layer\.ly-in \.sheet \{\s*animation: sheet-up/);
  assert.match(css, /\.phone #layer:not\(\.ly-in\) :is\(\.edm, \.pop\) \{\s*animation: none;/);
  assert.match(fs.readFileSync(path.join(WEB, 'js', 'frame.js'), 'utf8'), /classList\.toggle\('ly-in', !!L && first\)/);
});
