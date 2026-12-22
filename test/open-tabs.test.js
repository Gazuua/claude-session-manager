'use strict';
/* 관리 세션 탭 띄우기 (bin/open-tabs.js · claude-all.bat 이 부른다 · SPEC 17)
 * 데몬에게 묻기 · 탭 띄우기 · 프로세스 조회는 가짜 — 무엇을 띄우려 했는지 · 무엇을 말했는지를 본다 · 워크스페이스는 실제 임시 폴더 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { newSlot } = require('../src/slots.js');
const { tmp } = require('./helpers.js');
const { run, pickMissing } = require('../bin/open-tabs.js');

const SHELL_START = '134389000000000300';

/** 슬롯 a · b · c (순서 a b c) · 토큰 있음 */
function world(t, { slots = true, token = true } = {}) {
  const ws = tmp(t, 'csm-ot-ws-');
  const data = tmp(t, 'csm-ot-data-');
  for (const d of ['a', 'b', 'c']) fs.mkdirSync(path.join(ws, d));
  const cfg = buildConfig({ workspace: ws, dataDir: data, dryRun: false });
  const list = [newSlot({ id: 'c', title: 'C', dir: 'c', order: 3 }), newSlot({ id: 'a', title: 'A', dir: 'a', order: 1 }), newSlot({ id: 'b', title: 'B', dir: 'b', order: 2 })]; // 파일 순서와 상관없이 슬롯 순서대로
  if (slots) fs.writeFileSync(path.join(data, 'slots.json'), JSON.stringify({ version: 1, slots: list }));
  if (token) fs.writeFileSync(path.join(data, 'internal-token'), 'a'.repeat(64));
  const lines = [];
  const calls = { ask: 0, launch: [] };
  const deps = {
    cfg,
    out: (s) => lines.push(s),
    ask: async () => (calls.ask++, { down: true }),
    launch: async (c, sl) => (calls.launch.push(sl.map((s) => s.id)), { dryRun: false }),
    sessions: () => [],
    query: async () => new Map(),
    exists: () => false,
  };
  return { cfg, ws, data, lines, calls, deps };
}

test('데몬이 떠 있으면 데몬에게 맡긴다 (빠진 세션 띄우기) · 직접 띄우지 않는다 · 기존 탭은 교체로', async (t) => {
  const w = world(t);
  w.deps.ask = async (c, token) => (w.calls.ask++, assert.equal(token, 'a'.repeat(64)), { ok: { launched: ['b', 'c'], legacy: 2 } });
  assert.equal(await run(['--config', 'x'], w.deps), 0);
  assert.equal(w.calls.ask, 1);
  assert.deepEqual(w.calls.launch, []);
  assert.deepEqual(w.lines, ['띄움 · B C', '기존 탭 2개 · 대시보드 세션 → 전체 → 기존 탭 교체']);

  const all = world(t);
  all.deps.ask = async () => ({ ok: { launched: [], legacy: 0 } });
  assert.equal(await run([], all.deps), 0);
  assert.deepEqual(all.lines, ['모두 떠 있음']);
});

test('데몬이 꺼져 있으면 직접 띄운다: 떠 있는 세션 · 살아 있는 탭(이름 · 시작 시각이 맞는 셸)은 빼고 슬롯 순서대로', async (t) => {
  const w = world(t);
  w.deps.sessions = () => [
    { pid: 11, entrypoint: 'cli', cwd: path.join(w.ws, 'A') }, // 대소문자 무시 · 기존 탭이라도 떠 있으면 그대로
    { pid: 12, entrypoint: 'sdk-cli', cwd: path.join(w.ws, 'c') }, // print 모드는 세지 않는다
  ];
  fs.writeFileSync(path.join(w.data, 'state.json'), JSON.stringify({ slots: { b: { shellPid: 300, shellStart: SHELL_START }, c: { shellPid: 301, shellStart: SHELL_START } } }));
  w.deps.exists = (pid) => [11, 12, 300, 301].includes(pid);
  w.deps.query = async () =>
    new Map([
      [300, { name: 'pwsh', start: SHELL_START }], // b: claude 를 끄고 프롬프트에 있는 셸 탭 — 사용자가 끈 것이니 또 띄우지 않는다
      [301, { name: 'notepad', start: SHELL_START }], // c: pid 가 다른 프로그램으로 재사용됨 → 탭 없음
    ]);
  assert.equal(await run([], w.deps), 0);
  assert.deepEqual(w.calls.launch, [['c']]);
  assert.deepEqual(w.lines, ['Session Manager 꺼짐 · 띄움 · C', '떠 있음 · A B']);

  const none = world(t);
  assert.equal(await run([], none.deps), 0);
  assert.deepEqual(none.calls.launch, [['a', 'b', 'c']], '아무것도 없으면 셋 다 · 슬롯 순서대로');

  // 대시보드에서 꺼 둔 세션(parked · SPEC 12.4)도 탭 자리는 연다 — 탭이 스스로 claude 를 띄우지 않고 기다린다 (탭 순서 · 2026-11-26)
  const off = world(t);
  const list = JSON.parse(fs.readFileSync(path.join(off.data, 'slots.json'), 'utf8'));
  list.slots.find((s) => s.id === 'b').parked = true;
  fs.writeFileSync(path.join(off.data, 'slots.json'), JSON.stringify(list));
  assert.equal(await run([], off.deps), 0);
  assert.deepEqual(off.calls.launch, [['a', 'b', 'c']]);
  assert.deepEqual(off.lines, ['Session Manager 꺼짐 · 띄움 · A B C']);

  const busy = world(t);
  busy.deps.sessions = () => ['a', 'b', 'c'].map((d, i) => ({ pid: 20 + i, entrypoint: 'cli', cwd: path.join(busy.ws, d) }));
  busy.deps.exists = () => true;
  assert.equal(await run([], busy.deps), 0);
  assert.deepEqual(busy.calls.launch, []);
  assert.deepEqual(busy.lines, ['Session Manager 꺼짐 · 모두 떠 있음']);
});

