'use strict';
/* Web Push 보내기 (lib/webpush.js · SPEC 14.8): RFC 8291 예제와 같은 암호문 · 기기 쪽에서 풀리는지 · VAPID 서명 · 보낼 수 있는 주소 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const w = require('../src/lib/webpush.js');

const u = (s) => Buffer.from(s, 'base64url');

// RFC 8291 5절 · 부록 A 의 값 (https://www.rfc-editor.org/rfc/rfc8291)
const RFC = {
  plain: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  ikm: 'S4lYMb_L0FxCeq0WhDx813KgSYqU26kOyzWUdsXYyrg',
  cek: 'oIhVW04MRdy2XN9CiKLxTg',
  nonce: '4h_95klXJ5E_qnoN',
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

/** 기기 쪽에서 풀기 (RFC 8291 을 받는 쪽으로) → 원문 */
function decrypt(body, uaEcdh, auth) {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const asPub = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  assert.equal(rs, 4096);
  const secret = uaEcdh.computeSecret(asPub);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaEcdh.getPublicKey(), asPub]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, auth, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const out = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let end = out.length - 1;
  while (end >= 0 && out[end] === 0) end--; // 채움
  assert.equal(out[end], 2, '마지막 레코드 표시');
  return out.subarray(0, end);
}

function device() {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ua, auth, sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc:DEF_123', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } } };
}

test('RFC 8291 예제: 열쇠 만들기의 중간 값과 최종 암호문이 그대로 같다', () => {
  const as = crypto.createECDH('prime256v1');
  as.setPrivateKey(u(RFC.asPrivate));
  const keys = { p256dh: RFC.uaPublic, auth: RFC.auth };
  const k = w.deriveKeys(keys, as, u(RFC.salt));
  assert.equal(k.asPub.toString('base64url'), RFC.asPublic);
  assert.equal(k.ikm.toString('base64url'), RFC.ikm);
  assert.equal(k.cek.toString('base64url'), RFC.cek);
  assert.equal(k.nonce.toString('base64url'), RFC.nonce);
  const body = w.encrypt(u(RFC.plain), keys, { ecdh: as, salt: u(RFC.salt) });
  assert.equal(body.toString('base64url'), RFC.body);
  // 받는 쪽(예제의 기기 열쇠)으로 풀린다
  const ua = crypto.createECDH('prime256v1');
  ua.setPrivateKey(u(RFC.uaPrivate));
  assert.equal(decrypt(body, ua, u(RFC.auth)).toString(), 'When I grow up, I want to be a watermelon');
});

test('보낼 때마다 열쇠 · salt 가 새로 · 기기 열쇠로 풀린다 · 한 레코드를 넘으면 거절 · 열쇠 모양이 틀리면 거절', () => {
  const d = device();
  const a = w.encrypt(Buffer.from('{"title":"답 대기 · wt2"}'), d.sub.keys);
  const b = w.encrypt(Buffer.from('{"title":"답 대기 · wt2"}'), d.sub.keys);
  assert.notEqual(a.toString('hex'), b.toString('hex'));
  assert.equal(decrypt(a, d.ua, d.auth).toString(), '{"title":"답 대기 · wt2"}');
  assert.throws(() => w.encrypt(Buffer.alloc(4080), d.sub.keys), { code: 'size' });
  assert.doesNotThrow(() => w.encrypt(Buffer.alloc(4079), d.sub.keys));
  assert.throws(() => w.encrypt(Buffer.from('x'), { p256dh: 'AAAA', auth: d.sub.keys.auth }), { code: 'keys' });
  assert.equal(w.keysOk({ p256dh: d.sub.keys.p256dh, auth: 'AAAA' }), false);
  assert.equal(w.keysOk(null), false);
});

