'use strict';
/* 세션 폴더의 git 상태 (lib/git.js · engine/git.js · SPEC 14.11 · 사용자 승인 2026-11-28) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseStatus, gitStatus, ARGS } = require('../src/lib/git.js');
const { GitWatch } = require('../src/engine/git.js');

const OUT = [
  '# branch.oid 87d35df8b313d2ba28be6b5e49dcd3e382fe64a0',
  '# branch.head feat/tray',
  '# branch.upstream origin/feat/tray',
  '# branch.ab +3 -1',
  '1 .M N... 100644 100644 100644 aaa bbb src/a.js',
  '2 R. N... 100644 100644 100644 aaa bbb R100 src/c.js\tsrc/b.js',
  'u UU N... 100644 100644 100644 100644 a b c src/d.js',
  '? notes.txt',
  '? tmp/',
].join('\n');

test('출력 → 브랜치 · 올리지 않은 ↑ · 받지 않은 ↓ · 바뀐 · 새 · 충돌 (파일 이름은 안 담는다)', () => {
  const r = parseStatus(OUT);
  assert.deepEqual(r, { branch: 'feat/tray', detached: false, upstream: 'origin/feat/tray', ahead: 3, behind: 1, changed: 2, untracked: 2, conflicts: 1 });
  assert.ok(!JSON.stringify(r).includes('src/a.js'));
  assert.equal(parseStatus('# branch.oid x\n# branch.head (detached)\n').detached, true);
  assert.equal(parseStatus('# branch.head main\n').upstream, null, '올린 적 없는 브랜치');
});

test('부르는 법: 읽기만 (인덱스 잠금 없음 · 저장소 설정의 프로그램 안 띄움 · 묻는 창 없음) · 셸 없이 · 저장소가 아니면 null', async () => {
  assert.ok(ARGS.includes('--no-optional-locks'));
  assert.deepEqual(ARGS.slice(1, 3), ['-c', 'core.fsmonitor=false']);
  let seen = null;
  const r = await gitStatus('C:\\w\\a', { run: async (file, args, opts) => ((seen = { file, args, opts }), OUT) });
  assert.equal(r.branch, 'feat/tray');
  assert.deepEqual(seen.args.slice(0, 2), ['-C', 'C:\\w\\a']);
  assert.equal(seen.opts.env.GIT_OPTIONAL_LOCKS, '0');
  assert.equal(seen.opts.env.GIT_TERMINAL_PROMPT, '0');
  assert.equal(seen.opts.shell, undefined);
  const notRepo = await gitStatus('C:\\w\\b', { run: async () => Promise.reject(Object.assign(new Error('fatal: not a git repository'), { code: 128 })) });
  assert.equal(notRepo, null);
  await assert.rejects(gitStatus('C:\\w\\c', { run: async () => Promise.reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })) }));
});

test('실제 git: 이 저장소를 읽어도 index 를 고쳐 쓰지 않는다', async () => {
  const root = path.join(__dirname, '..');
  // git 워크트리에서는 .git 이 파일이다 (gitdir: …) → 그 폴더의 index
  const dotGit = path.join(root, '.git');
  const gitDir = fs.statSync(dotGit).isFile() ? path.resolve(root, fs.readFileSync(dotGit, 'utf8').replace(/^gitdir:\s*/, '').trim()) : dotGit;
  const idx = path.join(gitDir, 'index');
  const before = fs.statSync(idx).mtimeMs;
  const r = await gitStatus(root);
  assert.ok(r && typeof r.branch === 'string');
  assert.equal(fs.statSync(idx).mtimeMs, before);
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-nogit-'));
  try {
    assert.equal(await gitStatus(plain), null, '저장소 아님');
  } finally {
    fs.rmSync(plain, { recursive: true, force: true });
  }
});

test('감시: 1분에 한 바퀴 · 하나씩 · 겹치지 않음 · 못 읽으면 전 값 그대로 + 경고 한 번 · 뺀 슬롯은 지움 · 끄면 안 봄', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-gitw-'));
  fs.mkdirSync(path.join(dir, 'a'));
  fs.mkdirSync(path.join(dir, 'b'));
  const warns = [];
  let t = 1_000_000;
  let fail = false;
  let calls = 0;
  const m = {
    cfg: { workspace: dir, gitStatus: true, fableReset: { tz: 'Asia/Seoul' } },
    slots: [{ id: 'a', dir: 'a' }, { id: 'b', dir: 'b' }, { id: 'c', dir: 'none' }],
    now: () => t,
    warnOnce: (k, r) => warns.push([k, r.action]),
  };
  const w = new GitWatch(m, {
    status: async (d) => {
      calls++;
      if (fail && d.endsWith('b')) throw Object.assign(new Error('x'), { code: 'ETIMEDOUT' });
      return d.endsWith('a') ? parseStatus(OUT) : null;
    },
    commits: async (d, since) => (assert.equal(since, Date.parse('1970-01-01T15:00:00Z') - 86_400_000, '오늘 0시 (서울)'), 3),
  });
  try {
    await w.tick(t);
    assert.equal(w.view('a').branch, 'feat/tray');
    assert.equal(w.view('a').today, 3, '오늘 커밋');
    assert.equal(w.view('b'), null, '저장소 아님');
    assert.equal(w.view('c'), null, '폴더 없음');
    assert.equal(calls, 2);
    assert.equal(w.tick(t + 30_000), null, '1분 안');
    fail = true;
    m.slots = m.slots.filter((s) => s.id !== 'c');
    await w.tick(t + 61_000);
    assert.deepEqual(warns, [['git:b:ETIMEDOUT', 'git 상태 못 읽음']]);
    assert.equal(w.vals.has('c'), false);
    m.cfg.gitStatus = false;
    assert.equal(w.view('a'), null);
    assert.equal(w.tick(t + 200_000), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
