'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { buildConfig } = require('../src/config.js');
const { hostOk, identify, fromHere, csrfOk, internalOk } = require('../src/server/security.js');
const { createServer } = require('../src/server/http.js');

const prod = buildConfig({ allowedHosts: ['desktop-x.tail.ts.net', '127.0.0.1:8765'], allowedLogins: ['me@github'] });
const dev = buildConfig({ port: 8766, allowedHosts: ['127.0.0.1:8766'], allowLocalUi: true, dryRun: true });
const req = (headers = {}, { method = 'GET', addr = '127.0.0.1' } = {}) => ({ method, headers, socket: { remoteAddress: addr } });

test('Host: allowedHosts 에 있을 때만 (DNS 리바인딩)', () => {
  assert.equal(hostOk(req({ host: 'desktop-x.tail.ts.net' }), prod), true);
  assert.equal(hostOk(req({ host: 'DESKTOP-X.tail.ts.net' }), prod), true);
  assert.equal(hostOk(req({ host: 'evil.example' }), prod), false);
  assert.equal(hostOk(req({}), prod), false);
});

test('설정: allowedHosts 에는 127.0.0.1:<port> 가 있어야 한다 — 래퍼 · 트레이가 이 주소로 온다 (빠지면 내부 API 만 조용히 421 이었다 · 2026-12-02)', () => {
  assert.throws(() => buildConfig({ allowedHosts: ['my-pc.example.ts.net'] }), /allowedHosts: 127\.0\.0\.1:8765 를 넣는다/, 'tailnet 이름만');
  assert.throws(() => buildConfig({ access: 'local', allowedHosts: ['localhost:8765'] }), /127\.0\.0\.1:8765/, '로컬 모드에 localhost 만');
  assert.throws(() => buildConfig({ port: 8767, allowedHosts: ['127.0.0.1:8765'] }), /127\.0\.0\.1:8767/, 'port 만 바꾸고 목록은 그대로');
  assert.ok(buildConfig({ allowedHosts: ['my-pc.example.ts.net', '127.0.0.1:8765'] }));
  assert.ok(buildConfig({ port: 8767, allowedHosts: ['127.0.0.1:8767'] }));
  assert.ok(buildConfig({ allowedHosts: [] }), '빈 목록(아무 주소도 안 받음)은 그대로');
});

test('신원: 허용된 Tailscale 로그인만 · 헤더 없는 로컬은 개발 설정만 · 바깥 주소는 거부 (A6)', () => {
  assert.equal(identify(req({ 'tailscale-user-login': 'me@github' }), prod).ok, true);
  assert.equal(identify(req({ 'tailscale-user-login': 'other@github' }), prod).ok, false);
  assert.equal(identify(req({ 'tailscale-user-name': 'Me' }), prod).ok, false, '로그인 없이 다른 Tailscale 헤더만');
  assert.equal(identify(req({}), prod).ok, false, '운영: 신원 헤더 없음');
  assert.equal(identify(req({}), dev).via, 'local');
  assert.equal(identify(req({ 'tailscale-user-login': 'me@github' }, { addr: '100.64.0.5' }), prod).ok, false);
});

test('이 PC 의 브라우저인가 (「열기」가 탭으로 간다 · SPEC 14.7): 로컬 접속 · serve 가 적은 주소가 이 PC 의 것 — 폰 · 다른 PC · 모르는 것은 아니다', () => {
  const mine = () => new Set(['127.0.0.1', '100.64.0.1', 'fd7a:115c:a1e0::1']);
  const via = (h) => {
    const r = req({ 'tailscale-user-login': 'me@github', ...h });
    return fromHere(r, identify(r, prod), mine);
  };
  assert.equal(via({ 'x-forwarded-for': '100.64.0.1' }), true);
  assert.equal(via({ 'x-forwarded-for': 'FD7A:115C:A1E0::1' }), true, 'IPv6 · 대소문자');
  assert.equal(via({ 'x-forwarded-for': '100.64.0.5' }), false, '폰 · 다른 PC');
  assert.equal(via({ 'x-forwarded-for': '100.64.0.1, 100.64.0.5' }), false, '하나가 아니면 모른다');
  assert.equal(via({}), false, '주소 없음');
  assert.equal(fromHere(req({}), identify(req({}), dev), mine), true, '로컬 접속');
  assert.equal(fromHere(req({ 'x-forwarded-for': '100.64.0.1' }), identify(req({}), prod), mine), false, '받지 않는 요청');
  const lo = req({ 'tailscale-user-login': 'me@github', 'x-forwarded-for': '127.0.0.1' });
  assert.equal(fromHere(lo, identify(lo, prod)), true, '진짜 주소 목록 (os.networkInterfaces)');
});

