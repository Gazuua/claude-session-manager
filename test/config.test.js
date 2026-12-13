'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildConfig, loadConfig, ConfigError, merge, resolveConfigPath, ROOT } = require('../src/config.js');
const { tmp } = require('./helpers.js');

test('예시 config.example.json · 개발 config.dev.json 이 검사를 통과한다 · 이 PC 의 config.json 은 있을 때만 (저장소에 없다)', (t) => {
  const ex = loadConfig(path.join(ROOT, 'config.example.json'));
  assert.equal(ex.port, 8765);
  assert.equal(ex.allowLocalUi, false, '로컬 화면은 언제나 막는다');
  assert.equal(ex.dryRun, true, '새 PC 는 dry-run 으로 시작');
  assert.equal(ex.workspace, path.join(os.homedir(), '.workspace'));
  assert.equal(ex.defaultSlots[0].id, 'session_manager', '이 세션 탭이 맨 왼쪽 (사용자 결정 2026-11-12)');
  assert.equal(ex.defaultSlots[0].protected, true);
  assert.deepEqual(ex.extraClaudeArgs, []);
  const dev = loadConfig(path.join(ROOT, 'config.dev.json'));
  assert.equal(dev.port, 8766);
  assert.equal(dev.workspace, path.join(os.homedir(), '.workspace', '.csm-sandbox'));
  assert.notEqual(dev.dataDir, ex.dataDir);
  assert.ok(dev.defaultSlots.every((s) => s.id.startsWith('slot-')));
  const file = path.join(ROOT, 'config.json');
  if (!fs.existsSync(file)) return t.skip('config.json 없음');
  checkPcConfig(file, dev);
});

/** 그 PC 의 config.json 에 대고 볼 것 — 저장소에 없고 PC 마다 다르다 (접속 방식 · 로그인 · 슬롯은 묻지 않는다)
 *  검사를 통과한다 · 그것을 바탕으로 하는 확인용 설정은 dry-run · 샌드박스와 자료 폴더가 다르다 */
function checkPcConfig(file, dev) {
  const pc = loadConfig(file);
  assert.equal(loadConfig(path.join(path.dirname(file), 'config.monitor.json')).dryRun, true, '확인용 데몬은 언제나 dry-run');
  assert.notEqual(dev.dataDir, pc.dataDir, '샌드박스는 자료 폴더를 따로 쓴다');
}

test('PC 의 config.json 에 대고 보는 것은 접속 방식 · 슬롯과 무관하다 — 로컬 모드 · 보호 슬롯 없는 PC 에서도 통과 (2026-11-30 전에는 Tailscale · 보호 슬롯을 가정해 그런 PC 에서 실패했다)', (t) => {
  const dir = tmp(t, 'csm-pc-');
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ access: 'local', workspace: dir, defaultSlots: [{ id: 'api', title: 'api', dir: 'proj/api' }] }));
  fs.copyFileSync(path.join(ROOT, 'config.monitor.json'), path.join(dir, 'config.monitor.json'));
  const pc = loadConfig(path.join(dir, 'config.json'));
  assert.deepEqual([pc.access, pc.allowedLogins, pc.allowedHosts, !!pc.defaultSlots[0].protected], ['local', [], [], false], '시험 준비: Tailscale 도 보호 슬롯도 없는 PC');
  checkPcConfig(path.join(dir, 'config.json'), loadConfig(path.join(ROOT, 'config.dev.json')));
});

test('기본값과 합치고 경로를 절대경로로 바꾼다', () => {
  const c = buildConfig({ dataDir: 'data-x', fableReset: { weekday: 5 } });
  assert.equal(c.dataDir, path.join(ROOT, 'data-x'));
  assert.equal(c.fableReset.weekday, 5);
  assert.equal(c.fableReset.time, '13:00'); // 안쪽 키는 기본값 유지
  assert.equal(c.claudeHome, path.join(os.homedir(), '.claude'));
  assert.ok(Object.isFrozen(c));
});

test('배열은 합치지 않고 덮어쓴다', () => {
  assert.deepEqual(merge({ a: [1, 2], b: { x: 1 } }, { a: [3], b: { y: 2 } }), { a: [3], b: { x: 1, y: 2 } });
});

test('틀린 값은 모두 모아서 던진다', () => {
  const bad = {
    port: 80,
    host: '0.0.0.0',
    effortDefaults: { opus: 'ultra', fable: null, sonnet: null },
    defaultSlots: [
      { id: 'a', title: 'a', dir: 'x' },
      { id: 'A', title: 'b', dir: '..\\up' },
      { id: 'c d', title: 'c', dir: 'y' },
    ],
    fableReset: { weekday: 7, time: '25:00', tz: 'Mars/Base', bufferMinutes: 2 },
    allowedHosts: ['evil host'],
  };
  let err;
  try {
    buildConfig(bad);
  } catch (e) {
    err = e;
  }
  assert.ok(err instanceof ConfigError);
  const all = err.problems.join('\n');
  for (const k of ['port', 'host', 'effortDefaults.opus', 'defaultSlots[1].id', 'defaultSlots[1].dir', 'defaultSlots[2].id', 'fableReset.weekday', 'fableReset.time', 'fableReset.tz', 'allowedHosts'])
    assert.ok(all.includes(k), `${k} 를 잡아야 함:\n${all}`);
});

