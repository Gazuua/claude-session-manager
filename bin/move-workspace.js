'use strict';
/* 워크스페이스 옮기기 (SPEC 17.1 · README 운영 · FINDINGS 10.80) — 폴더 이름을 바꾸고 옛 경로가 적힌 곳을 같이 고친다
 *   node bin/move-workspace.js --from <지금 폴더> --to <새 폴더>          무엇을 할지만 보여 준다 (바꾸지 않음)
 *   node bin/move-workspace.js --from <지금 폴더> --to <새 폴더> --run    옮긴다 (claude 세션 · 작업 창을 모두 닫은 뒤)
 *   … --config <설정 파일>    (없으면 config.json)
 * 순서: 백업 → 트레이 · 데몬 끄기 → 폴더를 쥔 것 놓기(Tortoise 캐시 · 탐색기 즐겨찾기) → 폴더 이름 바꾸기
 *   → 대화 기록 폴더(~/.claude/projects) → ~/.claude.json → 설정 파일 → git 워크트리 → 즐겨찾기 → 작업 스케줄러 · 데몬
 * - 폴더를 못 옮기면 아무것도 바꾸지 않은 상태로 되돌리고 멈춘다 · 옮긴 뒤의 단계는 하나가 안 돼도 나머지를 하고 끝에 알린다
 * - 폴더를 이미 옮겼으면(손으로 · 도중에 멈춤) 같은 명령이 나머지만 한다
 * - 지우는 것은 없다 (비게 된 기록 폴더만) · 대화 기록의 내용은 고치지 않는다 (앞부분의 옛 경로는 claude/projects.js 가 폴더 이름으로 알아본다)
 * - 끄는 프로그램은 데몬 · 트레이 · Tortoise 캐시(탐색기가 다시 띄운다)뿐이다. 그 밖에 폴더를 쥔 것은 이름만 알린다 */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { loadConfig, resolveConfigPath, expandPath } = require('../src/config.js');
const { writeJsonAtomic, readJson, readToken } = require('../src/lib/store.js');
const { normDir } = require('../src/lib/paths.js');
const { readSessionFiles, liveKey, Liveness, UUID_RE } = require('../src/claude/registry.js');
const { headOf, projectName } = require('../src/claude/projects.js');
const { withHook } = require('../src/claude/local-settings.js');
const { runPowerShell, processTable, pidExists, POWERSHELL, ps51Env } = require('../src/win/proc.js');

const ROOT = path.resolve(__dirname, '..');
const TASKS = ['claude-session-manager', 'claude-session-manager-tray'];
const DEPTH = 4; // 워크스페이스 아래 몇 단계까지 폴더 · 워크트리를 찾나
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => normDir(a) === normDir(b);

/* ───── 경로 바꾸기 ───── */

/** p 가 dir 이거나 그 아래인가 (/ · \ · 대소문자 무시) */
function under(p, dir) {
  const a = normDir(p);
  const b = normDir(dir);
  return a === b || a.startsWith(`${b}\\`);
}

