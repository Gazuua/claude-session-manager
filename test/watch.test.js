'use strict';
/* 관제 (web/js/watch.js · SPEC 14.2 · DESIGN 7): 볼 일 목록 · 종합 등 · 등 색 · 게이지 값
 * 다른 모듈을 모르는 화면 모듈이라 그대로 읽는다 (브라우저 없이) · 값만 넣고 값만 본다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WEB = path.join(__dirname, '..', 'web', 'js');
const load = () => import(`data:text/javascript;base64,${fs.readFileSync(path.join(WEB, 'watch.js')).toString('base64')}`);

const NOW = 1_000_000_000;
const slot = (id, over = {}) => ({ id, status: 'idle', running: true, since: NOW - 60_000, ...over });

test('watch.js 는 다른 모듈을 모른다 (값만 받아 값만 돌려준다)', () => {
  assert.ok(!/^\s*import\s/m.test(fs.readFileSync(path.join(WEB, 'watch.js'), 'utf8')));
});

test('등: 이상(멈춘 듯 · 확인 필요)은 bad · 답 대기 ask · 적용 대기 · 켜는 중 · 한도로 멈춤 pend · 일함 run · 쉼 idle · 꺼짐 off', async () => {
  const { lampOf } = await load();
  assert.equal(lampOf(slot('a', { status: 'busy', stall: { at: 1, kind: 'reply' } })), 'bad', '작업 중이어도 멈춘 듯이면 이상');
  // 한도로 멈춘 세션은 빨강이 아니다 — 한도는 계정의 일이라 이상 구역의 한 줄이 빨강이다 (SPEC 7.7)
  assert.equal(lampOf(slot('a', { status: 'limit' })), 'pend');
  assert.equal(lampOf(slot('a', { status: 'glimit' })), 'pend');
  assert.equal(lampOf(slot('a', { status: 'check' })), 'bad');
  assert.equal(lampOf(slot('a', { status: 'ask' })), 'ask');
  assert.equal(lampOf(slot('a', { status: 'pending' })), 'pend');
  assert.equal(lampOf(slot('a', { status: 'off', starting: true })), 'pend');
  assert.equal(lampOf(slot('a', { status: 'busy' })), 'run');
  assert.equal(lampOf(slot('a', { status: 'shell' })), 'run');
  assert.equal(lampOf(slot('a')), 'idle');
  assert.equal(lampOf(slot('a', { status: 'off' })), 'off');
});

test('볼 일: 없으면 빈 목록 · 종합 등은 good', async () => {
  const { alertsOf, masterOf } = await load();
  assert.deepEqual(alertsOf(null), []);
  const s = { slots: [slot('a', { status: 'busy' }), slot('b'), slot('c', { status: 'off' }), slot('d', { status: 'pending' })], daemon: { procCheck: 'ok' }, mode: { returnDue: false }, login: { level: null }, outage: null };
  assert.deepEqual(alertsOf(s), [], '일함 · 쉼 · 꺼짐 · 적용 대기는 볼 일이 아니다 (적용 대기는 쉬면 스스로 된다)');
  assert.deepEqual(masterOf([]), { lv: 'good', n: 0 });
});

test('볼 일: 이상(빨강)이 앞 — 계정 한도 · 그다음 세션 순서로 멈춘 듯 · 확인 필요 · 장애 · 데몬 · 복귀 지남 · 로그인 / 멈춤 · 답 대기 · 로그인 곧', async () => {
  const { alertsOf, masterOf } = await load();
  const s = {
    slots: [
      slot('q', { status: 'ask', ask: { reason: '선택 창' }, since: 5, rc: 'https://x' }),
      slot('st', { status: 'busy', stall: { at: 7, kind: 'tool' } }),
      slot('lim', { status: 'limit', since: 8, stopped: { kind: 'fable', t: 8 } }),
      slot('g', { status: 'glimit', since: 9, stopped: { kind: 'fiveHour', t: 9 } }),
      slot('g2', { status: 'glimit', since: 9, stopped: { kind: 'fiveHour', t: 9 } }),
      slot('old', { status: 'glimit', since: 4, stopped: { kind: 'sevenDay', t: 4 }, cmds: ['resume'] }),
      slot('ck', { status: 'check' }),
      slot('q2', { status: 'ask', since: 6 }),
    ],
    outage: { since: 3, slots: 2, why: [] },
    daemon: { procCheck: 'fail' },
    mode: { returnDue: true },
    login: { level: 'soon', expiresAt: 99 },
    limits: [
      { kind: 'fiveHour', until: 500, slots: 2 },
      { kind: 'fable', until: 900, slots: 1 },
    ],
  };
  const a = alertsOf(s);
  assert.deepEqual(
    a.map((x) => `${x.lv}:${x.kind}${x.slot ? `:${x.slot}` : ''}`),
    ['bad:limit', 'bad:limit', 'bad:stall:st', 'bad:check:ck', 'bad:outage', 'bad:daemon', 'bad:return', 'todo:ask:q', 'todo:stopped:old', 'todo:ask:q2', 'todo:login'],
  );
  // 한도는 계정의 일 (SPEC 7.7): 걸려 있는 한도마다 한 줄 — 그 한도로 멈춘 세션(lim · g · g2)은 줄을 따로 만들지 않는다
  assert.deepEqual(a[0], { lv: 'bad', kind: 'limit', which: 'fiveHour', until: 500, slots: 2 });
  assert.deepEqual(a[1], { lv: 'bad', kind: 'limit', which: 'fable', until: 900, slots: 1 });
  assert.deepEqual(a[2], { lv: 'bad', kind: 'stall', slot: 'st', what: 'tool', since: 7 });
  // 한도는 풀렸는데 아직 멈춰 있는 세션 = 내 차례 (이어서 시킨다 · 재개할 수 있으면 단추)
  assert.deepEqual(a[8], { lv: 'todo', kind: 'stopped', slot: 'old', since: 4, resume: true });
  assert.deepEqual(a[7], { lv: 'todo', kind: 'ask', slot: 'q', reason: '선택 창', since: 5, rc: true });
  assert.equal(a[9].rc, false);
  assert.deepEqual(masterOf(a), { lv: 'bad', n: 11 });
  assert.deepEqual(masterOf(a.filter((x) => x.lv === 'todo')), { lv: 'warn', n: 4 }, '이상이 없으면 강조색');
  // 한도 목록이 없으면(옛 서버) 멈춘 세션은 세션마다 내 차례로
  assert.deepEqual(
    alertsOf({ slots: [slot('g', { status: 'glimit', since: 9, stopped: { kind: 'fiveHour', t: 9 } })] }).map((x) => `${x.lv}:${x.kind}:${x.slot}`),
    ['todo:stopped:g'],
  );
  // 로그인이 끝났거나 로그아웃이면 이상
  assert.equal(alertsOf({ slots: [], login: { level: 'expired', expiresAt: 1 } })[0].lv, 'bad');
  assert.equal(alertsOf({ slots: [], login: { level: 'out' } })[0].lv, 'bad');
});

test('멈춘 세션이 답 대기이기도 하면 둘 다 뜬다 · 한도로 멈춘 세션은 멈춘 듯과 겹쳐 세지 않는다', async () => {
  const { alertsOf } = await load();
  const kinds = (v) => alertsOf({ slots: [v] }).map((x) => x.kind);
  assert.deepEqual(kinds(slot('a', { status: 'ask', stall: { at: 1, kind: 'reply' } })), ['stall', 'ask']);
  assert.deepEqual(kinds(slot('a', { status: 'limit', stall: { at: 1, kind: 'reply' } })), ['stall']);
});

test('게이지 색 단계: 평소 회색 · 사용량 50% 강조색 · 80% 빨강 (statusline 과 같다) · CPU · 메모리 75% · 90%', async () => {
  const { levelOf, USE_LV, PC_LV } = await load();
  assert.deepEqual([0, 49.9, 50, 79.9, 80, 100].map((p) => levelOf(p, ...USE_LV)), ['', '', 'warn', 'warn', 'bad', 'bad']);
  assert.deepEqual([10, 74, 75, 89, 90].map((p) => levelOf(p, ...PC_LV)), ['', '', 'warn', 'warn', 'bad']);
});

test('사용량 눈금: 그 주기가 지난 만큼 · 초기화 시각을 모르거나 주기 밖이면 null', async () => {
  const { elapsedPct, USE_WINDOW } = await load();
  const H = 3600_000;
  assert.equal(elapsedPct(NOW + 2.5 * H, NOW, USE_WINDOW.fiveHour), 50);
  assert.equal(elapsedPct(NOW + 5 * H, NOW, USE_WINDOW.fiveHour), 0);
  assert.equal(elapsedPct(NOW + 1, NOW, USE_WINDOW.fiveHour), 100);
  assert.equal(elapsedPct(NOW + 24 * H, NOW, USE_WINDOW.sevenDay), 86, '주간: 하루 남음');
  assert.equal(elapsedPct(null, NOW, USE_WINDOW.fiveHour), null);
  assert.equal(elapsedPct(NOW - 1, NOW, USE_WINDOW.fiveHour), null, '지난 초기화 시각');
  assert.equal(elapsedPct(NOW + 6 * H, NOW, USE_WINDOW.fiveHour), null, '주기보다 먼 시각');
});

test('문맥 막대: 지금 / 기준 · 꺼졌거나 값이 없으면 없음 · 기준의 90% 이상이거나 쉴 때 압축이 10분 안이면 강조색', async () => {
  const { ctxOf } = await load();
  const v = (over) => ({ running: true, actual: { ctx: 250_000 }, ctxMax: 1_000_000, ...over });
  assert.deepEqual(ctxOf(v(), NOW), { pct: 25, lv: '' });
  assert.deepEqual(ctxOf(v({ ctxMax: 500_000 }), NOW), { pct: 50, lv: '' });
  assert.deepEqual(ctxOf(v({ actual: { ctx: 460_000 }, ctxMax: 500_000 }), NOW), { pct: 92, lv: 'warn' });
  assert.equal(ctxOf(v({ actual: { ctx: 1_200_000 } }), NOW).pct, 100, '기준을 넘어도 막대는 끝까지만');
  assert.equal(ctxOf(v({ idleCompactAt: NOW + 9 * 60_000 }), NOW).lv, 'warn');
  assert.equal(ctxOf(v({ idleCompactAt: NOW + 30 * 60_000 }), NOW).lv, '');
  assert.equal(ctxOf(v({ running: false }), NOW), null);
  assert.equal(ctxOf(v({ actual: null }), NOW), null);
  assert.equal(ctxOf(v({ ctxMax: undefined }), NOW), null);
});

test('설정 → 시스템의 지금 값: 가장 급한 것 하나 — 데몬 → 로그아웃 → 로그인 끝남 → 로그인 곧 → 새 버전 → 옛 버전 세션 → 정상', async () => {
  const { sysNote, newerVer } = await load();
  const base = { daemon: { procCheck: 'ok' }, login: { loggedIn: true, level: null }, updates: { installed: '2.1.330', latest: '2.1.330', outdated: 0 } };
  assert.deepEqual(sysNote(base), { lv: '', kind: 'ok' });
  assert.deepEqual(sysNote({ daemon: {}, login: null, updates: null }), { lv: '', kind: 'ok' });
  const all = { daemon: { procCheck: 'fail' }, login: { loggedIn: false, level: 'out' }, updates: { installed: '2.1.322', latest: '2.1.330', outdated: 3 } };
  assert.deepEqual(sysNote(all), { lv: 'bad', kind: 'daemon' });
  assert.deepEqual(sysNote({ ...all, daemon: { procCheck: 'ok' } }), { lv: 'bad', kind: 'logout' });
  assert.deepEqual(sysNote({ ...all, daemon: { procCheck: 'ok' }, login: { loggedIn: true, level: 'expired' } }), { lv: 'bad', kind: 'expired' });
  assert.deepEqual(sysNote({ ...all, daemon: { procCheck: 'ok' }, login: { loggedIn: true, level: 'soon' } }), { lv: 'todo', kind: 'login' });
  assert.deepEqual(sysNote({ ...base, updates: { installed: '2.1.322', latest: '2.1.330', outdated: 3 } }), { lv: 'todo', kind: 'update' });
  assert.deepEqual(sysNote({ ...base, updates: { installed: '2.1.322', latest: '2.1.330', outdated: 3, updating: true } }), { lv: 'todo', kind: 'outdated' }, '업데이트 중에는 새 버전을 다시 권하지 않는다');
  assert.deepEqual(sysNote({ ...base, updates: { installed: '2.1.330', latest: '2.1.330', outdated: 2 } }), { lv: 'todo', kind: 'outdated' });
  // 버전 비교: 숫자로 (2.1.9 < 2.1.10) · 모르면 아님
  assert.equal(newerVer({ installed: '2.1.9', latest: '2.1.10' }), true);
  assert.equal(newerVer({ installed: '2.1.10', latest: '2.1.9' }), false);
  assert.equal(newerVer({ installed: '2.1.10', latest: null }), false);
  assert.equal(newerVer(null), false);
});

test('설정 → 알림의 지금 값: 앱 기기가 끊겼으면 그것 → 이 기기 켬 → 받는 기기 수 → 꺼짐 (세션 화면의 볼 일 목록에는 올리지 않는다)', async () => {
  const { pushNote, alertsOf } = await load();
  const app = (live) => ({ id: 'a', kind: 'app', live, name: 'Android · 앱' });
  const web = { id: 'w', name: 'Windows · Edge' };
  assert.deepEqual(pushNote({ push: { devices: [app(false), web] } }, true), { lv: 'todo', kind: 'app-down' });
  assert.deepEqual(pushNote({ push: { devices: [app(true), web] } }, true), { lv: '', kind: 'on' });
  assert.deepEqual(pushNote({ push: { devices: [app(true), web] } }, false), { lv: '', kind: 'devices', n: 2 });
  assert.deepEqual(pushNote({ push: { devices: [] } }, false), { lv: '', kind: 'off' });
  assert.deepEqual(pushNote({}, false), { lv: '', kind: 'off' });
  assert.deepEqual(alertsOf({ slots: [], push: { devices: [app(false)] } }), [], '앱 끊김은 볼 일 목록에 없다 (설정 줄에만)');
});

test('이 PC 의 볼 일 (SPEC 14.15): 메모리가 90% 이상인 채로 1분 넘게 · 디스크가 5% 아래로 남음 — 잠깐 오른 것은 올리지 않는다', async () => {
  const { alertsOf, masterOf } = await load();
  const GB = 2 ** 30;
  const st = (pc) => ({ now: NOW, slots: [], pc });
  assert.deepEqual(alertsOf(st({ mem: 95, memHotAt: NOW - 30_000, disks: [] })), [], '30초째 — 아직');
  assert.deepEqual(alertsOf(st({ mem: 95, memHotAt: 0, disks: [] })), []);
  assert.deepEqual(alertsOf(st({ mem: 93, memHotAt: NOW - 240_000, disks: [] })), [{ lv: 'bad', kind: 'mem', pct: 93, since: NOW - 240_000 }]);
  const disks = [
    { name: 'C:', total: 1000 * GB, free: 40 * GB },
    { name: 'D:', total: 1000 * GB, free: 60 * GB },
  ];
  assert.deepEqual(alertsOf(st({ mem: 40, memHotAt: 0, disks })), [{ lv: 'bad', kind: 'disk', name: 'C:', free: 40 * GB }], '4% 남은 것만');
  assert.deepEqual(masterOf(alertsOf(st({ mem: 93, memHotAt: NOW - 240_000, disks }))), { lv: 'bad', n: 2 });
  assert.deepEqual(alertsOf(st(null)), [], 'PC 값을 못 받은 데몬');
  assert.deepEqual(alertsOf({ now: NOW, slots: [], pc: { mem: 50 } }), [], '옛 데몬 (디스크 · 시각이 없다)');
});
