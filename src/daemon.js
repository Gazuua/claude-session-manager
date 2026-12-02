'use strict';
/* 데몬 진입점 (SPEC 17 기동 순서) — 여기서 모듈을 묶는다 (코드 지도: src/README.md)
 *   1. 설정 · 슬롯 · 상태 읽기  2. 하나만 도는지 (잠금 파일 + pid + 시작 시각)  3. HTTP 서버
 *   4. 세션 목록 훑기  5. --boot 면 안 떠 있는 슬롯 띄우기 (로그인 한 번에 한 번)  6. 점검 루프 (tickSec 마다 · 세션 목록 폴더가 바뀌면 바로)
 *   부모(작업 스케줄러의 conhost)가 없어지면 스스로 끝난다 */
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { loadConfig, resolveConfigPath, ConfigError } = require('./config.js');
const { EventLog, ensureToken } = require('./lib/store.js');
const { loadSlots } = require('./slots.js');
const { loadState, saveState } = require('./engine/state.js');
const { Liveness, watchSessions } = require('./claude/registry.js');
const { queryProcesses, pidExists } = require('./win/proc.js');
const { resolveTabShell } = require('./win/launcher.js');
const { Monitor } = require('./engine/monitor.js');
const { createServer } = require('./server/http.js');
const { makeApi } = require('./server/api.js');
const updater = require('./claude/releases.js');
const { authStatus } = require('./claude/auth.js');
const { sendPush } = require('./lib/webpush.js');
const { PcStat } = require('./lib/pcstat.js');
const { UsageProbe } = require('./win/usage.js');
const { focusTab, FocusServer } = require('./win/focus.js');
const { Resources } = require('./engine/resources.js');

const VERSION = require('../package.json').version;

