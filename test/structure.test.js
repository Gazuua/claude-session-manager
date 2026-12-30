'use strict';
/* 구조 검사 (src/README.md): 폴더 사이 의존 방향 · require 고리 없음 · 파일 크기 · README 에 모든 파일
 * 아래 층은 위 층을 모른다. 규칙을 바꾸려면 src/README.md 와 이 파일을 같이 고친다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const walkExt = (d, ext) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkExt(path.join(d, e.name), ext) : ext.some((x) => e.name.endsWith(x)) ? [path.join(d, e.name)] : []));
const walk = (d) => walkExt(d, ['.js']);
const files = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'bin'))];
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');
const code = (f) =>
  fs
    .readFileSync(f, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

/** 층 이름: src/lib/x.js → lib · src/config.js → config · bin/tab.js → bin */
const area = (r) => {
  const p = r.split('/');
  if (p[0] === 'bin') return 'bin';
  return p.length === 2 ? p[1].replace(/\.js$/, '') : p[1];
};
// 층마다 기댈 수 있는 층 (node: 모듈은 늘 됨)
const ALLOW = {
  lib: ['lib'],
  config: ['lib'],
  slots: ['lib', 'config'],
  claude: ['lib', 'config', 'slots', 'claude', 'win'],
  win: ['lib', 'config', 'slots', 'claude', 'win'],
  engine: ['lib', 'config', 'slots', 'claude', 'win', 'engine'],
  server: ['lib', 'config', 'slots', 'server'], // engine 은 monitor 객체로 받아 쓴다 (daemon.js 가 묶는다)
  daemon: null, // 묶는 곳: 무엇이든
  bin: null,
};
const MAX_LINES = 500; // 넘으면 나눌 때다 (monitor.js 가 960줄까지 커졌던 것)
// 글자 수도 본다 — 줄을 크게 합쳐 500줄 아래로 넣지 않게 (리뷰 2026-12-02 · tests-docs#5)
//   500줄 × 64자: src · bin · web/js 의 한 줄 평균 45자 · 빽빽한 큰 파일(api.js · slot-actions.js)이 60자 안팎 → 보통 줄로 500줄을 채운 크기
//   그래서 같은 줄 수의 보통 파일보다 40% 넘게 빽빽한 것만 잡는다 (499줄일 때의 monitor.js 21,000자는 이 한도로 안 걸린다 — 그건 줄 수 규칙이 잡았다)
//   줄 길이 120 ~ 180자로 환산하는 더 센 규칙은 지금 파일 몇 개가 바로 걸려서 두지 않았다
const MAX_CHARS = 32_000;
// 크기는 PowerShell · C# 도 (bin 의 .ps1 · .cs — 트레이가 1,473줄까지 커졌던 것 · 시험 밖이었다) · 의존 검사는 .js 만
const sized = [...files, ...walkExt(path.join(ROOT, 'bin'), ['.ps1', '.cs']), ...walk(path.join(ROOT, 'web', 'js'))];