test('claudePath: .cmd · .bat · .ps1 은 설정 검사에서 막는다 (셸 없이 못 띄움 · 끝의 점 · 빈칸도) · .exe · 확장자 없는 값 · 기본값은 그대로 (2026-12-02 리뷰)', () => {
  const MSG = 'claudePath: claude.exe 경로 (.cmd · .bat · .ps1 안 됨)';
  for (const p of ['C:\\npm\\claude.cmd', 'C:\\x\\claude.BAT', 'C:\\x\\claude.ps1', 'C:\\x\\claude.cmd.', 'C:\\x\\claude.bat '])
    assert.throws(() => buildConfig({ claudePath: p }), (e) => e instanceof ConfigError && e.problems.includes(MSG), JSON.stringify(p));
  for (const p of ['C:\\x\\claude.exe', 'C:\\x\\CLAUDE.EXE', 'C:\\x\\claude', 'C:\\cmd\\claude.exe', 'C:\\x.bat\\claude']) assert.equal(buildConfig({ claudePath: p }).claudePath, p);
  assert.equal(buildConfig({}).claudePath, path.join(os.homedir(), '.local', 'bin', 'claude.exe'), '기본값');
});

test('defaultSlots 의 폴더: 하위 폴더도 받는다 — 대시보드에서 넣는 것과 같은 규칙 (SPEC 12.1 · 6단계까지 · 2026-11-30 전에는 바로 아래만 받았다)', () => {
  const dirs = (list) => buildConfig({ defaultSlots: list.map((dir, i) => ({ id: `s${i}`, title: `s${i}`, dir })) }).defaultSlots.map((s) => s.dir);
  assert.deepEqual(dirs(['a', 'a/b/c', 'x\\y', '1/2/3/4/5/6']), ['a', 'a/b/c', 'x\\y', '1/2/3/4/5/6']);
  for (const bad of ['1/2/3/4/5/6/7', '../up', 'a/../b', 'a//b', '/a', 'a/', 'C:\\x', 'a/b;c', '.', '']) assert.throws(() => dirs([bad]), ConfigError, `거절: ${JSON.stringify(bad)}`);
  // 같은 폴더를 두 번 적으면 (구분자 · 대소문자가 달라도) 겹침
  assert.throws(() => dirs(['a/b', 'A\\B']), /겹침/);
});

test('defaultSlots 의 선택 칸 (model · effort · autocompact · ultracode · parked): 슬롯 목록과 같은 규칙 — 틀리면 설정에서 멈춘다 (전에는 첫 기동만 되고 다음 기동이 slots.json 오류로 멈췄다 · 2026-12-02)', () => {
  const { MODEL_POLICIES, EFFORT_POLICIES, IDLE_COMPACT } = require('../src/config.js');
  const { initSlots, validateSlot } = require('../src/slots.js');
  const one = (extra) => buildConfig({ defaultSlots: [{ id: 'a', title: 'a', dir: 'a', ...extra }] });
  const goods = [{}, ...MODEL_POLICIES.map((model) => ({ model })), ...EFFORT_POLICIES.map((effort) => ({ effort })), ...IDLE_COMPACT.map((idle) => ({ autocompact: { enabled: false, window: '200k', idle } })), { autocompact: {} }, { ultracode: true }, { parked: false }];
  for (const g of goods) {
    const cfg = one(g);
    assert.deepEqual(validateSlot(initSlots(cfg)[0], cfg), [], `받은 값은 슬롯 목록 검사도 통과: ${JSON.stringify(g)}`);
  }
  for (const [bad, key] of [
    [{ model: 'Opus' }, 'model'],
    [{ model: 'haiku' }, 'model'],
    [{ effort: 'ultra' }, 'effort'],
    [{ autocompact: { window: 'x' } }, 'autocompact'],
    [{ autocompact: { enabled: 'yes' } }, 'autocompact'],
    [{ autocompact: { idle: 'later' } }, 'autocompact'],
    [{ autocompact: null }, 'autocompact'],
    [{ ultracode: 'on' }, 'ultracode'],
    [{ parked: 1 }, 'parked'],
  ])
    assert.throws(() => one(bad), (e) => e instanceof ConfigError && e.message.includes(`defaultSlots[0].${key}`), JSON.stringify(bad));
});

test('host 는 127.0.0.1 만 받는다', () => {
  assert.throws(() => buildConfig({ host: '0.0.0.0' }), ConfigError);
  assert.throws(() => buildConfig({ host: '::' }), ConfigError);
});

test('설정 파일 경로: --config → CSM_CONFIG → config.json', () => {
  assert.equal(resolveConfigPath(['node', 'x', '--config', 'a.json'], {}), path.resolve('a.json'));
  assert.equal(resolveConfigPath(['node', 'x'], { CSM_CONFIG: 'b.json' }), path.resolve('b.json'));
  assert.equal(resolveConfigPath(['node', 'x'], {}), path.join(ROOT, 'config.json'));
});