/** from 아래의 절대 경로면 to 아래로 (구분자는 그 글자가 쓰던 것으로) · 아니면 null */
function movePath(s, from, to) {
  if (typeof s !== 'string' || s.length < from.length || s.length > 4096 || !/^[a-z]:[\\/]/i.test(s)) return null;
  const head = s.slice(0, from.length).replace(/\//g, '\\').toLowerCase();
  const rest = s.slice(from.length);
  if (head !== from.toLowerCase() || (rest && !/^[\\/]/.test(rest))) return null;
  return (s.includes('/') && !s.includes('\\') ? to.replace(/\\/g, '/') : to) + rest;
}

/** 값 속의 경로 글자(값 · 키)를 바꾼 새 값 — 글자 전체가 경로인 것만 · n = 바꾼 수
 *  새 이름의 키가 이미 있으면(옮긴 뒤 claude 를 한 번 띄웠다) 합친다: 새 것이 먼저 · 폴더 신뢰는 둘 중 하나라도 했으면 한 것 (같은 폴더다) */
function swapPaths(v, from, to, expand = (s) => s) {
  let n = 0;
  const walk = (x) => {
    if (typeof x === 'string') {
      const p = movePath(expand(x), from, to);
      if (p === null) return x;
      n++;
      return p;
    }
    if (Array.isArray(x)) return x.map(walk);
    if (!x || typeof x !== 'object') return x;
    const out = {};
    for (const [k, val] of Object.entries(x)) {
      const nk = movePath(k, from, to);
      if (nk !== null) n++;
      const key = nk === null ? k : nk;
      const next = walk(val);
      const had = Object.hasOwn(out, key) ? out[key] : undefined;
      const obj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
      if (obj(had) && obj(next)) {
        const [old, cur] = nk === null ? [had, next] : [next, had];
        out[key] = { ...old, ...cur };
        if (old.hasTrustDialogAccepted === true) out[key].hasTrustDialogAccepted = true;
      } else if (had === undefined || nk === null) out[key] = next;
    }
    return out;
  };
  return { value: walk(v), n };
}

/* ───── 찾기 (읽기만) ───── */

/** base 아래 폴더들의 상대 경로와 .git (폴더 = 저장소 · 파일 = 워크트리) — 링크 · node_modules 는 안 들어간다 */
function scan(base) {
  const dirs = [''];
  const repos = [];
  const trees = [];
  const go = (rel, depth) => {
    let list;
    try {
      list = fs.readdirSync(path.join(base, rel), { withFileTypes: true });
    } catch {
      return; // 못 읽는 폴더
    }
    for (const e of list) {
      const r = path.join(rel, e.name);
      if (e.name === '.git') (e.isDirectory() ? repos : trees).push(rel);
      else if (e.isDirectory() && e.name !== 'node_modules') {
        dirs.push(r);
        if (depth < DEPTH) go(r, depth + 1);
      }
    }
  };
  go('', 1);
  return { dirs, repos, trees };
}

const readText = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};

/** 옛 경로로 이어진 워크트리: 저장소(새 경로) → 다시 이을 워크트리들(새 경로) — git worktree repair 에 넘긴다 */
function worktrees(base, found, from, to) {
  const out = new Map();
  const at = (p) => movePath(path.resolve(p), from, to) || path.resolve(p);
  const add = (main, tree) => {
    const key = [...out.keys()].find((k) => same(k, main)) || main;
    const list = out.get(key) || [];
    if (!list.some((x) => same(x, tree))) list.push(tree);
    out.set(key, list);
  };
  for (const rel of found.trees) {
    const dir = path.join(base, rel);
    const m = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]([^\\/]+?)\s*$/.exec(readText(path.join(dir, '.git')));
    if (!m || !path.isAbsolute(m[1])) continue; // 서브모듈 · 상대 경로
    const main = [m[1], at(m[1])].find((p) => fs.existsSync(path.join(p, '.git')));
    const back = main ? readText(path.join(main, '.git', 'worktrees', m[2], 'gitdir')).trim() : '';
    if (under(m[1], from) || (back && under(back, from))) add(at(m[1]), at(path.join(base === to ? to : from, rel)));
  }
  for (const rel of found.repos) {
    const reg = path.join(base, rel, '.git', 'worktrees');
    let names = [];
    try {
      names = fs.readdirSync(reg);
    } catch {
      continue; // 워크트리 없음
    }
    for (const n of names) {
      const back = readText(path.join(reg, n, 'gitdir')).trim(); // <워크트리>/.git
      if (!path.isAbsolute(back)) continue;
      const tree = path.dirname(back);
      const link = /^gitdir:\s*(.+?)\s*$/.exec(readText(path.join(fs.existsSync(tree) ? tree : at(tree), '.git')));
      if (link && (under(tree, from) || under(link[1], from))) add(path.join(to, rel), at(tree));
    }
  }
  return out;
}

