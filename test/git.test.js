'use strict';
/* 세션 폴더의 git 상태 (lib/git.js · engine/git.js · SPEC 14.11 · 사용자 승인 2026-11-28) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { failText, parseStatus, parseFilterNames, gitStatus, gitTodayCommits, ARGS } = require('../src/lib/git.js');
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
  // 필터: 이름을 먼저 읽어 status 앞에 -c 로 끈다 · 필터 설정이 없으면(끝 코드 1) 그대로
  const calls = [];
  await gitStatus('C:\\w\\a', { run: async (file, args) => (calls.push(args), args.includes('config') ? 'filter.lfs.clean\nfilter.lfs.process\nfilter.lfs.required\n' : OUT) });
  const st = calls[1];
  assert.ok(st.indexOf('filter.lfs.process=') !== -1 && st.indexOf('filter.lfs.process=') < st.indexOf('status'));
  assert.deepEqual(st.filter((a) => a.startsWith('filter.')), ['filter.lfs.process=', 'filter.lfs.clean=', 'filter.lfs.smudge=', 'filter.lfs.required=false']);
  const none = await gitStatus('C:\\w\\a', { run: async (file, args) => (args.includes('config') ? Promise.reject(Object.assign(new Error('x'), { code: 1 })) : OUT) });
  assert.equal(none.branch, 'feat/tray');
});

test('실제 git: 이 저장소를 읽어도 index 를 고쳐 쓰지 않는다', async () => {
  const root = path.join(__dirname, '..');
  // 작업 트리(worktree)에서는 .git 이 파일이라 git 에게 index 자리를 묻는다
  const idx = path.resolve(root, execFileSync('git', ['-C', root, 'rev-parse', '--git-path', 'index'], { windowsHide: true }).toString().trim());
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

/** 시험용 저장소: 이 PC 의 git 설정(전역 · 시스템)을 안 읽는 환경 */
function scratchRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-gitx-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'r');
  fs.mkdirSync(repo);
  const globalCfg = path.join(dir, 'gitconfig');
  fs.writeFileSync(globalCfg, '');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: globalCfg, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  git('init', '-q');
  return { dir, repo, env, git };
}

test('실제 git: 오늘 커밋 수에 첫 커밋(initial)도 센다 · amend 는 빼고 (2026-12-02 리뷰)', async (t) => {
  const { repo, env, git } = scratchRepo(t);
  fs.writeFileSync(path.join(repo, 'a.txt'), '1');
  git('add', 'a.txt');
  git('commit', '-q', '-m', '첫 커밋 메시지는 길다 — 넘쳐서 잘린다');
  fs.writeFileSync(path.join(repo, 'a.txt'), '2');
  git('commit', '-q', '-am', '둘째');
  git('commit', '-q', '--amend', '-m', '둘째 고침');
  assert.equal(await gitTodayCommits(repo, Date.now() - 3600e3, { env }), 2);
});

test('실제 git: status 가 저장소 설정의 clean 필터를 띄우지 않는다 (LFS 같은 것 · 2026-12-02 리뷰)', async (t) => {
  const { dir, repo, env, git } = scratchRepo(t);
  const mark = path.join(dir, 'filter-ran.txt');
  const script = path.join(dir, 'clean.js');
  fs.writeFileSync(script, `require('fs').appendFileSync(${JSON.stringify(mark)}, 'x'); process.stdin.pipe(process.stdout);`);
  const q = (p) => `"${p.split(path.sep).join('/')}"`;
  git('config', 'filter.probe.clean', `${q(process.execPath)} ${q(script)}`);
  git('config', 'filter.probe.required', 'true');
  fs.writeFileSync(path.join(repo, '.gitattributes'), '*.dat filter=probe\n');
  fs.writeFileSync(path.join(repo, 'a.dat'), 'same');
  git('add', '.');
  git('commit', '-q', '-m', 'x');
  assert.ok(fs.existsSync(mark), '필터가 실제로 걸려 있다 (add 때 돌았다)');
  fs.rmSync(mark);
  const later = Date.now() / 1000 + 60;
  fs.utimesSync(path.join(repo, 'a.dat'), later, later); // 내용은 같고 stat 만 바뀜 → status 가 내용을 견준다
  const r = await gitStatus(repo, { env });
  assert.equal(r.changed, 0);
  assert.equal(fs.existsSync(mark), false, 'clean 필터가 안 돌았다');
});

