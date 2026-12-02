'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { initSlots, loadSlots, saveSlots, slotPath, folderChildren, validateSlot, withParked, newSlot, validFolderName, createFolder } = require('../src/slots.js');
const { tmp } = require('./helpers.js');

/** 워크스페이스 바로 아래의 추가할 수 있는 폴더 (화면의 폴더 고르기 첫 단계 · /api/folders) */
const candidates = (cfg, slots) => (folderChildren(cfg, slots, '') || []).filter((c) => !c.managed);

function cfgFor(t, extra = {}) {
  const root = tmp(t, 'csm-ws-');
  const ws = path.join(root, 'ws');
  fs.mkdirSync(ws);
  const cfg = buildConfig({
    workspace: ws,
    dataDir: path.join(root, 'data'),
    defaultSlots: [
      { id: 'main', title: 'main', dir: 'hyper_hq' },
      { id: 'sm', title: 'session_manager', dir: 'claude_session_manager', protected: true },
    ],
    ...extra,
  });
  return { cfg, root, ws };
}

test('처음엔 defaultSlots 로 만든다: 자동 · 자동 · 켜짐 auto · 순서 = 탭 순서', (t) => {
  const { cfg } = cfgFor(t);
  const { slots, created } = loadSlots(cfg);
  assert.equal(created, true);
  assert.deepEqual(
    slots.map((s) => [s.id, s.order, s.protected, s.model, s.effort, s.autocompact.enabled, s.autocompact.window]),
    [
      ['main', 1, false, 'auto', 'auto', true, 'auto'],
      ['sm', 2, true, 'auto', 'auto', true, 'auto'],
    ],
  );
  assert.ok(fs.existsSync(path.join(cfg.dataDir, 'slots.json')));
  assert.equal(loadSlots(cfg).created, false);
});

test('defaultSlots 의 하위 폴더: 목록에는 / 로 적는다 (설정에 \\ 로 적어도) — 대시보드에서 넣은 것과 같은 모양', (t) => {
  const cfg = buildConfig({ workspace: 'C:\\w', dataDir: tmp(t, 'csm-slots-'), defaultSlots: [{ id: 'a', title: 'a', dir: 'a' }, { id: 'v2', title: 'v2', dir: 'proj\\api\\v2' }] });
  const { slots } = loadSlots(cfg);
  assert.deepEqual(slots.map((s) => s.dir), ['a', 'proj/api/v2']);
  assert.equal(slotPath(cfg, slots[1]), path.join('C:\\w', 'proj', 'api', 'v2'));
  assert.deepEqual(loadSlots(cfg).slots.map((s) => s.dir), ['a', 'proj/api/v2'], '다시 읽어도 그대로');
});

test('slots.json 이 틀리면 던진다 (추측해서 고치지 않음)', (t) => {
  const { cfg } = cfgFor(t);
  const slots = initSlots(cfg);
  slots[1].model = 'gpt';
  slots[1].dir = '..\\up';
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  fs.writeFileSync(path.join(cfg.dataDir, 'slots.json'), JSON.stringify({ version: 1, slots }));
  assert.throws(() => loadSlots(cfg), /model.*dir|dir.*model/s);
  assert.deepEqual(validateSlot({ ...initSlots(cfg)[0], effort: 'ultra' }, cfg), ['effort']);
  // 꺼 둠 (SPEC 12.4): 없거나 true · false — 다른 값은 틀린 것
  assert.deepEqual(validateSlot({ ...initSlots(cfg)[0], parked: 'yes' }, cfg), ['parked']);
  assert.deepEqual(validateSlot({ ...initSlots(cfg)[0], parked: true }, cfg), []);
  const one = initSlots(cfg)[0];
  assert.deepEqual([withParked(one, true).parked, 'parked' in withParked(withParked(one, true), false), 'parked' in one], [true, false, false], '풀면 키를 뺀다 · 원래 것은 그대로');
  assert.equal(newSlot({ id: 'x', title: 'x', dir: 'x', order: 1, parked: true }).parked, true);
});

test('저장하면 순서를 1부터 다시 매긴다', (t) => {
  const { cfg } = cfgFor(t);
  const s = initSlots(cfg);
  s[0].order = 7;
  s[1].order = 3;
  const out = saveSlots(cfg, s);
  assert.deepEqual(
    out.map((x) => [x.id, x.order]),
    [
      ['sm', 1],
      ['main', 2],
    ],
  );
});

test('폴더 후보: 바로 아래 폴더만 · 관리 중 · 점 폴더 · 파일 · 밖을 가리키는 정션 · 루트 정션은 뺀다 (SPEC 12.1 · A9)', (t) => {
  const { cfg, root, ws } = cfgFor(t);
  for (const d of ['hyper_hq', 'claude_session_manager', 'statusline', '.csm-sandbox', 'deep']) fs.mkdirSync(path.join(ws, d));
  fs.mkdirSync(path.join(ws, 'deep', 'inner'));
  fs.writeFileSync(path.join(ws, 'notes.txt'), 'x');
  fs.mkdirSync(path.join(root, 'outside'));
  fs.symlinkSync(path.join(root, 'outside'), path.join(ws, 'link-out'), 'junction');
  fs.symlinkSync(ws, path.join(ws, 'link-root'), 'junction');
  fs.symlinkSync(path.join(ws, 'hyper_hq'), path.join(ws, 'link-managed'), 'junction');
  fs.symlinkSync(path.join(ws, 'deep', 'inner'), path.join(ws, 'link-deep'), 'junction');
  const { slots } = loadSlots(cfg);
  const names = candidates(cfg, slots).map((c) => c.name);
  assert.ok(names.includes('statusline'));
  assert.ok(names.includes('deep'));
  for (const bad of ['hyper_hq', 'claude_session_manager', '.csm-sandbox', 'notes.txt', 'link-out', 'link-root', 'link-managed', 'link-deep'])
    assert.ok(!names.includes(bad), `${bad} 는 후보가 아님`);
});

