'use strict';
/* 웹 서버가 정해 둔 화면 파일을 실제로 내보내는지 (폴더를 옮겨도 경로가 맞는지) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { createServer, STATIC } = require('../src/server/http.js');

// PORT 는 설정 · Host 머리의 이름표뿐 — 서버는 빈 포트(listen 0)에 연다 (다른 시험 파일 · 다른 작업 폴더의 시험과 겹치지 않게 · 2026-12-02)
const PORT = 18791;
const HOST = `127.0.0.1:${PORT}`;
const cfgOf = (extra = {}) => buildConfig({ port: PORT, allowedHosts: [HOST], allowLocalUi: true, dryRun: true, ...extra });
/** 서버를 빈 포트에 열고 그 포트를 준다 (시험이 끝나면 닫는다) */
async function open(t, server) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return server.address().port;
}
/** GET 하나 → { status, headers, body(Buffer) } */
const fetchRaw = (port, p, headers = {}) =>
  new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: p, headers: { host: HOST, ...headers } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      })
      .on('error', reject);
  });

test('정해 둔 화면 파일이 모두 web/ 에 있고 서버가 그대로 내보낸다', async (t) => {
  const web = path.join(__dirname, '..', 'web');
  for (const [, [file]] of STATIC) assert.ok(fs.existsSync(path.join(web, file)), `web/${file}`);
  const port = await open(t, createServer({ cfg: cfgOf(), api: { get: {}, post: {} } }));
  const get = async (p) => {
    const r = await fetchRaw(port, p);
    return { status: r.status, type: r.headers['content-type'], size: r.body.length };
  };
  for (const p of STATIC.keys()) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.ok(r.size > 0, `${p} 비어 있음`);
  }
  assert.match((await get('/')).type, /text\/html/);
  assert.equal((await get('/../package.json')).status, 404, '정해 둔 것 말고는 내보내지 않는다');
});

test('압축: 받는 쪽이 푼다고 할 때만 (br 먼저 · 다음 gzip) · 1KB 넘는 글자만 · 앱의 알림 대기 · 글꼴은 그대로 (2026-12-02)', async (t) => {
  const zlib = require('node:zlib');
  const big = { slots: Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, status: 'idle', model: 'opus' })) };
  const api = { get: { '/api/big': () => big, '/api/small': () => ({ ok: true }), '/api/app/poll': () => big }, post: {} };
  const port = await open(t, createServer({ cfg: cfgOf(), api }));
  const unzip = { br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync, undefined: (b) => b };
  const got = async (p, ae) => {
    const r = await fetchRaw(port, p, ae === undefined ? {} : { 'accept-encoding': ae });
    const enc = r.headers['content-encoding'];
    assert.equal(Number(r.headers['content-length']), r.body.length, `${p} 길이는 보낸 그대로`);
    return { enc, vary: r.headers.vary, etag: r.headers.etag, status: r.status, text: r.status === 200 ? unzip[enc](r.body).toString('utf8') : '', size: r.body.length };
  };
  const plain = await got('/api/big');
  assert.equal(plain.enc, undefined, '말하지 않으면 그대로');
  assert.equal(plain.vary, 'Accept-Encoding');
  assert.deepEqual(JSON.parse(plain.text), big);
  for (const [ae, want] of [
    ['gzip, deflate, br, zstd', 'br'],
    ['gzip', 'gzip'],
    ['br;q=0, gzip', 'gzip'],
    ['identity', undefined],
  ]) {
    const r = await got('/api/big', ae);
    assert.equal(r.enc, want, ae);
    assert.deepEqual(JSON.parse(r.text), big, `${ae} 풀면 같다`);
    if (want) assert.ok(r.size < plain.size / 2, `${ae} 줄었다 ${r.size} / ${plain.size}`);
  }
  assert.equal((await got('/api/small', 'br')).enc, undefined, '1KB 보다 작으면 그대로');
  assert.equal((await got('/api/app/poll', 'br')).enc, undefined, '앱의 알림 대기는 그대로');
  // 화면 파일: 압축한 것은 꼬리표가 다르다 · 같은 방식으로 다시 물으면 304
  const js = await got('/js/main.js', 'br');
  assert.equal(js.enc, 'br');
  assert.equal(js.text, fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'main.js'), 'utf8'));
  assert.match(js.etag, /^"[A-Za-z0-9_-]{20}-br"$/);
  assert.notEqual((await got('/js/main.js')).etag, js.etag, '그대로 받은 것과 꼬리표가 다르다');
  assert.equal((await got('/js/main.js', 'gzip')).etag, js.etag.replace('-br"', '-gz"'));
  assert.equal((await got('/js/main.js', 'br')).etag, js.etag, '같은 파일 · 같은 방식이면 같은 꼬리표');
  assert.equal((await fetchRaw(port, '/js/main.js', { 'accept-encoding': 'br', 'if-none-match': js.etag })).status, 304);
  assert.equal((await got('/fonts/PretendardVariable.woff2', 'br')).enc, undefined, '글꼴은 이미 압축돼 있다');
});

test('화면 파일은 고친 시각 · 크기가 그대로면 다시 읽지 않는다 (304 를 줄 때도 읽고 해시하던 것 · 2026-12-02)', async (t) => {
  const port = await open(t, createServer({ cfg: cfgOf(), api: { get: {}, post: {} } }));
  const first = await fetchRaw(port, '/app.css');
  const read = fs.readFileSync;
  const reads = [];
  fs.readFileSync = (...a) => (reads.push(String(a[0])), read(...a));
  t.after(() => (fs.readFileSync = read));
  assert.equal((await fetchRaw(port, '/app.css')).status, 200);
  assert.equal((await fetchRaw(port, '/app.css', { 'if-none-match': first.headers.etag })).status, 304);
  fs.readFileSync = read;
  assert.deepEqual(reads.filter((f) => f.endsWith('app.css')), []);
});

