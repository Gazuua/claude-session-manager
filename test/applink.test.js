'use strict';
/* 안드로이드 앱으로 가는 알림 길 (engine/applink.js · engine/notify.js · SPEC 14.14 · 사용자 승인 2026-11-28)
 * 앱이 걸어 둔 요청에 답한다 · 받았다는 답(ack)이 없으면 예비 길(그 폰의 브라우저 구독) · 보내기는 가짜 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { AppLink, ACK_MS, LIVE_MS, KEEP_MS } = require('../src/engine/applink.js');
const { createServer } = require('../src/server/http.js');
const { makeApi } = require('../src/server/api.js');
const { makeMonitor } = require('./kit.js');

const T0 = Date.parse('2026-11-28T00:00:00Z');
const flush = () => new Promise((r) => setImmediate(r));
const APP = 'a1b2c3d4e5f6';

/** 가짜 시계 · 타이머는 걸기만 (시험이 직접 check · done 을 부른다) */
function link() {
  let now = T0;
  const missed = [];
  const l = new AppLink({ now: () => now, onMiss: (p, g, ids) => void missed.push([p.tag, g, ids]), timer: () => null });
  return { l, missed, at: (ms) => (now = T0 + ms) };
}
const msg = (tag, t = T0) => ({ title: tag, body: 'b', tag, url: './#log', t });

test('앱 길: 붙어 있는 앱이 없으면 넣지 않는다 · 걸어 둔 요청에 바로 답한다 · ack 까지 줄에 남는다 (다시 물으면 다시)', async () => {
  const { l } = link();
  assert.equal(l.push([APP], msg('x'), 'warn'), 0, '한 번도 안 물은 기기');
  const first = await l.poll(APP, NaN, 240); // 처음: 지금 답 대기를 바로 준다
  assert.deepEqual(first, { seq: 0, notices: [], asking: [] });
  assert.equal(l.live(APP), true, '요청과 요청 사이');
  const p = l.poll(APP, first.seq, 240);
  assert.equal(l.live(APP), true);
  assert.equal(l.push([APP, 'ffffffffffff'], msg('warn:x'), 'warn'), 1, '붙어 있는 것만');
  const r = await p;
  assert.equal(r.notices.length, 1);
  assert.deepEqual({ ...r.notices[0], seq: 0 }, { seq: 0, g: 'warn', title: 'warn:x', body: 'b', tag: 'warn:x', url: './#log', t: T0 });
  assert.equal(r.seq, r.notices[0].seq);
  assert.ok(r.seq >= T0, '번호는 시각에서 (데몬을 다시 띄워도 작아지지 않게)');
  assert.equal((await l.poll(APP, first.seq, 240)).notices.length, 1, '답이 가다 사라졌으면 다음 요청에 다시');
  const p2 = l.poll(APP, r.seq, 240); // ack → 줄에서 빠지고 기다린다
  l.push([APP], msg('warn:y'), 'warn');
  assert.deepEqual((await p2).notices.map((n) => n.tag), ['warn:y']);
});

