'use strict';
/* 워크스페이스 옮기기 (bin/move-workspace.js · SPEC 17.1) — 임시 폴더 · 가짜 ~/.claude 에서 끝까지 · 진짜 git
 * 바깥(탐색기 · 작업 스케줄러 · 프로세스 · 데몬)은 모두 가짜다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadConfig } = require('../src/config.js');
const { projectName, latestSession } = require('../src/claude/projects.js');
const { liveKey } = require('../src/claude/registry.js');
const { movePath, swapPaths, mentions, makePlan, move, describe } = require('../bin/move-workspace.js');
const { tmp, writeJsonl, sessionFile, uuid, L } = require('./helpers.js');

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

function world(t, { config = {} } = {}) {
  const root = fs.realpathSync.native(tmp(t, 'csm-mv-'));
  const from = path.join(root, 'old_ws');
  const to = path.join(root, 'new-ws');
  const claudeHome = path.join(root, 'home', '.claude');
  const repo = path.join(from, 'manager'); // 이 저장소도 워크스페이스 안에 있다
  for (const d of [path.join(from, 'app', 'sub'), path.join(root, 'old_ws-2', 'x'), repo, path.join(claudeHome, 'sessions')]) fs.mkdirSync(d, { recursive: true });
  const cfgFile = path.join(repo, 'config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ workspace: from, claudeHome, dataDir: path.join(repo, 'data'), port: 18990, ...config }));
  const talk = (dir) => {
    const sid = uuid();
    writeJsonl(path.join(claudeHome, 'projects', dir.replace(/[^a-zA-Z0-9]/g, '-'), `${sid}.jsonl`), [L.owner(), L.user(Date.now(), dir, sid)]);
    return sid;
  };
  const sids = { app: talk(path.join(from, 'app')), other: talk(path.join(root, 'old_ws-2', 'x')) };
  const slash = (p) => p.replace(/\\/g, '/');
  fs.writeFileSync(path.join(root, 'home', '.claude.json'), JSON.stringify({ numStartups: 3, projects: { [slash(path.join(from, 'app'))]: { hasTrustDialogAccepted: true, n: 1 }, [slash(path.join(root, 'old_ws-2', 'x'))]: { n: 2 } }, githubRepoPaths: { 'a/b': [path.join(from, 'app')] } }, null, 2));
  const did = [];
  const sys = {
    pins: async () => [path.join(from, 'app'), path.join(root, 'old_ws-2')],
    unpin: async (d) => did.push(['unpin', d]),
    pin: async (d) => did.push(['pin', d]),
    windows: async () => [],
    caches: async (stop) => (stop && did.push(['caches']), []),
    tasks: async () => [
      { name: '\\claude-session-manager', text: `conhost.exe --headless "node" "${repo}\\src\\daemon.js" --config "${cfgFile}" ${repo}` },
      { name: '\\claude-session-manager-tray', text: `wscript.exe //B "${repo}\\bin\\tray.wsf" ${repo}` },
      { name: '\\mine', text: `cmd /c ${from}\\app\\run.bat ` },
      { name: '\\else', text: `cmd /c ${from}-2\\x\\run.bat ` },
    ],
    admin: async () => true,
    startTasks: async (n) => did.push(['start', n]),
    processes: async () => new Map([[process.pid, { name: 'node', cmdline: `--from ${from}` }], [4242, { name: 'server.exe', cmdline: `server ${from}\\app` }]]),
    liveness: () => ({ check: async (es) => new Map(es.map((e) => [liveKey(e), { alive: true, verified: true }])) }),
    exists: () => false,
    run: async (exe, args) => (/git/.test(exe) ? execFileSync(exe, args, { windowsHide: true, stdio: 'pipe' }) : did.push(['run', path.basename(args[4]), ...args.slice(5)])),
    post: async (...a) => did.push(['post', ...a]),
    rename: (a, b) => fs.renameSync(a, b),
  };
  const plan = (o = {}) => makePlan({ cfg: o.cfg || loadConfig(cfgFile), from, to, root: repo, sys, ...o });
  return { root, from, to, claudeHome, repo, cfgFile, sids, sys, did, plan, slash };
}

test('경로 바꾸기: 그 폴더와 아래만 · 대소문자 · 구분자는 쓰던 대로 · 앞부분만 같은 이름은 그대로', () => {
  const m = (s) => movePath(s, 'C:\\w', 'D:\\새 자리');
  assert.equal(m('c:\\W\\a\\b'), 'D:\\새 자리\\a\\b');
  assert.equal(m('C:/w/a'), 'D:/새 자리/a');
  assert.equal(m('C:\\w'), 'D:\\새 자리');
  for (const s of ['C:\\w2\\a', 'C:\\w-old', 'x C:\\w\\a', 'C:', '', null, 3]) assert.equal(m(s), null, String(s));
});

test('설정 속 경로: 값 · 키 · 배열 · 새 이름의 키가 이미 있으면 합친다 (새 것이 먼저 · 폴더 신뢰는 둘 중 하나라도)', () => {
  const r = swapPaths({ projects: { 'C:/w/a': { hasTrustDialogAccepted: true, x: 1, y: 1 }, 'C:/n/a': { hasTrustDialogAccepted: false, x: 2 }, 'C:/z': { k: 'C:\\w\\q' } }, list: ['C:\\w', 'say C:\\w'], n: 3, no: null }, 'C:\\w', 'C:\\n');
  assert.deepEqual(r.value, { projects: { 'C:/n/a': { hasTrustDialogAccepted: true, x: 2, y: 1 }, 'C:/z': { k: 'C:\\n\\q' } }, list: ['C:\\n', 'say C:\\w'], n: 3, no: null });
  assert.equal(r.n, 3);
  assert.deepEqual(swapPaths({ 'C:/n': { x: 2 }, 'C:/w': { x: 1, y: 1 } }, 'C:\\w', 'C:\\n').value, { 'C:/n': { x: 2, y: 1 } }, '새 것이 앞에 있어도');
});

test('옮기기: 폴더 · 대화 기록 폴더 · ~/.claude.json · 설정 · 워크트리 · 즐겨찾기 · 작업 — 옆 폴더(old_ws-2)는 그대로', async (t) => {
  const w = world(t);
  // 워크트리 셋: 안 ↔ 안 · 밖의 저장소 → 안 · 안의 저장소 → 밖
  const main = path.join(w.from, 'app');
  const outer = path.join(w.root, 'outer');
  fs.mkdirSync(outer);
  for (const d of [main, outer]) {
    git(d, 'init', '-q');
    git(d, 'commit', '-q', '--allow-empty', '-m', 'x');
  }
  git(main, 'worktree', 'add', '-q', path.join(w.from, 'app-w1'));
  git(main, 'worktree', 'add', '-q', path.join(w.root, 'far'));
  git(outer, 'worktree', 'add', '-q', path.join(w.from, 'app-o'));
  fs.mkdirSync(path.join(w.from, 'app', '.claude'));
  fs.writeFileSync(path.join(w.from, 'app', '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: [`Read(${w.slash(w.from)}/app/**)`] } }));

  fs.writeFileSync(path.join(w.from, 'all.bat'), `cd ${w.from}\\app`);

  const p = await w.plan();
  assert.deepEqual(p.problems, []);
  assert.deepEqual(p.projects.moves.map(([a]) => a.toLowerCase()), [projectName(path.join(w.from, 'app'))]);
  assert.deepEqual([p.pins, p.ours, p.otherTasks, p.holders], [[path.join(w.from, 'app')], ['claude-session-manager', 'claude-session-manager-tray'], ['\\mine'], ['server.exe 4242']]);
  assert.deepEqual(p.mentions, [path.join(w.to, 'all.bat'), path.join(w.to, 'app', '.claude', 'settings.json')]);
  assert.match(describe(p), /직접 고칠 것[\s\S]*\\mine/);
  assert.ok(fs.existsSync(w.from) && !w.did.length, '계획은 아무것도 바꾸지 않는다');

  const r = await move({ cfg: loadConfig(w.cfgFile), plan: p, sys: w.sys, log: () => {}, gapMs: 1 });
  assert.deepEqual(r.fails, []);
  assert.ok(!fs.existsSync(w.from) && fs.existsSync(path.join(w.to, 'app', 'sub')) && fs.existsSync(path.join(w.root, 'old_ws-2', 'x')));
  // 대화가 새 폴더에서 이어진다 (기록 앞부분의 cwd 는 옛 경로 그대로)
  assert.equal(latestSession(w.claudeHome, path.join(w.to, 'app')).sessionId, w.sids.app);
  assert.equal(latestSession(w.claudeHome, path.join(w.root, 'old_ws-2', 'x')).sessionId, w.sids.other);
  const cj = json(path.join(w.root, 'home', '.claude.json'));
  assert.deepEqual(Object.keys(cj.projects), [w.slash(path.join(w.to, 'app')), w.slash(path.join(w.root, 'old_ws-2', 'x'))]);
  assert.equal(cj.projects[w.slash(path.join(w.to, 'app'))].hasTrustDialogAccepted, true);
  assert.deepEqual([cj.githubRepoPaths['a/b'], cj.numStartups], [[path.join(w.to, 'app')], 3]);
  const cfg = loadConfig(path.join(w.to, 'manager', 'config.json'));
  assert.deepEqual([cfg.workspace, cfg.dataDir], [w.to, path.join(w.to, 'manager', 'data')]);
  for (const d of [path.join(w.to, 'app-w1'), path.join(w.to, 'app-o'), path.join(w.root, 'far')]) assert.equal(git(d, 'status', '--porcelain'), '', d);
  for (const d of [path.join(w.to, 'app'), outer]) assert.doesNotMatch(git(d, 'worktree', 'list', '--porcelain'), /^prunable/m, d);
  assert.deepEqual(w.did, [
    ['run', 'tray.ps1', '-Quit'],
    ['unpin', [path.join(w.from, 'app')]],
    ['caches'],
    ['pin', [path.join(w.to, 'app')]],
    ['run', 'install-task.ps1', '-Config', path.join(w.to, 'manager', 'config.json')],
    ['start', ['claude-session-manager', 'claude-session-manager-tray']],
  ]);
  assert.deepEqual([json(path.join(r.backup, 'claude.json')).numStartups, json(path.join(r.backup, 'moved.json')).from], [3, w.from]);
});

test('폴더를 못 옮기면(누가 쥐고 있음) 아무것도 안 바꾼 채 되돌린다', async (t) => {
  const w = world(t);
  const before = fs.readFileSync(path.join(w.root, 'home', '.claude.json'), 'utf8');
  let n = 0;
  w.sys.rename = () => {
    n++;
    throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
  };
  const r = await move({ cfg: loadConfig(w.cfgFile), plan: await w.plan(), sys: w.sys, log: () => {}, tries: 3, gapMs: 1 });
  assert.deepEqual([r.ok, n], [false, 3]);
  assert.match(r.fails[0], /EBUSY[\s\S]*server\.exe 4242/);
  assert.equal(fs.readFileSync(path.join(w.root, 'home', '.claude.json'), 'utf8'), before);
  assert.ok(fs.existsSync(path.join(w.claudeHome, 'projects', path.join(w.from, 'app').replace(/[^a-zA-Z0-9]/g, '-'))));
  assert.deepEqual(w.did.slice(-2), [['pin', [path.join(w.from, 'app')]], ['start', ['claude-session-manager', 'claude-session-manager-tray']]]);
});

test('폴더를 이미 옮겼으면 나머지만 · 새 이름의 기록 폴더가 있으면 겹치지 않는 것만 · 다시 돌리면 할 일이 없다', async (t) => {
  const w = world(t);
  fs.renameSync(w.from, w.to);
  const cfgFile = path.join(w.to, 'manager', 'config.json');
  const at = { cfg: loadConfig(cfgFile), root: path.join(w.to, 'manager') };
  const name = (d) => path.join(w.claudeHome, 'projects', d.replace(/[^a-zA-Z0-9]/g, '-'));
  const later = uuid();
  writeJsonl(path.join(name(path.join(w.to, 'app')), `${later}.jsonl`), [L.owner(), L.user(Date.now(), path.join(w.to, 'app'), later)]);
  const p = await w.plan(at);
  assert.deepEqual([p.moved, p.problems, p.ours.length], [true, [], 2], '작업은 아직 옛 경로를 가리킨다');
  const r = await move({ cfg: at.cfg, plan: p, sys: w.sys, log: () => {} });
  assert.deepEqual(r.fails, []);
  assert.deepEqual(fs.readdirSync(name(path.join(w.to, 'app'))).sort(), [`${later}.jsonl`, `${w.sids.app}.jsonl`].sort());
  assert.ok(!fs.existsSync(name(path.join(w.from, 'app'))));
  const p2 = await w.plan({ ...at, cfg: loadConfig(cfgFile) });
  assert.deepEqual([p2.projects.moves, p2.claudeJson.n, p2.config.n, p2.trees.size], [[], 0, 0, 0]);
});

test('옮기지 않는 때: 떠 있는 claude · 열린 탭 · 관리자 아님 · 이미 있는 폴더 · 안쪽 · 다른 드라이브 · 다른 워크스페이스', async (t) => {
  const w = world(t);
  const why = async (o) => (await w.plan(o)).problems.join(' / ');
  sessionFile(w.claudeHome, { pid: 77, sessionId: uuid(), cwd: 'C:\\elsewhere', status: 'idle' });
  fs.mkdirSync(path.join(w.repo, 'data'));
  fs.writeFileSync(path.join(w.repo, 'data', 'state.json'), JSON.stringify({ slots: { a: { shellPid: 5, shellStart: '1', wrapperPid: 6, wrapperStart: '1' }, b: { wrapperPid: 7, wrapperStart: '1' }, c: {} } }));
  w.sys.admin = async () => false;
  assert.match(await why(), /떠 있는 claude 1개.*열린 탭 2개.*관리자/);
  assert.match(await why({ to: path.join(w.root, 'old_ws-2') }), /이미 있음/);
  assert.match(await why({ to: path.join(w.from, 'in') }), /안에 있음/);
  assert.match(await why({ to: 'Q:\\ws' }), /다른 드라이브/);
  assert.match(await why({ from: path.join(w.root, 'old_ws-2') }), /워크스페이스가 다름/);
  assert.match(await why({ from: path.join(w.root, 'home'), to: path.join(w.root, 'h2') }), /워크스페이스가 아님/);
  // 다른 설정으로 돌리면 운영의 작업 · 트레이는 건드리지 않는다
  const dev = path.join(w.repo, 'config.dev.json');
  fs.writeFileSync(dev, JSON.stringify({ extends: 'config.json' }));
  assert.deepEqual((await w.plan({ cfg: loadConfig(dev) })).ours, []);
});

test('옛 경로가 남은 파일: JSON 의 두 겹 역슬래시 · / 도 · 앞부분만 같은 이름과 데몬이 넣은 훅은 아니다', (t) => {
  const { hookEntry, ensureHook } = require('../src/claude/local-settings.js');
  const dir = tmp(t, 'csm-mv-');
  const put = (n, s) => (fs.writeFileSync(path.join(dir, n), s), path.join(dir, n));
  const files = [put('1', '{"a":"C:\\\\w.s\\\\x"}'), put('2', 'C:/w.s/x'), put('3', 'C:\\w.s'), put('4', 'C:\\w.s-old\\x'), put('5', 'C:\\wxs\\x'), path.join(dir, 'none')];
  assert.deepEqual(mentions(files, 'C:\\w.s').map((f) => path.basename(f)), ['1', '2', '3']);
  ensureHook(dir, hookEntry({ node: 'node', script: 'C:\\w.s\\bin\\hook.js', port: 1, dataDir: 'C:\\w.s\\data' }));
  assert.deepEqual(mentions([path.join(dir, '.claude', 'settings.local.json')], 'C:\\w.s'), []);
});