test('처리 결과는 { status: 숫자, body } 일 때만 상태 코드 · 화면용 status 글자가 든 결과는 200 그대로', async (t) => {
  const api = { get: { '/api/a': () => ({ status: 'idle', n: 1 }), '/api/b': () => ({ status: 409, body: { error: 'x' } }), '/api/c': () => ({ status: 409 }) }, post: {} };
  const port = await open(t, createServer({ cfg: cfgOf(), api }));
  const getJson = async (p) => {
    const r = await fetchRaw(port, p);
    return { status: r.status, body: JSON.parse(r.body.toString('utf8')) };
  };
  assert.deepEqual(await getJson('/api/a'), { status: 200, body: { status: 'idle', n: 1 } });
  assert.deepEqual(await getJson('/api/b'), { status: 409, body: { error: 'x' } });
  assert.deepEqual(await getJson('/api/c'), { status: 200, body: { status: 409 } }, 'body 가 없으면 값 그대로');
});

test('본문이 16KB 를 넘으면 연결을 끊지 않고 413 으로 답한다 — 길이를 미리 알 때 · 나눠 보낼 때 (전에는 보낸 쪽이 연결 끊김을 받았다 · 2026-12-02)', async (t) => {
  const got = [];
  const api = { get: {}, post: { '/api/x': async ({ req, readBody }) => (got.push(await readBody(req)), { ok: true }) } };
  const port = await open(t, createServer({ cfg: cfgOf(), api }));
  const post = (body, { chunked = false } = {}) =>
    new Promise((resolve, reject) => {
      const headers = { host: HOST, 'content-type': 'application/json', ...(chunked ? {} : { 'content-length': Buffer.byteLength(body) }) };
      const r = http.request({ host: '127.0.0.1', port, path: '/api/x', method: 'POST', headers }, (res) => {
        let s = '';
        res.on('data', (d) => (s += d));
        res.on('end', () => resolve({ status: res.statusCode, body: s }));
      });
      r.on('error', reject);
      if (!chunked) return r.end(body);
      for (let i = 0; i < body.length; i += 4096) r.write(body.slice(i, i + 4096)); // Transfer-Encoding: chunked
      return r.end();
    });
  const big = JSON.stringify({ x: 'a'.repeat(40 * 1024) });
  assert.deepEqual(await post(big), { status: 413, body: '{"error":"too large"}' });
  assert.deepEqual(await post(big, { chunked: true }), { status: 413, body: '{"error":"too large"}' });
  assert.deepEqual(await post(JSON.stringify({ y: 1 })), { status: 200, body: '{"ok":true}' });
  assert.deepEqual(got, [{ y: 1 }], '넘은 것은 처리 함수에 닿지 않는다');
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
  const errs = [];
  const port = await open(t, createServer({ cfg: cfgOf(), api: { get: {}, post: {} }, onError: (e) => errs.push(e.message) }));
  const raw = async (p) => {
    const r = await fetchRaw(port, p, { 'sec-fetch-mode': 'navigate' });
    return { status: r.status, body: r.body.toString('utf8') };
  };
  assert.deepEqual(await raw('//'), { status: 400, body: '{"error":"bad url"}' });
  assert.equal((await raw('//[session_AB12cd]')).status, 400);
  assert.deepEqual(errs, ['bad url GET "//" · navigate/-/-', 'bad url GET "//[session_…]" · navigate/-/-']);
});

test('안드로이드 앱 파일: /apk 는 <dataDir>/app/csm.apk 를 그대로 (없으면 404 · 신원 확인 뒤에만)', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'csm-apk-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const cfg = cfgOf({ dataDir });
  const port = await open(t, createServer({ cfg, api: { get: {}, post: {} } }));
  const head = async (headers = {}) => {
    const r = await fetchRaw(port, '/apk', headers);
    return { status: r.status, type: r.headers['content-type'], body: r.body.toString('utf8') };
  };
  assert.equal((await head()).status, 404);
  fs.mkdirSync(path.join(cfg.dataDir, 'app'), { recursive: true });
  fs.writeFileSync(path.join(cfg.dataDir, 'app', 'csm.apk'), 'PK-fake');
  assert.deepEqual(await head(), { status: 200, type: 'application/vnd.android.package-archive', body: 'PK-fake' });
  // 내려받는 파일 이름에 버전 (csm.json 의 version 이 1.M.m 일 때만)
  const nameOf = async () => (await fetchRaw(port, '/apk')).headers['content-disposition'];
  assert.equal(await nameOf(), 'attachment; filename="csm.apk"');
  fs.writeFileSync(path.join(cfg.dataDir, 'app', 'csm.json'), JSON.stringify({ version: '1.2.3', code: 1002003 }));
  assert.equal(await nameOf(), 'attachment; filename="csm-v1.2.3.apk"');
  fs.writeFileSync(path.join(cfg.dataDir, 'app', 'csm.json'), JSON.stringify({ version: '"; x="', code: 1 }));
  assert.equal(await nameOf(), 'attachment; filename="csm.apk"', '번호 꼴이 아니면 넣지 않는다');
  assert.equal((await head({ 'tailscale-user-login': 'stranger@example' })).status, 403, '모르는 로그인');
});
