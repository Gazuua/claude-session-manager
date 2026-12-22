'use strict';
/* 압축 중 알기 (SPEC 8.4 · 사용자 요청 2026-12-06): 데몬이 시키지 않은 압축 — 탭에서 친 /compact · 폰에서 넣은 것 · 자동 압축 — 도 「압축 중」으로
 *   세션 폴더의 설정에 PreCompact 훅 하나 (claude/local-settings.js ensureHook) → bin/hook.js 가 데몬에 알림 (/internal/hook) → engine/hooks.js
 * 실제 Claude Code 로 본 것 (훅이 떠 있는 세션에 바로 먹음 · 끝 코드 · 화면의 한 줄)은 FINDINGS 10.72 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { tmp, uuid, L, writeJsonl, appendJsonl, sessionFile, transcriptPath } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');
const { ensureHook, hookEntry, writeLocal } = require('../src/claude/local-settings.js');
const { gitIgnores } = require('../src/lib/git.js');

const T0 = Date.parse('2026-12-06T04:00:00Z');
const HOOK_JS = path.join(__dirname, '..', 'bin', 'hook.js');
const ENTRY = hookEntry({ node: 'C:\\Program Files\\nodejs\\node.exe', script: 'C:\\csm\\bin\\hook.js', port: 8765, dataDir: 'C:\\csm\\data' });
const localFile = (dir) => path.join(dir, '.claude', 'settings.local.json');
const readLocal = (dir) => JSON.parse(fs.readFileSync(localFile(dir), 'utf8'));
const putLocal = (dir, o) => {
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(localFile(dir), typeof o === 'string' ? o : JSON.stringify(o, null, 2));
};

test('훅 항목: 셸을 거치지 않는 실행 형식 · 압축이 기다리지 않는다 · 표시(csm-hook)로 제 것을 알아본다', () => {
  assert.deepEqual(ENTRY, { type: 'command', command: 'C:\\Program Files\\nodejs\\node.exe', args: ['C:\\csm\\bin\\hook.js', 'csm-hook', '8765', 'C:\\csm\\data'], timeout: 5, async: true });
});

test('폴더 설정에 훅 넣기: 없으면 만들고 · 그대로면 쓰지 않는다 · 남의 설정 · 남의 훅은 그대로 · 옛 것(다른 포트)은 하나로 바꾼다', (t) => {
  const dir = tmp(t, 'csm-hook-');
  assert.deepEqual(ensureHook(dir, null), { changed: false }, '뺄 것이 없으면 파일을 만들지 않는다');
  assert.equal(fs.existsSync(localFile(dir)), false);
  assert.deepEqual(ensureHook(dir, ENTRY), { changed: true });
  assert.deepEqual(readLocal(dir), { hooks: { PreCompact: [{ hooks: [ENTRY] }] } });
  assert.deepEqual(ensureHook(dir, ENTRY), { changed: false }, '그대로면 쓰지 않는다 (쓰면 Claude Code 가 다시 읽는다)');

  // 남의 설정 · 남의 훅
  const mine = { type: 'command', command: 'echo mine' };
  const stop = [{ matcher: '', hooks: [{ type: 'command', command: 'echo stop' }] }];
  putLocal(dir, { permissions: { allow: ['Bash(ls:*)'] }, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '250000' }, hooks: { PreCompact: [{ matcher: 'manual', hooks: [mine] }], Stop: stop } });
  assert.deepEqual(ensureHook(dir, ENTRY), { changed: true });
  assert.deepEqual(readLocal(dir), {
    permissions: { allow: ['Bash(ls:*)'] },
    env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '250000' },
    hooks: { PreCompact: [{ matcher: 'manual', hooks: [mine] }, { hooks: [ENTRY] }], Stop: stop },
  });

  // 포트가 바뀌었다 (옛 항목이 남의 묶음에 섞여 있어도) → 제 것 하나만
  const old = { ...ENTRY, args: [ENTRY.args[0], 'csm-hook', '9999', ENTRY.args[3]] };
  putLocal(dir, { hooks: { PreCompact: [{ hooks: [mine, old] }, { hooks: [old] }], PostCompact: [{ hooks: [old] }] } });
  assert.deepEqual(ensureHook(dir, ENTRY), { changed: true });
  assert.deepEqual(readLocal(dir), { hooks: { PreCompact: [{ hooks: [mine] }, { hooks: [ENTRY] }] } });

  // 빼기: 제 것만
  assert.deepEqual(ensureHook(dir, null), { changed: true });
  assert.deepEqual(readLocal(dir), { hooks: { PreCompact: [{ hooks: [mine] }] } });
  assert.deepEqual(ensureHook(dir, null), { changed: false });
});

test('폴더 설정에 훅 넣기: 자동 압축 값과 서로 건드리지 않는다 · 모르는 모양의 hooks 는 그대로 둔다 · JSON 이 아니면 건드리지 않는다', (t) => {
  const dir = tmp(t, 'csm-hook-');
  ensureHook(dir, ENTRY);
  assert.deepEqual(writeLocal(dir, { autoCompactEnabled: false }), { changed: true });
  assert.deepEqual(readLocal(dir), { hooks: { PreCompact: [{ hooks: [ENTRY] }] }, autoCompactEnabled: false });
  assert.deepEqual(ensureHook(dir, null), { changed: true });
  assert.deepEqual(readLocal(dir), { autoCompactEnabled: false });
  assert.deepEqual(writeLocal(dir, {}), { changed: true });

  for (const odd of [{ hooks: 'x' }, { hooks: [] }, { hooks: { PreCompact: 'x' } }]) {
    putLocal(dir, odd);
    assert.deepEqual(ensureHook(dir, ENTRY), { changed: false }, JSON.stringify(odd));
    assert.deepEqual(readLocal(dir), odd);
  }
  putLocal(dir, '{ 깨진');
  assert.throws(() => ensureHook(dir, ENTRY), { code: 'BAD_LOCAL' });
  assert.equal(fs.readFileSync(localFile(dir), 'utf8'), '{ 깨진');
});

test('git 이 그 파일을 무시하나: 무시 · 저장소가 아님 · git 없음 = 넣어도 된다 / 무시하지 않음 = 안 된다 · 그 밖의 실패는 던진다', async () => {
  const seen = [];
  const run = (code) => async (file, args) => {
    seen.push(args.slice(0, 2).concat(args.slice(-3)).join(' '));
    if (code !== 0) throw Object.assign(new Error('git'), { code });
    return '';
  };
  assert.equal(await gitIgnores('C:\\w\\a', '.claude/settings.local.json', { run: run(0) }), true);
  assert.equal(await gitIgnores('C:\\w\\a', '.claude/settings.local.json', { run: run(1) }), false);
  assert.equal(await gitIgnores('C:\\w\\a', '.claude/settings.local.json', { run: run(128) }), true);
  assert.equal(await gitIgnores('C:\\w\\a', '.claude/settings.local.json', { run: run('ENOENT') }), true);
  await assert.rejects(gitIgnores('C:\\w\\a', '.claude/settings.local.json', { run: run('ETIMEDOUT') }));
  assert.equal(seen[0], '-C C:\\w\\a check-ignore -q .claude/settings.local.json');
});

/** 슬롯 a (실제 임시 폴더) · 세션 100 이 떠 있다 */
function world(t, { config = {}, ignores = async () => true } = {}) {
  const ws = tmp(t, 'csm-hookws-');
  const dir = path.join(ws, 'a');
  fs.mkdirSync(dir);
  const w = makeMonitor(t, { slots: [{ id: 'a', title: 'a', dir: 'a' }], config: { workspace: ws, dryRun: false, compactHook: true, ...config }, now: T0 });
  const asked = [];
  w.mon.hooks.ignores = async (d, rel) => (asked.push(rel), ignores(d));
  const sid = uuid();
  const file = transcriptPath(w.home, dir, sid);
  writeJsonl(file, [L.assistant(T0 - 60e3, 'claude-opus-5-5', { cc: 0, cr: 1000 })]);
  const status = (s, at = w.getNow(), id = sid, version = '2.1.337') => sessionFile(w.home, { pid: 100, sessionId: id, cwd: dir, status: s, startedAt: T0 - 3600e3, extra: { statusUpdatedAt: at, updatedAt: at, version } });
  status('idle', T0 - 60e3);
  const evs = () =>
    w.events
      .read({ limit: 50 })
      .reverse()
      .map((e) => [e.action, e.text || '']);
  /** 점검 한 번 + 훅 맞추기가 끝날 때까지 */
  const tick = async () => {
    await w.mon.tick();
    await w.mon.hooks.running;
  };
  return { ...w, dir, sid, file, status, evs, tick, asked, view: () => w.mon.viewById('a'), st: () => w.state.slots.a, advance: (ms) => w.setNow(w.getNow() + ms) };
}