test('없는 파일 · 깨진 파일은 ConfigError', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-cfg-'));
  try {
    assert.throws(() => loadConfig(path.join(dir, 'none.json')), ConfigError);
    fs.writeFileSync(path.join(dir, 'bad.json'), '{ nope');
    assert.throws(() => loadConfig(path.join(dir, 'bad.json')), ConfigError);
    fs.writeFileSync(path.join(dir, 'bom.json'), '﻿{"port": 9000}');
    assert.equal(loadConfig(path.join(dir, 'bom.json')).port, 9000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('전환 전 압축 설정: 기본 켜짐 · 일부만 바꾸면 나머지는 기본값 · 틀린 값은 거부 (SPEC 8.2 · 16)', () => {
  assert.deepEqual(buildConfig({}).preSwitchCompact, { enabled: true, minTokens: 200000, timeoutSec: 600 });
  assert.deepEqual(buildConfig({ preSwitchCompact: { minTokens: 5000 } }).preSwitchCompact, { enabled: true, minTokens: 5000, timeoutSec: 600 });
  assert.throws(() => buildConfig({ preSwitchCompact: { timeoutSec: 5 } }), /preSwitchCompact/);
  assert.throws(() => buildConfig({ preSwitchCompact: { enabled: 'yes' } }), /preSwitchCompact/);
  assert.throws(() => buildConfig({ preSwitchCompact: 'on' }), /preSwitchCompact/);
});

test('탭 방식 (SPEC 10): tabHost 는 shell(기본) · wrapper · tabShell 은 null 또는 절대경로', () => {
  assert.deepEqual([buildConfig({}).tabHost, buildConfig({}).tabShell], ['shell', null]);
  assert.equal(buildConfig({ tabHost: 'wrapper' }).tabHost, 'wrapper');
  assert.equal(buildConfig({ tabShell: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' }).tabShell, 'C:\\Program Files\\PowerShell\\7\\pwsh.exe');
  assert.throws(() => buildConfig({ tabHost: 'cmd' }), /tabHost/);
  assert.deepEqual([buildConfig({}).tabTitle, buildConfig({ tabTitle: 'slot' }).tabTitle], ['claude', 'slot'], '탭 제목: claude(기본) · slot');
  assert.throws(() => buildConfig({ tabShell: 'pwsh.exe' }), /tabShell/, '상대경로는 받지 않는다');
  assert.throws(() => buildConfig({ tabShell: 'C:\\a;b\\pwsh.exe' }), /tabShell/, '; 는 WT 명령 구분자');
});

test('경로 값의 ~ · %환경변수% 를 푼다 — 집 · 회사 PC 에서 같은 설정 파일 (2026-11-26) · 모르는 환경 변수는 검사에서 걸린다', () => {
  const os = require('node:os');
  const path = require('node:path');
  const { buildConfig, expandPath, ConfigError } = require('../src/config.js');
  assert.equal(buildConfig({ workspace: '~/.workspace' }).workspace, path.join(os.homedir(), '.workspace'));
  assert.equal(buildConfig({ workspace: '~\\work\\repos' }).workspace, path.join(os.homedir(), 'work', 'repos'));
  assert.equal(expandPath('%CSM_TEST_WS%\\x', { CSM_TEST_WS: 'D:\\src' }), 'D:\\src\\x');
  assert.equal(expandPath('%NO_SUCH_VAR_CSM%\\x', {}), '%NO_SUCH_VAR_CSM%\\x', '모르는 변수는 그대로');
  assert.throws(() => buildConfig({ workspace: '%NO_SUCH_VAR_CSM%\\x' }), (e) => e instanceof ConfigError && e.message.includes('workspace'));
  assert.equal(buildConfig({ claudeHome: '~/.claude' }).claudeHome, path.join(os.homedir(), '.claude'));
  assert.equal(expandPath('C:\\a~b'), 'C:\\a~b', '맨 앞의 ~ 만');
});

test('번호 카드 (SPEC 18.2): 기본은 꺼짐(null) · 켜면 슬롯 id 와 {n} 이 하나 든 한 줄', () => {
  const base = { workspace: os.tmpdir(), defaultSlots: [{ id: 'a', title: 'a', dir: 'a' }] };
  assert.equal(buildConfig(base).cardCommand, null);
  assert.deepEqual(buildConfig({ ...base, cardCommand: { slot: 'a', text: '카드 {n}번' } }).cardCommand, { slot: 'a', text: '카드 {n}번' });
  for (const cardCommand of [true, '카드 {n}', {}, { slot: 'a' }, { slot: 'a b', text: '{n}' }, { slot: 'a', text: '번호 없음' }, { slot: 'a', text: '{n} {n}' }, { slot: 'a', text: '{n}\r/clear' }, { slot: 'a', text: `{n}${'가'.repeat(400)}` }])
    assert.throws(() => buildConfig({ ...base, cardCommand }), ConfigError, JSON.stringify(cardCommand));
});
