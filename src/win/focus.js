'use strict';
/* 세션 탭으로 가기 (SPEC 14.7 · 사용자 승인 2026-11-28): bin/focus-tab.ps1 을 부른다 (Windows PowerShell 5.1 · UI Automation)
 * - 그 슬롯의 Windows Terminal 탭을 골라 그 창을 앞으로 — 입력은 보내지 않는다
 *   탭 찾기: 제목이 슬롯 이름과 꼭 같은 탭 (claude 가 꺼져 있을 때 · tabTitle: slot) → 없으면 제목이 「상태 표시 + 세션 이름」인 탭 (Claude Code 가 쓴 제목 · ✳ · ◐◑)
 *   세션 이름은 세션 목록의 값 그대로 — base64 로 넘긴다 (- 로 시작하는 이름이 옵션으로 읽히지 않게 · 스크립트 안에서는 견주기만 한다)
 * - 부르는 곳은 둘: PC 트레이(내부 API) · 이 PC 의 브라우저에서 누른 「열기」(POST /api/slots/:id/focus) — 둘 다 사용자가 방금 누른 것이다
 *   앞으로 가져오기: 트레이는 눌린 직후 허락해 둔다 (AllowSetForegroundWindow) · 브라우저는 그럴 수 없지만 허락 없이도 된다 (FINDINGS 10.81)
 * - 띄워 둔 도우미(FocusServer · focus-tab.ps1 -Serve)가 있으면 거기에 묻는다 — 누를 때마다 PowerShell 을 새로 띄우면 뜨고 준비하는 데만 0.3초 넘게 든다 (FINDINGS 10.64)
 *   못 물었으면 (없음 · 죽음 · 답 없음 · 오류) 전처럼 한 번 띄운다
 * - 셸을 거치지 않는다 (execFile · spawn) · 10초 넘으면 버림
 * - dry-run 에서도 한다 (아무것도 바꾸지 않는다 · 연습 데몬으로 시험)
 * @returns {Promise<'ok'|'notfound'|'error'>} */
const path = require('node:path');
const readline = require('node:readline');
const { execFile, spawn } = require('node:child_process');
const { ps51Env } = require('./proc.js');

const TITLE_RE = /^[A-Za-z0-9_-]{1,40}$/;
const B64_RE = /^[A-Za-z0-9+/=]{0,700}$/;
const ARRANGE_MS = 10_000; // 탭 옮기기: 한 번에 1.5초쯤 + 처음 한 번 컴파일
const powershell = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function execFileP(file, args, opts) {
  return new Promise((resolve) => {
    execFile(file, args, opts, (err, stdout) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(stdout || '') }));
  });
}

/** 탭 제목에서 찾을 세션 이름: 한 줄 · 120자까지 · 아니면 쓰지 않는다 */
const nameArg = (name) => (typeof name === 'string' && name.trim() && name.length <= 120 && !/[\u0000-\u001f\u007f]/.test(name) ? Buffer.from(name.trim(), 'utf8').toString('base64') : null);

/** 띄워 둔 도우미 (bin/focus-tab.ps1 -Serve): 한 줄 묻고 한 줄 받는다
 * - keep(want): 늘 띄워 둔다 (사용자 요청 2026-12-01) — want() 가 참인 동안(탭이 있는 동안) everyMs 마다 살펴 없으면 띄운다 · close() 로 그만둔다
 * - warm(): 띄워 둔다 · 그 뒤 idleMs 동안 소식이 없으면 입력을 닫아 스스로 끝나게 한다 (탭이 다 없어진 뒤)
 * - arrange(): 탭을 슬롯 순서대로 옮기기 (SPEC 14.16 · bin/tab-order.cs) — 같은 줄에 선다
 * - ask(): 한 번에 하나씩 · 준비된 도우미는 timeoutMs 안에 · 아직 뜨는 중이면 coldMs 안에 답이 없으면 버린다 → null (부른 쪽이 한 번 띄우는 길로)
 * - 죽거나 답이 없으면 다시 띄우기를 점점 늦춘다 (5초 → 5분) · 프로세스를 끄지 않는다 (입력만 닫는다) */
class FocusServer {
  constructor({ script, spawnFn = spawn, timeoutMs = 3000, coldMs = 10_000, idleMs = 600_000, now = () => Date.now() } = {}) {
    this.script = script;
    this.spawnFn = spawnFn;
    this.timeoutMs = timeoutMs;
    this.coldMs = coldMs;
    this.idleMs = idleMs;
    this.now = now;
    this.child = null;
    this.ready = false;
    this.seq = 0;
    this.wait = null; // { id, resolve, timer }
    this.tail = Promise.resolve(); // 줄 세우기
    this.idle = null;
    this.keeper = null;
    this.fails = 0;
    this.retryAt = 0;
  }

  get running() {
    return !!this.child;
  }

  start() {
    if (this.child) return true;
    if (this.now() < this.retryAt) return false;
    let child;
    try {
      child = this.spawnFn(powershell(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script, '-Serve'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: ps51Env() });
    } catch {
      this.failed();
      return false;
    }
    this.child = child;
    this.ready = false;
    child.on('error', () => this.gone(child));
    child.on('exit', () => this.gone(child));
    child.stdin.on('error', () => {}); // 죽은 뒤에 쓴 것 — exit 가 처리한다
    readline.createInterface({ input: child.stdout }).on('line', (l) => this.child === child && this.onLine(l));
    return true;
  }

