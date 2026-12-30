'use strict';
/* 데몬 진입점 (SPEC 17 기동 순서) — 여기서 모듈을 묶는다 (코드 지도: src/README.md)
 *   1. 설정 · 슬롯 · 상태 읽기  2. 하나만 도는지 (잠금 파일 + pid + 시작 시각)  3. HTTP 서버
 *   4. 세션 목록 훑기  5. --boot 면 안 떠 있는 슬롯 띄우기 (로그인 한 번에 한 번)  6. 점검 루프 (tickSec 마다 · 세션 목록 폴더가 바뀌면 바로)
 *   부모(작업 스케줄러의 conhost)가 없어지면 스스로 끝난다 */
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { isBuiltin } = require('node:module');
const { loadConfig, resolveConfigPath, ConfigError } = require('./config.js');
const { EventLog, ensureToken } = require('./lib/store.js');
const { loadSlots, checkSlots } = require('./slots.js');
const { loadState, saveState } = require('./engine/state.js');
const { Liveness, watchSessions } = require('./claude/registry.js');
const { queryProcesses, pidExists, reader } = require('./win/proc.js');
const { WinHelper } = require('./win/helper.js');
const { resolveTabShell } = require('./win/launcher.js');
const { Monitor } = require('./engine/monitor.js');
const { createServer } = require('./server/http.js');
const { makeApi } = require('./server/api.js');
const updater = require('./claude/releases.js');
const { authStatus } = require('./claude/auth.js');
const { sendPush } = require('./lib/webpush.js');
const { PcStat } = require('./lib/pcstat.js');
const { usageProbe } = require('./win/usage.js');
const { focusTab, arrangeTabs } = require('./win/focus.js');
const { Resources } = require('./engine/resources.js');

const VERSION = require('../package.json').version;

/** 설정 검사가 찍는 요약 — slots = 지금 관리 목록 (null 이면 아직 없음 → 처음 뜰 때 만들 defaultSlots) */
function summary(cfg, slots = null) {
  const list = slots || cfg.defaultSlots;
  const name = (s) => s.id + (s.protected ? '(보호)' : '') + (s.parked ? '(꺼 둠)' : '');
  return [
    `설정: ${cfg.configFile}`,
    `포트: ${cfg.host}:${cfg.port} · dry-run: ${cfg.dryRun}${cfg.allowLocalUi ? ' · 로컬 화면 허용(개발)' : ''} · 접속: ${cfg.access === 'local' ? '로컬 (이 PC 브라우저만 · 폰 알림 없음 · 알림은 PC 트레이)' : 'Tailscale'}`,
    `워크스페이스: ${cfg.workspace}`,
    `데이터: ${cfg.dataDir}`,
    `claude: ${cfg.claudePath} · 홈: ${cfg.claudeHome}`,
    `작업 창: ${cfg.windowName} · 슬롯 ${list.length}개${slots ? '' : ' (처음 뜰 때 만듦)'}: ${list.map(name).join(' ')}`,
    `탭: ${tabHostText(cfg)}`,
    isBuiltin('node:ffi') ? null : `Windows 도우미: 안 됨 — Node 26.1 이상 (지금 ${process.version}) · 재개 · 중단 · 탭 깨우기 · 탭으로 가기 · 탭 정렬 · 자원 화면이 안 된다`,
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

/** 잠금: data/daemon.lock = { pid, start } · 남아 있어도 그 pid 의 실제 시작 시각이 다르면 지난 것
 *  모르면 실행 중으로 본다 (둘이 뜨는 것보다 작업 스케줄러가 다시 해 보는 쪽이 낫다) — 다만 (2026-12-02)
 *  묻기가 실패하면 한 번 더 묻는다 (로그인 직후) · 시작 시각 없이 적힌 잠금은 그 pid 가 node 가 아니면 지난 것 · 지울 때는 읽은 그대로일 때만 */
async function acquireLock(cfg, { query = queryProcesses, exists = pidExists } = {}) {
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const file = path.join(cfg.dataDir, 'daemon.lock');
  const ask = (pid) => query([pid]).then((m) => m.get(pid) || null, () => undefined); // undefined = 못 물음 · null = 없음
  const me = await ask(process.pid);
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
    let raw = null;
    let old = null;
    try {
      raw = fs.readFileSync(file, 'utf8');
      old = JSON.parse(raw);
    } catch {
      // 깨진 잠금 → 지난 것으로 본다
    }
    if (old && Number.isInteger(old.pid) && exists(old.pid)) {
      let p = await ask(old.pid);
      if (p === undefined) p = await ask(old.pid);
      const notNode = !!p && !/^node/i.test(p.name || '');
      if (!p || (!old.start && !notNode) || p.start === old.start) throw new Error(`이미 실행 중 (pid ${old.pid})`);
    }
    if (readOr(file) === raw) fs.rmSync(file, { force: true }); // 지난 잠금 — 그사이 다른 기동이 새로 잡았으면 두고 다시 본다
  }
  throw new Error('잠금 파일을 만들 수 없음');
}

const readOr = (file, d = null) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return d;
  }
};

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