test('앱 길: 받았다는 답이 없으면 예비 길로 (줄에서도 뺀다) · 받았으면 안 간다 · 끊긴 요청은 바로 「안 붙어 있음」', async () => {
  const { l, missed, at } = link();
  await l.poll(APP, NaN, 240);
  const p = l.poll(APP, 0, 240);
  l.push([APP], msg('ask:a'), 'ask');
  const r = await p;
  at(ACK_MS - 1);
  l.check();
  assert.deepEqual(missed, [], '아직');
  at(ACK_MS);
  l.check();
  assert.deepEqual(missed, [['ask:a', 'ask', [APP]]]);
  at(ACK_MS + 1000);
  assert.deepEqual(l.devs.get(APP).q, [], '예비 길로 간 것은 앱에 다시 주지 않는다 (두 번 울리지 않게)');
  // 받았다는 답
  await l.poll(APP, r.seq, 240); // 요청 사이가 길었다 → 바로 답한다 (아래 「다시 붙은 요청」)
  const p2 = l.poll(APP, r.seq, 240);
  l.push([APP], msg('ask:b'), 'ask');
  const r2 = await p2;
  l.poll(APP, r2.seq, 240, () => {});
  at(ACK_MS * 3);
  l.check();
  assert.equal(missed.length, 1, 'ack 가 왔으면 예비 길로 안 간다');
  // 끊김
  let closed = null;
  at(ACK_MS * 3 + 1);
  await l.poll(APP, r2.seq, 240); // 걸어 둔 것이 있는데 또 왔다 → 바로 답한다 (아래 「다시 붙은 요청」)
  const p3 = l.poll(APP, r2.seq, 240, (fn) => (closed = fn));
  assert.equal(l.live(APP), true);
  closed();
  assert.equal(await p3, null);
  assert.equal(l.live(APP), false);
  assert.equal(l.push([APP], msg('warn:z'), 'warn'), 0);
});

test('앱 길: 답 대기가 바뀌면 걸어 둔 요청에 답한다 · 같은 기기의 새 요청은 옛 것을 끝낸다 · 뺀 기기 · 오래된 줄 · 붙어 있음의 끝', async () => {
  const { l, at } = link();
  await l.poll(APP, NaN, 240);
  const p = l.poll(APP, 0, 240);
  l.setAsking([]);
  let done = false;
  p.then(() => (done = true));
  await flush();
  assert.equal(done, false, '그대로면 기다린다');
  l.setAsking(['ask:a']);
  assert.deepEqual(await p, { seq: 0, notices: [], asking: ['ask:a'] });
  const old = l.poll(APP, 0, 240);
  const neu = l.poll(APP, 0, 240);
  assert.deepEqual((await old).asking, ['ask:a']);
  l.forget(APP);
  assert.deepEqual((await neu).notices, []);
  assert.equal(l.live(APP), false);
  // 시험 알림처럼 예비 길 없이 넣은 것은 2분 뒤 버린다
  await l.poll(APP, NaN, 240);
  l.push([APP], msg('test', T0), 'test', { backup: false });
  assert.equal(l.devs.get(APP).q.length, 1);
  at(KEEP_MS);
  l.check();
  assert.deepEqual(l.devs.get(APP).q, []);
  at(KEEP_MS + LIVE_MS);
  assert.equal(l.live(APP), false, '마지막 요청이 끝나고 10초');
});

test('앱 길: 다시 붙은 요청에는 바로 답한다 (앱이 「닿았다」를 바로 알게) · 이어지는 요청은 기다린다', async () => {
  const { l, at } = link();
  const held = async (p) => {
    let done = false;
    p.then(() => (done = true));
    await flush();
    return !done;
  };
  await l.poll(APP, NaN, 240);
  // 답 없이 끊겼다 (폰의 네트워크가 바뀜 · 데몬이 끊긴 것을 안 경우) → 다음 요청에 바로
  let closed = null;
  l.poll(APP, 0, 240, (fn) => (closed = fn));
  closed();
  at(2000);
  assert.deepEqual(await l.poll(APP, 0, 240), { seq: 0, notices: [], asking: [] });
  const next = l.poll(APP, 0, 240);
  assert.equal(await held(next), true, '바로 이어진 요청은 기다린다 (돌지 않는다)');
  // 폰 쪽에서 먼저 죽었다 (데몬은 아직 걸어 둔 줄 안다) → 새 요청이 오면 옛 것도 새 것도 바로
  at(3000);
  const neu = l.poll(APP, 0, 240);
  assert.deepEqual((await next).notices, []);
  assert.deepEqual(await neu, { seq: 0, notices: [], asking: [] });
  // 답은 갔는데 다음 요청이 늦었다 (답이 가다 사라짐 · 폰이 잠듦) → 붙어 있지 않던 기기 → 바로
  at(3000 + LIVE_MS - 1);
  const soon = l.poll(APP, 0, 240);
  assert.equal(await held(soon), true, '10초 안에 이어진 요청은 기다린다');
  l.flush(APP);
  await soon;
  at(3000 + LIVE_MS * 2);
  assert.deepEqual(await l.poll(APP, 0, 240), { seq: 0, notices: [], asking: [] });
});

