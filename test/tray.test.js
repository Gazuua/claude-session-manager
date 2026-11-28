'use strict';
/* PC 트레이 (SPEC 14.7 · Phase 9): /healthz?tray=1 요약(민감한 것 없음) · /internal/quit (토큰 · 응답 뒤 끄기) · 데몬 멈춤 폰 알림 판단 ·
 * bin/tray.ps1 은 프로세스를 끄지 않는다 · 메뉴 줄 아이콘 · 알림 영역 아이콘이 있다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { createServer } = require('../src/server/http.js');
const { makeApi } = require('../src/server/api.js');
const { makeVapidKeys } = require('../src/lib/webpush.js');
const { plan } = require('../bin/push-send.js');

const PORT = 18796;
const ROOT = path.join(__dirname, '..');

function request(p, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { host: `127.0.0.1:${PORT}`, ...headers } }, (res) => {
      let s = '';
      res.on('data', (d) => (s += d));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], text: s }));
    });
    r.on('error', reject);
    r.end(body);
  });
}

const SNAP = {
  daemon: { version: '1.2.3', dryRun: false },
  mode: { mode: 'opus', fableBlockedUntil: 1795838400000 },
  modelNames: { fable: 'Fable 5.2', opus: 'Opus 5.5', sonnet: 'Sonnet 5.5' },
  counts: { ask: 1, busy: 2, shell: 0 },
  login: { level: 'soon' },
  slots: [
    { id: 'wt1', title: 'secret-project', dir: 'C:\\Users\\me\\.workspace\\secret', rc: 'https://claude.ai/code/session_abc' },
    { id: 'wt2', title: 'b', dir: 'b' },
  ],
};

test('/healthz: 그냥 부르면 ok 글자 (반영 스크립트) · ?tray=1 이면 짧은 요약 — 이름 · 경로 · 세션 ID 는 없다 · /internal/quit 는 토큰 · 응답 뒤에 끈다', async (t) => {
  const cfg = buildConfig({ port: PORT, allowedHosts: [`127.0.0.1:${PORT}`], allowLocalUi: true, dryRun: true });
  const quits = [];
  const api = makeApi({ cfg, monitor: { snap: SNAP }, events: { read: () => [] }, getSlots: () => [], token: 'x'.repeat(64), quit: (why) => quits.push(why) });
  const server = createServer({ cfg, api });
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));

  const plain = await request('/healthz');
  assert.deepEqual([plain.status, plain.text], [200, 'ok']);
  const tray = await request('/healthz?tray=1');
  assert.match(tray.type, /json/);
  const h = JSON.parse(tray.text);
  assert.deepEqual(h, { ok: true, version: '1.2.3', dryRun: false, mode: 'opus', modeName: 'Opus 5.5', returnAt: 1795838400000, slots: 2, ask: 1, busy: 2, shell: 0, login: 'soon' });
  assert.ok(!/secret|session_|workspace|wt1/.test(tray.text), '이름 · 경로 · 세션 ID 없음');

  assert.equal((await request('/internal/quit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403, '토큰 없음');
  assert.equal((await request('/internal/quit', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csm-token': 'x'.repeat(64), 'tailscale-user-login': 'me@github' }, body: '{}' })).status, 403, '밖에서 온 요청');
  assert.deepEqual(quits, []);
  const r = await request('/internal/quit', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csm-token': 'x'.repeat(64) }, body: '{}' });
  assert.deepEqual([r.status, JSON.parse(r.text)], [200, { ok: true }]);
  assert.deepEqual(quits, [], '응답을 먼저 보낸다');
  await new Promise((res) => setTimeout(res, 150));
  assert.deepEqual(quits, ['트레이']);
});

test('데몬 멈춤 폰 알림 판단 (bin/push-send.js): 기기 · 열쇠가 있어야 · 경고 묶음이 꺼졌거나 조용한 시간이면 안 보냄 · 내용', () => {
  const cfg = buildConfig({});
  const vapid = makeVapidKeys();
  const dev = { id: 'abcdef012345', endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'AAAAAAAAAAAAAAAAAAAAAA' }, name: 'Android · Chrome' };
  // p256dh 는 65바이트 · 04 로 시작해야 한다 — 진짜 열쇠 모양을 만든다
  const ecdh = require('node:crypto').createECDH('prime256v1');
  ecdh.generateKeys();
  dev.keys.p256dh = ecdh.getPublicKey().toString('base64url');
  const at = Date.parse('2026-11-28T03:07:00Z'); // 12:07 KST
  assert.equal(plan(cfg, null, 'down', at).skip, '알림 설정 없음');
  assert.equal(plan(cfg, { vapid, devices: [] }, 'down', at).skip, '기기 없음');
  assert.equal(plan(cfg, { vapid, devices: [dev], groups: { warn: false } }, 'down', at).skip, '경고 묶음 꺼짐');
  assert.equal(plan(cfg, { vapid, devices: [dev], quiet: { enabled: true, from: 11, to: 13, keep: 'ask' } }, 'down', at).skip, '조용한 시간');
  const p = plan(cfg, { vapid, devices: [dev], quiet: { enabled: true, from: 23, to: 8, keep: 'ask' } }, 'down', at);
  assert.deepEqual([p.payload.title, p.payload.body, p.payload.tag, p.opts.urgency, p.devices.length], ['데몬 멈춤', '12:07 · 세션은 그대로', 'daemon', 'high', 1]);
  assert.equal(plan(cfg, { vapid, devices: [dev] }, 'up', at).payload.title, '데몬 다시 뜸');
});

test('bin/tray.ps1: 프로세스를 끄지 않는다 (데몬 끄기는 /internal/quit) · 메뉴 줄 아이콘 · 알림 영역 아이콘이 있다 · BOM', () => {
  const src = fs.readFileSync(path.join(ROOT, 'bin', 'tray.ps1'), 'utf8');
  assert.equal(src.charCodeAt(0), 0xfeff, 'UTF-8 BOM (Windows PowerShell 5.1)');
  assert.ok(!/Stop-Process|taskkill|Stop-ScheduledTask/i.test(src), '프로세스 · 작업을 끄지 않는다');
  assert.match(src, /\/internal\/quit/);
  assert.ok(!/funnel/i.test(src));
  const used = [...src.matchAll(/foreach \(\$n in ('[a-z]+'(?:, '[a-z]+')*)\) \{ \$icons/g)][0][1].match(/[a-z]+/g);
  for (const n of used) for (const sz of [16, 20, 24, 32]) assert.ok(fs.existsSync(path.join(ROOT, 'bin', 'tray', `${n}-${sz}.png`)), `bin/tray/${n}-${sz}.png`);
  for (const f of ['csm-tray.ico', 'csm-tray-off.ico']) {
    const b = fs.readFileSync(path.join(ROOT, 'bin', 'tray', f));
    assert.deepEqual([b.readUInt16LE(0), b.readUInt16LE(2), b.readUInt16LE(4)], [0, 1, 7], `${f}: ICO · 크기 일곱`);
  }
  const wsf = fs.readFileSync(path.join(ROOT, 'bin', 'tray.wsf'), 'utf8');
  assert.ok(/^[\x00-\x7f]*$/.test(wsf), 'tray.wsf 는 ASCII 만 (wscript)');
  assert.match(wsf, /bin\\\\tray\.ps1/);
});