test('데몬이 관리 폴더에 훅을 넣는다: 첫 점검에 · 로그 한 줄 · 그 뒤로는 1분마다 보기만 · 끄면(compactHook: false) 지운다', async (t) => {
  const x = world(t);
  putLocal(x.dir, { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '250000' } });
  await x.tick();
  const want = hookEntry({ node: process.execPath, script: HOOK_JS, port: x.cfg.port, dataDir: x.cfg.dataDir });
  assert.deepEqual(readLocal(x.dir), { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '250000' }, hooks: { PreCompact: [{ hooks: [want] }] } });
  assert.deepEqual(x.evs().at(-1), ['압축 훅', '넣음 1']);
  assert.deepEqual(x.asked, ['.claude/settings.local.json']);

  const before = fs.statSync(localFile(x.dir)).mtimeMs;
  const n = x.evs().filter((e) => e[0] === '압축 훅').length;
  for (let i = 0; i < 3; i++) {
    x.advance(61e3);
    await x.tick();
  }
  assert.deepEqual([fs.statSync(localFile(x.dir)).mtimeMs, x.evs().filter((e) => e[0] === '압축 훅').length, x.asked.length], [before, n, 1], '그대로면 쓰지도 · 적지도 않는다 · git 에는 10분에 한 번만 묻는다');

  // 끈 데몬 (설정 compactHook: false): 넣어 둔 것을 지운다
  const y = world(t, { config: { compactHook: false } });
  putLocal(y.dir, { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '250000' }, hooks: { PreCompact: [{ hooks: [want] }] } });
  await y.tick();
  assert.deepEqual(readLocal(y.dir), { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '250000' } });
  assert.deepEqual([y.evs().at(-1), y.asked], [['압축 훅', '뺌 1'], []]);
});

