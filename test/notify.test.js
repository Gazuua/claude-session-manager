'use strict';
/* 폰 알림 (engine/notify.js · SPEC 14.8): 무엇을 알리나 · 답 대기는 기다렸다가 · 쉬는 시간 · 1분 한도 · 기기 구독 · 없어진 구독
 * 보내기는 가짜 (test/kit.js 의 pushSend) — 실제 푸시 서버로 나가지 않는다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { groupOf, deviceId } = require('../src/engine/notify.js');
const { makeMonitor } = require('./kit.js');

const T0 = Date.parse('2026-11-28T00:00:00Z');
const MIN = 60_000;
const flush = () => new Promise((r) => setImmediate(r));

function sub(n = 1) {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  return { endpoint: `https://fcm.googleapis.com/fcm/send/dev${n}`, keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
}

/** 감시 + 가짜 보내기 (status 를 바꿔 가며) */
function world(t, { config = {} } = {}) {
  const sent = [];
  const fake = { status: 201, fail: null };
  const pushSend = async (dev, payload, opts) => {
    sent.push({ dev: dev.id, payload, opts });
    if (fake.fail) throw Object.assign(new Error('x'), { code: fake.fail });
    return { status: fake.status };
  };
  const w = makeMonitor(t, { now: T0, pushSend, config: { push: { askDelaySec: 30, subject: 'mailto:push@localhost' }, ...config } });
  return { ...w, sent, fake, n: w.mon.notify };
}
const logs = (w) => w.events.read({ limit: 100 }).filter((e) => /^알림/.test(e.action)).map((e) => [e.action, e.level, e.text]);

test('무엇을 알리나: 답 대기 · Fable 한도 · 전환(손으로 바꾼 것은 빼고) · 그 밖의 경고 — 알림 자신의 로그 · 보통 로그는 아니다', () => {
  assert.equal(groupOf({ kind: 'system', action: '답 대기', slot: 'a', text: '선택 창' }), 'ask');
  assert.equal(groupOf({ kind: 'switch', level: 'warn', action: 'Fable 한도', slot: 'a' }), 'mode');
  assert.equal(groupOf({ kind: 'switch', action: '전환 · Fable → Opus', text: '복귀 2026-11-29 (토) 13:00' }), 'mode');
  assert.equal(groupOf({ kind: 'switch', action: '전환 · Opus → Fable', text: '' }), 'mode');
  assert.equal(groupOf({ kind: 'switch', action: '전환 · Fable → Opus', text: '수동 · 복귀 …' }), null, '손으로 바꾼 것');
  assert.equal(groupOf({ kind: 'switch', action: '자동 전환 끔' }), null);
  assert.equal(groupOf({ kind: 'switch', level: 'warn', action: 'Fable 확인', text: '모름 · timeout' }), 'warn');
  assert.equal(groupOf({ kind: 'restart', level: 'warn', action: '바로 끝남', slot: 'a', text: '코드 1' }), 'warn');
  assert.equal(groupOf({ kind: 'system', level: 'warn', action: '로그인 만료 예정' }), 'warn');
  assert.equal(groupOf({ kind: 'system', level: 'warn', action: '알림 실패', text: 'x' }), null, '알림 자신');
  assert.equal(groupOf({ kind: 'system', level: 'warn', action: '알림 기기 빠짐' }), null);
  assert.equal(groupOf({ kind: 'restart', action: '재시작', slot: 'a' }), null);
  assert.equal(groupOf({ kind: 'settings', action: '순서' }), null);
});

