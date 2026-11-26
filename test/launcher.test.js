'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { wtArgs, checkArgs, launchTabs, resolveTabShell } = require('../src/win/launcher.js');
const { cleanEnv } = require('../src/lib/env.js');

const cfg = buildConfig({ workspace: 'C:\\w', windowName: 'csm-dev', defaultSlots: [] });
const slots = [
  { id: 'slot-a', title: 'slot-a', dir: 'slot-a' },
  { id: 'slot-b', title: 'slot-b', dir: 'slot-b' },
];

test('wt 인자 (래퍼 탭): 창 이름 · 슬롯 순서 · ; 는 따로 떨어진 인자 (SPEC 11)', () => {
  const a = wtArgs({ ...cfg, tabHost: 'wrapper', configFile: 'C:\\p\\config.dev.json' }, slots, { nodePath: 'C:\\node.exe', tabJs: 'C:\\p\\bin\\tab.js' });
  assert.deepEqual(a, [
    '-w', 'csm-dev',
    'new-tab', '--title', 'slot-a', '-d', path.join('C:\\w', 'slot-a'), 'C:\\node.exe', 'C:\\p\\bin\\tab.js', '--slot', 'slot-a', '--config', 'C:\\p\\config.dev.json',
    ';',
    'new-tab', '--title', 'slot-b', '-d', path.join('C:\\w', 'slot-b'), 'C:\\node.exe', 'C:\\p\\bin\\tab.js', '--slot', 'slot-b', '--config', 'C:\\p\\config.dev.json',
  ]);
});

test('wt 인자 (셸 탭 · SPEC 10): 탭의 첫 프로세스는 PowerShell 7 — -NoExit -File bin\\tab.ps1 -Slot · -Config · -Node', () => {
  const PWSH = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  const a = wtArgs({ ...cfg, configFile: 'C:\\p\\config.dev.json' }, slots, { nodePath: 'C:\\node.exe', tabPs1: 'C:\\p\\bin\\tab.ps1', shell: PWSH });
  const tab = (id) => ['new-tab', '--title', id, '-d', path.join('C:\\w', id), PWSH, '-NoLogo', '-NoExit', '-File', 'C:\\p\\bin\\tab.ps1', '-Slot', id, '-Config', 'C:\\p\\config.dev.json', '-Node', 'C:\\node.exe'];
  assert.deepEqual(a, ['-w', 'csm-dev', ...tab('slot-a'), ';', ...tab('slot-b')]);
  assert.doesNotThrow(() => checkArgs(a));
});

test('셸 탭의 셸 찾기: 정해 둔 경로 · 없으면 설치 자리 · PowerShell 7 이 없으면 래퍼 탭으로 (null)', () => {
  const env = { ProgramFiles: 'C:\\Program Files' };
  const PWSH = path.join('C:\\Program Files', 'PowerShell', '7', 'pwsh.exe');
  assert.equal(cfg.tabHost, 'shell', '기본은 셸 탭');
  assert.equal(resolveTabShell(cfg, { exists: (p) => p === PWSH, env }), PWSH);
  assert.equal(resolveTabShell(cfg, { exists: () => false, env }), null, '없으면 래퍼 탭');
  assert.equal(resolveTabShell({ ...cfg, tabShell: 'D:\\ps\\pwsh.exe' }, { exists: (p) => p === 'D:\\ps\\pwsh.exe', env }), 'D:\\ps\\pwsh.exe');
  assert.equal(resolveTabShell({ ...cfg, tabShell: 'D:\\ps\\pwsh.exe' }, { exists: () => false, env }), null, '정해 둔 것이 없으면 다른 것을 찾지 않는다');
  assert.equal(resolveTabShell({ ...cfg, tabHost: 'wrapper' }, { exists: () => true, env }), null, '래퍼 탭으로 정했으면 찾지 않는다');
  // 셸이 없으면 래퍼 탭 인자로 띄운다
  const a = wtArgs({ ...cfg, configFile: 'c.json' }, slots.slice(0, 1), { nodePath: 'C:\\node.exe', tabJs: 'C:\\p\\bin\\tab.js', shell: null });
  assert.deepEqual(a.slice(7), ['C:\\node.exe', 'C:\\p\\bin\\tab.js', '--slot', 'slot-a', '--config', 'c.json']);
});

test('; 가 든 값은 거부 (WT 가 명령을 잘못 나눈다)', () => {
  assert.throws(() => checkArgs(['new-tab', '-d', 'C:\\w\\a;b']));
  assert.doesNotThrow(() => checkArgs(['new-tab', ';', 'new-tab']));
});

test('dry-run 이면 실행하지 않는다', async () => {
  let ran = false;
  const r = await launchTabs({ ...cfg, dryRun: true, configFile: 'x' }, slots, { run: async () => (ran = true) });
  assert.equal(r.dryRun, true);
  assert.equal(ran, false);
  const r2 = await launchTabs({ ...cfg, dryRun: false, configFile: 'x' }, slots, {
    run: async (file, args) => {
      ran = { file, n: args.length };
    },
  });
  assert.equal(r2.dryRun, false);
  assert.equal(ran.file, 'wt.exe');
  assert.equal((await launchTabs({ ...cfg, dryRun: true, configFile: 'x' }, slots, { shell: 'C:\\pwsh.exe' })).host, 'shell', '실제로 띄운 탭 방식을 돌려준다');
  assert.equal((await launchTabs({ ...cfg, dryRun: true, configFile: 'x' }, slots, { shell: null })).host, 'wrapper');
});

test('claude 에 넘기는 환경 변수: 세션 전용은 빼고 사용자가 정한 것은 남긴다', () => {
  const e = cleanEnv({ PATH: 'x', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_MESSAGING_SOCKET: 'p', CLAUDE_CODE_MESSAGING_TOKEN: 't', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_BRIDGE_SESSION_ID: 'b', CLAUDE_PID: '1', CLAUDE_EFFORT: 'max', CLAUDE_CODE_EFFORT_LEVEL: 'max', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '1000' });
  assert.deepEqual(e, { PATH: 'x', CLAUDE_CODE_EFFORT_LEVEL: 'max', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '1000' });
});
