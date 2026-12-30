'use strict';
/* 데몬 기동 · 끝내기 (SPEC 17): 바깥과 닿는 것(감시 · 탭 가기 도우미 · 자원 · 신호 · 끝내기)은 가짜로 — 잠금 · HTTP · 파일은 진짜
 * - 포트가 막혀 있으면 도우미를 띄우기 전에 멈추고 잠금을 놓는다 (전에는 HTTP 없이 잠금을 쥔 채 남았다 · 2026-12-02)
 * - HTTP 는 첫 점검보다 먼저 (그동안은 starting) · 끝낼 때 상태를 한 번 쓴다
 * - 로그 파일은 붙여 쓰다가 밀어낸다 · 같은 점검 실패는 한 번만 남긴다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { buildConfig } = require('../src/config.js');
const { start, openLog, tickFailures } = require('../src/daemon.js');
const { tmp } = require('./helpers.js');

/** 빈 포트 하나 (열었다 닫는다) */
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const cfgAt = (t, port) => {
  const dir = tmp(t, 'csm-daemon-');
  return buildConfig({ port, allowedHosts: [`127.0.0.1:${port}`], dataDir: path.join(dir, 'data'), workspace: dir, claudeHome: path.join(dir, 'home'), tickSec: 600, dryRun: true });
};

/** 가짜 바깥: 무엇을 불렀는지 차례대로 적는다 */
function fakes() {
  const log = [];
  const monitor = {
    snap: null,
    slots: [],
    pids: new Map(),
    saved: 0,
    onTick: null,
    async tick() {
      if (this.onTick) await this.onTick();
      log.push('tick');
      this.snap = { slots: [] };
    },
    kick() {},
    save() {
      this.saved++;
      log.push('save');
    },
    pacer: { stop: () => log.push('pacer.stop') },
  };
  const signals = new EventEmitter();
  const exits = [];
  const sys = {
    makeMonitor: () => monitor,
    makeHelper: () => ({ start: () => log.push('helper.start'), close: () => log.push('helper.close'), ask: async () => null }),
    makePc: () => ({ start: () => log.push('pc.start'), stop: () => log.push('pc.stop'), view: () => null }),
    makeResources: () => ({ start: () => log.push('res.start'), stop: () => log.push('res.stop'), touch() {}, slotUsage: () => null }),
    watchSessions: () => () => log.push('unwatch'),
    watchParent: () => null,
    signals,
    exit: (code) => exits.push(code),
  };
  return { log, monitor, sys, signals, exits };
}

const healthz = (port) =>
  new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: '/healthz?tray=1', agent: false }, (res) => {
        let s = '';
        res.on('data', (d) => (s += d));
        res.on('end', () => resolve(JSON.parse(s)));
      })
      .on('error', reject);
  });

test('포트가 막혀 있으면: 점검 · 도우미 · 자원을 띄우기 전에 멈추고 · 만든 것을 거두고 · 잠금을 놓고 던진다', async (t) => {
  const busy = net.createServer();
  await new Promise((r) => busy.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => busy.close(r)));
  const cfg = cfgAt(t, busy.address().port);
  const f = fakes();
  await assert.rejects(start(cfg, { sys: f.sys }), { code: 'EADDRINUSE' });
  assert.equal(fs.existsSync(path.join(cfg.dataDir, 'daemon.lock')), false, '잠금을 놓았다 (작업 스케줄러가 다시 띄울 수 있다)');
  for (const k of ['tick', 'helper.start', 'pc.start', 'res.start']) assert.ok(!f.log.includes(k), `${k} 를 부르지 않는다: ${f.log.join(' ')}`);
  for (const k of ['helper.close', 'res.stop', 'pc.stop', 'pacer.stop']) assert.ok(f.log.includes(k), `${k} 로 거둔다: ${f.log.join(' ')}`);
  assert.equal(f.signals.listenerCount('SIGINT'), 0, '신호는 걸지 않았다');
});