test('allowLocalUi 는 dry-run 이거나 plan 모드 샌드박스일 때만 켤 수 있다', () => {
  assert.throws(() => buildConfig({ allowLocalUi: true, dryRun: false }));
  assert.ok(buildConfig({ allowLocalUi: true, dryRun: false, extraClaudeArgs: ['--permission-mode', 'plan'] }));
  assert.ok(buildConfig({ allowLocalUi: true, dryRun: false, extraClaudeArgs: ['--permission-mode=plan', '--verbose'] }));
  // 글자 포함만 보던 때 통과하던 것 (2026-12-02): 다른 모드 · 뒤에서 덮어씀 · 권한 건너뛰기 · 한 칸에 띄어쓰기
  for (const args of [
    ['--permission-mode', 'planx'],
    ['--permission-mode', 'plan', '--permission-mode', 'bypassPermissions'],
    ['--permission-mode', 'plan', '--permission-mode=acceptEdits'],
    ['--permission-mode plan', '--dangerously-skip-permissions'],
    ['--permission-mode', 'plan', '--dangerously-skip-permissions'],
    ['--permission-mode', 'plan', '--allow-dangerously-skip-permissions'],
    ['--permission-mode'],
  ])
    assert.throws(() => buildConfig({ allowLocalUi: true, dryRun: false, extraClaudeArgs: args }), /allowLocalUi/, JSON.stringify(args));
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

test('서버: /api 는 GET 도 다른 사이트의 페이지가 부른 것은 거절 (Sec-Fetch-Site) · 트레이 요약(?tray=1)은 Host 검사 뒤에서만 (2026-12-02)', async (t) => {
  const cfg = buildConfig({ port: 18766, allowedHosts: ['127.0.0.1:18766'], allowLocalUi: true });
  const touched = [];
  const api = { get: { '/api/pc': () => (touched.push(1), { ok: 1 }) }, post: {}, health: () => ({ ok: true, slots: 2 }) };
  const server = createServer({ cfg, api });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const port = server.address().port;
  const H = { host: '127.0.0.1:18766' };
  // <img src="http://127.0.0.1:18766/api/pc"> 같은 것 — 응답은 CORP 가 막아도 요청은 닿아 자원 읽기를 켰다
  for (const site of ['cross-site', 'same-site', 'CROSS-SITE']) assert.equal((await call(port, '/api/pc', { ...H, 'sec-fetch-site': site })).status, 403, site);
  assert.deepEqual(touched, [], '처리 함수까지 가지 않는다');
  for (const site of ['same-origin', 'none', undefined]) assert.equal((await call(port, '/api/pc', { ...H, ...(site ? { 'sec-fetch-site': site } : {}) })).status, 200, `${site} (머리 없음 = 트레이 · 앱 · 도구)`);
  // 트레이 요약: Host 가 맞을 때만 · 그냥 /healthz 는 누구나 「ok」
  assert.equal((await call(port, '/healthz?tray=1', { host: 'evil.example' })).status, 421, 'DNS 리바인딩');
  assert.deepEqual(JSON.parse((await call(port, '/healthz?tray=1', H)).body), { ok: true, slots: 2 });
  assert.equal((await call(port, '/healthz', { host: 'evil.example' })).body, 'ok');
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