test('앱 소스: 닿으면 경고를 늘 지운다 · 화면을 켜면 바로 다시 붙는다 · 폰이 인터넷에 없으면 PC 탓으로 세지 않는다 (FINDINGS 10.50)', () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'java', 'io', 'github', 'gazuua', 'csm', f), 'utf8');
  const has = (s, re, why) => assert.ok(re.test(s), why);
  const link = src('LinkService.java');
  has(link, /if \("ok"\.equals\(s\)\) Notices\.down\(this, false\);/, '닿으면 누가 띄운 경고든 지운다');
  has(link, /^(?![\s\S]*"ok"\.equals\(s\) && downShown)/, '이 서비스가 띄운 것만 지우던 조건이 없다');
  has(link, /Intent\.ACTION_SCREEN_ON/, '화면을 켜면 다시 붙는다');
  has(link, /if \(poked\) \{\s*poked = false;\s*backoff = 0;/, '밖에서 깨웠으면 짧은 간격부터');
  has(link, /setState\(!ts \? "ts" : Net\.online\(this\) \? "pc" : "wait"\)/, '폰이 인터넷에 없으면 연결 중');
  has(src('Net.java'), /NET_CAPABILITY_NOT_VPN\)[^\n]*NET_CAPABILITY_VALIDATED\)/, 'VPN 이 아닌 네트워크의 확인된 인터넷');
  has(src('Notices.java'), /"PC에 못 닿음"\)\.setContentText\("Session Manager"\)\.setAutoCancel\(true\)\.setOnlyAlertOnce\(true\)/, '떠 있는 경고는 다시 울리지 않는다');
});

/** 못 닿을 때 화면(android assets/offline.html)의 스크립트를 가짜 앱 · 시계로 돌린다 — store = sessionStorage (화면이 다시 떠도 남는다) */
function offline(store, net, now = 0) {
  const html = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets', 'offline.html'), 'utf8');
  const code = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  const o = { now, net, retries: 0, attr: {}, tick: null, mq: { matches: false, on: null } };
  const els = { why: { textContent: '' }, again: { addEventListener: (k, fn) => (o.click = fn) } };
  const storage = (m) => ({ getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) });
  const window = {
    csmApp: { net: () => o.net, retry: () => o.retries++ },
    matchMedia: () => ({
      get matches() {
        return o.mq.matches;
      },
      addEventListener: (k, fn) => (o.mq.on = fn),
    }),
  };
  vm.runInNewContext(code, {
    window,
    document: { documentElement: { setAttribute: (k, v) => (o.attr[k] = v) }, getElementById: (id) => els[id] },
    localStorage: storage(new Map()),
    sessionStorage: storage(store),
    Date: { now: () => o.now },
    setInterval: (fn) => (o.tick = fn),
  });
  o.why = () => els.why.textContent;
  /** ms 동안 2초 틱을 돌린다 */
  o.run = (ms) => {
    for (const end = o.now + ms; o.now + 2000 <= end; ) {
      o.now += 2000;
      o.tick();
    }
  };
  return o;
}

