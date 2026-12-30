'use strict';
/* Windows 도우미의 창구 (SPEC 14.17 · 2026-12-30 — 전에는 PowerShell 도우미 둘(focus-tab · res-probe)과 매번 새로 띄우는 PowerShell 이 따로 있었다)
 * bin/win-helper.js 하나를 띄워 두고 물어본다: 프로세스 읽기 · GPU · 네트워크 · 탭으로 가기 · 탭 옮기기
 * - 한 줄 = 물음 하나 · 답 하나 (JSON · 번호로 짝짓기) · 온 차례대로 하나씩 한다
 * - 못 물으면 null (아직 못 띄움 · 죽음 · 답 없음 · 오류) — 부른 쪽이 정한다: 프로세스 조회는 PowerShell 로 (win/proc.js reader) · 나머지는 「안 됨」
 * - 죽거나 답이 없으면 버리고, 다시 띄우기를 점점 늦춘다 (5초 → 5분) · 연달아 세 번이면 onDown 한 번 (왜 안 되는지) · 답이 오면 onUp
 * - 힙의 새것 자리는 2MB 로 (--max-semi-space-size) — 표를 자주 읽으면 54MB 까지 부풀던 것이 36MB 아래 (FINDINGS 10.83)
 * - 힙 상한은 24MB 로 (--max-old-space-size · 쓰는 것은 7MB) — 없으면 Node 가 치우기를 미뤄 다섯 시간에 29 → 43MB 로 늘었다 (새는 것은 아니다)
 * - 프로세스를 끄지 않는다: 그만 쓸 때는 입력을 닫아 스스로 끝나게 한다 · 셸을 거치지 않는다 (spawn) */
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', '..', 'bin', 'win-helper.js');
const TIMEOUT_MS = 5000; // 앞에 선 탭 옮기기(1.5초까지)를 기다리는 시간까지
const DOWN_AFTER = 3;

class WinHelper {
  constructor({ script = SCRIPT, spawnFn = spawn, now = () => Date.now(), onDown = () => {}, onUp = () => {} } = {}) {
    this.script = script;
    this.spawnFn = spawnFn;
    this.now = now;
    this.onDown = onDown;
    this.onUp = onUp;
    this.child = null;
    this.seq = 0;
    this.waits = new Map(); // 번호 → { resolve, timer }
    this.fails = 0;
    this.retryAt = 0;
    this.why = ''; // 마지막으로 안 된 까닭
    this.lastError = ''; // 마지막 답의 오류 (도우미는 살아 있다)
    this.closed = false;
  }

  get running() {
    return !!this.child;
  }

  start() {
    if (this.child) return true;
    if (this.closed || this.now() < this.retryAt) return false;
    let child;
    try {
      child = this.spawnFn(process.execPath, ['--disable-warning=ExperimentalWarning', '--max-semi-space-size=2', '--max-old-space-size=24', this.script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch (e) {
      this.failed(String(e.code || e.message));
      return false;
    }
    this.child = child;
    child.on('error', (e) => this.gone(child, String(e.code || e.message)));
    child.on('exit', (code) => this.gone(child, `끝남 ${code}`));
    child.stdin.on('error', () => {}); // 죽은 뒤에 쓴 것 — exit 가 처리한다
    readline.createInterface({ input: child.stdout }).on('line', (l) => this.child === child && this.onLine(l));
    return true;
  }

  onLine(line) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.fatal) {
      this.fatal = String(m.fatal).slice(0, 120); // 곧 스스로 끝난다 (gone 이 까닭으로 쓴다)
      return;
    }
    const w = this.waits.get(m.id);
    if (!w) return; // 버린 물음의 늦은 답
    if (this.fails >= DOWN_AFTER) this.onUp();
    this.fails = 0;
    this.lastError = m.error || '';
    this.settle(m.id, m.error ? null : m.r);
  }

  /** 하나 묻는다 → 답 · 못 물었으면 null */
  ask(op, args = {}, timeoutMs = TIMEOUT_MS) {
    if (!this.start()) return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = (this.seq += 1);
      const timer = setTimeout(() => {
        this.failed(`${op} 답 없음`);
        this.drop(); // 멎었다 — 버린다 (기다리던 것은 모두 null)
      }, timeoutMs);
      timer.unref();
      this.waits.set(id, { resolve, timer });
      try {
        this.child.stdin.write(`${JSON.stringify({ ...args, id, op })}\n`);
      } catch {
        this.settle(id, null);
      }
    });
  }

  settle(id, v) {
    const w = this.waits.get(id);
    if (!w) return;
    clearTimeout(w.timer);
    this.waits.delete(id);
    w.resolve(v === undefined ? null : v);
  }

  failed(why) {
    this.why = why;
    this.fails += 1;
    this.retryAt = this.now() + Math.min(300_000, 5000 * 2 ** Math.min(6, this.fails - 1));
    if (this.fails === DOWN_AFTER) this.onDown(why);
  }

  /** 스스로 죽었다 */
  gone(child, why) {
    if (this.child !== child) return;
    this.child = null;
    const f = this.fatal;
    this.fatal = '';
    this.failed(f || why);
    for (const id of [...this.waits.keys()]) this.settle(id, null);
  }

  /** 지금 것을 그만 쓴다: 입력을 닫으면 스스로 끝난다 */
  drop() {
    const c = this.child;
    this.child = null;
    for (const id of [...this.waits.keys()]) this.settle(id, null);
    if (!c) return;
    try {
      c.stdin.end();
    } catch {
      // 이미 닫힘
    }
  }

  /** 데몬이 끝날 때 — 다시 띄우지 않는다 */
  close() {
    this.closed = true;
    this.drop();
  }
}

module.exports = { WinHelper };