test('넣지 않는 때: git 이 설정 파일을 무시하지 않는 폴더 (있던 것도 지운다 · 경고 한 번) · dry-run · 없는 폴더 (만들지 않는다)', async (t) => {
  const x = world(t, { ignores: async () => false });
  const old = hookEntry({ node: process.execPath, script: HOOK_JS, port: x.cfg.port, dataDir: x.cfg.dataDir });
  putLocal(x.dir, { hooks: { PreCompact: [{ hooks: [old] }] } });
  await x.tick();
  assert.deepEqual(readLocal(x.dir), {}, '훅에는 이 PC 의 경로가 들어 있다 — 커밋에 섞일 수 있는 곳에는 두지 않는다');
  x.advance(61e3);
  await x.tick();
  assert.deepEqual(x.evs().filter((e) => e[0] === '압축 훅 안 넣음'), [['압축 훅 안 넣음', 'git 이 설정 파일을 무시하지 않음']]);

  const y = world(t, { config: { dryRun: true } });
  await y.tick();
  assert.equal(fs.existsSync(localFile(y.dir)), false, 'dry-run 은 손대지 않는다');

  const z = world(t);
  fs.rmSync(z.dir, { recursive: true });
  await z.tick();
  assert.equal(fs.existsSync(z.dir), false, '없는 폴더를 만들지 않는다');

  // 옛 Claude Code 로 떠 있는 세션: 넣지 않는다 (있던 것은 지운다) — 새 버전으로 다시 뜨면 넣는다
  const o = world(t);
  o.status('idle', T0 - 60e3, o.sid, '2.1.334');
  putLocal(o.dir, { hooks: { PreCompact: [{ hooks: [old] }] } });
  await o.tick();
  o.advance(61e3);
  await o.tick();
  assert.deepEqual(readLocal(o.dir), {});
  o.status('idle', T0 - 60e3, o.sid, '2.1.337');
  o.advance(61e3);
  await o.tick();
  o.advance(61e3);
  await o.tick();
  assert.ok(readLocal(o.dir).hooks);

  // git 에 묻다가 실패하면 넣지 않는다 · 세 번 이어지면 경고 (한 번 늦는 것은 알릴 일이 아니다) · 명령줄(폴더 경로)은 적지 않는다
  const e = world(t, { ignores: async () => Promise.reject(Object.assign(new Error('Command failed: git -C C:\\secret'), { killed: true, code: null })) });
  await e.tick();
  assert.equal(fs.existsSync(localFile(e.dir)), false);
  assert.deepEqual(e.evs().filter(([a]) => a === '압축 훅 실패'), []);
  for (let i = 0; i < 3; i++) {
    e.advance(61e3);
    await e.tick();
  }
  assert.deepEqual(e.evs().filter(([a]) => a === '압축 훅 실패'), [['압축 훅 실패', '응답 없음 8초']]);
});