/** 점검 실패: 같은 오류가 이어지면 처음 한 번만 남긴다 (로그의 스택 · 「점검 실패」 경고 → 폰 알림) · 한 번 성공하면 다시 남긴다
 *  (2026-12-02 · 전에는 5초마다 스택 한 벌과 경고 줄이 붙었다) — 같은 오류 = 종류 · 코드 · 처음 난 자리 */
function tickFailures(events, log = (...a) => console.error(...a)) {
  let last = null;
  return {
    ok: () => {
      last = null;
    },
    fail: (e) => {
      const stack = String((e && e.stack) || e);
      const at = stack.split('\n').find((l) => /^\s+at /.test(l)) || stack.split('\n')[0];
      const key = `${(e && e.name) || ''}|${(e && e.code) || ''}|${at.trim()}`;
      if (key === last) return;
      last = key;
      log('[tick]', stack);
      events.append({ kind: 'system', level: 'warn', action: '점검 실패', text: String(e && e.code ? e.code : 'error') });
    },
  };
}

/** 바깥과 닿는 것 — start 의 두 번째 인자 sys 로 바꿔 끼운다 (시험: 포트가 막힘 · 끝낼 때 · 2026-12-02) */
const SYS = {
  lock: (cfg) => acquireLock(cfg),
  makeMonitor: (o) => new Monitor(o),
  makeHelper: (o) => new WinHelper(o),
  makePc: (o) => new PcStat(o),
  makeResources: ({ pc, roots, helper }) => new Resources({ pc, probe: usageProbe(helper), roots }),
  watchSessions: (dir, fn) => watchSessions(dir, fn),
  watchParent: (fn) => watchParent(fn),
  signals: process,
  exit: (code) => process.exit(code),
};
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'];

