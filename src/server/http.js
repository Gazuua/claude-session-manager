'use strict';
/* 웹 서버 (SPEC 14.6 · 15): 127.0.0.1 에만 묶는다 · 정해 둔 파일과 API 만 · CORS 없음 */
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { hostOk, identify, otherSite, SEC_HEADERS } = require('./security.js');

const WEB = path.join(__dirname, '..', '..', 'web'); // src/server → 프로젝트 → web
const T = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', png: 'image/png', manifest: 'application/manifest+json; charset=utf-8' };
// 나가는 파일은 이 목록뿐 (경로를 받아 파일을 찾지 않는다)
const STATIC = new Map([
  ['/', ['index.html', T.html]],
  ['/index.html', ['index.html', T.html]],
  ['/js/main.js', ['js/main.js', T.js]],
  ['/js/state.js', ['js/state.js', T.js]],
  ['/js/fmt.js', ['js/fmt.js', T.js]],
  ['/js/api.js', ['js/api.js', T.js]],
  ['/js/frame.js', ['js/frame.js', T.js]],
  ['/js/dialogs.js', ['js/dialogs.js', T.js]],
  ['/js/actions.js', ['js/actions.js', T.js]],
  ['/js/actions-slots.js', ['js/actions-slots.js', T.js]],
  ['/js/events.js', ['js/events.js', T.js]],
  ['/js/nav.js', ['js/nav.js', T.js]],
  ['/js/screens/sessions.js', ['js/screens/sessions.js', T.js]],
  ['/js/screens/slot.js', ['js/screens/slot.js', T.js]],
  ['/js/screens/menus.js', ['js/screens/menus.js', T.js]],
  ['/js/screens/dash.js', ['js/screens/dash.js', T.js]],
  ['/js/screens/detail.js', ['js/screens/detail.js', T.js]],
  ['/js/screens/res.js', ['js/screens/res.js', T.js]],
  ['/js/screens/folders.js', ['js/screens/folders.js', T.js]],
  ['/js/screens/log.js', ['js/screens/log.js', T.js]],
  ['/js/screens/settings.js', ['js/screens/settings.js', T.js]],
  ['/js/push.js', ['js/push.js', T.js]],
  ['/js/reorder.js', ['js/reorder.js', T.js]],
  ['/js/watch.js', ['js/watch.js', T.js]],
  // 폰 알림 · 홈 화면에 추가 (SPEC 14.8): 서비스 워커는 맨 위에 있어야 화면 전체를 맡는다
  ['/sw.js', ['sw.js', T.js]],
  ['/manifest.webmanifest', ['manifest.webmanifest', T.manifest]],
  ['/icon-192.png', ['icon-192.png', T.png]],
  ['/icon-512.png', ['icon-512.png', T.png]],
  ['/icon-maskable-512.png', ['icon-maskable-512.png', T.png]],
  ['/badge-96.png', ['badge-96.png', T.png]],
  ['/theme.js', ['theme.js', T.js]],
  ['/icons.js', ['icons.js', T.js]],
  ['/app.css', ['app.css', T.css]],
  ['/base.css', ['base.css', T.css]],
  ['/tokens.css', ['tokens.css', T.css]],
  ['/fonts/PretendardVariable.woff2', ['fonts/PretendardVariable.woff2', T.woff2]],
]);

function send(res, code, body, type, extra = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(code, { ...SEC_HEADERS, 'Content-Type': type, 'Content-Length': buf.length, ...extra });
  res.end(buf);
}

const json = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' });

