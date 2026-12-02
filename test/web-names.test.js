'use strict';
/* 화면 · 서버에 두 벌인 이름 · 값 목록이 같은가 (arch#5 2026-12-02 · 전에는 「…와 같다」 주석뿐이었다)
 * 화면 모듈(web/js · 그리는 쪽)을 node 에서 불러 서버 상수와 견준다 — 한쪽 이름만 바꾸면 서버 로그 · 화면 · 트레이가 서로 다른 말을 한다
 * 서버가 내보내지 않는 상수는 파일에서 그 줄을 읽는다 (constIn) — 옮기거나 내보내면 여기를 고친다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web', 'js');

/** 화면 모듈: "type": "module" 폴더에 복사해서 읽는다 (그리는 모듈은 window · location · localStorage 만 본다) */
let dir = null;
async function web(rel) {
  if (!dir) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-webnames-'));
    fs.cpSync(WEB, path.join(dir, 'js'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
    globalThis.window = { hqIcon: () => '', matchMedia: () => ({ matches: false }) };
    globalThis.location = { hash: '' };
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });
  }
  return import(pathToFileURL(path.join(dir, 'js', rel)).href);
}
test.after(() => dir && fs.rmSync(dir, { recursive: true, force: true }));

/** 서버 파일의 내보내지 않는 상수 하나 (`const 이름 = 값;` · 값은 객체 · 배열 · new Set) → 보통 값 (함수는 빠진다 · Set 은 배열) */
function constIn(rel, name) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const m = new RegExp(`^const ${name} = ([\\s\\S]*?);[ \\t]*(?://[^\\n]*)?$`, 'm').exec(src);
  assert.ok(m, `${rel}: const ${name} 이 없다 — 옮겼거나 내보냈으면 이 시험을 고친다`);
  return JSON.parse(vm.runInNewContext(`JSON.stringify(((x) => (x instanceof Set ? [...x] : x))(${m[1]}))`));
}
const keys = (o) => Object.keys(o);
const labels = (o, f = (v) => v) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));

test('한도 이름 · 사용량 주기: state.js LIMIT = lib/limits.js LIMIT_NAME · watch.js USE_WINDOW = WINDOW', async () => {
  const { LIMIT_NAME, WINDOW } = require('../src/lib/limits.js');
  assert.deepEqual((await web('state.js')).LIMIT, LIMIT_NAME);
  assert.deepEqual((await web('watch.js')).USE_WINDOW, WINDOW);
});

test('상태 이름: state.js ST = 서버 views.js statusOf 가 내는 이름 · 글자는 트레이 tray.ps1 ST_TEXT 와 같다', async () => {
  const { ST } = await web('state.js');
  const { statusOf } = require('../src/engine/views.js');
  const made = new Set([...String(statusOf).matchAll(/return ([^;]+);/g)].flatMap((m) => [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1])));
  assert.ok(made.size >= 8, `statusOf 의 이름 ${[...made]}`);
  assert.deepEqual(keys(ST).sort(), [...made].sort(), '서버가 내는 상태 이름마다 화면 글자가 있다 (새 상태는 ST 에 · src/README 「새 상태 이름」)');
  const tray = /\$ST_TEXT = @\{([^}]*)\}/.exec(fs.readFileSync(path.join(ROOT, 'bin', 'tray.ps1'), 'utf8'));
  assert.ok(tray, 'bin/tray.ps1 의 $ST_TEXT');
  assert.deepEqual(Object.fromEntries([...tray[1].matchAll(/(\w+) = '([^']*)'/g)].map((m) => [m[1], m[2]])), labels(ST, (v) => v[0]));
});