async function start(cfg, { boot = false, sys: over = {} } = {}) {
  const sys = { ...SYS, ...over };
  const release = await sys.lock(cfg);
  // 잠금 뒤에 실패하면 띄운 것을 거두고 잠금을 놓는다 — 전에는 listen 이 실패하면 띄워 둔 도우미 때문에
  // HTTP 없이 잠금을 쥔 채 남았다 (작업 스케줄러도 다시 안 띄움 · 2026-12-02)
  let helper = null;
  let monitor = null;
  let pc = null;
  let res = null;
  let server = null;
  let stopRef = null; // 다 뜬 뒤에 정한다 (트레이의 데몬 끄기 · /internal/quit · 신호 · 부모 끝남)
  // 다 뜨기 전(첫 점검 · 빠진 세션 띄우기)에 받은 데몬 끄기 — 기억해 뒀다가 다 뜨면 끈다 (전에는 200 을 주고 아무것도 안 해 트레이에는 끈 것처럼 보였다 · 2026-12-02)
  let quitAsked = null;
  let parentWatch = null;
  const undo = () => {
    if (parentWatch) clearInterval(parentWatch);
    if (helper) helper.close();
    if (res) res.stop();
    if (pc) pc.stop();
    if (monitor) monitor.pacer.stop();
    if (server && server.listening) server.close();
    release();
  };
  // 부모 감시는 잠금 바로 뒤부터 (뜨는 사이에 작업 스케줄러가 끝내도 남지 않게)
  parentWatch = sys.watchParent((ppid) => (stopRef ? stopRef(`부모 ${ppid} 끝남`) : (undo(), sys.exit(0))));
  let events;
  try {
    const token = ensureToken(cfg.dataDir);
    fs.mkdirSync(path.join(cfg.dataDir, 'probe'), { recursive: true }); // probe 전용 빈 폴더 (SPEC 13)
    events = new EventLog(path.join(cfg.dataDir, 'events.jsonl'));
    const { slots, created } = loadSlots(cfg);
    const stateWarns = []; // 감시를 만든 뒤에 남긴다 — 그전에 남기면 듣는 쪽(폰 알림)이 아직 없다 (2026-12-22 리뷰)
    const { state, fresh } = loadState(cfg, { onWarn: (m) => stateWarns.push(m) });
    events.append({ kind: 'system', action: '시작', text: `v${VERSION} · ${cfg.dryRun ? 'dry-run' : '실제'} · 슬롯 ${slots.length}${created ? ' · 새로 만듦' : ''}` });
    // 셸 탭으로 정했는데 PowerShell 7 이 없으면 새 탭은 래퍼 탭으로 뜬다 — 알려 둔다
    if (cfg.tabHost === 'shell' && !resolveTabShell(cfg)) events.append({ kind: 'system', level: 'warn', action: '탭 방식', text: 'PowerShell 7 없음 · 래퍼 탭으로 띄움' });

    // Windows 도우미: 하나를 늘 띄워 두고 물어본다 — 프로세스 · 자원 읽기 · 탭으로 가기 · 탭 옮기기 (SPEC 14.17) — 띄우는 것은 HTTP 가 열린 뒤
    helper = sys.makeHelper({
      onDown: (why) => events.append({ kind: 'system', level: 'warn', action: 'Windows 도우미 안 됨', text: why }),
      onUp: () => events.append({ kind: 'system', action: 'Windows 도우미 다시 됨' }),
    });
    const procs = reader(helper); // 도우미가 안 되면 PowerShell 로
    const mon = sys.makeMonitor({ cfg, slots, state, fresh, events, liveness: new Liveness({ query: procs.query }), procQuery: procs.query, procTable: procs.table, version: VERSION, persist: (st) => saveState(cfg, st), updater, auth: authStatus, pushSend: cfg.access === 'local' ? null : sendPush, focus: (title, o) => focusTab(title, { ...o, helper }), arrange: (items) => arrangeTabs(items, { helper }) }); // 로컬 모드는 폰 알림 없이 — 알림은 PC 트레이로 (SPEC 15.1)
    monitor = mon;
    for (const m of stateWarns) events.append({ kind: 'system', level: 'warn', action: '상태 파일', text: m });
    pc = sys.makePc({ disks: [process.env.SystemDrive || 'C:', cfg.workspace] }); // 계기판 · 자원 화면의 CPU · 메모리 · 디스크 (1초마다 표본 · node 값만 · SPEC 14.2 · 14.15)
    // 자원 화면: 세션 · 프로세스마다 쓰는 양 — 화면이 열려 있는 동안만 도우미에 물어본다 (읽기만 · SPEC 14.15)
    res = sys.makeResources({ pc, roots: () => mon.pids, helper });
    const api = makeApi({ cfg, monitor: mon, events, getSlots: () => mon.slots, token, quit: (why) => (stopRef ? stopRef(why) : (quitAsked = quitAsked || why)), pc, resources: res });
    server = createServer({ cfg, api, onError: (e) => console.error('[http]', e && e.stack ? e.stack : e) });
    // HTTP 는 잠금 바로 뒤 (SPEC 17 기동 3) — 첫 점검 전에는 상태가 503 starting · 트레이 요약은 starting
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(cfg.port, cfg.host, resolve);
    });
    console.log(`listening http://${cfg.host}:${cfg.port} · ${path.basename(cfg.configFile)}`);
    helper.start();
    await mon.tick(); // 세션 목록 훑기 (SPEC 17 기동 4)
    pc.start();
    res.start();
  } catch (e) {
    undo();
    throw e;
  }

  // 로그인해서 뜬 것이면 탭이 없는 슬롯을 띄운다 (SPEC 17 · 5) — 작업 스케줄러가 --boot 를 붙인다 · 같은 로그인에서 두 번은 안 함
  //   그새 데몬 끄기를 받았으면 띄우지 않는다 (끄라고 했다)
  if (boot && !quitAsked) {
    await bootLaunch({ monitor, events }).catch((e) => events.append({ kind: 'restart', level: 'warn', action: '띄우기 실패', text: String(e && e.code ? e.code : 'error') }));
  }

  const fails = tickFailures(events);
  const timer = setInterval(() => monitor.tick().then(fails.ok, fails.fail), cfg.tickSec * 1000);
  // 세션 목록 폴더가 바뀌면 바로 점검한다 (세션이 뜸 · 끝남 · 작업 중 · 쉼) — 주기는 그 밖의 것과 못 지켜볼 때를 맡는다
  const unwatch = sys.watchSessions(cfg.claudeHome, () => monitor.kick());

  let stopping = false;
  const onSignal = new Map(SIGNALS.map((sig) => [sig, () => stop(sig)]));
  const stop = (why) => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    unwatch();
    monitor.pacer.stop();
    // 상태를 한 번 쓴다 — 기록을 읽은 자리는 15초에 한 번만 써서, 다시 띄우면 그사이의 줄(한도 · 압축)을 또 처리했다 (로그 · 알림 두 번 · 2026-12-02)
    //   여기(트레이 · 신호 · 부모 끝남)를 거치지 않고 프로세스째 끝나는 길(처리 못 한 오류 · 프로세스를 바로 끔)에서는 쓰지 못한다
    monitor.save();
    res.stop();
    pc.stop();
    helper.close(); // 입력이 닫히면 스스로 끝난다
    if (parentWatch) clearInterval(parentWatch);
    for (const [sig, fn] of onSignal) sys.signals.off(sig, fn);
    events.append({ kind: 'system', action: '종료', text: why });
    server.close();
    release();
    setTimeout(() => sys.exit(0), 300).unref();
  };
  stopRef = stop;
  for (const [sig, fn] of onSignal) sys.signals.on(sig, fn);
  if (quitAsked) stop(quitAsked);
  return { server, monitor, events, stop };
}