test('뜨면: HTTP 가 첫 점검보다 먼저 열린다 (그동안 트레이 요약은 starting) · 끝낼 때 상태를 한 번 쓰고 · 거두고 · 잠금을 놓는다', async (t) => {
  const port = await freePort();
  const cfg = cfgAt(t, port);
  const f = fakes();
  let during = null;
  f.monitor.onTick = async () => {
    if (!during) during = await healthz(port);
  };
  const d = await start(cfg, { sys: f.sys });
  t.after(() => d.stop('시험 끝'));
  assert.deepEqual(during, { ok: true, starting: true }, '첫 점검 중에도 HTTP 는 답한다');
  assert.deepEqual(f.log, ['helper.start', 'tick', 'pc.start', 'res.start'], '도우미는 첫 점검 바로 앞에 (첫 점검이 쓴다) · 자원은 뒤에');
  assert.equal(fs.existsSync(path.join(cfg.dataDir, 'daemon.lock')), true);
  assert.equal(f.signals.listenerCount('SIGTERM'), 1);
  // 신호로 끝냄 (트레이 · 부모 끝남도 같은 길)
  f.signals.emit('SIGTERM');
  assert.equal(f.monitor.saved, 1, '끝낼 때 상태를 한 번 쓴다 (기록을 읽은 자리)');
  for (const k of ['unwatch', 'pacer.stop', 'res.stop', 'pc.stop', 'helper.close']) assert.ok(f.log.includes(k), `${k}: ${f.log.join(' ')}`);
  assert.equal(fs.existsSync(path.join(cfg.dataDir, 'daemon.lock')), false, '잠금을 놓았다');
  assert.equal(f.signals.listenerCount('SIGTERM'), 0, '건 신호는 뗀다');
  const ev = fs.readFileSync(path.join(cfg.dataDir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(ev.map((e) => e.action).filter((a) => a !== '탭 방식'), ['시작', '종료']); // 탭 방식 = PowerShell 7 이 없는 PC
  d.stop('또');
  assert.equal(f.monitor.saved, 1, '두 번 끝내지 않는다');
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(f.exits, [0]);
});

/** 내부 요청 (127.0.0.1 · 토큰 — 트레이가 하는 것) */
const internal = (port, p, token) =>
  new Promise((resolve, reject) => {
    const headers = { host: `127.0.0.1:${port}`, 'content-type': 'application/json', 'x-csm-token': token };
    const r = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', agent: false, headers }, (res) => {
      let s = '';
      res.on('data', (d) => (s += d));
      res.on('end', () => resolve({ status: res.statusCode, body: s ? JSON.parse(s) : null }));
    });
    r.on('error', reject);
    r.end('{}');
  });

test('다 뜨기 전에 받은 데몬 끄기 (트레이 · /internal/quit): 기억해 뒀다가 다 뜨면 끈다 — 전에는 200 만 주고 그대로 돌았다 (2026-12-02)', async (t) => {
  const port = await freePort();
  const cfg = cfgAt(t, port);
  const f = fakes();
  let r = null;
  f.monitor.onTick = async () => {
    if (r) return;
    const token = fs.readFileSync(path.join(cfg.dataDir, 'internal-token'), 'utf8').trim();
    r = await internal(port, '/internal/quit', token);
    await new Promise((res) => setTimeout(res, 250)); // 끄기는 답한 뒤 0.1초에 부른다 (api.js) — 첫 점검이 끝나기 전에
  };
  const d = await start(cfg, { sys: f.sys });
  t.after(() => d.stop('시험 끝'));
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  assert.equal(f.monitor.saved, 1, '다 뜨자 끈다 (끝낼 때 상태를 한 번 쓴다)');
  assert.equal(fs.existsSync(path.join(cfg.dataDir, 'daemon.lock')), false, '잠금을 놓았다');
  assert.equal(f.signals.listenerCount('SIGTERM'), 0, '건 신호는 뗀다');
  const ev = fs.readFileSync(path.join(cfg.dataDir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(ev.filter((e) => e.action === '종료').map((e) => e.text), ['트레이']);
  await new Promise((res) => setTimeout(res, 400));
  assert.deepEqual(f.exits, [0]);
});

test('로그 파일: 붙여 쓰다가 넘으면 .1 로 밀어내고 새로 연다 (뜰 때만 보던 것)', async (t) => {
  const file = path.join(tmp(t, 'csm-log-'), 'logs', 'daemon.log');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x'.repeat(50));
  const log = openLog(file, { max: 100 });
  const write = (s) => new Promise((r) => log.write(s, r));
  await write('a'.repeat(40)); // 90
  assert.equal(fs.existsSync(`${file}.1`), false);
  await write('b'.repeat(40)); // 130 — 쓴 뒤에 넘었다
  await write('c'.repeat(10)); // 넘은 다음 줄은 새 파일에
  await new Promise((r) => log.close(r));
  assert.equal(fs.readFileSync(`${file}.1`, 'utf8'), `${'x'.repeat(50)}${'a'.repeat(40)}${'b'.repeat(40)}`);
  assert.equal(fs.readFileSync(file, 'utf8'), 'c'.repeat(10));
  // 뜰 때 이미 넘었으면 처음부터 새로
  const again = openLog(file, { max: 5 });
  await new Promise((r) => again.write('d', r));
  await new Promise((r) => again.close(r));
  assert.equal(fs.readFileSync(file, 'utf8'), 'd');
  assert.equal(fs.readFileSync(`${file}.1`, 'utf8'), 'c'.repeat(10));
});

test('점검 실패: 같은 오류가 이어지면 처음 한 번만 남긴다 · 한 번 성공하면 다시 · 다른 오류는 바로', () => {
  const events = [];
  const logs = [];
  const f = tickFailures({ append: (e) => events.push(e) }, (...a) => logs.push(a));
  const boom = () => {
    const e = new Error(`읽기 실패 ${Math.random()}`); // 글이 달라도 같은 자리면 같은 오류
    e.code = 'EBUSY';
    return e;
  };
  for (let i = 0; i < 5; i++) f.fail(boom());
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], { kind: 'system', level: 'warn', action: '점검 실패', text: 'EBUSY' });
  assert.equal(logs.length, 1);
  f.fail(new TypeError('다른 것'));
  assert.equal(events.length, 2, '다른 오류');
  f.ok();
  f.fail(boom());
  assert.equal(events.length, 3, '성공한 뒤 다시 나면 남긴다');
});