test('슬롯을 빼면 그 폴더의 훅을 지운다 · 슬롯이 늘면 1분을 기다리지 않고 넣는다', async (t) => {
  const x = world(t);
  await x.tick();
  assert.ok(readLocal(x.dir).hooks);
  fs.mkdirSync(path.join(x.ws, 'b'));
  assert.equal((await x.mon.actions.add({ dir: 'b', title: 'b', launchNow: false })).ok, true);
  x.advance(1000);
  await x.tick();
  assert.ok(readLocal(path.join(x.ws, 'b')).hooks, '새 슬롯');
  fs.rmSync(path.join(x.home, 'sessions', '100.json'));
  await x.tick();
  assert.equal((await x.mon.actions.remove('a')).ok, true);
  assert.deepEqual(readLocal(x.dir), {});
});

/** 탭에서 /compact 를 쳤다: 세션이 작업 중이 되고 훅이 알린다 → 다음 점검에 「압축 중」 */
async function begin(x, trigger = 'manual') {
  x.status('busy');
  assert.deepEqual(x.mon.onHook({ event: 'PreCompact', sessionId: x.sid, trigger }), { ok: true });
  x.advance(1000);
  await x.tick();
  assert.equal(x.view().compacting, true);
}

test('훅이 알리면 「압축 중」 (탭에서 친 것 · 자동 압축) — 관리하는 세션이 아니면 · 다른 사건이면 버린다', async (t) => {
  const x = world(t);
  await x.tick();
  assert.equal(x.view().compacting, false);
  assert.deepEqual(x.mon.onHook({ event: 'PreCompact', sessionId: uuid(), trigger: 'manual' }), { ok: false }, '모르는 세션');
  assert.deepEqual(x.mon.onHook({ event: 'PostCompact', sessionId: x.sid }), { ok: false });
  assert.deepEqual(x.mon.onHook({ event: 'PreCompact' }), { ok: false });
  assert.deepEqual(x.mon.onHook(null), { ok: false });
  assert.equal(x.st(), undefined);
  // 압축할 것이 없어 바로 끝난 압축 (알림은 오지만 세션은 쉰다): 「압축 중」으로 보이지 않고 다음 점검에 거둔다
  assert.deepEqual(x.mon.onHook({ event: 'PreCompact', sessionId: x.sid, trigger: 'manual' }), { ok: true });
  x.advance(1000);
  await x.tick();
  assert.deepEqual([x.view().compacting, x.st().compactNow], [false, null]);

  await begin(x, 'auto');
  assert.deepEqual(x.st().compactNow, { sid: x.sid, since: x.getNow() - 1000, trigger: 'auto' });
  assert.equal(x.st().compactWatch, undefined, '시킨 압축이 아니다 — 보이는 것만 바뀐다');
  // 끝: 기록의 압축 줄
  x.advance(60e3);
  appendJsonl(x.file, [L.compact(x.getNow(), 'auto')]);
  await x.tick();
  assert.deepEqual([x.view().compacting, x.st().compactNow], [false, null]);
});

test('훅이 알린 압축의 끝: 기록의 압축 줄 (손으로 한 것은 로그에도) · 압축할 것 없음 · 실패 — 알림보다 앞선 옛 줄은 끝이 아니다', async (t) => {
  const x = world(t);
  await x.tick();
  await begin(x);
  x.advance(120e3);
  appendJsonl(x.file, [L.compact(x.getNow(), 'manual', 900_000, 20_000)]);
  await x.tick();
  assert.deepEqual([x.view().compacting, x.st().compactNow, x.evs().at(-1)[0]], [false, null, '압축']);

  await begin(x);
  appendJsonl(x.file, [L.compactNone(x.getNow() - 900)]); // 훅과 거의 같은 때 (알림이 데몬에 닿기 조금 전일 수 있다)
  await x.tick();
  assert.equal(x.view().compacting, false);

  await begin(x);
  appendJsonl(x.file, [L.compactFail(x.getNow(), 'API Error')]);
  await x.tick();
  assert.equal(x.view().compacting, false);

  await begin(x);
  x.mon.hooks.ended('a', { k: 'compact', t: x.st().compactNow.since - 10e3 });
  assert.ok(x.st().compactNow, '그 전 압축의 줄');
});