test('폴더 후보: 워크스페이스가 없으면 빈 목록', (t) => {
  const { cfg, ws } = cfgFor(t);
  fs.rmSync(ws, { recursive: true });
  assert.deepEqual(candidates(cfg, []), []);
});

test('새 폴더 (SPEC 12.5): 이름만 — 경로가 될 글자 · 예약 이름은 받지 않는다 · 워크스페이스 바로 아래에 한 단계만 만든다 · 이미 있으면 만들지 않는다', (t) => {
  for (const ok of ['a', 'proj-1', 'My_App2', '4th_project', 'x'.repeat(40)]) assert.equal(validFolderName(ok), true, ok);
  for (const bad of ['', '.', '..', '.git', 'a/b', 'a\\b', '..\\up', 'C:', 'c:x', 'has space', 'tab\t', '-lead', '_lead', 'a.b', 'a;b', '한글', 'x'.repeat(41), 'CON', 'nul', 'Com1', 'LPT9', null, 7]) assert.equal(validFolderName(bad), false, String(bad));
  const { cfg } = cfgFor(t);
  fs.mkdirSync(path.join(cfg.workspace, 'Taken'), { recursive: true });
  fs.writeFileSync(path.join(cfg.workspace, 'afile'), '');
  assert.deepEqual(createFolder(cfg, 'new-proj'), { ok: true });
  assert.ok(fs.statSync(path.join(cfg.workspace, 'new-proj')).isDirectory());
  assert.deepEqual(fs.readdirSync(path.join(cfg.workspace, 'new-proj')), [], '빈 폴더');
  assert.deepEqual(createFolder(cfg, 'new-proj'), { ok: false, error: 'exists' });
  assert.deepEqual(createFolder(cfg, 'taken'), { ok: false, error: 'exists' }, '대소문자 무시');
  assert.deepEqual(createFolder(cfg, 'AFILE'), { ok: false, error: 'exists' }, '같은 이름의 파일이 있어도');
  assert.deepEqual(createFolder(cfg, '..\\out'), { ok: false, error: 'name' });
  assert.deepEqual(fs.readdirSync(cfg.workspace).sort(), ['Taken', 'afile', 'new-proj'], '다른 것은 생기지 않았다');
  const gone = { ...cfg, workspace: path.join(cfg.workspace, 'no-such') };
  assert.equal(createFolder(gone, 'x').error, 'mkdir', '워크스페이스가 없으면 만들지 않는다 (위 폴더까지 만들지 않음)');
  assert.equal(fs.existsSync(gone.workspace), false);
});

test('폴더 경로 (SPEC 12.1 · 2026-11-26 여러 단계): 상대 경로만 · 마디마다 검사 · 저장은 / · 깊이 제한', () => {
  const { dirParts, normRel, MAX_DEPTH } = require('../src/lib/paths.js');
  assert.deepEqual(dirParts('a'), ['a']);
  assert.deepEqual(dirParts('a/b c/d'), ['a', 'b c', 'd'], '띄어쓰기 · 한글 폴더도 있는 그대로');
  assert.equal(normRel('a\\b'), 'a/b');
  for (const bad of ['', '/a', 'a/', 'a//b', '.', '..', 'a/../b', 'a/./b', 'C:/x', 'C:\\x', '\\\\srv\\x', 'a;b', 'a/b*', 'a\u0001b', null, 7, 'x'.repeat(241)]) assert.equal(dirParts(bad), null, JSON.stringify(bad));
  assert.ok(dirParts(Array(MAX_DEPTH).fill('a').join('/')));
  assert.equal(dirParts(Array(MAX_DEPTH + 1).fill('a').join('/')), null);
});

test('폴더 고르기 (SPEC 12.1): 하위 폴더 목록 — 진짜 폴더만 · 점 폴더 · node_modules · 정션 · 파일은 뺀다 · 관리 중 표시 · 들어갈 하위 폴더 표시', (t) => {
  const { folderChildren, realFolder } = require('../src/slots.js');
  const { cfg, root, ws } = cfgFor(t);
  for (const d of ['proj/app/src', 'proj/web', 'proj/.git', 'proj/node_modules/x', 'solo']) fs.mkdirSync(path.join(ws, d), { recursive: true });
  fs.writeFileSync(path.join(ws, 'proj', 'readme.md'), 'x');
  fs.mkdirSync(path.join(root, 'outside'));
  fs.symlinkSync(path.join(root, 'outside'), path.join(ws, 'proj', 'link-out'), 'junction');
  const slots = [{ id: 'w', title: 'w', dir: 'proj/web' }];
  assert.deepEqual(folderChildren(cfg, slots, 'proj'), [
    { name: 'app', dir: 'proj/app', managed: false, sub: true },
    { name: 'web', dir: 'proj/web', managed: true, sub: false },
  ]);
  assert.deepEqual(folderChildren(cfg, slots, '').map((c) => [c.dir, c.sub]), [
    ['proj', true],
    ['solo', false],
  ]);
  for (const bad of ['proj/link-out', 'proj/.git/x', '../x', 'missing', 'proj/readme.md']) assert.equal(folderChildren(cfg, slots, bad), null, bad);
  assert.equal(realFolder(cfg, 'proj/link-out'), false);
  assert.equal(realFolder(cfg, 'proj/app/src'), true);
  assert.equal(realFolder(cfg, ''), true, '워크스페이스 자신');
});
