'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { buildConfig } = require('../src/config.js');
const { hostOk, identify, csrfOk, internalOk } = require('../src/server/security.js');
const { createServer } = require('../src/server/http.js');

const prod = buildConfig({ allowedHosts: ['desktop-x.tail.ts.net', '127.0.0.1:8765'], allowedLogins: ['me@github'] });
const dev = buildConfig({ allowedHosts: ['127.0.0.1:8766'], allowLocalUi: true, dryRun: true });
const req = (headers = {}, { method = 'GET', addr = '127.0.0.1' } = {}) => ({ method, headers, socket: { remoteAddress: addr } });

test('Host: allowedHosts 에 있을 때만 (DNS 리바인딩)', () => {
  assert.equal(hostOk(req({ host: 'desktop-x.tail.ts.net' }), prod), true);
  assert.equal(hostOk(req({ host: 'DESKTOP-X.tail.ts.net' }), prod), true);
  assert.equal(hostOk(req({ host: 'evil.example' }), prod), false);
  assert.equal(hostOk(req({}), prod), false);
});

test('신원: 허용된 Tailscale 로그인만 · 헤더 없는 로컬은 개발 설정만 · 바깥 주소는 거부 (A6)', () => {
  assert.equal(identify(req({ 'tailscale-user-login': 'me@github' }), prod).ok, true);
  assert.equal(identify(req({ 'tailscale-user-login': 'other@github' }), prod).ok, false);
  assert.equal(identify(req({ 'tailscale-user-name': 'Me' }), prod).ok, false, '로그인 없이 다른 Tailscale 헤더만');
  assert.equal(identify(req({}), prod).ok, false, '운영: 신원 헤더 없음');
  assert.equal(identify(req({}), dev).via, 'local');
  assert.equal(identify(req({ 'tailscale-user-login': 'me@github' }, { addr: '100.64.0.5' }), prod).ok, false);
});

test('allowLocalUi 는 dry-run 이거나 plan 모드 샌드박스일 때만 켤 수 있다', () => {
  assert.throws(() => buildConfig({ allowLocalUi: true, dryRun: false }));
  assert.ok(buildConfig({ allowLocalUi: true, dryRun: false, extraClaudeArgs: ['--permission-mode', 'plan'] }));
});

test('CSRF: POST · JSON · X-CSM-Request · 같은 Origin (A6)', () => {
  const ok = { host: 'desktop-x.tail.ts.net', origin: 'https://desktop-x.tail.ts.net', 'content-type': 'application/json', 'x-csm-request': '1' };
  assert.equal(csrfOk(req(ok, { method: 'POST' }), prod), true);
  assert.equal(csrfOk(req(ok, { method: 'GET' }), prod), false);
  assert.equal(csrfOk(req({ ...ok, 'content-type': 'text/plain' }, { method: 'POST' }), prod), false);
  assert.equal(csrfOk(req({ ...ok, 'x-csm-request': undefined }, { method: 'POST' }), prod), false);
  assert.equal(csrfOk(req({ ...ok, origin: 'https://evil.example' }, { method: 'POST' }), prod), false);
  assert.equal(csrfOk(req({ ...ok, origin: undefined }, { method: 'POST' }), prod), false);
  assert.equal(csrfOk(req({ ...ok, origin: 'null' }, { method: 'POST' }), prod), false);
});

test('내부 API: 127.0.0.1 · Tailscale 헤더 없음 · 토큰 일치', () => {
  const tok = 'a'.repeat(64);
  assert.equal(internalOk(req({ 'x-csm-token': tok }), tok), true);
  assert.equal(internalOk(req({ 'x-csm-token': 'b'.repeat(64) }), tok), false);
  assert.equal(internalOk(req({ 'x-csm-token': tok, 'tailscale-user-login': 'me@github' }), tok), false);
  assert.equal(internalOk(req({ 'x-csm-token': tok }, { addr: '100.64.0.5' }), tok), false);
  assert.equal(internalOk(req({}), ''), false);
});

function call(port, path, headers = {}, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let s = '';
      res.on('data', (d) => (s += d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: s }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

test('서버: healthz · Host · 신원 · 정해 둔 파일만 · 보안 헤더 · CORS 없음', async (t) => {
  const cfg = buildConfig({ port: 18766, allowedHosts: ['127.0.0.1:18766'], allowLocalUi: true });
  const api = { get: { '/api/status': () => ({ ok: 1 }) }, post: {} };
  const server = createServer({ cfg, api });
  await new Promise((r) => server.listen(18766, '127.0.0.1', r));
  t.after(() => server.close());
  const H = { host: '127.0.0.1:18766' };
  assert.equal((await call(18766, '/healthz')).status, 200);
  assert.equal((await call(18766, '/api/status', { host: 'evil.example' })).status, 421);
  const ok = await call(18766, '/api/status', H);
  assert.equal(ok.status, 200);
  assert.deepEqual(JSON.parse(ok.body), { ok: 1 });
  assert.match(ok.headers['content-security-policy'], /default-src 'none'/);
  assert.equal(ok.headers['x-content-type-options'], 'nosniff');
  assert.equal(ok.headers['access-control-allow-origin'], undefined);
  assert.equal((await call(18766, '/api/status', { ...H, 'tailscale-user-login': 'someone@github' })).status, 403);
  assert.equal((await call(18766, '/', H)).status, 200);
  for (const p of ['/../config.json', '/config.json', '/%2e%2e/config.json', '/web/app.js', '/data/state.json', '/fonts/LICENSE-Pretendard.txt']) assert.equal((await call(18766, p, H)).status, 404, p);
  assert.equal((await call(18766, '/api/nope', H)).status, 404);
  assert.equal((await call(18766, '/api/status', H, 'PUT')).status, 405);
  assert.equal((await call(18766, '/internal/launch/x', H)).status, 404);
});

test('서버: 운영 설정은 신원 헤더 없는 로컬 요청을 거부한다 (healthz 만 예외)', async (t) => {
  const cfg = buildConfig({ port: 18767, allowedHosts: ['127.0.0.1:18767'], allowedLogins: ['me@github'] });
  const server = createServer({ cfg, api: { get: { '/api/status': () => ({ ok: 1 }) }, post: {} } });
  await new Promise((r) => server.listen(18767, '127.0.0.1', r));
  t.after(() => server.close());
  const H = { host: '127.0.0.1:18767' };
  assert.equal((await call(18767, '/healthz')).status, 200);
  assert.equal((await call(18767, '/api/status', H)).status, 403);
  assert.equal((await call(18767, '/', H)).status, 403);
  assert.equal((await call(18767, '/api/status', { ...H, 'tailscale-user-login': 'me@github' })).status, 200);
});