test('VAPID: 공개 열쇠 65바이트 · 저장한 열쇠 확인 · JWT(ES256) 서명이 그 공개 열쇠로 풀린다 · aud = 푸시 서버 origin · 12시간', () => {
  const v = w.makeVapidKeys();
  assert.equal(u(v.publicKey).length, 65);
  assert.equal(w.vapidOk(v), true);
  assert.equal(w.vapidOk({ ...v, publicKey: w.makeVapidKeys().publicKey }), false, '짝이 아닌 공개 열쇠');
  assert.equal(w.vapidOk(null), false);
  const now = Date.parse('2026-11-28T00:00:00Z');
  const h = w.vapidAuth('https://fcm.googleapis.com/fcm/send/abc', v, 'mailto:push@localhost', now);
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h);
  assert.ok(m, h);
  assert.equal(m[4], v.publicKey);
  assert.deepEqual(JSON.parse(u(m[1])), { typ: 'JWT', alg: 'ES256' });
  assert.deepEqual(JSON.parse(u(m[2])), { aud: 'https://fcm.googleapis.com', exp: now / 1000 + 12 * 3600, sub: 'mailto:push@localhost' });
  const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: v.privateJwk.x, y: v.privateJwk.y }, format: 'jwk' });
  assert.equal(crypto.verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: pub, dsaEncoding: 'ieee-p1363' }, u(m[3])), true);
});

test('보낼 수 있는 주소: 정해 둔 푸시 서버의 https 만 (화면이 넣은 아무 주소로 데몬이 요청하지 않게)', () => {
  for (const ok of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com/wp/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
    'https://web.push.apple.com/QGx',
  ])
    assert.equal(w.endpointOk(ok), true, ok);
  for (const bad of [
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/x',
    'https://user:pw@fcm.googleapis.com/x',
    'https://fcm.googleapis.com.evil.example/x',
    'https://evilfcm.googleapis.com.example/x',
    'https://notfcm.googleapis.com/x',
    'https://127.0.0.1/x',
    'https://my-pc.example.ts.net/api/mode',
    'file:///C:/x',
    `https://fcm.googleapis.com/${'a'.repeat(1100)}`,
    null,
  ])
    assert.equal(w.endpointOk(bad), false, String(bad).slice(0, 60));
});

/** 가짜 https.request — 보낸 것을 남기고 정한 상태로 답한다 */
function fakeRequest(status, seen) {
  return (opts, onRes) => {
    const req = new EventEmitter();
    req.end = (body) => {
      seen.push({ opts, body });
      const res = new EventEmitter();
      res.statusCode = status;
      res.resume = () => setImmediate(() => res.emit('end'));
      onRes(res);
    };
    req.destroy = (e) => req.emit('error', e);
    return req;
  };
}

test('sendPush: POST · 머리(TTL · Urgency · aes128gcm · VAPID · Topic) · 몸은 그 기기가 푸는 JSON · 상태를 돌려준다 · 틀린 주소는 요청하지 않는다', async () => {
  const d = device();
  const vapid = w.makeVapidKeys();
  const seen = [];
  const r = await w.sendPush(d.sub, { title: '답 대기 · wt2', body: '선택 창' }, { vapid, subject: 'mailto:push@localhost', ttl: 600, urgency: 'high', tag: 'ask:wt2', request: fakeRequest(201, seen) });
  assert.deepEqual(r, { status: 201 });
  const { opts, body } = seen[0];
  assert.equal(opts.method, 'POST');
  assert.equal(opts.hostname, 'fcm.googleapis.com');
  assert.equal(opts.path, '/fcm/send/abc:DEF_123');
  assert.equal(opts.headers.TTL, '600');
  assert.equal(opts.headers.Urgency, 'high');
  assert.equal(opts.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(opts.headers['Content-Length'], body.length);
  assert.match(opts.headers.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
  assert.match(opts.headers.Topic, /^[\w-]{32}$/);
  assert.equal(opts.headers.Topic, w.topicOf('ask:wt2'));
  assert.deepEqual(JSON.parse(decrypt(body, d.ua, d.auth)), { title: '답 대기 · wt2', body: '선택 창' });
  assert.deepEqual(await w.sendPush(d.sub, {}, { vapid, subject: 'mailto:x@y', request: fakeRequest(410, seen) }), { status: 410 });
  const n = seen.length;
  await assert.rejects(w.sendPush({ ...d.sub, endpoint: 'https://my-pc.example.ts.net/api/mode' }, {}, { vapid, subject: 'mailto:x@y', request: fakeRequest(201, seen) }), { code: 'endpoint' });
  assert.equal(seen.length, n, '요청하지 않았다');
});
