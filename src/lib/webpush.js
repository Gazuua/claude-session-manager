'use strict';
/* Web Push 보내기 (사용자 승인 2026-11-28 · SPEC 14.8) — node:crypto 만 (npm 없음)
 *   RFC 8030 (보내기 · TTL · Urgency · Topic) · RFC 8291 (내용 암호화 aes128gcm) · RFC 8292 (VAPID — 보낸 쪽 서명)
 * 데몬 → 그 브라우저의 푸시 서버(Chrome · 삼성 인터넷 = FCM · Firefox · Edge · Safari) → 그 기기
 * 내용은 그 기기만 풀 수 있게 암호화한다 — 푸시 서버는 보낸 시각 · 크기만 안다
 * 보내는 곳은 정해 둔 푸시 서버 주소만 (endpointOk) — 화면이 아무 주소나 넣어 데몬이 그리로 요청하게 하지 못한다 */
const crypto = require('node:crypto');
const https = require('node:https');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s), 'base64url');

// 푸시 서버 — 주소는 브라우저가 정한다. 이 이름(또는 그 아래 이름)의 https 주소만 받는다
const PUSH_HOSTS = ['fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com', 'push.apple.com'];

/** 보낼 수 있는 구독 주소인가 (https · 기본 포트 · 정해 둔 푸시 서버) */
function endpointOk(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return false;
  let u;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  return PUSH_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
}

/** 구독의 열쇠가 맞는 모양인가 (p256dh = P-256 공개 열쇠 65바이트 · auth = 16바이트) */
function keysOk(keys) {
  if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string' || keys.p256dh.length > 200 || keys.auth.length > 100) return false;
  const ua = unb64u(keys.p256dh);
  return ua.length === 65 && ua[0] === 4 && unb64u(keys.auth).length === 16;
}

/** VAPID 열쇠 한 쌍 (P-256) → { publicKey: 공개 열쇠 65바이트(04 · x · y)의 base64url · privateJwk } */
function makeVapidKeys() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)])), privateJwk: jwk };
}

/** 저장해 둔 VAPID 열쇠가 쓸 수 있는 것인가 (공개 열쇠가 비밀 열쇠와 짝인지까지) */
function vapidOk(v) {
  try {
    const j = v && v.privateJwk;
    if (!j || j.kty !== 'EC' || j.crv !== 'P-256' || typeof j.d !== 'string') return false;
    crypto.createPrivateKey({ key: j, format: 'jwk' });
    return b64u(Buffer.concat([Buffer.from([4]), unb64u(j.x), unb64u(j.y)])) === v.publicKey;
  } catch {
    return false;
  }
}

/** Authorization 머리 (RFC 8292): vapid t=<JWT · ES256>, k=<공개 열쇠> — aud = 푸시 서버 origin · 12시간 */
function vapidAuth(endpoint, vapid, subject, now = Date.now()) {
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const key = crypto.createPrivateKey({ key: vapid.privateJwk, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${vapid.publicKey}`;
}

/** 열쇠 만들기 (RFC 8291 3.3 · 3.4 · RFC 8188 2.2): 기기 공개 열쇠 · auth · 이쪽 ECDH · salt → { cek, nonce, asPub, ikm } */
function deriveKeys(keys, ecdh, salt) {
  const ua = unb64u(keys.p256dh);
  const asPub = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(ua);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPub]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, unb64u(keys.auth), keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  return { cek, nonce, asPub, ikm };
}

/** 내용 암호화 (aes128gcm · 레코드 하나) → 머리(salt · rs · 이쪽 공개 열쇠) + 암호문
 *  ecdh · salt 는 시험용 (RFC 8291 예제 값) — 보통은 보낼 때마다 새로 만든다 */
function encrypt(plain, keys, { ecdh = null, salt = crypto.randomBytes(16), rs = 4096 } = {}) {
  if (!keysOk(keys)) throw Object.assign(new Error('keys'), { code: 'keys' });
  const as = ecdh || crypto.createECDH('prime256v1');
  if (!ecdh) as.generateKeys();
  const { cek, nonce, asPub } = deriveKeys(keys, as, salt);
  const data = Buffer.concat([Buffer.from(plain), Buffer.from([2])]); // 마지막 레코드 표시 (채움 없음)
  if (data.length + 16 > rs) throw Object.assign(new Error('too large'), { code: 'size' });
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(data), c.final(), c.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(rs, 16);
  head[20] = asPub.length;
  return Buffer.concat([head, asPub, ct]);
}

/** Topic 머리 (같은 꼬리표의 아직 안 간 알림은 새것으로 바뀐다 · 32자 · base64url 글자만) */
const topicOf = (tag) => crypto.createHash('sha256').update(String(tag)).digest('base64url').slice(0, 32);

/** 보내기 → { status } (201 · 200 · 202 = 받음 · 404 · 410 = 구독이 없어짐) · 주소 · 열쇠가 틀리거나 네트워크가 안 되면 code 를 단 오류 */
function sendPush(sub, payload, { vapid, subject, ttl = 3600, urgency = 'normal', tag = null, now = Date.now(), request = https.request, timeoutMs = 10_000 } = {}) {
  if (!endpointOk(sub && sub.endpoint)) return Promise.reject(Object.assign(new Error('endpoint'), { code: 'endpoint' }));
  let body;
  try {
    body = encrypt(Buffer.from(JSON.stringify(payload)), sub.keys);
  } catch (e) {
    return Promise.reject(e);
  }
  const u = new URL(sub.endpoint);
  const headers = { TTL: String(ttl), Urgency: urgency, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, Authorization: vapidAuth(sub.endpoint, vapid, subject, now) };
  if (tag) headers.Topic = topicOf(tag);
  return new Promise((resolve, reject) => {
    const req = request({ method: 'POST', hostname: u.hostname, path: `${u.pathname}${u.search}`, headers, timeout: timeoutMs }, (res) => {
      res.resume(); // 응답 내용은 보지 않는다
      res.on('end', () => resolve({ status: res.statusCode }));
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'timeout' })));
    req.on('error', (e) => reject(Object.assign(e, { code: e.code || 'error' })));
    req.end(body);
  });
}

module.exports = { PUSH_HOSTS, endpointOk, keysOk, makeVapidKeys, vapidOk, vapidAuth, deriveKeys, encrypt, topicOf, sendPush };