test('필터 이름 읽기: filter.<이름>.<키> · 점 든 이름 · -c 로 못 넘길 이름은 뺀다', () => {
  assert.deepEqual(parseFilterNames('filter.lfs.clean\nfilter.lfs.process\nfilter.a.b.smudge\r\nfilter.x=y.clean\nfilter.lfs\ncore.fsmonitor\n'), ['lfs', 'a.b']);
});

test('감시: 1분에 한 바퀴 · 하나씩 · 겹치지 않음 · 못 읽으면 전 값 그대로 + 경고 한 번 · 뺀 슬롯은 지움 · 끄면 안 봄', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-gitw-'));
  fs.mkdirSync(path.join(dir, 'a'));
  fs.mkdirSync(path.join(dir, 'b'));
  const warns = [];
  const warned = new Set(); // 감시의 warnOnce · clearWarns 와 같은 뜻 (engine/monitor.js)
  let t = 1_000_000;
  let fail = false;
  let calls = 0;
  const m = {
    cfg: { workspace: dir, gitStatus: true, fableReset: { tz: 'Asia/Seoul' } },
    slots: [{ id: 'a', dir: 'a' }, { id: 'b', dir: 'b' }, { id: 'c', dir: 'none' }],
    now: () => t,
    warnOnce: (k, r) => {
      if (!warned.has(k)) warns.push([k, r.action, r.text]);
      warned.add(k);
    },
    clearWarns: (p) => {
      for (const k of [...warned]) if (k.startsWith(p)) warned.delete(k);
    },
  };
  const w = new GitWatch(m, {
    status: async (d) => {
      calls++;
      if (fail && d.endsWith('b')) throw Object.assign(new Error('Command failed: git -C C:\\w\\b'), { code: null, killed: true, signal: 'SIGTERM' }); // execFile 이 시간을 넘겼을 때의 모양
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
    const step = () => w.tick((t += 61_000));
    await step();
    assert.equal(w.vals.has('c'), false);
    await step();
    // 한두 번 늦는 것은 알리지 않는다 (Windows 업데이트 중 · FINDINGS 10.74)
    assert.deepEqual(warns, []);
    fail = false;
    await step();
    fail = true;
    await step();
    await step();
    assert.deepEqual(warns, [], '중간에 읽히면 다시 센다');
    await step();
    assert.deepEqual(warns, [['git:b:응답 없음 8초', 'git 상태 못 읽음', '응답 없음 8초']], '세 번 이어지면 · 명령줄(폴더 경로)은 안 적는다');
    await step();
    assert.equal(warns.length, 1, '같은 실패가 이어지면 한 번');
    // 풀렸다가 다시 못 읽으면 다시 알린다 (리뷰 2026-12-02 · 전에는 데몬을 다시 띄울 때까지 없었다)
    fail = false;
    await step();
    fail = true;
    for (let i = 0; i < 3; i++) await step();
    assert.equal(warns.length, 2);
    m.slots = m.slots.filter((s) => s.id !== 'b');
    await step();
    assert.equal(w.fails.size, 0, '뺀 슬롯');
    m.cfg.gitStatus = false;
    assert.equal(w.view('a'), null);
    assert.equal(w.tick(t + 200_000), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('못 읽은 까닭 글: 시간 초과 · 오류 이름 · 끝 코드 — 명령줄은 적지 않는다', async () => {
  assert.equal(failText({ code: 'ENOENT' }), 'ENOENT');
  assert.equal(failText({ code: 1, message: 'Command failed: git -C C:\\w\\a' }), '끝 코드 1');
  assert.equal(failText(new Error('Command failed: git -C C:\\w\\a')), '오류');
  // 진짜 execFile 이 시간을 넘겼을 때
  const e = await new Promise((resolve) => execFile(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { timeout: 200, windowsHide: true }, resolve));
  assert.equal(failText(e), '응답 없음 8초');
});