  /** 늘 띄워 둔다: 지금 한 번 · 그 뒤 everyMs 마다 — want() 가 참일 때만 (죽었으면 다시 띄운다 · 늦추기는 그대로) */
  keep(want, everyMs = 30_000) {
    const look = () => {
      if (want()) this.warm();
    };
    clearInterval(this.keeper);
    this.keeper = setInterval(look, everyMs);
    this.keeper.unref();
    look();
  }

  /** 그만둔다 (데몬이 끝날 때): 더 살피지 않고 입력을 닫는다 */
  close() {
    clearInterval(this.keeper);
    this.keeper = null;
    this.stop();
  }

  /** 띄워 둔다 (이미 떠 있으면 쉬는 시간만 다시 잰다) */
  warm() {
    const up = this.start();
    if (up) this.touch();
    return up;
  }

  touch() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), this.idleMs);
    this.idle.unref();
  }

  onLine(line) {
    const s = String(line).trim();
    if (s === 'ready') {
      this.ready = true;
      this.fails = 0;
      return;
    }
    const tab = s.indexOf('\t');
    const w = this.wait;
    if (!w || tab < 0 || s.slice(0, tab) !== String(w.id)) return; // 버린 요청의 늦은 답
    this.settle(w.read(s.slice(tab + 1)));
  }

  settle(v) {
    const w = this.wait;
    if (!w) return;
    clearTimeout(w.timer);
    this.wait = null;
    w.resolve(v);
  }

  /** 그 탭으로 → ok · notfound · error · 못 물었으면 null */
  ask(title, b64 = '', wtPid = 0) {
    if (!TITLE_RE.test(String(title)) || !B64_RE.test(b64 || '')) return Promise.resolve('error');
    const pid = Number.isInteger(wtPid) && wtPid > 0 ? wtPid : 0;
    return this.line([title, b64 || '', pid], this.timeoutMs, (s) => {
      const word = s.split(/\s+/)[0];
      return word === 'ok' || word === 'notfound' ? word : 'error';
    });
  }

  /** 탭을 이 순서로 (SPEC 14.16): items = [{ title, name }] 슬롯 순서대로 · idleMs = 키보드 · 마우스가 멎은 지
   *  → { result: ok · more(하다 멈춤 — 다시 부른다) · busy(손을 쓰는 중 · 전체 화면) · nomenu(탭 메뉴를 못 찾음) · error, moves, missing } · 못 물었으면 null */
  arrange(items, idleMs = 2000) {
    if (!items.length || !items.every((x) => TITLE_RE.test(String(x.title)))) return Promise.resolve({ result: 'error', moves: 0, missing: 0 });
    const spec = items.map((x) => `${x.title}:${nameArg(x.name) || ''}`).join(',');
    return this.line(['@arrange', spec, idleMs], ARRANGE_MS, (s) => {
      const m = /^(ok|more) (\d+) (\d+)$/.exec(s.trim());
      if (m) return { result: m[1], moves: Number(m[2]), missing: Number(m[3]) };
      const word = s.trim().split(/\s+/)[0];
      return { result: word === 'busy' || word === 'nomenu' ? word : 'error', moves: 0, missing: 0, why: s.trim().slice(0, 90) };
    });
  }

  /** 한 줄 묻고 한 줄 받는다 (줄 세워서) — read = 답 읽기 */
  line(fields, timeoutMs, read) {
    const run = () => this.one(fields, timeoutMs, read);
    const p = this.tail.then(run, run);
    this.tail = p;
    return p;
  }

  one(fields, timeoutMs, read) {
    if (!this.warm()) return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = (this.seq += 1);
      const timer = setTimeout(() => {
        this.failed();
        this.stop(); // 답이 없다 — 버린다 (기다리던 것은 null)
      }, this.ready ? timeoutMs : Math.max(timeoutMs, this.coldMs));
      timer.unref();
      this.wait = { id, resolve, timer, read };
      try {
        this.child.stdin.write(`${id}\t${fields.join('\t')}\n`);
      } catch {
        this.settle(null);
      }
    });
  }

  failed() {
    this.fails += 1;
    this.retryAt = this.now() + Math.min(300_000, 5000 * 2 ** Math.min(6, this.fails - 1));
  }

  /** 스스로 죽었다 (PowerShell 이 없거나 스크립트 오류) */
  gone(child) {
    if (this.child !== child) return;
    this.child = null;
    this.ready = false;
    clearTimeout(this.idle);
    this.failed();
    this.settle(null);
  }

  /** 그만 쓴다: 입력을 닫으면 스크립트가 스스로 끝난다 (프로세스를 끄지 않는다) */
  stop() {
    const c = this.child;
    this.child = null;
    this.ready = false;
    clearTimeout(this.idle);
    this.settle(null);
    if (!c) return;
    try {
      c.stdin.end();
    } catch {
      // 이미 닫힘
    }
  }
}

async function focusTab(cfg, title, { run = execFileP, wtPid = 0, name = null, server = null } = {}) {
  if (!TITLE_RE.test(String(title))) return 'error';
  const b64 = nameArg(name);
  const pid = Number.isInteger(wtPid) && wtPid > 0 ? wtPid : 0;
  if (server) {
    const r = await server.ask(title, b64 || '', pid);
    if (r === 'ok' || r === 'notfound') return r; // 그 밖(못 물음 · 오류)은 전처럼 한 번 띄워서
  }
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(cfg.root, 'bin', 'focus-tab.ps1'), '-Title', title];
  if (pid) args.push('-WtPid', String(pid));
  if (b64) args.push('-NameB64', b64);
  const r = await run(powershell(), args, { timeout: 10_000, windowsHide: true });
  const word = r.out.trim().split(/\s+/)[0];
  return word === 'ok' || word === 'notfound' ? word : 'error';
}

module.exports = { focusTab, FocusServer };