test('훅이 알린 압축의 끝: 세션이 쉰다 (탭에서 취소) · 그 뒤로 상태가 또 바뀌었다 (취소하고 바로 다음 일) · 다른 대화 · 20분 — 알림보다 먼저 시작한 점검은 판단하지 않는다', async (t) => {
  const x = world(t);
  await x.tick();
  await begin(x);
  x.advance(5e3);
  await x.tick();
  assert.equal(x.view().compacting, true, '도는 동안');
  x.status('idle');
  await x.tick();
  assert.deepEqual([x.view().compacting, x.st().compactNow], [false, null]);

  await begin(x);
  x.advance(5e3);
  x.status('busy'); // 취소 → 쉼 → 바로 다음 일 (쉬는 것을 못 봤다)
  await x.tick();
  assert.equal(x.view().compacting, false);

  await begin(x);
  x.status('busy', x.getNow() - 1000, uuid()); // /clear · 다른 대화
  x.advance(1000);
  await x.tick();
  assert.equal(x.st().compactNow, null);
  x.status('idle');
  await x.tick();

  await begin(x);
  x.advance(19 * 60e3);
  await x.tick();
  assert.equal(x.view().compacting, true);
  x.advance(2 * 60e3);
  await x.tick();
  assert.equal(x.view().compacting, false, '끝을 못 본 압축은 20분에 거둔다');

  // 알림보다 먼저 시작한 점검: 그 점검이 읽은 세션 목록은 압축 전 것이다 (쉼)
  x.status('busy');
  x.mon.onHook({ event: 'PreCompact', sessionId: x.sid, trigger: 'manual' });
  const since = x.st().compactNow.since;
  x.mon.hooks.watch(new Map([['a', { sessionId: x.sid, status: 'idle', statusUpdatedAt: since - 60e3 }]]), since - 5);
  assert.ok(x.st().compactNow);
  x.mon.hooks.watch(new Map([['a', { sessionId: x.sid, status: 'idle', statusUpdatedAt: since - 60e3 }]]), since + 5);
  assert.equal(x.st().compactNow, null);
});

/** bin/hook.js 를 실제로 돌린다 → { code, out, err } */
function runHook(args, input) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [HOOK_JS, ...args], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    c.stdout.on('data', (d) => (out += d));
    c.stderr.on('data', (d) => (err += d));
    c.on('exit', (code) => resolve({ code, out, err }));
    c.stdin.end(input);
  });
}

test('bin/hook.js: 사건 이름 · 세션 id · 종류만 데몬에 보낸다 (내부 토큰) · 아무것도 찍지 않고 0 으로 끝난다 — 데몬이 없어도 · 입력이 깨져도', async (t) => {
  const dataDir = tmp(t, 'csm-hookdata-');
  fs.writeFileSync(path.join(dataDir, 'internal-token'), `${'a'.repeat(64)}\n`);
  const got = [];
  const srv = http.createServer((req, res) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', () => {
      got.push({ url: req.url, method: req.method, host: req.headers.host, token: req.headers['x-csm-token'], body: JSON.parse(s) });
      res.end('{"ok":true}');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const port = srv.address().port;
  const input = JSON.stringify({ session_id: 's-1', transcript_path: 'C:\\secret\\t.jsonl', cwd: 'C:\\secret', hook_event_name: 'PreCompact', trigger: 'manual', custom_instructions: '비밀 지시문' });

  assert.deepEqual(await runHook(['csm-hook', String(port), dataDir], input), { code: 0, out: '', err: '' });
  assert.deepEqual(got, [{ url: '/internal/hook', method: 'POST', host: `127.0.0.1:${port}`, token: 'a'.repeat(64), body: { event: 'PreCompact', sessionId: 's-1', trigger: 'manual' } }]);

  srv.close();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(await runHook(['csm-hook', String(port), dataDir], input), { code: 0, out: '', err: '' }, '데몬이 없다');
  assert.deepEqual(await runHook(['csm-hook', String(port), dataDir], '{ 깨진'), { code: 0, out: '', err: '' });
  assert.deepEqual(await runHook(['csm-hook', String(port), path.join(dataDir, 'none')], input), { code: 0, out: '', err: '' }, '토큰 파일이 없다');
  assert.deepEqual(await runHook([], input), { code: 0, out: '', err: '' });
});