test('백그라운드 세션 · 미리 띄워 둔 빈 세션은 탭이 아니다 — 그 슬롯의 탭을 연다 (데몬과 같게 · 리뷰 2026-12-22)', async () => {
  const cfg = { workspace: 'C:\\w' };
  const slots = ['a', 'b', 'c'].map((id) => ({ id, title: id, dir: id }));
  const e = (dir, more) => ({ pid: 10, entrypoint: 'cli', cwd: `C:\\w\\${dir}`, ...more });
  const r = await pickMissing(cfg, slots, {}, { sessions: () => [e('a', { kind: 'bg' }), e('b', { kind: 'interactive', spare: true }), e('c', { kind: 'interactive' })], query: async () => new Map(), exists: () => true });
  assert.deepEqual([r.missing.map((s) => s.id), r.up.map((s) => s.id)], [['a', 'b'], ['c']]);
});

test('조회가 안 되면 pid 가 있는 탭은 있는 것으로 본다 (두 번 띄우지 않게) · 토큰이 없으면 데몬에게 묻지 않고 직접', async (t) => {
  const w = world(t, { token: false });
  fs.writeFileSync(path.join(w.data, 'state.json'), JSON.stringify({ slots: { a: { wrapperPid: 400, wrapperStart: '1' } } }));
  w.deps.exists = (pid) => pid === 400;
  w.deps.query = async () => {
    throw new Error('powershell');
  };
  assert.equal(await run([], w.deps), 0);
  assert.equal(w.calls.ask, 0);
  assert.deepEqual(w.calls.launch, [['b', 'c']]);
});

test('데몬이 오류로 답하면 띄우지 않는다 (데몬은 있는데 직접 띄우면 겹칠 수 있다)', async (t) => {
  const w = world(t);
  w.deps.ask = async () => ({ error: 'HTTP 403' });
  assert.equal(await run([], w.deps), 1);
  assert.deepEqual(w.calls.launch, []);
  assert.deepEqual(w.lines, ['Session Manager 응답 오류 · HTTP 403 · 띄우지 않음']);
});

test('--dry-run 은 데몬에게 묻지도 띄우지도 않고 보여 주기만 · 모르는 옵션(예전 --new)은 사용법', async (t) => {
  const w = world(t);
  w.deps.sessions = () => [{ pid: 11, entrypoint: 'cli', cwd: path.join(w.ws, 'b') }];
  w.deps.exists = (pid) => pid === 11;
  assert.equal(await run(['--dry-run'], w.deps), 0);
  assert.deepEqual([w.calls.ask, w.calls.launch], [0, []]);
  assert.deepEqual(w.lines, ['띄울 것 · A C', '떠 있음 · B']);

  const o = world(t);
  assert.equal(await run(['--new'], o.deps), 2);
  assert.deepEqual([o.calls.ask, o.calls.launch], [0, []]);
  assert.equal(o.lines[0], '모르는 옵션 · --new');
});

test('슬롯 목록이 없으면 띄우지 않는다 (설정의 기본 목록으로 띄우지 않음) · 목록이 망가졌어도', async (t) => {
  const w = world(t, { slots: false });
  assert.equal(await run([], w.deps), 1);
  assert.deepEqual([w.calls.ask, w.calls.launch], [0, []]);
  assert.match(w.lines[0], /^슬롯 목록 없음 · /);
  assert.equal(fs.existsSync(path.join(w.data, 'slots.json')), false, '만들지도 않는다');

  const bad = world(t);
  fs.writeFileSync(path.join(bad.data, 'slots.json'), JSON.stringify({ version: 1, slots: [newSlot({ id: 'a', title: 'A', dir: 'a', order: 1 }), newSlot({ id: 'a', title: 'A2', dir: 'b', order: 2 })] }));
  assert.equal(await run([], bad.deps), 1);
  assert.deepEqual(bad.calls.launch, []);
  assert.match(bad.lines[0], /^슬롯 목록 오류 · /);
});

test('데몬에게 묻기 (진짜 HTTP): 토큰을 실어 보낸다 · 꺼져 있으면 down · 오류는 error', async (t) => {
  const http = require('node:http');
  const { askDaemon } = require('../bin/open-tabs.js');
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push([req.method, req.url, req.headers['x-csm-token']]);
    const ok = req.headers['x-csm-token'] === 'a'.repeat(64);
    res.writeHead(ok ? 200 : 403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(ok ? { launched: ['a'], legacy: 0 } : { error: 'forbidden' }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  assert.deepEqual(await askDaemon({ port }, 'a'.repeat(64)), { ok: { launched: ['a'], legacy: 0 } });
  assert.deepEqual(await askDaemon({ port }, 'b'.repeat(64)), { error: 'HTTP 403' });
  assert.deepEqual(seen[0], ['POST', '/internal/launch-missing', 'a'.repeat(64)]);
  await new Promise((r) => server.close(r));
  assert.deepEqual(await askDaemon({ port }, 'a'.repeat(64)), { down: true }, '닫힌 포트');
});