test('기기: 처음 열면 VAPID 열쇠를 만들어 data/push.json · 구독 검사 · 화면에는 주소 · 열쇠를 주지 않는다 · 같은 기기는 하나 · 빼기', (t) => {
  const w = world(t);
  const v0 = w.n.view();
  assert.match(v0.publicKey, /^[\w-]{87}$/);
  assert.deepEqual(v0.groups, { ask: true, mode: true, usage: true, warn: true });
  assert.deepEqual(v0.devices, []);
  const file = JSON.parse(fs.readFileSync(path.join(w.cfg.dataDir, 'push.json'), 'utf8'));
  assert.equal(file.vapid.publicKey, v0.publicKey);
  const s = sub();
  assert.equal(w.n.subscribe({ ...s, endpoint: 'https://my-pc.example.ts.net/x' }).error, 'endpoint');
  assert.equal(w.n.subscribe({ ...s, keys: { p256dh: 'AAAA', auth: s.keys.auth } }).error, 'keys');
  const r = w.n.subscribe({ ...s, name: 'Android · Chrome<script>' });
  assert.deepEqual(r, { ok: true, id: deviceId(s.endpoint) });
  assert.deepEqual(w.n.view().devices, [{ id: r.id, name: 'Android · Chromescript', at: T0 }]);
  assert.ok(!JSON.stringify(w.mon.snap || w.n.view()).includes('fcm.googleapis.com'), '화면에 구독 주소 없음');
  w.n.subscribe(s);
  assert.equal(w.n.view().devices.length, 1, '같은 구독은 하나');
  assert.deepEqual(logs(w), [['알림 켬', 'info', 'Android · Chromescript']]);
  // 데몬을 다시 띄워도 그대로 (열쇠 · 기기)
  const again = new (require('../src/engine/notify.js').Notifier)(w.mon, async () => ({ status: 201 }));
  assert.equal(again.view().publicKey, v0.publicKey);
  assert.equal(again.view().devices.length, 1);
  assert.deepEqual(w.n.unsubscribe(r.id), { ok: true, changed: true });
  assert.deepEqual(w.n.unsubscribe(r.id), { ok: true, changed: false });
  assert.equal(w.n.view().devices.length, 0);
});

test('push.json 을 잠깐 못 읽으면 (EBUSY 등) 기기 · 열쇠를 새로 만들지 않는다 — 고치지 않고 다음에 다시 읽는다 · 깨진 파일은 옆에 남기고 새로 (2026-12-02 리뷰)', async (t) => {
  const { Notifier } = require('../src/engine/notify.js');
  const w = world(t);
  const file = path.join(w.cfg.dataDir, 'push.json');
  const key = w.n.view().publicKey;
  w.n.subscribe(sub());
  assert.equal(w.n.appRegister({ id: 'abcdefabcdef', name: 'Android · 앱' }).ok, true);
  const before = fs.readFileSync(file, 'utf8');
  // 데몬이 뜰 때 백신이 파일을 잡고 있다
  const orig = fs.readFileSync;
  const busy = (p, ...a) => {
    if (path.resolve(String(p)) === path.resolve(file)) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return orig(p, ...a);
  };
  const again = new Notifier(w.mon, async () => ({ status: 201 }));
  fs.readFileSync = busy;
  try {
    assert.deepEqual([again.view().devices, again.view().publicKey], [[], null]);
    assert.deepEqual(again.subscribe(sub(2)), { ok: false, status: 503, error: 'file' });
    assert.deepEqual(await again.appPoll({ id: 'abcdefabcdef', ack: 0, wait: 1 }), { ok: false, status: 503, error: 'file' }, '앱에 404 를 주지 않는다 (앱이 스스로 끈다)');
    assert.deepEqual(again.setGroup('warn', false), { ok: false, status: 503, error: 'file' });
  } finally {
    fs.readFileSync = orig;
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before, '파일은 그대로');
  assert.deepEqual([again.view().publicKey, again.view().devices.length], [key, 2], '다시 읽으면 그대로');
  assert.ok(w.events.read({ level: 'warn' }).some((e) => e.action === '알림 읽기 실패' && e.text === 'EBUSY'));
  // 깨진 파일: 옆에 남기고 새로
  fs.writeFileSync(file, '{"vapid": ');
  const fresh = new Notifier(w.mon, async () => ({ status: 201 }));
  assert.notEqual(fresh.view().publicKey, key);
  assert.ok(fs.readdirSync(w.cfg.dataDir).some((f) => f.startsWith('push.json.corrupt-')));
  assert.ok(w.events.read({ level: 'warn' }).some((e) => e.action === '알림 설정 깨짐'));
});

