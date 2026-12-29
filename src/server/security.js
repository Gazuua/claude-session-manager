'use strict';
/* 요청 확인 (SPEC 15) — 웹 화면이 뚫리면 PC 전체가 위험하다는 전제
 * - Host: allowedHosts 에 있을 때만 (DNS 리바인딩)
 * - 신원: tailscale serve 가 붙이는 Tailscale-User-Login 이 allowedLogins 에 있을 때만
 *         (개발 설정 allowLocalUi 만 헤더 없는 127.0.0.1 요청을 받는다)
 *         로컬 모드(access: local · SPEC 15.1): 이 PC 브라우저 — 127.0.0.1 의 Tailscale 헤더 없는 요청만 · Tailscale 헤더가 오면 거절 (tailnet 을 거쳐 온 것)
 * - CSRF: 상태를 바꾸는 요청은 POST · JSON · X-CSM-Request: 1 · Origin 이 이 주소 · CORS 없음
 *         /api 는 GET 도 다른 사이트의 페이지가 부른 것(Sec-Fetch-Site)은 거절 (otherSite)
 * - 내부 API(/internal/*): 127.0.0.1 · Tailscale 헤더 없음 · 내부 토큰 */
const crypto = require('node:crypto');
const os = require('node:os');

const isLoopback = (a) => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
const lc = (v) => String(v || '').toLowerCase();
const hasTailscaleHeaders = (req) => Object.keys(req.headers).some((k) => k.startsWith('tailscale-'));

function hostOk(req, cfg) {
  const h = lc(req.headers.host);
  return !!h && cfg.allowedHosts.some((a) => lc(a) === h);
}

/** @returns {{ok: true, via: 'tailscale'|'local', login: string|null} | {ok: false, why: string}} */
function identify(req, cfg) {
  if (!isLoopback(req.socket && req.socket.remoteAddress)) return { ok: false, why: 'remote' };
  if (cfg.access === 'local') return hasTailscaleHeaders(req) ? { ok: false, why: 'tailscale' } : { ok: true, via: 'local', login: null };
  const login = req.headers['tailscale-user-login'];
  if (typeof login === 'string' && login) return cfg.allowedLogins.includes(login) ? { ok: true, via: 'tailscale', login } : { ok: false, why: 'login' };
  if (hasTailscaleHeaders(req)) return { ok: false, why: 'partial' };
  if (cfg.allowLocalUi) return { ok: true, via: 'local', login: null };
  return { ok: false, why: 'no-identity' };
}

/** 이 PC 의 주소들 (tailnet 주소 포함) — 한 번 읽는 데 2 ~ 3ms 라 10초 동안 기억한다 */
const own = { at: 0, set: new Set() };
function ownAddrs(now = Date.now()) {
  if (!own.set.size || now < own.at || now - own.at >= 10_000) {
    own.set = new Set(Object.values(os.networkInterfaces()).flat().map((a) => lc(a.address)));
    own.at = now;
  }
  return own.set;
}

/** 이 PC 의 브라우저인가 (SPEC 14.7 — 「열기」가 터미널 탭으로 간다): who = identify 의 답
 *  로컬 접속이면 그렇다 · tailscale serve 를 거쳤으면 serve 가 적는 접속한 기기의 주소(X-Forwarded-For · 온 값은 덮어쓴다)가 이 PC 의 것일 때
 *  권한이 아니다 — 꾸며도 이 PC 의 탭을 앞으로 가져올 뿐이다 */
function fromHere(req, who, addrs = ownAddrs) {
  if (!who || !who.ok) return false;
  if (who.via === 'local') return true;
  const from = lc(req.headers['x-forwarded-for']).trim();
  return !!from && addrs().has(from);
}

function csrfOk(req, cfg) {
  if (req.method !== 'POST') return false;
  if (!lc(req.headers['content-type']).startsWith('application/json')) return false;
  if (req.headers['x-csm-request'] !== '1') return false;
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !origin) return false;
  let u;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const oh = lc(u.host);
  return oh === lc(req.headers.host) && cfg.allowedHosts.some((a) => lc(a) === oh);
}

/** 다른 사이트의 페이지가 부른 요청 — 브라우저가 붙이는 Sec-Fetch-Site 가 cross-site · same-site (같은 PC 의 다른 포트도 same-site)
 *  <img src=".../api/pc"> 같은 것: 응답은 CORP 가 막아도 요청은 닿아 자원 읽기를 켰다 (2026-12-02)
 *  머리가 없으면(트레이 · 앱 · 도구 · 옛 브라우저) 그대로 받는다 — same-origin · none(주소창) 도 */
function otherSite(req) {
  const s = lc(req.headers['sec-fetch-site']);
  return s === 'cross-site' || s === 'same-site';
}

function internalOk(req, token) {
  if (!isLoopback(req.socket && req.socket.remoteAddress)) return false;
  if (hasTailscaleHeaders(req)) return false;
  if (typeof token !== 'string' || !token) return false;
  const got = Buffer.from(String(req.headers['x-csm-token'] || ''));
  const want = Buffer.from(token);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

module.exports = { hostOk, identify, fromHere, csrfOk, otherSite, internalOk, SEC_HEADERS };