/** 대화 기록 폴더 가운데 옮길 것 — 이름만으로는 다른 폴더(.workspace · .workspace-old)와 구분이 안 된다
 *  → 이 워크스페이스에 있는(있던) 폴더의 이름이고, 밖의 폴더와 이름이 같지 않은 것만 · 그 밖에 앞부분이 같은 것은 left 로 알린다 */
function projectMoves(claudeHome, from, to, paths) {
  const root = path.join(claudeHome, 'projects');
  let names;
  try {
    names = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return { moves: [], left: [] };
  }
  const known = [...paths];
  for (const n of names) {
    for (const f of fs.readdirSync(path.join(root, n))) {
      const { cwd } = f.endsWith('.jsonl') && UUID_RE.test(f.slice(0, -6)) ? headOf(path.join(root, n, f)) : {};
      if (cwd && path.isAbsolute(cwd)) known.push(cwd);
    }
  }
  const next = new Map(); // 지금 이름 → 새 이름
  const outside = new Set();
  for (const p of known) {
    const old = projectName(p);
    if (!old) continue;
    const moved = movePath(path.resolve(p), from, to);
    if (moved === null) outside.add(old);
    else next.set(old, path.resolve(moved).replace(/[^a-zA-Z0-9]/g, '-'));
  }
  const moves = [];
  const left = [];
  const head = projectName(from);
  for (const n of names) {
    const k = n.toLowerCase();
    const to2 = next.get(k);
    if (to2 && !outside.has(k)) {
      if (to2.length > 200) left.push(n);
      else if (to2.toLowerCase() !== k) moves.push([n, to2]);
    } else if (!outside.has(k) && (k === head || k.startsWith(`${head}-`))) left.push(n);
    else if (to2) left.push(n);
  }
  return { moves, left };
}

/** 데몬이 넣어 둔 압축 훅은 빼고 본다 — 데몬이 다시 뜨면 스스로 고친다 (engine/hooks.js) */
function textOf(file) {
  const s = readText(file);
  if (!/settings\.local\.json$/i.test(file)) return s;
  try {
    return JSON.stringify(withHook(JSON.parse(s), null));
  } catch {
    return s;
  }
}

/** 옛 경로가 글자로 남은 파일 (고치지 않고 알리기만) */
function mentions(files, from) {
  const esc = from.replace(/[.*+?^${}()|[\]]/g, '\\$&').replace(/\\\\|\\(?![.*+?^${}()|[\]])/g, '[\\\\/]+');
  const re = new RegExp(`${esc}(?![\\w.-])`, 'i');
  return files.filter((f) => re.test(textOf(f)));
}

/* ───── 바깥 (시험은 가짜로 바꿔 끼운다) ───── */
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const HEAD = '$ErrorActionPreference = "SilentlyContinue"\n[Console]::OutputEncoding = [Text.Encoding]::UTF8\n';
const QUICK = "$sh = New-Object -ComObject Shell.Application\n$home1 = $sh.Namespace('shell:::{679f85cb-0220-4080-b29b-5540cc05aab6}')\n"; // 탐색기 「홈」 (즐겨찾기 + 최근)
/** 읽기 · 셸 동작: 없는 것(그 이름의 프로세스 등)은 오류로 치지 않는다 */
const ps = (script, ms) => runPowerShell(`${HEAD}${script}\nexit 0`, ms);
const lines = (s) => String(s).split(/\r?\n/).filter(Boolean);