test('push.json 저장 · 읽기 실패 경고: 풀리면 지운다 → 다시 나면 다시 남긴다 (리뷰 2026-12-02 · 전에는 데몬을 다시 띄울 때까지 없었다)', (t) => {
  const { Notifier } = require('../src/engine/notify.js');
  const w = world(t);
  const file = path.join(w.cfg.dataDir, 'push.json');
  w.n.view();
  const orig = { open: fs.openSync, read: fs.readFileSync };
  const mine = (p) => path.basename(String(p)).startsWith('.push.json.') || path.resolve(String(p)) === path.resolve(file);
  const count = (action) => w.events.read({ level: 'warn', limit: 100 }).filter((e) => e.action === action).length;
  const failOpen = (p, ...a) => {
    if (mine(p)) throw Object.assign(new Error('x'), { code: 'EACCES' });
    return orig.open(p, ...a);
  };
  const withOpen = (fn) => {
    fs.openSync = failOpen;
    try {
      fn();
    } finally {
      fs.openSync = orig.open;
    }
  };
  withOpen(() => w.n.setGroup('warn', false));
  withOpen(() => w.n.setGroup('warn', true));
  assert.equal(count('알림 저장 실패'), 1, '이어지는 동안은 한 번');
  w.n.setGroup('warn', false); // 써졌다 → 풀림
  withOpen(() => w.n.setGroup('warn', true));
  assert.equal(count('알림 저장 실패'), 2, '다시 나면 다시');
  // 읽기: 못 읽음 → 읽힘 → 또 못 읽음
  const failRead = (p, ...a) => {
    if (path.resolve(String(p)) === path.resolve(file)) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return orig.read(p, ...a);
  };
  const readOnce = () => {
    const n = new Notifier(w.mon, async () => ({ status: 201 }));
    fs.readFileSync = failRead;
    try {
      n.view();
    } finally {
      fs.readFileSync = orig.read;
    }
    return n;
  };
  readOnce().view(); // 못 읽음 → 다음에 읽힘
  readOnce();
  assert.equal(count('알림 읽기 실패'), 2);
});

test('경고 · 모드는 바로 · 같은 경고는 30분 쉬고 · Fable 한도는 여러 세션이 걸려도 한 번 · 전환은 매번 · 내용 · 열 주소', async (t) => {
  const w = world(t);
  const id = w.n.subscribe(sub()).id;
  w.events.append({ kind: 'restart', level: 'warn', action: '바로 끝남', slot: 'a', text: '코드 1' });
  await flush();
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].dev, id);
  assert.deepEqual({ ...w.sent[0].payload, t: 0 }, { title: '바로 끝남 · a', body: '코드 1', tag: 'warn:바로 끝남:a', url: './#log', t: 0 });
  assert.deepEqual([w.sent[0].opts.urgency, w.sent[0].opts.ttl, w.sent[0].opts.subject], ['normal', 86400, 'mailto:push@localhost']);
  w.events.append({ kind: 'restart', level: 'warn', action: '바로 끝남', slot: 'a', text: '코드 1' });
  w.events.append({ kind: 'restart', level: 'warn', action: '바로 끝남', slot: 'b', text: '코드 1' });
  await flush();
  assert.deepEqual(w.sent.map((s) => s.payload.tag), ['warn:바로 끝남:a', 'warn:바로 끝남:b'], '같은 경고(a)는 쉬는 중 · 다른 세션(b)은 보낸다');
  w.setNow(T0 + 31 * MIN);
  w.events.append({ kind: 'restart', level: 'warn', action: '바로 끝남', slot: 'a', text: '코드 1' });
  w.events.append({ kind: 'switch', level: 'warn', action: 'Fable 한도', slot: 'a', text: '복귀 …' });
  w.events.append({ kind: 'switch', level: 'warn', action: 'Fable 한도', slot: 'b', text: '복귀 …' });
  w.events.append({ kind: 'switch', action: '전환 · Fable → Opus', text: '복귀 2026-11-29 (토) 13:00' });
  await flush();
  assert.deepEqual(
    w.sent.slice(2).map((s) => [s.payload.title, s.payload.tag, s.opts.urgency, s.payload.url]),
    [
      ['바로 끝남 · a', 'warn:바로 끝남:a', 'normal', './#log'],
      ['Fable 한도 · a', 'fable-limit', 'high', './#sessions'],
      ['전환 · Fable → Opus', 'mode', 'high', './#sessions'],
    ],
  );
  w.events.append({ kind: 'system', action: '시작', text: 'v0.1' });
  w.events.append({ kind: 'system', level: 'warn', action: '알림 실패', text: 'x' });
  await flush();
  assert.equal(w.sent.length, 5, '보통 로그 · 알림 자신의 로그는 보내지 않는다');
});