/** 로그 파일: 붙여 쓰다가 max 를 넘으면 .1 로 밀어내고 새로 연다
 *  (2026-12-02 · 전에는 뜰 때만 봐서, 같은 실패가 이어지면 다시 띄울 때까지 커졌다) */
function openLog(file, { max = 1024 * 1024 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let size = 0;
  try {
    size = fs.statSync(file).size;
  } catch {
    // 없으면 새로
  }
  let stream = null;
  const roll = () => {
    if (stream) stream.end(); // 남은 것은 밀어낸 파일로 마저 써진다
    stream = null;
    try {
      fs.renameSync(file, `${file}.1`);
    } catch {
      // 못 밀면 그대로 붙인다 (다음 max 에 다시)
    }
    size = 0;
  };
  if (size > max) roll();
  return {
    write(text, cb) {
      if (size > max) roll();
      if (!stream || stream.destroyed) {
        const s = fs.createWriteStream(file, { flags: 'a' });
        s.on('error', () => stream === s && (stream = null)); // 못 쓰면 그 줄만 버리고 다음 줄에 새로 연다 — 안 받으면 로그 한 줄에 데몬이 죽는다 (디스크 꽉 참 · 백신 · 2026-12-22 리뷰)
        stream = s;
      }
      size += Buffer.byteLength(text);
      return stream.write(text, cb);
    },
    close(cb = () => {}) {
      if (stream) stream.end(cb);
      else cb();
      stream = null;
    },
  };
}

/** --log <파일>: 창 없이(conhost --headless) 돌 때 출력을 파일로 (1MB 넘으면 .1 로 밀어냄) · 처리 안 된 오류는 남기고 끝낸다 (작업 스케줄러가 다시 띄움) */
function setupLog(file) {
  const log = openLog(file);
  const line = (lvl) => (...a) => log.write(`${new Date().toISOString()} ${lvl} ${a.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);
  console.log = line('info');
  console.error = line('error');
  process.on('uncaughtException', (e) => {
    log.write(`${new Date().toISOString()} fatal ${e && e.stack ? e.stack : e}\n`, () => process.exit(1));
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
    let slots;
    try {
      slots = checkSlots(cfg); // 데몬은 이것이 틀려도 안 뜬다 — 옛 데몬을 끄기 전에 안다 (2026-12-22 리뷰)
    } catch (e) {
      console.error(e && e.message ? e.message : e);
      process.exitCode = 2;
      return;
    }
    console.log(summary(cfg, slots));
    return;
  }
  try {
    await start(cfg, { boot: argv.includes('--boot') });
  } catch (e) {
    console.error(e && e.message ? e.message : e);
    // 확실히 끝낸다 (작업 스케줄러가 「끝남」으로 보고 다시 띄운다) — 띄운 것은 start 가 거뒀다 · 로그가 써질 틈만 둔다
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 1000).unref();
  }
}

if (require.main === module) main();

module.exports = { main, start, summary, logonId, bootLaunch, watchParent, acquireLock, openLog, tickFailures };