function summary(cfg) {
  return [
    `설정: ${cfg.configFile}`,
    `포트: ${cfg.host}:${cfg.port} · dry-run: ${cfg.dryRun}${cfg.allowLocalUi ? ' · 로컬 화면 허용(개발)' : ''} · 접속: ${cfg.access === 'local' ? '로컬 (이 PC 브라우저만 · 폰 알림 없음 · 알림은 PC 트레이)' : 'Tailscale'}`,
    `워크스페이스: ${cfg.workspace}`,
    `데이터: ${cfg.dataDir}`,
    `claude: ${cfg.claudePath} · 홈: ${cfg.claudeHome}`,
    `작업 창: ${cfg.windowName} · 슬롯 ${cfg.defaultSlots.length}개: ${cfg.defaultSlots.map((s) => s.id + (s.protected ? '(보호)' : '')).join(' ')}`,
    `탭: ${tabHostText(cfg)}`,
    cfg.extraClaudeArgs.length ? `추가 실행 옵션: ${cfg.extraClaudeArgs.join(' ')}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/** 새로 띄울 탭의 방식 (SPEC 10): 셸 탭(PowerShell 7 안에서 claude) · 래퍼 탭 — 셸 탭으로 정했는데 PowerShell 7 이 없으면 래퍼 탭 */
function tabHostText(cfg) {
  const shell = resolveTabShell(cfg);
  if (shell) return `셸 탭 (${shell})`;
  return cfg.tabHost === 'shell' ? '래퍼 탭 (PowerShell 7 없음)' : '래퍼 탭';
}

/** 잠금: data/daemon.lock = { pid, start } · 남아 있어도 그 pid 의 실제 시작 시각이 다르면 지난 것 */
async function acquireLock(cfg) {
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const file = path.join(cfg.dataDir, 'daemon.lock');
  const me = (await queryProcesses([process.pid]).catch(() => new Map())).get(process.pid);
  const mine = JSON.stringify({ pid: process.pid, start: me ? me.start : null, at: Date.now() });
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(file, mine, { flag: 'wx' });
      return () => {
        try {
          const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (cur.pid === process.pid) fs.rmSync(file, { force: true });
        } catch {
          // 이미 없음
        }
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    let old = null;
    try {
      old = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      // 깨진 잠금 → 지난 것으로 본다
    }
    if (old && Number.isInteger(old.pid) && pidExists(old.pid)) {
      const p = (await queryProcesses([old.pid]).catch(() => new Map())).get(old.pid);
      if (!p || !old.start || p.start === old.start) throw new Error(`이미 실행 중 (pid ${old.pid})`);
    }
    fs.rmSync(file, { force: true }); // 지난 잠금
  }
  throw new Error('잠금 파일을 만들 수 없음');
}

/** 로그인 세션 SID (`whoami /logonid` → S-1-5-5-X-Y) — 로그인할 때마다 바뀌고, 같은 로그인 안에서 데몬을 다시 띄워도 같다 (FINDINGS 10.17) */
function logonId({ run = execFile } = {}) {
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');
  return new Promise((resolve) => {
    run(exe, ['/logonid'], { windowsHide: true, timeout: 10000 }, (err, stdout) => {
      const id = String(stdout || '').trim();
      resolve(!err && /^S-1-5-5-\d+-\d+$/.test(id) ? id : null);
    });
  });
}

/** --boot (SPEC 17 · 5): 로그인한 뒤 처음 뜬 데몬만 탭이 없는 슬롯을 띄운다.
 *  작업 스케줄러는 오류 뒤 다시 실행할 때도 같은 명령(--boot)을 쓰므로, 이 로그인에서 이미 띄웠으면 건너뛴다
 *  (사용자가 닫은 탭을 다시 띄우지 않게). 로그인 ID 를 못 읽으면 띄운다 (재부팅 뒤 세션이 없는 쪽이 더 나쁨) */
async function bootLaunch({ monitor, events, getLogonId = logonId }) {
  const id = await getLogonId().catch(() => null);
  if (id && monitor.state.bootLogonId === id) {
    events.append({ kind: 'restart', action: '띄우기 안 함', text: '같은 로그인' });
    return { skipped: true };
  }
  const r = await monitor.launchMissing('boot');
  if (id && !r.dryRun && !(monitor.cfg && monitor.cfg.dryRun)) {
    monitor.state.bootLogonId = id;
    monitor.save();
  }
  return r;
}

/** 부모가 끝나면 같이 끝낸다 — 작업 스케줄러의 「끝내기」(Stop-ScheduledTask)는 conhost 만 끄고 node 는 남긴다 (FINDINGS 10.18).
 *  pid 가 있는지만 본다 (process.kill(pid, 0) · 2초마다) */
function watchParent(onGone, { ppid = process.ppid, every = 2000, exists = pidExists } = {}) {
  if (!Number.isInteger(ppid) || ppid <= 4) return null;
  const timer = setInterval(() => {
    if (exists(ppid)) return;
    clearInterval(timer);
    onGone(ppid);
  }, every);
  return timer;
}

async function start(cfg, { boot = false } = {}) {
  const release = await acquireLock(cfg);
  const token = ensureToken(cfg.dataDir);
  fs.mkdirSync(path.join(cfg.dataDir, 'probe'), { recursive: true }); // probe 전용 빈 폴더 (SPEC 13)
  const events = new EventLog(path.join(cfg.dataDir, 'events.jsonl'));
  const { slots, created } = loadSlots(cfg);
  const { state, fresh } = loadState(cfg, { onWarn: (m) => events.append({ kind: 'system', level: 'warn', action: '상태 파일', text: m }) });
  events.append({ kind: 'system', action: '시작', text: `v${VERSION} · ${cfg.dryRun ? 'dry-run' : '실제'} · 슬롯 ${slots.length}${created ? ' · 새로 만듦' : ''}` });
  // 셸 탭으로 정했는데 PowerShell 7 이 없으면 새 탭은 래퍼 탭으로 뜬다 — 알려 둔다
  if (cfg.tabHost === 'shell' && !resolveTabShell(cfg)) events.append({ kind: 'system', level: 'warn', action: '탭 방식', text: 'PowerShell 7 없음 · 래퍼 탭으로 띄움' });

  // 세션 탭으로 가기: PowerShell 하나를 늘 띄워 두고 물어본다 (탭이 있는 동안 · 사용자 요청 2026-12-01 · SPEC 14.7)
  const focusServer = new FocusServer({ script: path.join(cfg.root, 'bin', 'focus-tab.ps1') });
  const monitor = new Monitor({ cfg, slots, state, fresh, events, liveness: new Liveness(), version: VERSION, persist: (st) => saveState(cfg, st), updater, auth: authStatus, pushSend: cfg.access === 'local' ? null : sendPush, focus: (c, title, o) => focusTab(c, title, { ...o, server: focusServer }) }); // 로컬 모드는 폰 알림 없이 — 알림은 PC 트레이로 (SPEC 15.1)
  await monitor.tick();
  focusServer.keep(() => ((monitor.snap && monitor.snap.slots) || []).some((s) => s.tab));

  let stopRef = null; // 아래에서 정한다 (트레이의 데몬 끄기 · /internal/quit)
  const pc = new PcStat({ disks: [process.env.SystemDrive || 'C:', cfg.workspace] }); // 계기판 · 자원 화면의 CPU · 메모리 · 디스크 (1초마다 표본 · node 값만 · SPEC 14.2 · 14.15)
  pc.start();
  // 자원 화면: 세션 · 프로세스마다 쓰는 양 — 화면이 열려 있는 동안만 PowerShell 하나에 물어본다 (읽기만 · SPEC 14.15)
  const res = new Resources({ pc, probe: new UsageProbe({ script: path.join(cfg.root, 'bin', 'res-probe.ps1') }), roots: () => monitor.pids });
  res.start();
  const api = makeApi({ cfg, monitor, events, getSlots: () => monitor.slots, token, quit: (why) => stopRef && stopRef(why), pc, resources: res });
  const server = createServer({ cfg, api, onError: (e) => console.error('[http]', e && e.stack ? e.stack : e) });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, resolve);
  });
  console.log(`listening http://${cfg.host}:${cfg.port} · ${path.basename(cfg.configFile)}`);

  // 로그인해서 뜬 것이면 탭이 없는 슬롯을 띄운다 (SPEC 17 · 5) — 작업 스케줄러가 --boot 를 붙인다 · 같은 로그인에서 두 번은 안 함
  if (boot) {
    await bootLaunch({ monitor, events }).catch((e) => events.append({ kind: 'restart', level: 'warn', action: '띄우기 실패', text: String(e && e.code ? e.code : 'error') }));
  }

  const timer = setInterval(() => {
    monitor.tick().catch((e) => {
      console.error('[tick]', e && e.stack ? e.stack : e);
      events.append({ kind: 'system', level: 'warn', action: '점검 실패', text: String(e && e.code ? e.code : 'error') });
    });
  }, cfg.tickSec * 1000);
  // 세션 목록 폴더가 바뀌면 바로 점검한다 (세션이 뜸 · 끝남 · 작업 중 · 쉼) — 주기는 그 밖의 것과 못 지켜볼 때를 맡는다
  const unwatch = watchSessions(cfg.claudeHome, () => monitor.kick());

  let stopping = false;
  let parentWatch = null;
  const stop = (sig) => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    unwatch();
    monitor.pacer.stop();
    res.stop(); // 띄워 둔 PowerShell 은 입력이 닫히면 스스로 끝난다
    focusServer.close();
    if (parentWatch) clearInterval(parentWatch);
    events.append({ kind: 'system', action: '종료', text: sig });
    server.close();
    release();
    setTimeout(() => process.exit(0), 300).unref();
  };
  stopRef = stop;
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(sig, () => stop(sig));
  parentWatch = watchParent((ppid) => stop(`부모 ${ppid} 끝남`));
  return { server, monitor, events, stop };
}