const SYS = {
  /** 탐색기 즐겨찾기에 고정한 폴더들 */
  pins: async () => lines(await ps(`${QUICK}foreach ($i in $home1.Items()) { if ($i.IsFolder -and $i.ExtendedProperty('System.Home.IsPinned')) { $i.Path } }`, 30000)),
  unpin: (dirs) => ps(`${QUICK}$want = @(${dirs.map(q).join(',')})\nforeach ($i in @($home1.Items())) { if ($want -contains $i.Path -and $i.ExtendedProperty('System.Home.IsPinned')) { $i.InvokeVerb('unpinfromhome') } }\nStart-Sleep -Milliseconds 500`, 30000),
  // 이미 고정된 것에 다시 부르면 풀릴 수 있다 → 아닌 것만
  pin: (dirs) => ps(`${QUICK}$have = @($home1.Items() | Where-Object { $_.ExtendedProperty('System.Home.IsPinned') } | ForEach-Object { $_.Path })\nforeach ($d in @(${dirs.map(q).join(',')})) { if ($have -notcontains $d) { $f = $sh.Namespace($d); if ($f) { $f.Self.InvokeVerb('pintohome'); Start-Sleep -Milliseconds 300 } } }`, 60000),
  /** 열린 탐색기 창의 폴더들 */
  windows: async () => lines(await ps(`$sh = New-Object -ComObject Shell.Application\nforeach ($w in @($sh.Windows())) { try { $w.Document.Folder.Self.Path } catch {} }`, 30000)),
  /** Tortoise 아이콘 캐시: 폴더 안을 지켜보느라 쥐고 있다 · 탐색기가 필요할 때 다시 띄운다 → 끈 이름들 */
  caches: async (stop) => lines(await ps(`foreach ($p in @(Get-Process -Name TGitCache, TSVNCache)) { $p.ProcessName${stop ? '; $p | Stop-Process -Force' : ''} }`, 30000)),
  /** 작업 스케줄러: [{ name, text(실행 줄) }] · 관리자인가 */
  tasks: async () => JSON.parse((await ps(`ConvertTo-Json -Compress @(Get-ScheduledTask | ForEach-Object { $n = $_.TaskPath + $_.TaskName; foreach ($a in $_.Actions) { if ($a.Execute) { @{ name = $n; text = "$($a.Execute) $($a.Arguments) $($a.WorkingDirectory)" } } } })`, 60000)) || '[]'),
  admin: async () => /True/.test(await ps(`([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`, 30000)),
  startTasks: (names) => runPowerShell(`$ErrorActionPreference = 'Stop'\n${names.map((n) => `Start-ScheduledTask -TaskName ${q(n)}`).join('\n')}`, 30000),
  processes: () => processTable(),
  liveness: () => new Liveness(),
  exists: pidExists,
  run: (exe, args, cwd) => new Promise((resolve, reject) => execFile(exe, args, { cwd, windowsHide: true, timeout: 120000, env: exe === POWERSHELL ? ps51Env() : process.env }, (e, out, err) => (e ? reject(new Error(String(err || out || e.message).trim().split('\n').pop())) : resolve(out)))),
  post: (port, token, route) =>
    new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, path: route, method: 'POST', timeout: 8000, headers: { Host: `127.0.0.1:${port}`, 'Content-Type': 'application/json', 'Content-Length': 2, 'X-CSM-Token': token } }, (res) => (res.resume(), res.statusCode === 200 ? resolve() : reject(new Error(`HTTP ${res.statusCode}`))));
      r.on('timeout', () => r.destroy(new Error('시간 초과')));
      r.on('error', reject);
      r.end('{}');
    }),
  rename: (a, b) => fs.renameSync(a, b),
};

/* ───── 계획 ───── */

const claudeJsonOf = (claudeHome) => [path.join(claudeHome, '.claude.json'), path.join(path.dirname(claudeHome), '.claude.json')].find((f) => fs.existsSync(f)) || null;
const lockOf = (cfg) => readJson(path.join(cfg.dataDir, 'daemon.lock'), null);