test('못 닿을 때 화면: 상태가 그대로여도 스스로 다시 연다 — 상시 연결이 닿아 있으면 4 · 8 … 60초 · 알림을 꺼 둔 기기(늘 pc)는 30초 · Tailscale 꺼짐은 기다림 (리뷰 2026-12-02)', () => {
  // 상시 연결은 내내 닿아 있는데 이 화면이 떴다 (첫 읽기만 실패 · 데몬을 다시 띄우는 1초 사이의 502)
  const store = new Map();
  let o = offline(store, 'ok');
  assert.equal(o.why(), 'PC에 못 닿음');
  o.run(2000);
  assert.equal(o.retries, 0);
  o.run(2000);
  assert.equal(o.retries, 1, '4초 뒤 다시 연다');
  // 또 못 열어 이 화면이 다시 떴다 → 간격이 늘어난다 (8 · 16 · 32 · 60초)
  for (const gap of [8000, 16000, 32000, 60000]) {
    o = offline(store, 'ok');
    o.run(gap - 2000);
    assert.equal(o.retries, 0, `${gap} 전`);
    o.run(2000);
    assert.equal(o.retries, 1, `${gap} 뒤`);
  }
  o = offline(store, 'ok');
  o.run(60000);
  assert.equal(o.retries, 1, '60초를 넘지 않는다');
  // 「다시」를 누르면 처음부터
  o.click();
  o = offline(store, 'ok');
  o.run(4000);
  assert.equal(o.retries, 1);
  // 2분 넘게 스스로 열지 않았으면 처음부터 (그 사이 다시 붙은 적이 있다)
  o = offline(store, 'ok', o.now + 121000);
  o.run(4000);
  assert.equal(o.retries, 1);
  // 알림을 꺼 둔 기기: 상시 연결이 없어 늘 pc → 30초마다 (못 열면 이 화면이 다시 뜬다)
  o = offline(new Map(), 'pc');
  o.run(28000);
  assert.equal(o.retries, 0);
  o.run(2000);
  assert.equal(o.retries, 1, '30초마다');
  o = offline(new Map(), 'pc', o.now);
  o.run(30000);
  assert.equal(o.retries, 1);
  // Tailscale 꺼짐: 기다린다 · 켜면 바로
  o = offline(new Map(), 'ts');
  assert.equal(o.why(), 'Tailscale 꺼짐');
  o.run(120000);
  assert.equal(o.retries, 0);
  o.net = 'pc';
  o.run(2000);
  assert.equal(o.retries, 1, 'Tailscale 을 켜면 바로');
  // 상시 연결이 다시 닿으면 바로
  o = offline(new Map(), 'pc');
  o.net = 'ok';
  o.run(2000);
  assert.equal(o.retries, 1);
});

test('못 닿을 때 화면: 다시 열기를 시작하면 결과(이 화면이 바뀜)가 날 때까지 다시 부르지 않는다 — 60초가 지나도 그대로면 그때 · 횟수는 이 화면 안에서도 는다 (리뷰 2026-12-02 2차)', () => {
  const n = (store) => JSON.parse(store.get('csm.offline')).n;
  // 상시 연결은 닿아 있는데 tailnet 첫 연결이 느려 읽기가 4초를 넘는다 (전에는 4초마다 다시 불러 읽던 것을 끊었다)
  const store = new Map();
  let o = offline(store, 'ok');
  o.run(4000);
  assert.equal(o.retries, 1, '4초 뒤 다시 연다');
  o.run(58000);
  assert.equal(o.retries, 1, '읽는 동안 다시 부르지 않는다');
  o.run(2000);
  assert.equal(o.retries, 2, '60초가 지나도 결과가 없으면 그때 다시');
  assert.equal(n(store), 2, '이 화면 안에서 다시 연 것도 센다 (다음 화면의 간격)');
  // 「다시」: 바로 · 처음부터 · 그 읽기도 끊지 않는다 (전에는 누르고 2초 뒤에 끊었다)
  const s2 = new Map();
  o = offline(s2, 'ok');
  o.run(2000);
  o.click();
  assert.equal(o.retries, 1);
  assert.equal(n(s2), 0);
  o.run(58000);
  assert.equal(o.retries, 1, '누른 뒤 읽는 동안 다시 부르지 않는다');
  o.run(2000);
  assert.equal(o.retries, 2);
  // 알림을 꺼 둔 기기(늘 pc): 30초에 다시 열고 그 읽기는 60초까지 기다린다
  o = offline(new Map(), 'pc');
  o.run(30000);
  assert.equal(o.retries, 1);
  o.run(58000);
  assert.equal(o.retries, 1, '30초마다 끊지 않는다');
  o.run(2000);
  assert.equal(o.retries, 2);
  // 읽는 중이어도 상태가 돌아오면(상시 연결이 다시 닿음) 바로 한 번 · 그 읽기도 끊지 않는다
  o = offline(new Map(), 'pc');
  o.run(30000);
  o.net = 'ok';
  o.run(2000);
  assert.equal(o.retries, 2);
  o.run(30000);
  assert.equal(o.retries, 2);
});