/** --log <파일>: 창 없이(conhost --headless) 돌 때 출력을 파일로 (1MB 넘으면 .1 로 밀어냄) · 처리 안 된 오류는 남기고 끝낸다 (작업 스케줄러가 다시 띄움) */
function setupLog(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, `${file}.1`);
  } catch {
    // 없으면 새로
  }
  const stream = fs.createWriteStream(file, { flags: 'a' });
  const line = (lvl) => (...a) => stream.write(`${new Date().toISOString()} ${lvl} ${a.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);
  console.log = line('info');
  console.error = line('error');
  process.on('uncaughtException', (e) => {
    stream.write(`${new Date().toISOString()} fatal ${e && e.stack ? e.stack : e}\n`, () => process.exit(1));
  });
  process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
}

async function main(argv = process.argv) {
  const li = argv.indexOf('--log');
  if (li >= 0 && argv[li + 1]) setupLog(path.resolve(argv[li + 1]));
  let cfg;
  try {
    cfg = loadConfig(resolveConfigPath(argv));
  } catch (e) {
    console.error(e instanceof ConfigError ? e.message : e);
    process.exitCode = 2;
    return;
  }
  if (argv.includes('--check')) {
    console.log(summary(cfg));
    return;
  }
  try {
    await start(cfg, { boot: argv.includes('--boot') });
  } catch (e) {
    console.error(e && e.message ? e.message : e);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { main, start, summary, logonId, bootLaunch, watchParent, acquireLock };