/** 무엇을 할지 (읽기만) — problems 가 있으면 옮기지 않는다 */
async function makePlan({ cfg, from, to, root = ROOT, sys = SYS }) {
  const moved = !fs.existsSync(from) && fs.existsSync(to); // 이미 옮겼다 → 나머지만
  const problems = [];
  const bad = (s) => problems.push(s);
  if (same(from, to)) bad('같은 폴더');
  else if (under(to, from) || under(from, to)) bad('한쪽이 다른 쪽 안에 있음');
  if (path.parse(from).root.toLowerCase() !== path.parse(to).root.toLowerCase()) bad('다른 드라이브 — 같은 드라이브 안에서만');
  if (path.parse(from).root === from || under(cfg.claudeHome, from) || under(process.execPath, from) || under(os.homedir(), from)) bad(`워크스페이스가 아님: ${from}`);
  if (!moved && !fs.existsSync(from)) bad(`없음: ${from}`);
  if (!moved && fs.existsSync(to)) bad(`이미 있음: ${to}`);
  if (!moved && !fs.existsSync(path.dirname(to))) bad(`없음: ${path.dirname(to)}`);
  if (!under(cfg.workspace, from) && !under(cfg.workspace, to)) bad(`설정의 워크스페이스가 다름: ${cfg.workspace}`);
  if (problems.length) return { from, to, moved, problems };

  const lock = lockOf(cfg);
  const daemon = lock && Number.isInteger(lock.pid) && sys.exists(lock.pid) ? lock.pid : null;
  // 떠 있는 claude 는 ~/.claude.json 을 쓴다 → 워크스페이스 밖의 것도 닫는다 · 데몬이 띄운 탭의 셸은 폴더를 쥐고 있다
  const entries = readSessionFiles(cfg.claudeHome).entries;
  // 탭마다 하나: 셸 탭은 셸 · 래퍼 탭은 래퍼 (engine/wrappers.js)
  const tabs = Object.values((readJson(path.join(cfg.dataDir, 'state.json'), null) || {}).slots || {})
    .map((s) => (s.shellPid && s.shellStart ? { pid: s.shellPid, procStart: s.shellStart } : { pid: s.wrapperPid, procStart: s.wrapperStart }))
    .filter((x) => Number.isInteger(x.pid) && x.procStart);
  const live = await sys.liveness().check([...entries, ...tabs]);
  const on = (list) => new Set(list.filter((e) => (live.get(liveKey(e)) || {}).alive).map((e) => e.pid)).size;
  if (on(entries)) bad(`떠 있는 claude ${on(entries)}개 — 모두 끝낸 뒤에`);
  if (on(tabs)) bad(`열린 탭 ${on(tabs)}개 — 작업 창(${cfg.windowName})을 닫은 뒤에`);

  const inside = under(root, from) || under(root, to); // 이 저장소도 그 안에 있다 → 작업 스케줄러의 경로도 바뀐다
  const oldRoot = movePath(root, to, from) || root;
  const tasks = await sys.tasks();
  const flat = (s) => s.toLowerCase().replace(/\//g, '\\');
  const has = (t, dir) => flat(t.text).includes(`${flat(dir)}\\`);
  // 이 설정의 데몬 · 트레이 작업만 (개발 설정 · 다른 자리에 받은 저장소로 돌릴 때 운영의 것을 건드리지 않게) — 트레이는 늘 저장소의 config.json 을 본다
  const mine = [cfg.configFile, movePath(cfg.configFile, to, from) || cfg.configFile].map(flat);
  const main1 = same(cfg.configFile, path.join(root, 'config.json'));
  const isMine = { [TASKS[0]]: (t) => mine.some((f) => flat(t.text).includes(`"${f}"`)), [TASKS[1]]: (t) => main1 && (has(t, root) || has(t, oldRoot)) };
  const ours = TASKS.filter((n) => tasks.some((t) => t.name === `\\${n}` && isMine[n](t)));
  if (inside && ours.includes(TASKS[0]) && !(await sys.admin())) bad('관리자 PowerShell 에서 (데몬 작업의 경로를 바꾼다)');
  const otherTasks = [...new Set(tasks.filter((t) => has(t, from) && !ours.includes(t.name.slice(1))).map((t) => t.name))];

  const base = moved ? to : from;
  const found = scan(base);
  const claudeJson = claudeJsonOf(cfg.claudeHome);
  const cj = claudeJson ? readJson(claudeJson, {}) : {};
  const paths = [...found.dirs.map((r) => path.join(from, r)), ...Object.keys(cj.projects || {}).filter((p) => path.isAbsolute(p))];
  const pins = (await sys.pins()).filter((p) => under(p, from));
  const ls = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => re.test(n)).map((n) => path.join(dir, n)) : []);
  const places = [...ls(cfg.claudeHome, /^(settings(\.local)?\.json|CLAUDE\.md|statusline.*)$/i), ...ls(path.join(cfg.claudeHome, 'plugins'), /\.json$/i)];
  places.push(...ls(base, /\.(bat|cmd|ps1)$/i));
  for (const r of found.dirs) if (r.split(path.sep).length <= 2) places.push(...ls(path.join(base, r, '.claude'), /^settings(\.local)?\.json$/i), ...ls(path.join(base, r), /^\.mcp\.json$/i));

  let holders = [];
  let windows = [];
  if (!moved) {
    windows = (await sys.windows()).filter((p) => /^[a-z]:\\/i.test(p) && under(p, from));
    const low = from.toLowerCase();
    const own = /src[\\/]+daemon\.js|bin[\\/]+(tab|tray|focus-tab|res-probe|move-workspace)\b/i;
    holders = [...(await sys.processes())].filter(([pid, p]) => pid !== process.pid && pid !== daemon && p.cmdline.toLowerCase().replace(/\//g, '\\').includes(low) && !own.test(p.cmdline)).map(([pid, p]) => `${p.name} ${pid}`);
  }
  return {
    from, to, moved, problems, root, inside, daemon, ours, otherTasks, pins, windows, holders,
    caches: await sys.caches(false),
    projects: projectMoves(cfg.claudeHome, from, to, paths),
    claudeJson: { file: claudeJson, n: swapPaths(cj, from, to).n },
    config: { file: cfg.configFile, n: under(cfg.workspace, from) ? 1 : 0 },
    trees: worktrees(base, found, from, to),
    mentions: mentions(places, from).map((f) => movePath(f, from, to) || f),
  };
}

function describe(p) {
  const out = [`${p.from}  →  ${p.to}${p.moved ? '  (폴더는 이미 옮김 · 나머지만)' : ''}`];
  const row = (k, v) => v && out.push(`  ${k}: ${v}`);
  if (p.projects) {
    row('끄기', [p.daemon && `데몬 ${p.daemon}`, p.ours.includes(TASKS[1]) && '트레이', ...new Set(p.caches)].filter(Boolean).join(' · '));
    row('대화 기록 폴더', `${p.projects.moves.length}개`);
    row('~/.claude.json', p.claudeJson.file && `경로 ${p.claudeJson.n}곳`);
    row('설정 파일', p.config.n ? p.config.file : '');
    row('git 워크트리', [...p.trees].map(([m, t]) => `${path.basename(m)} ${t.length}개`).join(' · '));
    row('탐색기 즐겨찾기', p.pins.length ? `${p.pins.length}개 (맨 끝에 다시 고정)` : '');
    row('작업 스케줄러', p.ours.length ? p.ours.join(' · ') : '');
    row('폴더를 쥐고 있을 수 있음', [...p.holders, ...p.windows.map((w) => `탐색기 창 ${w}`)].join(' · '));
    out.push(...leftover(p));
  }
  for (const x of p.problems) out.push(`안 됨: ${x}`);
  return out.join('\n');
}

/** 이 도구가 고치지 않는 것 — 사람이 볼 것 */
function leftover(p) {
  const rows = [
    ...p.projects.left.map((n) => `기록 폴더 ${n} (어느 폴더의 것인지 모름)`),
    ...p.otherTasks.map((n) => `작업 스케줄러 ${n}`),
    ...p.mentions.map((f) => `파일 ${f}`),
  ];
  return rows.length ? ['  직접 고칠 것 (옛 경로가 적혀 있음):', ...rows.map((r) => `    ${r}`)] : [];
}

/* ───── 옮기기 ───── */

/** 폴더 하나를 옮긴다 · 새 이름이 이미 있으면 겹치지 않는 것만 옮긴다 → 못 옮긴 이름들 */
function moveInto(src, dst) {
  if (!fs.existsSync(dst)) return fs.renameSync(src, dst), [];
  const left = [];
  for (const n of fs.readdirSync(src)) {
    if (fs.existsSync(path.join(dst, n))) left.push(n);
    else fs.renameSync(path.join(src, n), path.join(dst, n));
  }
  if (!left.length) fs.rmdirSync(src);
  return left;
}

async function stopDaemon(cfg, p, sys, waitMs) {
  if (p.ours.includes(TASKS[1])) await sys.run(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(p.root, 'bin', 'tray.ps1'), '-Quit'], os.homedir()).catch(() => {});
  if (!p.daemon) return;
  await sys.post(cfg.port, readToken(cfg.dataDir) || '', '/internal/quit');
  for (const t0 = Date.now(); sys.exists(p.daemon); await wait(200)) if (Date.now() - t0 > waitMs) throw new Error(`데몬 ${p.daemon} 이 안 끝남`);
}

