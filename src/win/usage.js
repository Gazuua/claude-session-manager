'use strict';
/* 자원 값 읽기 (SPEC 14.15 · 자원 화면): 띄워 둔 Windows PowerShell 하나(bin/res-probe.ps1)에 물어본다 — 읽기만
 * - 매번 새로 띄우면 0.24초 · 띄워 두면 0.06초라 몇 초마다 읽어도 싸다 (FINDINGS 10.49)
 * - 묻는 것: p = 프로세스 표 (pid · 부모 · 이름 · 메모리 · CPU 시간 · 뜬 시각) · g = GPU · 네트워크 (성능 카운터)
 * - 명령줄은 읽지 않는다 (이름 · 숫자만) · 프로세스를 끄지 않는다 — 그만 볼 때는 입력을 닫아 스스로 끝나게 한다
 * - 답이 15초 넘게 없거나 죽으면 버리고, 다시 띄우기는 점점 늦춘다 (5초 → 5분) */
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { POWERSHELL, ps51Env } = require('./proc.js');

const num = (s) => (/^\d+$/.test(s || '') ? Number(s) : 0);

/** 프로세스 표 한 줄 → { pid, ppid, name, mem(바이트), cpu(누적 100ns), start(FILETIME) } · 못 읽으면 null */
function parseProcLine(line) {
  const f = String(line).split('\t');
  if (f.length < 6 || !/^\d+$/.test(f[0])) return null;
  return { pid: Number(f[0]), ppid: num(f[1]), name: String(f[2] || '').replace(/\.exe$/i, '').slice(0, 60), mem: num(f[3]), cpu: num(f[4]), start: num(f[5]) };
}

/** 카운터 한 줄 "#g <GPU %> <GPU 메모리> <받기> <보내기>" → { gpu, gpuMem, rx, tx } (못 읽은 값은 null) */
function parseCounterLine(line) {
  const f = String(line).split('\t');
  const val = (s) => (/^\d+(\.\d+)?$/.test(s || '') ? Number(s) : null);
  const gpu = val(f[1]);
  return { gpu: gpu === null ? null : Math.min(100, gpu), gpuMem: val(f[2]), rx: val(f[3]), tx: val(f[4]) };
}

class UsageProbe {
  constructor({ script, spawnFn = spawn, timeoutMs = 15_000, now = () => Date.now() } = {}) {
    this.script = script;
    this.spawnFn = spawnFn;
    this.timeoutMs = timeoutMs;
    this.now = now;
    this.child = null;
    this.wait = {}; // 종류 → { resolve, timer } (종류마다 하나씩만 기다린다)
    this.block = null; // 받고 있는 프로세스 표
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
      child = this.spawnFn(POWERSHELL, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: ps51Env() });
    } catch {
      this.failed();
      return false;
    }
    this.child = child;
    child.on('error', () => this.gone(child));
    child.on('exit', () => this.gone(child));
    child.stdin.on('error', () => {}); // 죽은 뒤에 쓴 것 — exit 가 처리한다
    readline.createInterface({ input: child.stdout }).on('line', (l) => this.child === child && this.onLine(l));
    return true;
  }

  onLine(line) {
    if (line.startsWith('#p ')) this.block = { ticks: Number(line.slice(3)) || 0, rows: [] };
    else if (line === '#end') {
      const b = this.block;
      this.block = null;
      if (b) this.done('p', b);
    } else if (line.startsWith('#g')) this.done('g', parseCounterLine(line));
    else if (this.block) {
      const r = parseProcLine(line);
      if (r) this.block.rows.push(r);
    }
  }

  /** 하나 묻는다 → 답 (프로세스 표 { ticks, rows } · 카운터 { gpu, gpuMem, rx, tx }) · 못 받으면 null */
  ask(kind) {
    if (this.wait[kind] || !this.start()) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.failed();
        this.stop(); // 답이 없다 — 버린다 (기다리던 것은 null)
      }, this.timeoutMs);
      timer.unref();
      this.wait[kind] = { resolve, timer };
      try {
        this.child.stdin.write(`${kind}\n`);
      } catch {
        this.done(kind, null);
      }
    });
  }

  done(kind, v) {
    const w = this.wait[kind];
    if (!w) return;
    clearTimeout(w.timer);
    delete this.wait[kind];
    if (v) this.fails = 0;
    w.resolve(v);
  }

  failed() {
    this.fails += 1;
    this.retryAt = this.now() + Math.min(300_000, 5000 * 2 ** Math.min(6, this.fails - 1));
  }

  /** 스스로 죽었다 (PowerShell 이 없거나 스크립트 오류) */
  gone(child) {
    if (this.child !== child) return;
    this.child = null;
    this.block = null;
    this.failed();
    for (const k of Object.keys(this.wait)) this.done(k, null);
  }

  /** 그만 본다: 입력을 닫으면 스크립트가 스스로 끝난다 (프로세스를 끄지 않는다) */
  stop() {
    const c = this.child;
    this.child = null;
    this.block = null;
    for (const k of Object.keys(this.wait)) this.done(k, null);
    if (!c) return;
    try {
      c.stdin.end();
    } catch {
      // 이미 닫힘
    }
  }
}

module.exports = { UsageProbe, parseProcLine, parseCounterLine };