const deps = (f) =>
  [...code(f).matchAll(/require\('(\.{1,2}\/[^']+)'\)/g)]
    .map((m) => path.resolve(path.dirname(f), m[1]))
    .filter((d) => d.endsWith('.js'));

test('모든 파일이 아는 층에 있다', () => {
  for (const f of files) assert.ok(area(rel(f)) in ALLOW, `${rel(f)}: 모르는 층 ${area(rel(f))} (src/README.md 에 먼저 정한다)`);
});

test('의존 방향: 아래 층은 위 층을 모른다', () => {
  for (const f of files) {
    const from = area(rel(f));
    const ok = ALLOW[from];
    if (!ok) continue;
    for (const d of deps(f)) {
      const to = area(rel(d));
      assert.ok(ok.includes(to), `${rel(f)} → ${rel(d)}: ${from} 은 ${to} 에 기대지 않는다`);
    }
  }
});

test('Windows 함수를 바로 부르는 코드(win/native · node:ffi)는 도우미 프로세스 둘(늘 떠 있는 것 · 한 번 하고 끝나는 것)만 읽는다 — 틀리면 프로세스째 죽으므로 데몬에 들어오면 안 된다 (SPEC 14.17)', () => {
  const native = (f) => rel(f).startsWith('src/win/native/');
  assert.ok(files.filter(native).length >= 5);
  for (const f of files) {
    const helper = ['bin/win-helper.js', 'bin/win-once.js'].includes(rel(f));
    if (!native(f) && !helper) for (const d of deps(f)) assert.ok(!native(d), `${rel(f)} → ${rel(d)}`);
    if (rel(f) !== 'src/win/native/ffi.js') assert.doesNotMatch(code(f), /require\('node:ffi'\)/, rel(f));
    if (!helper) assert.doesNotMatch(code(f), /require\([^)]*win-(helper|once)/, rel(f));
  }
});

test('require 고리가 없다', () => {
  const graph = new Map(files.map((f) => [f, deps(f).filter((d) => fs.existsSync(d))]));
  const state = new Map(); // 1 = 보는 중 · 2 = 끝
  const visit = (f, trail) => {
    if (state.get(f) === 2) return;
    assert.notEqual(state.get(f), 1, `고리: ${[...trail, f].map(rel).join(' → ')}`);
    state.set(f, 1);
    for (const d of graph.get(f) || []) visit(d, [...trail, f]);
    state.set(f, 2);
  };
  for (const f of files) visit(f, []);
});

test(`파일 하나는 ${MAX_LINES}줄 · ${MAX_CHARS.toLocaleString('en')}자까지 (src · bin · web/js — .ps1 · .cs 도)`, () => {
  assert.ok(sized.some((f) => f.endsWith('.ps1')) && sized.some((f) => f.endsWith('.cs')) && sized.some((f) => rel(f).startsWith('web/js/')), '세 곳 모두 본다');
  for (const f of sized) {
    const s = fs.readFileSync(f, 'utf8');
    const n = s.split('\n').length;
    assert.ok(n <= MAX_LINES, `${rel(f)}: ${n}줄 — 나눌 때다`);
    assert.ok(s.length <= MAX_CHARS, `${rel(f)}: ${s.length}자 — 줄을 합치지 말고 나눌 때다`);
  }
});

test('API · 데몬이 부르는 감시(monitor)의 메서드가 모두 있다 (monitor.js · monitor-api.js 로 나눠도 이름 그대로)', () => {
  const { Monitor } = require('../src/engine/monitor.js');
  const called = new Set();
  for (const f of ['src/server/api.js', 'src/daemon.js']) for (const m of code(path.join(ROOT, f)).matchAll(/\bmonitor\.(\w+)\(/g)) called.add(m[1]);
  assert.ok(called.size >= 10, `부르는 메서드를 실제로 찾았다 (${called.size})`);
  for (const name of called) assert.equal(typeof Monitor.prototype[name], 'function', `monitor.${name} 이 없다`);
});

test('src/README.md 에 src 의 모든 파일이 적혀 있다', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'src', 'README.md'), 'utf8');
  for (const f of files.filter((x) => rel(x).startsWith('src/'))) {
    const name = rel(f).slice('src/'.length);
    assert.ok(readme.includes(name), `src/README.md 에 ${name} 이 없다`);
  }
});

/* ───── 화면 모듈 (web/js · ES 모듈) ───── */
const WEBJS = path.join(ROOT, 'web', 'js');
const webFiles = walk(WEBJS);
const webDeps = (f) => [...fs.readFileSync(f, 'utf8').matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]/gm)].map((m) => path.resolve(path.dirname(f), m[1]));

test('화면 모듈: import 고리가 없다 (크기는 위 시험)', () => {
  assert.ok(webFiles.length >= 10);
  const graph = new Map(webFiles.map((f) => [f, webDeps(f)]));
  const state = new Map();
  const visit = (f, trail) => {
    if (state.get(f) === 2) return;
    assert.notEqual(state.get(f), 1, `고리: ${[...trail, f].map(rel).join(' → ')}`);
    state.set(f, 1);
    for (const d of graph.get(f) || []) visit(d, [...trail, f]);
    state.set(f, 2);
  };
  for (const f of webFiles) visit(f, []);
});

test('화면 모듈: 그리는 쪽(screens · dialogs · fmt · state)은 서버 · 동작 · 이벤트를 모른다', () => {
  const name = (f) => path.relative(WEBJS, f).split(path.sep).join('/');
  const pure = webFiles.filter((f) => /^(screens\/[^/]+|dialogs|fmt|state)\.js$/.test(name(f)));
  assert.ok(pure.length >= 7);
  for (const f of pure)
    for (const d of webDeps(f)) assert.ok(!/^(api|actions|events|frame|main)\.js$/.test(name(d)), `${rel(f)} → ${rel(d)}: 그리기만 하는 모듈은 서버 · 동작에 기대지 않는다`);
});