/** 계획대로 옮긴다 → { ok, fails, backup } · log = 한 줄씩 */
async function move({ cfg, plan: p, sys = SYS, log = console.log, tries = 10, gapMs = 1000 }) {
  const fails = [];
  const step = async (name, fn) => {
    try {
      const r = await fn();
      log(`${name}${r ? ` · ${r}` : ''}`);
    } catch (e) {
      fails.push(`${name}: ${e.message}`);
      log(`${name} · 안 됨 · ${e.message}`);
    }
  };
  // 1. 백업 (되돌릴 때 볼 것: 고칠 파일 둘 · 옮긴 이름들 · 즐겨찾기)
  const backup = path.join(cfg.claudeHome, `csm-move-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}`);
  fs.mkdirSync(backup, { recursive: true });
  if (p.claudeJson.file) fs.copyFileSync(p.claudeJson.file, path.join(backup, 'claude.json'));
  fs.copyFileSync(cfg.configFile, path.join(backup, 'config.json'));
  writeJsonAtomic(path.join(backup, 'moved.json'), { from: p.from, to: p.to, projects: p.projects.moves, pins: p.pins });
  log(`백업 · ${backup}`);

  // 2 ~ 4. 끄고 · 놓고 · 옮긴다 (여기까지는 안 되면 되돌린다)
  const at = (f) => (p.inside && movePath(f, p.from, p.to)) || f; // 옮긴 뒤의 자리
  const startAgain = () => (p.ours.length ? sys.startTasks([...p.ours]) : null);
  try {
    await stopDaemon(cfg, p, sys, 20000);
    if (p.pins.length) await sys.unpin(p.pins);
    for (let i = 1; !p.moved; i++) {
      await sys.caches(true);
      try {
        sys.rename(p.from, p.to);
        break;
      } catch (e) {
        if (i >= tries) throw new Error(`폴더를 못 옮김 (${e.code || e.message}) — 쥐고 있는 프로그램을 닫고 다시: ${[...p.holders, ...p.windows.map((w) => `탐색기 창 ${w}`), '그 폴더에서 연 터미널 · 편집기'].join(' · ')}`);
        await wait(gapMs);
      }
    }
  } catch (e) {
    log(`멈춤 · ${e.message}`);
    if (p.pins.length) await step('즐겨찾기 되돌림', () => sys.pin(p.pins).then(() => ''));
    if (p.daemon || p.ours.includes(TASKS[1])) await step('데몬 · 트레이 다시 띄움', async () => (await startAgain(), ''));
    return { ok: false, fails: [e.message, ...fails], backup };
  }
  if (!p.moved) log(`폴더 옮김 · ${p.to}`);

  // 5 ~ 9. 옛 경로가 적힌 곳
  await step('대화 기록 폴더', () => {
    const root = path.join(cfg.claudeHome, 'projects');
    const left = p.projects.moves.flatMap(([a, b]) => moveInto(path.join(root, a), path.join(root, b)).map((n) => `${a}/${n}`));
    if (left.length) throw new Error(`새 이름의 폴더에 같은 것이 있어 둔 것: ${left.join(' · ')}`);
    return `${p.projects.moves.length}개`;
  });
  if (p.claudeJson.n) {
    await step('~/.claude.json', () => {
      const r = swapPaths(readJson(p.claudeJson.file, {}), p.from, p.to);
      writeJsonAtomic(p.claudeJson.file, r.value);
      return `경로 ${r.n}곳`;
    });
  }
  const cfgFile = at(cfg.configFile);
  if (p.config.n) {
    await step('설정 파일', () => {
      const r = swapPaths(readJson(cfgFile, {}), p.from, p.to, expandPath);
      const want = movePath(cfg.workspace, p.from, p.to);
      if (!r.value.workspace) r.value.workspace = want; // 기본값(~/.workspace)이나 extends 의 값을 쓰던 것
      writeJsonAtomic(cfgFile, r.value);
      return want;
    });
  }
  for (const [main, trees] of p.trees) await step(`git 워크트리 · ${path.basename(main)}`, () => sys.run('git', ['-C', main, 'worktree', 'repair', ...trees], p.to).then(() => `${trees.length}개`));
  const back = p.pins.map((d) => movePath(d, p.from, p.to)).filter((d) => fs.existsSync(d));
  if (back.length) await step('탐색기 즐겨찾기', () => sys.pin(back).then(() => `${back.length}개`));

  // 10. 작업 스케줄러 · 데몬 (저장소도 옮겼으면 다시 등록)
  if (p.inside && p.ours.includes(TASKS[0])) await step('작업 다시 등록', () => sys.run(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(at(p.root), 'bin', 'install-task.ps1'), '-Config', cfgFile], os.homedir()).then(() => ''));
  else if (p.inside && p.ours.includes(TASKS[1])) await step('트레이 다시 등록', () => sys.run(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(at(p.root), 'bin', 'install-task.ps1'), '-Tray'], os.homedir()).then(() => ''));
  if (p.ours.length) await step('데몬 · 트레이 띄움', async () => (await startAgain(), ''));
  else log('데몬은 손으로 띄운다: node src/daemon.js');
  return { ok: !fails.length, fails, backup };
}

