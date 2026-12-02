'use strict';
/* 기능 모듈이 감시(m)의 무엇을 쓰는지: 생성자 주석 = 코드 (리뷰 2026-12-02 arch#2 — 주석 7곳이 코드와 달랐다)
 * 기능 모듈은 감시 객체를 통째로 받아서, 무엇에 기대는지는 생성자 주석으로만 안다 → 그 주석이 코드와 같은지 본다
 * 주석 모양: 생성자 바로 위 JSDoc 첫 줄 「m: 감시(monitor) — a · b(설명) · c」 ({ monitor } 로 받으면 「monitor: 감시 — …」) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'src', 'engine');
const code = (c) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

/** 코드가 쓰는 감시의 칸: this.m.x · m.x (const m = this.m · 감시를 받는 함수) · monitor.x */
function used(src) {
  const c = code(src);
  const out = new Set();
  for (const re of [/\bthis\.m\.(\w+)/g, /(?<![.\w])m\.(\w+)/g, /(?<![.\w])monitor\.(\w+)/g]) for (const x of c.matchAll(re)) out.add(x[1]);
  return out;
}

/** 생성자 주석이 적은 칸 (괄호 안은 설명) — 감시를 받는 생성자가 없으면 null */
function listed(src) {
  const i = src.search(/\n\s*constructor\((m\b|\{ monitor\b)/);
  if (i < 0) return null;
  const head = src.slice(0, i);
  const doc = head.slice(head.lastIndexOf('/**'));
  const line = /(?:m: 감시\(monitor\)|monitor: 감시) — ([^\n]*)/.exec(doc);
  if (!line) return new Set();
  const list = line[1]
    .replace(/\*\/.*$/, '')
    .replace(/\([^)]*\)/g, '')
    .split('·')
    .map((x) => x.trim());
  return new Set(list.filter(Boolean));
}

test('기능 모듈의 생성자 주석은 감시(m)에서 쓰는 것을 빠짐없이 · 더하지 않고 적는다', () => {
  let n = 0;
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(DIR, f), 'utf8');
    const want = listed(src);
    if (!want) continue;
    n++;
    assert.ok(want.size, `${f}: 생성자 위에 「m: 감시(monitor) — …」 주석`);
    assert.deepEqual([...want].sort(), [...used(src)].sort(), `${f}: 생성자 주석 ↔ 코드`);
  }
  assert.ok(n >= 18, `기능 모듈을 실제로 읽었다 (${n})`);
});

test('주석 읽기: 괄호 안 설명 · 둘째 줄은 칸이 아니다', () => {
  const src = '/** m: 감시(monitor) — cfg · slots(바꾸면 · 다시) · now\n *  fn: 바깥 (a · b) */\n  constructor(m, fn) {}';
  assert.deepEqual([...listed(src)], ['cfg', 'slots', 'now']);
  assert.deepEqual([...used('const m = this.m; m.cfg; this.m.now(); x.m.no; monitor.slots; // m.not\n')].sort(), ['cfg', 'now', 'slots']);
});
