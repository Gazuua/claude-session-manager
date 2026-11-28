'use strict';
/* 화면 비교용 서버 (개발 도구): 꾸민 데이터(fixture.js)로 API 를 흉내 낸다
 *   node server.js old <web 폴더> <포트>  단순 정적 서버 (비교할 옛 화면)
 *   node server.js real <포트>            실제 src/server/http.js createServer (STATIC · CSP · MIME 그대로) — 지금 화면
 *   node server.js demo <포트>            real 과 같고 데이터만 README 사진용 (demo.js)
 * 부모가 stdin 을 닫으면 스스로 끝난다 (끄지 않아도 되게) */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const fx = require(process.argv[2] === 'demo' ? './demo.js' : './fixture.js');

const ROOT = path.join(__dirname, '..', '..');
const data = { status: fx.status(), events: fx.events(), folders: fx.folders() };
/** 로그: 세션 하나만(slot) · 개수(limit) — 나머지 걸러 보기는 흉내 내지 않는다 */
const { resOf, usageOf } = require('./fixture.js');
/** 세션마다 쓰는 양 (세션 상세의 자원 줄 · SPEC 14.15) */
const withUsage = (st) => ({ ...st, slotUse: usageOf(st) });

function eventsOf(q) {
  const slot = q && q.get('slot');
  const limit = Number(q && q.get('limit')) || 30;
  return { events: data.events.events.filter((e) => !slot || e.slot === slot).slice(0, limit) };
}
const readBody = (req) =>
  new Promise((resolve) => {
    let s = '';
    req.on('data', (c) => (s += c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(s || '{}'));
      } catch {
        resolve({});
      }
    });
  });

const [mode, a1, a2] = process.argv.slice(2);
if (mode === 'old') {
  const WEB = path.resolve(a1);
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2' };
  http
    .createServer(async (req, res) => {
      const u = new URL(req.url, 'http://x');
      const json = (code, o) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(o));
      };
      if (u.pathname === '/favicon.ico') {
        res.writeHead(204);
        return res.end();
      }
      if (u.pathname === '/api/status') return json(200, withUsage(data.status));
      if (u.pathname === '/api/pc') return json(200, resOf(data.status));
      if (u.pathname === '/api/events') return json(200, eventsOf(u.searchParams));
      if (u.pathname === '/api/folders') return json(200, data.folders);
      if (req.method === 'POST') {
        const [c, b] = fx.postReply(u.pathname, await readBody(req));
        return json(c, b);
      }
      const f = path.join(WEB, u.pathname === '/' ? 'index.html' : path.normalize(u.pathname).replace(/^[\\/]+/, ''));
      if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
        res.writeHead(404);
        return res.end();
      }
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    })
    .listen(Number(a2), '127.0.0.1', () => console.log(`listening ${a2}`));
} else if (mode === 'real' || mode === 'demo') {
  const port = Number(a1);
  const { buildConfig } = require(path.join(ROOT, 'src', 'config.js'));
  const { createServer } = require(path.join(ROOT, 'src', 'server', 'http.js'));
  const cfg = buildConfig({ port, allowedHosts: [`127.0.0.1:${port}`], allowLocalUi: true, dryRun: true });
  const post = (p) => async (ctx) => {
    const [c, b] = fx.postReply(p, await ctx.readBody(ctx.req));
    return c === 200 ? b : { status: c, body: b };
  };
  const api = {
    get: { '/api/status': () => withUsage(data.status), '/api/pc': () => resOf(data.status), '/api/events': (ctx) => eventsOf(ctx && ctx.url ? ctx.url.searchParams : null), '/api/folders': (ctx) => (fx.foldersAt ? fx.foldersAt(ctx && ctx.url && ctx.url.searchParams ? ctx.url.searchParams.get('parent') || '' : '') : data.folders) },
    post: new Proxy({}, { get: (_t, p) => (typeof p === 'string' && p.startsWith('/api/') ? post(p) : undefined) }),
    match: (method, p) => (method === 'POST' && p.startsWith('/api/slots/') ? post(p) : null),
  };
  createServer({ cfg, api, onError: (e) => console.error(e) }).listen(port, '127.0.0.1', () => console.log(`listening ${port}`));
} else {
  console.error('사용: server.js old <web 폴더> <포트> | real <포트> | demo <포트>');
  process.exit(2);
}

process.stdin.on('end', () => process.exit(0));
process.stdin.resume();
