'use strict';
/* 로컬 모드 (access: local · SPEC 15.1 · 사용자 승인 2026-11-28): Tailscale · 폰을 쓰면 안 되는 PC (회사)
 * 이 PC 브라우저(127.0.0.1)만 · Tailscale 헤더가 오면 거절 · tailnet 주소는 설정에서부터 거절 · 폰 알림(바깥으로 보내기) 없음 → 알림은 PC 트레이 ·
 * Claude Code 최신 확인도 끌 수 있다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { identify } = require('../src/server/security.js');
const { createServer } = require('../src/server/http.js');
const { makeApi } = require('../src/server/api.js');
const { plan } = require('../bin/push-send.js');
const { makeMonitor } = require('./kit.js');

const LOCAL = { access: 'local', allowedHosts: ['127.0.0.1:8765'] };
const req = (headers = {}, remote = '127.0.0.1') => ({ headers, socket: { remoteAddress: remote } });

test('설정: access 는 tailscale · local · 로컬 모드의 allowedHosts 는 127.0.0.1 · localhost 만 (tailnet 주소 거절) · updateCheck', () => {
  assert.equal(buildConfig({}).access, 'tailscale', '기본은 지금처럼');
  assert.equal(buildConfig({}).updateCheck, true);
  assert.equal(buildConfig(LOCAL).access, 'local');
  assert.doesNotThrow(() => buildConfig({ access: 'local', allowedHosts: ['127.0.0.1:8765', 'localhost:8765'] }));
  assert.throws(() => buildConfig({ access: 'local', allowedHosts: ['127.0.0.1:8765', 'my-pc.example.ts.net'] }), /allowedHosts 는 127\.0\.0\.1/);
  assert.throws(() => buildConfig({ access: 'vpn' }), /access: tailscale · local/);
  assert.throws(() => buildConfig({ updateCheck: 'no' }), /updateCheck/);
  const example = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.example.json'), 'utf8'));
  assert.doesNotThrow(() => buildConfig({ ...example, ...LOCAL, dryRun: true }), '예시 설정 + 로컬 모드');
});

test('접근: 로컬 모드는 127.0.0.1 의 신원 헤더 없는 요청만 — Tailscale 헤더가 오거나 밖에서 온 것은 거절 · 실제 모드에서도 (개발용 allowLocalUi 와 다름)', () => {
  const cfg = buildConfig({ ...LOCAL, dryRun: false });
  assert.deepEqual(identify(req(), cfg), { ok: true, via: 'local', login: null });
  assert.equal(identify(req({ 'tailscale-user-login': 'me@github' }), cfg).ok, false, 'tailnet 을 거쳐 온 것');
  assert.equal(identify(req({ 'tailscale-user-name': 'x' }), cfg).ok, false);
  assert.equal(identify(req({}, '100.101.102.103'), cfg).ok, false, '밖');
  // tailscale 모드는 그대로: 헤더 없는 로컬 요청은 거절
  assert.equal(identify(req(), buildConfig({ allowedHosts: ['127.0.0.1:8765'], dryRun: false })).ok, false);
});

test('알림: 로컬 모드는 받는 곳 = PC 트레이 — 열쇠를 만들지 않고 바깥으로 보내지 않는다 · 쌓아 두면 트레이가 번호로 가져간다 · Remote Control 링크는 안 넣음', async (t) => {
  const { mon, events, cfg, setNow } = makeMonitor(t, { config: LOCAL, now: Date.parse('2026-11-28T03:00:00Z') });
  const n = mon.notify;
  assert.equal(n.channel, 'tray');
  assert.deepEqual(Object.keys(n.view()).sort(), ['askDelaySec', 'channel', 'groups', 'quiet']);
  assert.equal(fs.existsSync(path.join(cfg.dataDir, 'push.json')), false, '열쇠 · 구독 파일을 만들지 않는다');
  assert.equal(n.subscribe({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: {} }).status, 503, '폰 · 브라우저 구독 없음');
  assert.deepEqual(n.notices(), { seq: 0, notices: [], asking: [] }, '처음은 번호만');
  events.append({ kind: 'restart', level: 'warn', action: '바로 끝남', slot: 'a', text: '코드 1' });
  events.append({ kind: 'system', action: '답 대기', slot: 'b', text: '선택 창' });
  n.tick({ slots: [{ id: 'b', title: 'b', ask: { reason: '선택 창' }, rc: 'https://claude.ai/code/session_abc' }] }, mon.now() + 31_000);
  const r = n.notices(0);
  assert.equal(r.seq, 2);
  assert.deepEqual(
    r.notices.map((x) => [x.seq, x.g, x.title, x.body, x.url]),
    [
      [1, 'warn', '바로 끝남 · a', '코드 1', './#log'],
      [2, 'ask', '답 대기 · b', '선택 창', './#sessions'],
    ],
  );
  assert.deepEqual(r.asking, ['ask:b'], '지금 답 대기 — 트레이는 그새 답한 답 대기 창을 닫는다');
  n.tick({ slots: [{ id: 'b', title: 'b', ask: null }] }, mon.now() + 32_000);
  assert.deepEqual(n.notices(2).asking, []);
  assert.deepEqual(n.notices(2).notices, [], '가져간 뒤로는 새것만');
  assert.deepEqual(await n.test(), { ok: true, tray: true });
  assert.deepEqual([n.notices(2).notices[0].title, n.notices(2).notices[0].g], ['시험 알림', 'test']);
  // 묶음 · 조용한 시간은 같은 규칙
  n.setGroup('warn', false);
  setNow(mon.now() + 3_600_000);
  events.append({ kind: 'restart', level: 'warn', action: '재시작 보류', slot: 'a', text: '탭 없음' });
  assert.equal(n.notices(3).notices.length, 0);
  for (let i = 0; i < 60; i++) n.toTray({ title: `t${i}`, t: 0 });
  assert.equal(n.notices(0).notices.length, 50, '마지막 50개');
  await mon.tick();
  assert.equal(mon.snap.push.channel, 'tray');
});

test('/internal/notices (트레이 · 토큰) · 로컬 모드의 시험 알림은 기기 번호 없이', async (t) => {
  const PORT = 18797;
  const cfg = buildConfig({ port: PORT, access: 'local', allowedHosts: [`127.0.0.1:${PORT}`], dryRun: true });
  const notify = { on: true, channel: 'tray', notices: (since) => ({ seq: 5, notices: since === 3 ? [{ seq: 4 }, { seq: 5 }] : [] }), test: async () => ({ ok: true, tray: true }) };
  const server = createServer({ cfg, api: makeApi({ cfg, monitor: { notify, snap: null }, events: { read: () => [] }, getSlots: () => [], token: 'x'.repeat(64) }) });
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const call = (p, body, headers) =>
    new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method: 'POST', headers: { host: `127.0.0.1:${PORT}`, 'content-type': 'application/json', ...headers } }, (res) => {
        let s = '';
        res.on('data', (d) => (s += d));
        res.on('end', () => resolve({ status: res.statusCode, body: s ? JSON.parse(s) : null }));
      });
      r.on('error', reject);
      r.end(JSON.stringify(body));
    });
  assert.equal((await call('/internal/notices', { since: 3 }, {})).status, 403, '토큰 없음');
  assert.deepEqual((await call('/internal/notices', { since: 3 }, { 'x-csm-token': 'x'.repeat(64) })).body, { seq: 5, notices: [{ seq: 4 }, { seq: 5 }] });
  assert.deepEqual((await call('/internal/notices', {}, { 'x-csm-token': 'x'.repeat(64) })).body, { seq: 5, notices: [] });
  // 로컬 모드 화면: 신원 헤더 없이 · CSRF 는 그대로
  const origin = `http://127.0.0.1:${PORT}`;
  assert.equal((await call('/api/push', { action: 'test' }, { 'x-csm-request': '1', origin })).status, 200);
  assert.equal((await call('/api/push', { action: 'test' }, { 'x-csm-request': '1', origin: 'http://evil.example' })).status, 403, 'CSRF');
  assert.equal((await call('/api/push', { action: 'test' }, { 'x-csm-request': '1', origin, 'tailscale-user-login': 'me@github' })).status, 403, 'tailnet 을 거쳐 온 것');
});

test('Claude Code 최신 확인을 끄면(updateCheck: false) 바깥 주소를 묻지 않고 설치 버전만', async (t) => {
  const calls = [];
  const updater = {
    updateChannel: () => 'latest',
    fetchLatest: async () => (calls.push('latest'), '9.9.9'),
    installedVersion: async () => (calls.push('installed'), '2.1.332'),
    runUpdate: async () => ({ ok: true }),
  };
  const { mon } = makeMonitor(t, { config: { ...LOCAL, updateCheck: false }, updater });
  const u = await mon.updates.check();
  assert.deepEqual(calls, ['installed']);
  assert.equal(u.latest, null);
  assert.equal(u.installed, '2.1.332');
  assert.equal(u.error, null);
});

test('데몬 멈춤 (bin/push-send.js): 로컬 모드는 보내지 않고 같은 규칙으로 판단만 — 기기 · 열쇠 없이도 · 경고 묶음 · 조용한 시간', () => {
  const cfg = buildConfig(LOCAL);
  const at = Date.parse('2026-11-28T03:07:00Z');
  const p = plan(cfg, null, 'down', at, { local: true });
  assert.deepEqual([p.payload.title, p.payload.body, p.opts, p.devices.length], ['데몬 멈춤', '12:07 · 세션은 그대로', null, 0]);
  assert.equal(plan(cfg, { groups: { warn: false } }, 'down', at, { local: true }).skip, '경고 묶음 꺼짐');
  assert.equal(plan(cfg, { quiet: { enabled: true, from: 12, to: 13 } }, 'down', at, { local: true }).skip, '조용한 시간');
});

test('트레이 · 반영 스크립트도 로컬 모드를 안다 (Tailscale 을 보지 않음 · 알림 가져오기 · 127.0.0.1 로 상태 읽기)', () => {
  const bin = path.join(__dirname, '..', 'bin');
  const tray = ['tray.ps1', ...fs.readdirSync(path.join(bin, 'tray')).filter((f) => /\.(ps1|cs)$/.test(f)).map((f) => `tray/${f}`)].map((f) => fs.readFileSync(path.join(bin, f), 'utf8')).join('\n'); // bin/tray.ps1 + 나눠 둔 것 (bin/tray/*.ps1 · *.cs)
  assert.match(tray, /\$local = \$cfg\.access -eq 'local'/);
  assert.match(tray, /if \(\$local -or -not \$tsExe\) \{ return \$null \}/, 'tailscale CLI 를 부르지 않는다');
  assert.match(tray, /\/internal\/notices/);
  assert.doesNotMatch(tray, /ShowBalloonTip/, 'Windows 알림(풍선) 대신 알림 창 (사용자 요청 2026-11-28 · 잘 안 보인다)');
  assert.match(tray, /\[CSMTray\.Stack\]::Add\(/);
  assert.match(tray, /cp\.ExStyle \|= 0x80000 \| 0x08000000/, '픽셀마다 투명도(그림자 · 둥근 모서리) · 포커스를 뺏지 않는다 (WS_EX_LAYERED · NOACTIVATE)');
  assert.match(tray, /UpdateLayeredWindow/);
  assert.match(tray, /tray-font\.js/, '알림 창 글꼴 = 화면 글꼴 Pretendard (WOFF2 를 풀어서)');
  assert.match(tray, /"Pretendard Variable SemiBold"/);
  assert.match(tray, /ShowWithoutActivation \{ get \{ return true; \} \}/);
  assert.match(tray, /m\.Msg == 0x21/, '눌러도 활성화하지 않는다 (WM_MOUSEACTIVATE)');
  assert.match(tray, /\[CSMTray\.Stack\]::Keep\('ask:'/, '그새 답한 답 대기 창은 닫는다');
  assert.match(tray, /SHQueryUserNotificationState/, '전체 화면 · 발표 중에는 기다린다');
  const rd = fs.readFileSync(path.join(__dirname, '..', 'bin', 'restart-daemon.ps1'), 'utf8');
  assert.match(rd, /if \(\$cfg\.access -eq 'local'\) \{\s*\$statusUrl = "http:\/\/127\.0\.0\.1/);
});

test('반영 스크립트(bin/restart-daemon.ps1)가 읽는 상태 필드는 실제 상태에 있다 · 평소 상태(꺼 둠 · 프롬프트의 셸 탭)로는 막지 않는다 (리뷰 2026-12-02)', async (t) => {
  const rd = fs.readFileSync(path.join(__dirname, '..', 'bin', 'restart-daemon.ps1'), 'utf8');
  // PowerShell 은 없는 필드를 $null(거짓)로 본다 — 이름이 바뀌면 「진행 중인 일 없음」으로 지나가 버린다
  // 업데이트 확인은 데몬에서는 늘 있다 (가짜 · 바깥에 묻지 않음)
  const updater = { updateChannel: () => 'latest', fetchLatest: async () => null, installedVersion: async () => null, runUpdate: async () => ({ ok: false }) };
  const { mon } = makeMonitor(t, { updater });
  const snap = await mon.tick();
  const top = new Set();
  for (const [, a, b] of rd.matchAll(/\$(?:s|after)\.([a-z]+)(?:\.([a-z]+))?/g)) {
    assert.ok(a in snap, `상태.${a}`);
    if (b) {
      assert.ok(snap[a] && typeof snap[a] === 'object' && b in snap[a], `상태.${a}.${b}`);
      top.add(`${a}.${b}`);
    }
  }
  for (const k of ['cutover.pending', 'cutover.running', 'recreate.pending', 'recreate.running', 'updates.updating', 'daemon.pid', 'daemon.config', 'mode.mode']) assert.ok(top.has(k), `읽는다: ${k}`);
  const fields = new Set([...rd.matchAll(/\$(?:v|_)\.([a-z]+)\b/g)].map((m) => m[1]));
  for (const f of fields) assert.ok(f in snap.slots[0], `슬롯.${f}`);
  for (const f of ['queued', 'pending', 'compacting', 'starting', 'wrapper', 'title', 'id']) assert.ok(fields.has(f), `읽는다: 슬롯.${f}`);
  // 「탭은 있고 claude 는 꺼짐」으로 막지 않는다 — 꺼 둔 세션 · 프롬프트의 셸 탭 · 「세션 종료됨」의 래퍼 탭은 평소 상태다
  assert.doesNotMatch(rd, /\$v\.tab -and -not \$v\.running/);
  // 데몬이 끄고 다시 띄우는 중인 것은 상태 파일의 의도(requestedAt)로 본다 — 의도를 남기는 곳이 그 모양인지
  assert.match(rd, /foreach \(\$k in 'restartIntent', 'stopIntent'\) \{\s*\$at = \$p\.Value\.\$k\.requestedAt/);
  assert.match(rd, /if \(-not \$state\) \{ Stop-Here /, '상태 파일을 못 읽으면 멈춘다 (추측해서 넘어가지 않는다)');
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'engine', f), 'utf8');
  assert.match(src('restarter.js'), /st\.restartIntent = \{[^}]*requestedAt: t,/);
  assert.match(src('slot-actions.js'), /st\.stopIntent = \{ requestedAt: m\.now\(\) \}/);
  assert.match(src('recreate.js'), /sst\.stopIntent = \{ requestedAt: t \}/);
});