async function main(argv = process.argv) {
  const arg = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  const cfg = loadConfig(resolveConfigPath(argv));
  const clean = (d) => path.resolve(d).replace(/[\\/]+$/, '');
  if (!arg('--to')) {
    console.log('사용: node bin/move-workspace.js [--from <지금 폴더>] --to <새 폴더> [--run] [--config <설정 파일>]');
    process.exitCode = 2;
    return;
  }
  const from = clean(arg('--from') || cfg.workspace);
  const to = clean(arg('--to'));
  process.chdir(os.homedir()); // 이 프로그램이 옮길 폴더를 쥐지 않게
  const plan = await makePlan({ cfg, from, to });
  console.log(describe(plan));
  if (plan.problems.length) process.exitCode = 1;
  else if (!argv.includes('--run')) console.log('확인만 함 — 옮기려면 --run');
  else {
    const r = await move({ cfg, plan });
    const rest = leftover(plan);
    if (r.ok && rest.length) console.log(rest.join('\n'));
    console.log(r.ok ? '끝 — 세션은 대시보드 › 전체 › 켜기 로 띄운다' : `다 되지 않음:\n${r.fails.map((x) => `  ${x}`).join('\n')}`);
    process.exitCode = r.ok ? 0 : 1;
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e && e.message ? e.message : e);
    process.exitCode = 1;
  });
}

module.exports = { movePath, swapPaths, projectMoves, worktrees, scan, mentions, makePlan, move, describe, SYS };