test('1분에 6개까지 · 묶음을 끄면 그 묶음은 보내지 않는다 · 기기가 없으면 아무것도 안 한다', async (t) => {
  const w = world(t);
  w.events.append({ kind: 'restart', level: 'warn', action: '바로 끝남', slot: 'a' });
  await flush();
  assert.equal(w.sent.length, 0, '기기 없음');
  w.n.subscribe(sub());
  for (let i = 0; i < 9; i++) w.events.append({ kind: 'restart', level: 'warn', action: `경고${i}` });
  await flush();
  assert.equal(w.sent.length, 6);
  w.setNow(T0 + 2 * MIN);
  assert.deepEqual(w.n.setGroup('warn', false), { ok: true, changed: true });
  w.events.append({ kind: 'restart', level: 'warn', action: '경고x' });
  w.events.append({ kind: 'switch', action: '전환 · Opus → Fable', text: '' });
  await flush();
  assert.deepEqual(w.sent.slice(6).map((s) => s.payload.tag), ['mode']);
  assert.equal(w.n.setGroup('nope', true).error, 'group');
  assert.equal(w.n.setGroup('ask', 'yes').error, 'group');
  assert.deepEqual(logs(w).slice(0, 1), [['알림', 'info', '경고 끔']]);
});

test('답 대기: 바로 보내지 않고 askDelaySec 뒤에도 기다리면 보낸다 · 그새 답했으면 안 보낸다 · 열면 그 세션의 Remote Control', async (t) => {
  const w = world(t);
  w.n.subscribe(sub());
  const snap = (ask) => ({ slots: [{ id: 'a', title: 'a', ask: ask ? { reason: '선택 창' } : null, rc: 'https://claude.ai/code/session_abc123' }, { id: 'b', title: 'b', ask: null, rc: null }] });
  w.events.append({ kind: 'system', action: '답 대기', slot: 'a', text: '선택 창' });
  await flush();
  assert.equal(w.sent.length, 0, '바로 보내지 않는다');
  w.n.tick(snap(true), T0 + 29_000);
  await flush();
  assert.equal(w.sent.length, 0, '30초 전');
  w.n.tick(snap(true), T0 + 30_000);
  await flush();
  assert.equal(w.sent.length, 1);
  assert.deepEqual([w.sent[0].payload.title, w.sent[0].payload.body, w.sent[0].payload.url, w.sent[0].payload.tag, w.sent[0].opts.urgency], ['답 대기 · a', '선택 창', 'https://claude.ai/code/session_abc123', 'ask:a', 'high']);
  w.n.tick(snap(true), T0 + 60_000);
  await flush();
  assert.equal(w.sent.length, 1, '한 번만');
  // 그새 답함
  w.setNow(T0 + 10 * MIN);
  w.events.append({ kind: 'system', action: '답 대기', slot: 'a', text: '입력 요청' });
  w.n.tick(snap(false), T0 + 10 * MIN + 40_000);
  w.n.tick(snap(true), T0 + 10 * MIN + 50_000);
  await flush();
  assert.equal(w.sent.length, 1, '답했으면 그 답 대기는 잊는다');
  // Remote Control 이 없으면 대시보드
  w.events.append({ kind: 'system', action: '답 대기', slot: 'b', text: '선택 창' });
  w.n.tick({ slots: [{ id: 'b', title: 'b', ask: { reason: '선택 창' }, rc: 'https://evil.example/x' }] }, T0 + 11 * MIN);
  await flush();
  assert.equal(w.sent[1].payload.url, './#sessions');
});