/** 파일 내용의 꼬리표 (ETag) · 요청이 가진 꼬리표와 같은가 (If-None-Match · 여럿 · W/ 붙은 것도) */
const tagOf = (buf) => `"${crypto.createHash('sha1').update(buf).digest('base64url').slice(0, 20)}"`;
const sameTag = (header, tag) => String(header || '').split(',').some((x) => x.trim().replace(/^W\//, '') === tag);

/** 화면 파일 묶음의 버전 (이름 · 크기 · 고친 시각) — 떠 있는 화면이 자기가 옛것인지 안다 (앱은 그때만 새로 받는다 · SPEC 14.14) · 3초 동안은 다시 재지 않는다 */
const webVer = { at: 0, v: '' };
function webVersion(now = Date.now()) {
  if (webVer.v && now >= webVer.at && now - webVer.at < 3000) return webVer.v;
  const h = crypto.createHash('sha1');
  for (const file of new Set([...STATIC.values()].map((x) => x[0]))) {
    let st = null;
    try {
      st = fs.statSync(path.join(WEB, file));
    } catch {
      // 없는 파일도 버전의 일부다
    }
    h.update(`${file}:${st ? `${st.size}:${Math.round(st.mtimeMs)}` : '-'}\n`);
  }
  webVer.at = now;
  webVer.v = h.digest('base64url').slice(0, 12);
  return webVer.v;
}

/** 정해 둔 화면 파일 하나 — 안 바뀐 파일은 다시 보내지 않는다 (ETag → 304 · 전에는 열 때마다 35개 · 290KB 를 다시 보냈다 · FINDINGS 10.61) */
function serveStatic(req, res, [file, type]) {
  let buf;
  try {
    buf = fs.readFileSync(path.join(WEB, file));
  } catch {
    return json(res, 404, { error: 'not found' });
  }
  const head = { 'Cache-Control': type === T.woff2 ? 'public, max-age=604800' : 'no-cache', ETag: tagOf(buf) };
  if (sameTag(req.headers['if-none-match'], head.ETag)) {
    res.writeHead(304, { ...SEC_HEADERS, ...head });
    return res.end();
  }
  return send(res, 200, buf, type, head);
}

/** 안드로이드 앱 파일 (SPEC 14.14): tools/apk.js 가 <dataDir>/app/csm.apk 로 둔다 — 설정 화면의 「받기」 (신원 확인 뒤에만) */
function serveApk(res, cfg) {
  let buf;
  try {
    buf = fs.readFileSync(path.join(cfg.dataDir, 'app', 'csm.apk'));
  } catch {
    return json(res, 404, { error: 'not found' });
  }
  let ver = '';
  try {
    const v = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, 'app', 'csm.json'), 'utf8')).version;
    if (typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v)) ver = `-v${v}`;
  } catch {
    ver = '';
  }
  return send(res, 200, buf, 'application/vnd.android.package-archive', { 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="csm${ver}.apk"` });
}

/** JSON 본문 (16KB 까지) — 넘으면 받기를 그만두고 413 (남은 본문은 node 가 읽어 버린다)
 *  (2026-12-02 · 전에는 소켓을 바로 끊어 보낸 쪽이 413 대신 연결 끊김을 받았다) */
function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const tooLarge = () => Object.assign(new Error('too large'), { status: 413 });
    if (Number(req.headers['content-length']) > limit) return reject(tooLarge()); // 길이를 미리 알면 읽지도 않는다
    let size = 0;
    const chunks = [];
    const onData = (c) => {
      size += c.length;
      if (size <= limit) return void chunks.push(c);
      req.off('data', onData);
      chunks.length = 0;
      reject(tooLarge());
    };
    req.on('data', onData);
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {});
      } catch {
        reject(Object.assign(new Error('bad json'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

/** 처리 함수의 결과가 { status: 숫자, body } 면 그 상태 코드로 · 아니면 200 + 결과 그대로
 *  (결과 안에 화면용 status 글자가 있어도 상태 코드로 헷갈리지 않게 — 숫자이고 body 가 있을 때만) */
const isReply = (r) => !!r && typeof r === 'object' && Number.isInteger(r.status) && r.status >= 100 && r.status <= 599 && 'body' in r;

/** 못 읽은 요청 주소를 로그용으로: 앞 120자 · 세션 id 가림 · 보이는 글자만 + 어디서 온 요청인지 (sec-fetch) */
function badTarget(req) {
  const s = String(req.url || '').slice(0, 120).replace(/session_[A-Za-z0-9]+/g, 'session_…').replace(/[^\x20-\x7e…]/g, '?');
  const h = req.headers || {};
  const f = ['sec-fetch-mode', 'sec-fetch-dest', 'sec-fetch-site'].map((k) => String(h[k] || '-').slice(0, 20)).join('/');
  return `${JSON.stringify(s)} · ${f}`;
}

/** api = { get: { '/api/status': (ctx) => obj, … }, post: { … }, internal: (req, res, url) => … } */
function createServer({ cfg, api, onError = () => {} }) {
  const server = http.createServer(async (req, res) => {
    try {
      let url;
      try {
        url = new URL(req.url, 'http://localhost');
      } catch {
        // 못 읽는 요청 주소 (예: `//`) — 서버 오류가 아니라 400 · 어떤 주소였는지만 남긴다 (세션 id 는 가림)
        onError(new Error(`bad url ${req.method} ${badTarget(req)}`));
        return json(res, 400, { error: 'bad url' });
      }
      // 생존 확인 (반영 스크립트 · 누구나) — 「ok」 글자뿐
      const health = req.method === 'GET' && url.pathname === '/healthz';
      const okText = () => send(res, 200, 'ok', 'text/plain; charset=utf-8', { 'Cache-Control': 'no-store' });
      if (health && url.searchParams.get('tray') !== '1') return okText();
      if (req.method === 'GET' && url.pathname === '/favicon.ico') return send(res, 204, '', 'text/plain', { 'Cache-Control': 'public, max-age=86400' });
      if (!hostOk(req, cfg)) return json(res, 421, { error: 'host' });
      // ?tray=1 = PC 트레이용 짧은 요약 (SPEC 14.7 · 대화 · 경로 · 세션 ID 는 넣지 않는다) — Host 검사 뒤에서만 (DNS 리바인딩으로 남의 페이지가 읽지 못하게 ·
      //   트레이는 127.0.0.1:<port> 로 온다 · 2026-12-02)
      if (health) {
        const h = api.health ? api.health() : null;
        return h ? json(res, 200, h) : okText();
      }
      if (url.pathname.startsWith('/internal/')) return api.internal ? await api.internal(req, res, url, { json, readBody }) : json(res, 404, { error: 'not found' });
      const who = identify(req, cfg);
      if (!who.ok) return json(res, 403, { error: 'forbidden' });
      if (req.method === 'GET' && STATIC.has(url.pathname)) return serveStatic(req, res, STATIC.get(url.pathname));
      if (req.method === 'GET' && url.pathname === '/apk') return serveApk(res, cfg);
      if (url.pathname.startsWith('/api/')) {
        // 다른 사이트의 페이지가 부른 것은 GET 도 받지 않는다 — 읽기 중에도 상태를 바꾸는 것이 있다 (자원 읽기 켜기 · 앱 알림 받음 · 2026-12-02)
        if (otherSite(req)) return json(res, 403, { error: 'site' });
        const table = req.method === 'GET' ? api.get : req.method === 'POST' ? api.post : null;
        const h = (table && table[url.pathname]) || (api.match && api.match(req.method, url.pathname));
        if (!h) return json(res, table ? 404 : 405, { error: table ? 'not found' : 'method' });
        const r = await h({ req, res, url, who, readBody, json });
        if (res.destroyed) return undefined; // 기다리는 사이에 끊은 요청 (앱의 긴 요청 · SPEC 14.14)
        if (!res.writableEnded) json(res, isReply(r) ? r.status : 200, isReply(r) ? r.body : r);
        return undefined;
      }
      return json(res, 404, { error: 'not found' });
    } catch (e) {
      onError(e);
      if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'internal' });
      else res.end();
      return undefined;
    }
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  return server;
}

module.exports = { createServer, readBody, json, STATIC, webVersion };
