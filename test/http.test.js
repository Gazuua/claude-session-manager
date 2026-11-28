'use strict';
/* 웹 서버가 정해 둔 화면 파일을 실제로 내보내는지 (폴더를 옮겨도 경로가 맞는지) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { createServer, STATIC } = require('../src/server/http.js');

const PORT = 18791;
const get = (p) =>
  new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: p, headers: { host: `127.0.0.1:${PORT}` } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], size: Buffer.concat(chunks).length }));
      })
      .on('error', reject);
  });

test('정해 둔 화면 파일이 모두 web/ 에 있고 서버가 그대로 내보낸다', async (t) => {
  const web = path.join(__dirname, '..', 'web');
  for (const [, [file]] of STATIC) assert.ok(fs.existsSync(path.join(web, file)), `web/${file}`);
  const cfg = buildConfig({ port: PORT, allowedHosts: [`127.0.0.1:${PORT}`], allowLocalUi: true, dryRun: true });
  const server = createServer({ cfg, api: { get: {}, post: {} } });
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  for (const p of STATIC.keys()) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.ok(r.size > 0, `${p} 비어 있음`);
  }
  assert.match((await get('/')).type, /text\/html/);
  assert.equal((await get('/../package.json')).status, 404, '정해 둔 것 말고는 내보내지 않는다');
});

test('처리 결과는 { status: 숫자, body } 일 때만 상태 코드 · 화면용 status 글자가 든 결과는 200 그대로', async (t) => {
  const cfg = buildConfig({ port: PORT + 1, allowedHosts: [`127.0.0.1:${PORT + 1}`], allowLocalUi: true, dryRun: true });
  const api = { get: { '/api/a': () => ({ status: 'idle', n: 1 }), '/api/b': () => ({ status: 409, body: { error: 'x' } }), '/api/c': () => ({ status: 409 }) }, post: {} };
  const server = createServer({ cfg, api });
  await new Promise((r) => server.listen(PORT + 1, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const getJson = (p) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port: PORT + 1, path: p, headers: { host: `127.0.0.1:${PORT + 1}` } }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
        })
        .on('error', reject);
    });
  assert.deepEqual(await getJson('/api/a'), { status: 200, body: { status: 'idle', n: 1 } });
  assert.deepEqual(await getJson('/api/b'), { status: 409, body: { error: 'x' } });
  assert.deepEqual(await getJson('/api/c'), { status: 200, body: { status: 409 } }, 'body 가 없으면 값 그대로');
});

test('화면 모듈: 모든 import 와 index.html 이 부르는 파일이 내보내는 목록(STATIC)에 있다 · 목록에 없는 모듈 파일이 없다', () => {
  const web = path.join(__dirname, '..', 'web');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const urlOf = (f) => `/${path.relative(web, f).split(path.sep).join('/')}`;
  const mods = walk(path.join(web, 'js')).filter((f) => f.endsWith('.js'));
  assert.ok(mods.length >= 10);
  for (const f of mods) {
    assert.ok(STATIC.has(urlOf(f)), `${urlOf(f)} 가 STATIC 에 없다 (서버가 404 를 낸다)`);
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]/gm)) {
      assert.match(m[1], /^\.\.?\//, `${urlOf(f)}: 상대 경로로만 (${m[1]})`);
      const target = urlOf(path.resolve(path.dirname(f), m[1]));
      assert.ok(STATIC.has(target), `${urlOf(f)} → ${target} 가 STATIC 에 없다`);
    }
  }
  const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  for (const m of html.matchAll(/(?:src|href)="([^"#]+)"/g)) assert.ok(STATIC.has(`/${m[1]}`), `index.html → /${m[1]} 가 STATIC 에 없다`);
});

test('못 읽는 요청 주소(`//` 같은)는 서버 오류가 아니라 400 · 로그에는 세션 id 를 가린 주소', async (t) => {
  const port = PORT + 2;
  const cfg = buildConfig({ port, allowedHosts: [`127.0.0.1:${port}`], allowLocalUi: true, dryRun: true });
  const errs = [];
  const server = createServer({ cfg, api: { get: {}, post: {} }, onError: (e) => errs.push(e.message) });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const raw = (p) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: p, headers: { host: `127.0.0.1:${port}`, 'sec-fetch-mode': 'navigate' } }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        })
        .on('error', reject);
    });
  assert.deepEqual(await raw('//'), { status: 400, body: '{"error":"bad url"}' });
  assert.equal((await raw('//[session_AB12cd]')).status, 400);
  assert.deepEqual(errs, ['bad url GET "//" · navigate/-/-', 'bad url GET "//[session_…]" · navigate/-/-']);
});

test('안드로이드 앱 파일: /apk 는 <dataDir>/app/csm.apk 를 그대로 (없으면 404 · 신원 확인 뒤에만)', async (t) => {
  const port = PORT + 3;
  const dataDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'csm-apk-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const cfg = buildConfig({ port, allowedHosts: [`127.0.0.1:${port}`], allowLocalUi: true, dryRun: true, dataDir });
  const server = createServer({ cfg, api: { get: {}, post: {} } });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const head = (headers = {}) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: '/apk', headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(chunks).toString('utf8') }));
        })
        .on('error', reject);
    });
  assert.equal((await head()).status, 404);
  fs.mkdirSync(path.join(cfg.dataDir, 'app'), { recursive: true });
  fs.writeFileSync(path.join(cfg.dataDir, 'app', 'csm.apk'), 'PK-fake');
  assert.deepEqual(await head(), { status: 200, type: 'application/vnd.android.package-archive', body: 'PK-fake' });
  // 내려받는 파일 이름에 버전 (csm.json 의 version 이 1.M.m 일 때만)
  const nameOf = () =>
    new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/apk', headers: { host: `127.0.0.1:${port}` } }, (res) => (res.resume(), resolve(res.headers['content-disposition']))).on('error', reject);
    });
  assert.equal(await nameOf(), 'attachment; filename="csm.apk"');
  fs.writeFileSync(path.join(cfg.dataDir, 'app', 'csm.json'), JSON.stringify({ version: '1.2.3', code: 1002003 }));
  assert.equal(await nameOf(), 'attachment; filename="csm-v1.2.3.apk"');
  fs.writeFileSync(path.join(cfg.dataDir, 'app', 'csm.json'), JSON.stringify({ version: '"; x="', code: 1 }));
  assert.equal(await nameOf(), 'attachment; filename="csm.apk"', '번호 꼴이 아니면 넣지 않는다');
  assert.equal((await head({ 'tailscale-user-login': 'stranger@example' })).status, 403, '모르는 로그인');
});