test('없어진 구독(410)은 빼고 경고 로그 (다시 알리지 않음) · 실패는 기기 · 이유마다 한 시간에 한 번 · 시험 알림', async (t) => {
  const w = world(t);
  const a = w.n.subscribe(sub(1)).id;
  const b = w.n.subscribe(sub(2)).id;
  assert.deepEqual(await w.n.test(a), { ok: true, status: 201 });
  assert.equal(w.sent[0].payload.title, '시험 알림');
  assert.equal((await w.n.test('ffffffffffff')).error, 'device');
  w.fake.status = 410;
  assert.deepEqual(await w.n.test(b), { ok: false, status: 410, error: 'gone' });
  assert.deepEqual(w.n.view().devices.map((d) => d.id), [a]);
  w.fake.status = 201;
  w.fake.fail = 'ENOTFOUND';
  w.events.append({ kind: 'restart', level: 'warn', action: '경고1' });
  w.events.append({ kind: 'restart', level: 'warn', action: '경고2' });
  await flush();
  await flush();
  const n = w.sent.length;
  assert.deepEqual(
    logs(w).filter((l) => l[0] !== '알림 켬'),
    [
      ['알림 실패', 'warn', '기기 · ENOTFOUND'],
      ['알림 기기 빠짐', 'warn', '기기 · 410'],
    ],
  );
  await flush();
  assert.equal(w.sent.length, n, '알림 자신의 경고는 다시 보내지 않는다');
});

test('기능이 없으면(시험 기본 · pushSend 없음) 화면 묶음에 push 가 없고 아무것도 하지 않는다', async (t) => {
  const { mon, events } = makeMonitor(t, { now: T0 });
  assert.equal(mon.notify.view(), null);
  assert.equal(mon.notify.subscribe(sub()).status, 503);
  events.append({ kind: 'restart', level: 'warn', action: '바로 끝남' });
  await mon.tick();
  assert.equal(mon.snap.push, null);
  assert.equal(fs.existsSync(path.join(mon.cfg.dataDir, 'push.json')), false, '열쇠도 만들지 않는다');
});

test('조용한 시간: 시 단위 · 밤을 넘기는 범위 · 그동안 답 대기만 / 모두 끔 · 시험 알림은 늘 · 값 검사 · 로그', async (t) => {
  const { inQuiet } = require('../src/engine/notify.js');
  const q = { from: 23, to: 8 };
  assert.deepEqual([22, 23, 0, 7, 8, 12].map((h) => inQuiet(q, h)), [false, true, true, true, false, false]);
  assert.deepEqual([12, 13, 17, 18].map((h) => inQuiet({ from: 13, to: 18 }, h)), [false, true, true, false]);
  assert.equal(inQuiet({ from: 5, to: 5 }, 17), true, '같으면 하루 종일');

  const w = world(t);
  const id = w.n.subscribe(sub()).id;
  assert.deepEqual(w.n.view().quiet, { enabled: false, from: 23, to: 8, keep: 'ask', now: false });
  for (const bad of [{ enabled: 'yes' }, { from: 24 }, { to: -1 }, { from: 1.5 }, { keep: 'all' }]) assert.equal(w.n.setQuiet(bad).ok, false, JSON.stringify(bad));
  assert.deepEqual(w.n.setQuiet({ enabled: true }), { ok: true, changed: true });
  assert.deepEqual(w.n.setQuiet({ enabled: true }), { ok: true, changed: false });
  // T0 = 2026-11-28 09:00 KST → 조용한 시간 아님
  assert.equal(w.n.quietNow(), false);
  w.setNow(T0 + 15 * 60 * MIN); // 2026-11-29 00:00 KST
  assert.equal(w.n.quietNow(), true);
  assert.equal(w.n.view().quiet.now, true);
  w.events.append({ kind: 'restart', level: 'warn', action: '바로 끝남', slot: 'a', text: '코드 1' });
  w.events.append({ kind: 'switch', action: '전환 · Fable → Opus', text: '' });
  w.events.append({ kind: 'system', action: '답 대기', slot: 'a', text: '선택 창' });
  w.n.tick({ slots: [{ id: 'a', title: 'a', ask: { reason: '선택 창' }, rc: null }] }, w.getNow() + 31_000);
  await flush();
  assert.deepEqual(w.sent.map((s) => s.payload.tag), ['ask:a'], '답 대기만');
  w.n.setQuiet({ keep: 'none', from: 22, to: 7 });
  w.events.append({ kind: 'system', action: '답 대기', slot: 'b', text: '선택 창' });
  w.n.tick({ slots: [{ id: 'b', title: 'b', ask: { reason: '선택 창' }, rc: null }] }, w.getNow() + 31_000);
  assert.deepEqual(await w.n.test(id), { ok: true, status: 201 }, '시험은 조용한 시간에도');
  await flush();
  assert.deepEqual(w.sent.map((s) => s.payload.tag), ['ask:a', 'test'], '모두 끔');
  assert.deepEqual(
    logs(w).filter((l) => l[0] === '알림 · 조용한 시간').map((l) => l[2]),
    ['22시 ~ 7시 · 모두 끔', '23시 ~ 8시 · 답 대기만'],
  );
  const file = JSON.parse(fs.readFileSync(path.join(w.cfg.dataDir, 'push.json'), 'utf8'));
  assert.deepEqual(file.quiet, { enabled: true, from: 22, to: 7, keep: 'none' }, '저장');
});