test('못 닿을 때 화면: 다크 모드가 바뀌면 따라간다 (앱이 액티비티를 다시 만들지 않는다)', () => {
  const o = offline(new Map(), 'pc');
  assert.equal(o.attr['data-theme'], 'light');
  o.mq.matches = true;
  o.mq.on();
  assert.equal(o.attr['data-theme'], 'dark');
});

test('앱 소스: 앱 안 업데이트가 설치기에 넘긴 뒤 2분 안에 결과가 없으면 실패로 푼다 (확인 창이 조용히 막혀도 다시 받을 수 있게 · 리뷰 2026-12-02)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'java', 'io', 'github', 'gazuua', 'csm', 'Updater.java'), 'utf8');
  assert.match(src, /RESULT_WAIT_MS = 2 \* 60_000;/);
  assert.match(src, /s\.commit\(cb\.getIntentSender\(\)\);\s*\}\s*final int sid = id;\s*new Handler\(Looper\.getMainLooper\(\)\)\.postDelayed\(\(\) -> report\(sid, "fail", "확인 창"\), RESULT_WAIT_MS\);/);
  assert.match(src, /if \(sid != waiting\) return;\s*if \("fail"\.equals\(state\)\) \{\s*busy = false;\s*waiting = -1;/, '실패는 기다리던 것도 푼다');
});