test('모델 · effort · 자동 압축 · 쉴 때 압축의 선택지: 화면 = 서버 검사 (slots.js · config 기본값 · claude/models.js)', async () => {
  const { MODELS, FAMILY, EFFORTS, WINDOWS } = await web('state.js');
  const { IDLE_NAME } = await web('screens/menus.js');
  const { MODEL_POLICIES, EFFORT_POLICIES, IDLE_COMPACT } = require('../src/slots.js');
  assert.deepEqual(MODELS, MODEL_POLICIES);
  assert.deepEqual(EFFORTS, EFFORT_POLICIES);
  assert.deepEqual(keys(IDLE_NAME), IDLE_COMPACT);
  assert.deepEqual(IDLE_NAME, constIn('src/engine/slot-actions.js', 'IDLE_TEXT'), '쉴 때 압축의 이름 (화면 · 서버 로그)');
  assert.deepEqual(FAMILY, require('../src/claude/models.js').FAMILY_LABEL);
  assert.deepEqual(WINDOWS, require('../src/config.js').buildConfig({ dryRun: true }).autocompactWindows);
});

test('이어서 진행 · 알림 묶음 · 작업 명령 · 로그 종류 · 자원 주기: 화면 = 서버', async () => {
  const { RESUME_RS, PUSH_GROUP, CMD_LABEL, LOG_KINDS, RES_EVERY } = await web('state.js');
  assert.deepEqual(
    RESUME_RS.map(([k]) => k),
    require('../src/engine/state.js').RESUME_ON_RESTART,
  );
  assert.deepEqual(keys(PUSH_GROUP), require('../src/engine/notify.js').GROUPS);
  assert.deepEqual(PUSH_GROUP, constIn('src/engine/notify.js', 'GROUP_LABEL'), '알림 묶음 이름 (설정의 줄 · 서버 로그)');
  assert.deepEqual(CMD_LABEL, labels(constIn('src/engine/commands.js', 'CMDS'), (c) => c.label), '작업 명령 이름 (토스트 · 서버 로그)');
  const kinds = constIn('src/server/api.js', 'KINDS');
  for (const [k] of LOG_KINDS) if (k !== 'all' && k !== 'warn') assert.ok(kinds.includes(k), `로그 종류 ${k}: 서버가 거르지 않는다 (api.js KINDS)`);
  assert.deepEqual(RES_EVERY, constIn('src/server/api.js', 'RES_EVERY'));
});

/** 아직 안 고친 것 (맡은 갈래가 다르다 · 2026-12-02) — export 를 빼면 여기서도 지운다 */
const LATER = new Set(['frame.js focusKey', 'frame.js refocus', 'screens/menus.js menuUp']);

test('화면 모듈의 export 는 다른 파일이나 시험이 쓴다 (arch#10 — 안 쓰는 이름 · 세 번째 사본이 남아 바꿀 때 헷갈렸다 · fmt.js acLabel)', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(js|html)$/.test(e.name) ? [path.join(d, e.name)] : []));
  // 쓰는 곳: 화면 전부(HTML · sw.js 처럼 web/js 밖도) · 시험 · 도구 — 이 파일은 빼고 (위의 LATER 가 이름을 적는다)
  const pool = ['web', 'test', 'tools'].flatMap((d) => walk(path.join(ROOT, d))).filter((f) => f !== __filename).map((f) => [f, fs.readFileSync(f, 'utf8')]);
  const unused = [];
  let n = 0;
  for (const f of walk(WEB)) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!/^export\s*(\{|default|\*)/m.test(src), `${f}: export 는 선언에 붙여 쓴다 (이 시험이 이름을 읽는 모양)`);
    for (const [, name] of src.matchAll(/^export\s+(?:async\s+)?(?:const|let|function|class)\s+(\w+)/gm)) {
      n++;
      const re = new RegExp(`\\b${name}\\b`);
      if (!pool.some(([g, s]) => g !== f && re.test(s))) unused.push(`${path.relative(WEB, f).split(path.sep).join('/')} ${name}`);
    }
  }
  assert.ok(n >= 100, `export ${n}개를 읽었다`);
  assert.deepEqual(unused.filter((u) => !LATER.has(u)), [], '다른 곳에서 안 쓰는 export — 파일 안에서만 쓰면 export 를 빼고 · 아무 데서도 안 쓰면 지운다');
});