test('다른 프로그램이 부탁한 알림: 답 대기 묶음 · 다듬은 글 · 1분에 3개 · 묶음을 끄면 안 보냄', async (t) => {
  const w = world(t);
  assert.deepEqual(w.n.external({ id: 'card:1', title: '카드' }), { ok: true, sent: false, why: 'off' }, '기기 없음');
  w.n.subscribe({ ...sub(), name: 'Android · Chrome' });
  assert.deepEqual(w.n.external({ id: 'card:1', title: ' 작업\n카드\u202e 1 ', body: 'x'.repeat(400) }), { ok: true, sent: true });
  await flush();
  const { payload } = w.sent.at(-1);
  assert.deepEqual([payload.title, payload.body.length, payload.tag, payload.url], ['작업 카드 1', 300, 'ext:card:1', './#sessions']);
  assert.equal(w.n.external({ id: 'card:1', title: '또' }).status, 429, '같은 것을 바로 또 — 안 보냈다고 알려 준다');
  assert.equal(w.n.external({ id: 'card:2', title: 'b' }).sent, true);
  assert.equal(w.n.external({ id: 'card:3', title: 'c' }).sent, true);
  assert.equal(w.n.external({ id: 'card:4', title: 'd' }).status, 429, '넷째');
  for (const bad of [{ title: 'x' }, { id: 'A b', title: 'x' }, { id: 'ok', title: ' \u200b ' }, { id: 'ok' }]) assert.equal(w.n.external(bad).status, 400, JSON.stringify(bad));
  const off = world(t);
  off.n.subscribe({ ...sub(2), name: 'Android · Chrome' });
  off.n.setGroup('ask', false);
  assert.deepEqual(off.n.external({ id: 'card:1', title: 'x' }), { ok: true, sent: false, why: 'off' });
  off.n.setGroup('ask', true);
  off.n.setQuiet({ enabled: true, from: 0, to: 0, keep: 'none' }); // 하루 종일
  assert.deepEqual(off.n.external({ id: 'card:1', title: 'x' }), { ok: true, sent: false, why: 'quiet' }, '조용한 시간은 따로 알려 준다');
  off.n.setQuiet({ enabled: true, from: 0, to: 0, keep: 'ask' });
  assert.deepEqual(off.n.external({ id: 'card:1', title: 'x' }), { ok: true, sent: true }, '답 대기는 보내는 조용한 시간');
});