test('앱 소스: 앱 안 업데이트의 결과는 지금 설치 세션의 것만 — 2분 감시가 푼 뒤 다시 받는 중에 옛 세션의 늦은 결과가 와도 둘째를 풀지 않는다 (리뷰 2026-12-02 2차)', () => {
  const dir = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'java', 'io', 'github', 'gazuua', 'csm');
  const src = fs.readFileSync(path.join(dir, 'Updater.java'), 'utf8');
  const rcv = fs.readFileSync(path.join(dir, 'UpdateReceiver.java'), 'utf8');
  // 세션 id 로 짝을 맞춘다: 지금 세션이 아니면 버린다 (화면에도 안 띄운다) · 맞으면 실패일 때 푼다
  assert.match(src, /static void report\(int sid, String state, String why\) \{\s*synchronized \(Updater\.class\) \{\s*if \(sid != waiting\) return;\s*if \("fail"\.equals\(state\)\) \{\s*busy = false;\s*waiting = -1;\s*\}\s*\}\s*Listener l = listener;/);
  // 새로 받기는 세션 전(-1)부터 · 세션을 만들자마자 그 세션을 기다린다 (넘기기 전 — 결과가 바로 와도 짝이 맞게)
  assert.match(src, /synchronized \(Updater\.class\) \{\s*if \(busy\) return;\s*busy = true;\s*waiting = -1;\s*\}/);
  assert.match(src, /id = pi\.createSession\(p\);\s*waiting = id;/);
  // 결과에 세션 id 를 싣는다 (설치기도 채우지만 우리 것이 남는다)
  assert.match(src, /new Intent\(app, UpdateReceiver\.class\)\.setPackage\(app\.getPackageName\(\)\)\.putExtra\(PackageInstaller\.EXTRA_SESSION_ID, id\);/);
  // report 를 부르는 곳은 모두 그 세션을 넘긴다 (받기 실패 = id · 세션 전이면 -1 · 2분 감시 = sid)
  const firstArgs = (s, re) => [...s.matchAll(re)].map((m) => m[1]);
  assert.deepEqual(firstArgs(src, /[^.\w]report\((\w+), "/g), ['sid', 'id']);
  assert.match(rcv, /int sid = i\.getIntExtra\(PackageInstaller\.EXTRA_SESSION_ID, -1\);[^\n]*\n\s*if \(sid < 0\) return;/);
  assert.deepEqual(firstArgs(rcv, /Updater\.report\((\w+),/g), ['sid', 'sid', 'sid']);
  // 「설치 중」은 넘기기 전에 알린다 (결과가 먼저 와서 실패 뒤에 「설치 중」이 남지 않게)
  assert.match(src, /if \(l != null\) l\.on\("install", 100, null\);\s*s\.commit\(cb\.getIntentSender\(\)\);/);
});

function world(t, config = {}) {
  const sent = [];
  const pushSend = async (dev, payload) => {
    sent.push([dev.name, payload.tag]);
    return { status: 201 };
  };
  const w = makeMonitor(t, { now: T0, pushSend, config: { push: { askDelaySec: 30, subject: 'mailto:push@localhost' }, ...config } });
  return { ...w, sent, n: w.mon.notify };
}
function sub(n) {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  return { endpoint: `https://fcm.googleapis.com/fcm/send/dev${n}`, keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
}
const warn = (w, slot) => w.events.append({ kind: 'restart', level: 'warn', action: '바로 끝남', slot, text: '코드 1' });

test('알림: 앱이 붙어 있으면 앱으로 · 그 폰의 브라우저 구독은 예비 · 다른 기기는 늘 · 앱이 끊겼으면 모두 웹 푸시로', async (t) => {
  const w = world(t);
  w.n.subscribe({ ...sub(1), name: 'Android · Chrome' });
  w.n.subscribe({ ...sub(2), name: 'Windows · Edge' });
  assert.deepEqual(w.n.appRegister({ id: 'nope' }), { ok: false, status: 400, error: 'id' });
  assert.deepEqual(w.n.appRegister({ id: APP, name: 'Android · 앱' }), { ok: true, id: APP });
  assert.deepEqual(w.n.appRegister({ id: APP, name: 'Android · 앱' }), { ok: true, id: APP }, '다시 넣어도 하나');
  assert.deepEqual(
    w.n.view().devices.map((d) => [d.name, d.kind || null, d.live, d.backup]),
    [
      ['Android · Chrome', null, undefined, true],
      ['Windows · Edge', null, undefined, undefined],
      ['Android · 앱', 'app', false, undefined],
    ],
  );
  assert.deepEqual(w.events.read({ limit: 1 }).map((e) => [e.action, e.text]), [['알림 켬', 'Android · 앱']]);
  // 앱이 안 붙어 있음 → 모두 웹 푸시
  warn(w, 'a');
  await flush();
  assert.deepEqual(w.sent, [['Android · Chrome', 'warn:바로 끝남:a'], ['Windows · Edge', 'warn:바로 끝남:a']]);
  // 붙어 있음 → 앱 + PC 만
  w.sent.length = 0;
  const first = await w.n.appPoll({ id: APP, ack: NaN, wait: 240 });
  const p = w.n.appPoll({ id: APP, ack: first.seq, wait: 240 });
  assert.equal(w.n.view().devices[2].live, true);
  warn(w, 'b');
  const r = await p;
  await flush();
  assert.deepEqual(r.notices.map((n) => [n.g, n.title, n.tag, n.url]), [['warn', '바로 끝남 · b', 'warn:바로 끝남:b', './#log']]);
  assert.deepEqual(w.sent, [['Windows · Edge', 'warn:바로 끝남:b']]);
  // 받았다는 답이 없음 → 15초 뒤 점검에서 예비 길 · 경고 로그 한 번
  w.setNow(T0 + ACK_MS + 1);
  w.n.tick({ slots: [] }, T0 + ACK_MS + 1);
  await flush();
  assert.deepEqual(w.sent.slice(1), [['Android · Chrome', 'warn:바로 끝남:b']]);
  assert.deepEqual(w.events.read({ limit: 1 }).map((e) => [e.action, e.level, e.text]), [['알림 실패', 'warn', 'Android · 앱 · 답 없음']]);
});

test('알림: 시험은 앱이 붙어 있을 때만 · 모르는 기기의 요청은 404 · 기다리는 사이에 빼면 404 · 답 대기 목록 · 파일에 남는다', async (t) => {
  const w = world(t);
  assert.deepEqual(await w.n.appPoll({ id: APP, ack: NaN, wait: 1 }), { ok: false, status: 404, error: 'device' });
  w.n.appRegister({ id: APP });
  assert.deepEqual(await w.n.test(APP), { ok: false, status: 409, error: 'offline' });
  await w.n.appPoll({ id: APP, ack: NaN, wait: 240 });
  const p = w.n.appPoll({ id: APP, ack: 0, wait: 240 });
  assert.deepEqual(await w.n.test(APP), { ok: true, app: true });
  const r = await p;
  assert.deepEqual(r.notices.map((n) => [n.g, n.title, n.url]), [['test', '시험 알림', './#settings/push']] /* 누르면 설정 › 알림 (시험을 누른 그 화면) */);
  // 답 대기 목록: 점검마다 · 바뀌면 걸어 둔 요청에 답한다
  const p2 = w.n.appPoll({ id: APP, ack: r.seq, wait: 240 });
  w.n.tick({ slots: [{ id: 'a', title: 'a', ask: { reason: '선택 창' } }, { id: 'b', title: 'b' }] }, T0);
  assert.deepEqual((await p2).asking, ['ask:a']);
  // 기다리는 사이에 뺌
  const p3 = w.n.appPoll({ id: APP, ack: r.seq, wait: 240 });
  assert.deepEqual(w.n.unsubscribe(APP), { ok: true, changed: true });
  assert.deepEqual(await p3, { ok: false, status: 404, error: 'device' });
  // 다시 읽어도 앱 기기는 남는다 (열쇠와 상관없이)
  w.n.appRegister({ id: APP });
  w.n.data = null;
  assert.deepEqual(w.n.load().devices.map((d) => [d.id, d.kind, d.name]), [[APP, 'app', 'Android · 앱']]);
});

test('API: 앱 기기 넣기 (POST /api/push app) · 걸어 두는 요청 (GET /api/app/poll) · 끊은 요청에는 답하지 않는다', async (t) => {
  const port = 18795;
  const w = world(t, { port, allowedHosts: [`127.0.0.1:${port}`], allowLocalUi: true });
  w.mon.snap = { slots: [] };
  const server = createServer({ cfg: w.cfg, api: makeApi({ cfg: w.cfg, monitor: w.mon, events: w.events, getSlots: () => [], token: 'x' }) });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  t.after(() => new Promise((r) => (server.closeAllConnections(), server.close(r))));
  const call = (method, p, body) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json', 'x-csm-request': '1' } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
      });
      req.on('error', reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  assert.equal((await call('GET', `/api/app/poll?id=${APP}`)).status, 404);
  assert.deepEqual(await call('POST', '/api/push', { action: 'app', id: 'zz' }), { status: 400, body: { error: 'id', ok: false, status: 400 } });
  assert.deepEqual(await call('POST', '/api/push', { action: 'app', id: APP, name: 'Android · 앱' }), { status: 200, body: { ok: true, id: APP } });
  assert.deepEqual(await call('GET', `/api/app/poll?id=${APP}&wait=240`), { status: 200, body: { seq: 0, notices: [], asking: [] } });
  const held = call('GET', `/api/app/poll?id=${APP}&ack=0&wait=240`);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await call('POST', '/api/push', { action: 'test', id: APP })).status, 200);
  const r = await held;
  assert.deepEqual(r.body.notices.map((n) => n.title), ['시험 알림']);
  // 끊은 요청: 서버가 「안 붙어 있음」으로 본다
  const gone = http.get({ host: '127.0.0.1', port, path: `/api/app/poll?id=${APP}&ack=${r.body.seq}&wait=240`, headers: { host: `127.0.0.1:${port}` } });
  gone.on('error', () => {});
  await new Promise((r2) => setTimeout(r2, 50));
  assert.equal(w.n.app.live(APP), true);
  gone.destroy();
  await new Promise((r2) => setTimeout(r2, 50));
  assert.equal(w.n.app.live(APP), false);
});

test('앱 길: 기다리는 시간은 1 ~ 600초 (앱 v1.2.8 은 600 · 옛 앱은 240 · 없으면 240)', async () => {
  const asked = [];
  const l = new AppLink({ now: () => T0, onMiss: () => {}, timer: (fn, ms) => (asked.push(ms), null) });
  await l.poll(APP, NaN, 240); // 처음은 바로 답한다
  for (const w of [600, 900, 240, 0, NaN]) {
    l.poll(APP, 0, w); // 시계는 그대로 — 요청 사이가 짧아 다시 붙은 것이 아니다 → 기다린다
    l.flush(APP);
    await flush();
  }
  assert.deepEqual(asked, [600000, 600000, 240000, 1000, 240000]);
});

test('알림: 앱이 끊겼고 예비 길도 없으면 버리지 않고 두었다가 다시 붙으면 준다 · 그새 답한 답 대기는 뺀다 (리뷰 2026-12-22)', async (t) => {
  const w = makeMonitor(t, { now: T0, pushSend: async () => ({ status: 201 }) });
  const n = w.mon.notify;
  n.appRegister({ id: APP, name: 'Android · 앱' });
  assert.deepEqual(n.external({ id: 'card:1', title: '카드' }), { ok: true, sent: true, held: true });
  n.notify({ title: '답 대기 · a', body: '', tag: 'ask:a', url: './' }, 'ask'); // 지금 답 대기 목록에 없다 = 그새 답했다
  w.setNow(T0 + 3600_000);
  n.app.check();
  const r = await n.appPoll({ id: APP, ack: 0, wait: 1, onClose() {} });
  assert.deepEqual(r.notices.map((x) => x.tag), ['ext:card:1']);
  const again = n.appPoll({ id: APP, ack: r.seq, wait: 1, onClose() {} });
  n.app.flush(APP);
  assert.deepEqual((await again).notices, [], '받았다고 하면 지운다');
});

test('앱 소스: 못 닿는 동안 폰을 깨워 두지 않는다 (긴 기다림 전에 잠금을 놓는다 · Tailscale 이 꺼졌으면 짧은 것도 · 한 시간 넘으면 더 뜸하게) · 화면을 그리는 프로세스가 죽어도 앱은 산다 (리뷰 2026-12-22)', () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'java', 'io', 'github', 'gazuua', 'csm', f), 'utf8');
  const link = src('LinkService.java');
  assert.match(link, /if \(ts && backoff <= AWAKE_BACKOFF_MS\) wake\.acquire\(backoff \+ 3_000\);\s*else \{\s*if \(ts\) alarm\(ACT_RETRY, backoff\);\s*if \(wake\.isHeld\(\)\) wake\.release\(\);/);
  assert.match(link, /now - failAt > FAR_AFTER_MS \? FAR_BACKOFF_MS : MAX_BACKOFF_MS/);
  assert.match(link, /if \(ok\) \{[\s\S]{0,120}failAt = 0;/, '닿으면 처음부터');
  const main = src('MainActivity.java');
  assert.match(main, /public boolean onRenderProcessGone\([\s\S]{0,300}makeWeb\(\);[\s\S]{0,200}return true;/);
});
