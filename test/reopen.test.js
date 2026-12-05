'use strict';
/* 앱을 다시 열 때 (SPEC 14.6 · 14.14 · FINDINGS 10.61): 화면 파일을 다시 받지 않는다
 * - 서버: 안 바뀐 화면 파일은 304 (ETag) · 상태에 화면 파일 묶음의 버전(web)
 * - 화면: 그대로 써도 되는지 답한다 (window.csmResume) · 읽기는 10초까지만 기다린다 · 다시 보인 직후에는 끊김이 아니다
 * - 앱: 떠 있는 대시보드는 화면이 그렇다고 할 때 다시 받지 않는다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { createServer, STATIC, webVersion } = require('../src/server/http.js');
const { makeApi } = require('../src/server/api.js');

const PORT = 18801;
const get = (p, headers = {}) =>
  new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: p, headers: { host: `127.0.0.1:${PORT}`, ...headers } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, etag: res.headers.etag, cache: res.headers['cache-control'], csp: res.headers['content-security-policy'], size: Buffer.concat(chunks).length }));
      })
      .on('error', reject);
  });

test('화면 파일: 꼬리표(ETag)를 주고 · 같은 꼬리표로 물으면 304 (본문 없음) · 다르면 그대로 보낸다', async (t) => {
  const cfg = buildConfig({ port: PORT, allowedHosts: [`127.0.0.1:${PORT}`], allowLocalUi: true, dryRun: true });
  const server = createServer({ cfg, api: { get: {}, post: {} } });
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  for (const p of STATIC.keys()) {
    const a = await get(p);
    assert.equal(a.status, 200, p);
    assert.match(a.etag || '', /^"[A-Za-z0-9_-]{20}"$/, `${p} 꼬리표`);
    const b = await get(p, { 'if-none-match': a.etag });
    assert.equal(b.status, 304, `${p} 같은 꼬리표`);
    assert.equal(b.size, 0, `${p} 304 에는 본문이 없다`);
    assert.equal(b.etag, a.etag);
    assert.equal(b.cache, a.cache, '304 도 같은 캐시 규칙');
    assert.equal(b.csp, a.csp, '304 도 같은 보안 머리');
  }
  const doc = await get('/');
  assert.equal(doc.cache, 'no-cache', '화면 파일은 쓸 때마다 묻는다 (고치면 바로 보인다)');
  assert.equal((await get('/', { 'if-none-match': '"other"' })).status, 200, '다른 꼬리표');
  assert.equal((await get('/', { 'if-none-match': `"other", W/${doc.etag}` })).status, 304, '여럿 가운데 하나 · W/ 붙은 것');
  assert.equal((await get('/index.html')).etag, doc.etag, '같은 파일은 같은 꼬리표 (내용으로 만든다)');
  assert.notEqual((await get('/app.css')).etag, doc.etag);
});

test('화면 파일 묶음의 버전: 같은 파일이면 같은 값 · 상태(api/status)에 실린다', async () => {
  const v = webVersion();
  assert.match(v, /^[A-Za-z0-9_-]{12}$/);
  assert.equal(webVersion(Date.now() + 60_000), v, '파일이 그대로면 다시 재도 같다');
  const api = makeApi({ monitor: { snap: { slots: [] } }, cfg: buildConfig({ dryRun: true }) });
  const s = await api.get['/api/status']({ who: { via: 'local' } });
  assert.equal(s.web, v);
});

test('화면 소스: 그대로 써도 되는지 답한다 (csmResume) · 읽기는 10초까지 · 다시 보인 직후에는 「연결 중」', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'web', 'js', f), 'utf8');
  const ev = read('events.js');
  // 그린 적이 없거나(빈 화면) 화면 파일이 바뀌었으면 false → 앱이 새로 받는다 · true 면 지금 한 번 읽는다
  assert.match(ev, /window\.csmResume = \(\) => \{\s*if \(!data\.status \|\| webStale\(\)\) return false;\s*pollFresh\(\);\s*updateTop\(\);\s*return true;/);
  assert.match(ev, /visibilitychange', \(\) => \{\s*if \(document\.hidden\) return;\s*pollFresh\(\);/);
  const st = read('state.js');
  assert.match(st, /webStale = \(\) => !!\(data\.status && data\.status\.web && net\.web && data\.status\.web !== net\.web\)/);
  const api = read('api.js');
  assert.match(api, /GET_TIMEOUT_MS = 10_000/);
  assert.match(api, /AbortSignal\.timeout\(GET_TIMEOUT_MS\)/);
  assert.match(api, /fetch\(url, \{ headers: \{ 'X-CSM-Request': '1' \}, cache: 'no-store', credentials: 'same-origin', \.\.\.timeLimit\(\) \}\)/, '읽기(GET)에만 — 보내기(POST)는 끝까지 기다린다');
  assert.ok(!/method: 'POST'[^\n]*timeLimit/.test(api));
  assert.match(api, /if \(net\.web === null\) net\.web = data\.status\.web \|\| '';/, '이 화면이 받은 버전 = 첫 상태의 버전');
  // 스스로 새로 받는 것은 다시 보인 뒤 첫 읽기에서 · 열린 창 · 메뉴 · 순서 편집이 없을 때만 (앱 · 브라우저 탭 — 리뷰 2026-12-02 · 동작은 test/web-flow.test.js)
  assert.match(api, /if \(fresh && resumeCheck && t0 >= net\.shownAt\) \{\s*resumeCheck = false;\s*if \(webStale\(\) && Date\.now\(\) - net\.shownAt < RESUME_RELOAD_MS && !ui\.layer && !ui\.menu && !ui\.ordering\) \{\s*location\.reload\(\);/);
  assert.match(api, /const RESUME_RELOAD_MS = GET_TIMEOUT_MS \+ POLL_MS;/, '멎은 읽기(10초)를 기다린 다음 읽기도 들어온다');
  assert.match(api, /if \(t0 >= net\.shownAt\) \{\s*net\.fail = Date\.now\(\);/, '뒤에 가 있던 사이 멎은 옛 요청은 끊김으로 세지 않는다');
  assert.match(api, /export function pollFresh\(\) \{\s*net\.shownAt = Date\.now\(\);\s*resumeCheck = true;\s*if \(net\.inflight\) net\.again = true;\s*else poll\(\);/);
  const fr = read('frame.js');
  const busy = fr.indexOf("if (net.shownAt > net.ok && net.shownAt >= net.fail && now - net.shownAt < POLL_MS * 3) return ['busy', '연결 중', '', false];");
  const bad = fr.indexOf("if (net.fail > net.ok || now - net.ok > POLL_MS * 3) return ['bad', ");
  assert.ok(busy > 0 && bad > busy, '다시 보인 직후는 끊김보다 먼저 본다');
});

test('앱 소스: 떠 있는 대시보드는 화면이 그대로 써도 된다고 할 때 다시 받지 않는다 · 탭이 딸려 오면 탭만 옮긴다', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'java', 'io', 'github', 'gazuua', 'csm', 'MainActivity.java'), 'utf8');
  assert.match(src, /RESUME_JS = "\(function\(\)\{try\{return !!\(window\.csmResume&&window\.csmResume\(\)\)\}catch\(e\)\{return false\}\}\)\(\)"/);
  const open = src.slice(src.indexOf('private void open(Intent intent)'), src.indexOf('private void applyTheme'));
  // 처음 · 못 닿을 때 화면에서는 바로 받는다
  assert.match(open, /String at = web\.getUrl\(\);\s*if \(at == null \|\| !Net\.isServer\(Uri\.parse\(at\)\)\) \{\s*web\.loadUrl\(url\);/);
  // 그 밖에는 화면에 묻는다: 아니라고 하면(답이 없어도) 새로 받고 · 그렇다고 하면 탭이 있을 때만 옮긴다 (같은 문서)
  assert.match(open, /web\.evaluateJavascript\(RESUME_JS, v -> \{\s*if \(!"true"\.equals\(v\) \|\| !hash\.isEmpty\(\)\) web\.loadUrl\(url\);/);
  assert.equal(open.split('web.loadUrl(').length - 1, 3, '받는 곳은 셋: 주소 없음(못 닿을 때 화면) · 처음 · 화면의 답');
});

test('앱 소스: 안 보이는 동안 화면을 멈춘다 · 다크 모드가 바뀌어도 액티비티를 다시 만들지 않는다 (리뷰 2026-12-02)', () => {
  const dir = path.join(__dirname, '..', 'android', 'app', 'src', 'main');
  const src = fs.readFileSync(path.join(dir, 'java', 'io', 'github', 'gazuua', 'csm', 'MainActivity.java'), 'utf8');
  const body = (sig) => {
    const i = src.indexOf(sig);
    assert.ok(i > 0, sig);
    return src.slice(i, src.indexOf('\n    }\n', i));
  };
  // 뒤로 가면 (상시 연결 서비스가 프로세스를 붙잡아도) 대시보드의 5초 읽기가 멈춘다 · 다시 보이면 먼저 푼다
  assert.match(body('protected void onStop()'), /web\.onPause\(\);\s*web\.pauseTimers\(\);\s*super\.onStop\(\);/);
  assert.match(body('protected void onStart()'), /super\.onStart\(\);\s*wake\(\);/);
  assert.match(body('private void wake()'), /web\.resumeTimers\(\);\s*web\.onResume\(\);/);
  // 알림 · 아이콘으로 다시 열 때: 화면에 묻기(csmResume) 전에 깨운다 (onNewIntent 가 onStart 보다 먼저 올 수 있다)
  assert.match(body('protected void onNewIntent(Intent intent)'), /setIntent\(intent\);\s*wake\(\);[^\n]*\n\s*open\(intent\);/);
  // 다크 모드: 다시 만들지 않는다 (다시 만들면 대시보드를 새로 받느라 화면이 비고 열린 창이 닫혔다 · FINDINGS 10.61)
  const manifest = fs.readFileSync(path.join(dir, 'AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android:configChanges="[^"]*\buiMode\b[^"]*"/);
  const cc = body('public void onConfigurationChanged(Configuration c)');
  assert.match(cc, /if \(n == night\) return;/, '다크 모드가 바뀔 때만');
  assert.match(cc, /getTheme\(\)\.rebase\(\);\s*[^\n]*\n\s*web\.dispatchConfigurationChanged\(c\);/, 'WebView 가 새 테마(isLightTheme)로 prefers-color-scheme 을 다시 정하게');
  assert.match(cc, /if \(at == null \|\| !Net\.isServer\(Uri\.parse\(at\)\)\) applyTheme\(n\);/, '대시보드는 화면이 막대 색까지 정한다 (저장한 테마를 덮지 않는다)');
  // 그 화면 쪽 약속: 시스템 테마를 쓰는 중이면 따라가고 앱에 막대 색을 알린다
  const theme = fs.readFileSync(path.join(__dirname, '..', 'web', 'theme.js'), 'utf8');
  assert.match(theme, /if \(mq\.addEventListener\) mq\.addEventListener\('change', on\);/);
  assert.match(theme, /window\.csmApp\.theme\(t\)/);
});
