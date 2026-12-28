'use strict';
/* 전체 리뷰 2026-12-22 (docs/REVIEW.md) — 기록 해석 · 한도 · 알림 · 데몬에서 찾은 것
 * 재시작 · 압축 · 명령 넣기 쪽은 live.test.js 끝 · 앱 알림 길은 applink.test.js · 화면은 web-*.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { L, uuid, iso, writeJsonl, appendJsonl, fakeHome, sessionFile, transcriptPath, tmp } = require('./helpers.js');
const { makeMonitor } = require('./kit.js');
const { StallWatch } = require('../src/engine/stall.js');
const { TranscriptTracker } = require('../src/claude/transcripts.js');
const { Liveness } = require('../src/claude/registry.js');
const { StateSaver, initialState } = require('../src/engine/state.js');
const { writeJsonAtomic } = require('../src/lib/store.js');
const { writeLocal } = require('../src/claude/local-settings.js');

const T = Date.parse('2026-12-10T03:00:00Z');
const MIN = 60_000;
const DAY = 86_400_000;
const flush = () => new Promise((r) => setImmediate(r));
const toolLine = (t, model = 'claude-opus-5-6') => {
  const a = L.assistant(t, model);
  a.message.content = [{ type: 'tool_use', id: 'x', name: 'Bash', input: {} }];
  return a;
};
const say = (t) => L.assistant(t, 'claude-opus-5-6');
const request = (t) => ({ type: 'api-request', timestamp: iso(t) });

/** 세션 하나 (슬롯 a) — lines 로 기록을 만들고 감시를 띄운다 */
function world(t, lines, { status = 'busy', since = T - MIN, state = {}, config = {}, ...over } = {}) {
  const home = fakeHome(t);
  const ws = tmp(t, 'csm-ws-');
  const cwd = path.join(ws, 'a');
  fs.mkdirSync(cwd);
  const sid = uuid();
  const file = transcriptPath(home, cwd, sid);
  if (lines) writeJsonl(file, lines);
  const put = (s, at, extra = {}) => sessionFile(home, { pid: 101, sessionId: sid, cwd, status: s, startedAt: T - 60 * MIN, extra: { statusUpdatedAt: at, ...extra } });
  put(status, since);
  const w = makeMonitor(t, { home, now: T, slots: [{ id: 'a', title: 'a', dir: 'a' }], config: { workspace: ws, ...config }, state, ...over });
  return { ...w, sid, file, put, view: () => w.mon.viewById('a'), actions: () => w.events.read({ limit: 100 }).map((e) => e.action) };
}

/* ───── 기록 해석 ───── */

test('멈춘 듯: 도구가 도는 동안 줄이 더 붙어도(call-started · 먼저 끝난 도구의 결과) 도구 실행 · 다음 요청을 보냈으면 응답 없음', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, `${uuid()}.jsonl`);
  const kindOf = (fileAt) => {
    const w = new StallWatch({ cfg: { stall: { replyMinutes: 15, toolMinutes: 60 } }, events: { append() {} }, records: { trackers: new Map() } });
    const tr = new TranscriptTracker(file);
    tr.update();
    const s = w.judge({ id: 'a', status: 'busy' }, { ...tr.current(), fileAt }, { sessionId: 's', statusUpdatedAt: T - 90 * MIN }, T + 70 * MIN);
    return s && s.kind;
  };
  const started = { type: 'call-started', timestamp: iso(T + 16_000), toolUseId: 'x', name: 'Bash' };
  writeJsonl(file, [say(T - 3000), request(T - 2000), toolLine(T), started]);
  assert.equal(kindOf(T + 16_000), 'tool');
  appendJsonl(file, [L.user(T + 20_000, dir, 's')]); // 같이 부른 도구 하나가 끝났다 — 나머지가 돈다
  assert.equal(kindOf(T + 20_000), 'tool');
  appendJsonl(file, [request(T + 30_000)]);
  assert.equal(kindOf(T + 30_000), 'reply');
  writeJsonl(file, [toolLine(T), started]); // 요청 줄이 없는 옛 기록은 전처럼 시각으로
  assert.equal(kindOf(T + 16_000), 'reply');
  // 따라 읽을 때도 같다
  writeJsonl(file, [request(T - 2000), toolLine(T)]);
  const tr = new TranscriptTracker(file);
  tr.update();
  assert.equal(tr.current().asked, false);
  appendJsonl(file, [request(T + 1000)]);
  tr.update();
  assert.equal(tr.current().asked, true);
  appendJsonl(file, [toolLine(T + 2000)]);
  tr.update();
  assert.equal(tr.current().asked, false);
});

test('PC 가 잠에서 깬 직후: 잔 시간을 멈춘 시간으로 세지 않는다', async (t) => {
  const x = world(t, [say(T - MIN), request(T - MIN + 1)]);
  fs.utimesSync(x.file, new Date(T - MIN), new Date(T - MIN)); // 파일 시각도 그때로 (멈춘 시간은 파일 시각으로 잰다)
  await x.mon.tick();
  x.setNow(T + 8 * 60 * MIN);
  await x.mon.tick();
  assert.equal(x.view().stall, null);
  assert.ok(!x.actions().includes('멈춘 듯'));
  for (let m = 1; m <= 16; m++) {
    x.setNow(T + 8 * 60 * MIN + m * MIN - 1000);
    await x.mon.tick();
  }
  assert.ok(x.actions().includes('멈춘 듯'), '깬 뒤로도 15분 조용하면 알린다');
});

test('압축 훅 뒤에 응답이 이어지면 「압축 중」이 아니다 (뒤에서 미리 만드는 요약도 같은 훅을 부른다)', async (t) => {
  const x = world(t, [toolLine(T - MIN)]);
  await x.mon.tick();
  assert.deepEqual(x.mon.onHook({ event: 'PreCompact', sessionId: x.sid, trigger: 'auto' }), { ok: true });
  x.setNow(T + 5000);
  await x.mon.tick();
  assert.equal(x.view().compacting, true);
  appendJsonl(x.file, [toolLine(T + 6000)]);
  x.setNow(T + 7000);
  await x.mon.tick();
  assert.equal(x.view().compacting, false);
});

test('백그라운드 셸이 도는 세션에서 압축을 취소하면 10초 뒤에 안다 (5분을 기다리지 않는다)', async (t) => {
  const x = world(t, [say(T - MIN)]);
  await x.mon.tick();
  x.state.slots.a = { ...(x.state.slots.a || {}), compactWatch: { since: T, deadline: T + 5 * MIN } };
  await x.mon.tick();
  x.put('shell', T + 5000);
  x.setNow(T + 16_000);
  await x.mon.tick();
  assert.equal(x.view().compacting, false);
  assert.ok(x.actions().includes('압축 취소'));
});

test('데몬이 꺼진 동안 많이 뒤처져 처음부터 다시 읽어도 그 안의 Fable 한도를 놓치지 않는다', async (t) => {
  const x = world(t, [L.assistant(T - DAY, 'claude-fable-5-2')], { status: 'idle' });
  const tr = new TranscriptTracker(x.file);
  tr.update();
  x.state.transcripts[x.sid] = { ...tr.save(), seenAt: T - DAY };
  appendJsonl(x.file, [L.fableLimitHit(T - 60 * MIN, (T + 2 * DAY) / 1000)]);
  const rec = x.mon.records;
  const real = rec.trackerFor.bind(rec);
  rec.trackerFor = (sid) => Object.assign(real(sid), { rescanIfBehindBytes: 10 }); // 64MB 대신
  await x.mon.tick();
  assert.equal(x.state.mode, 'opus');
});

test('늦게 읽은 옛 Fable 한도(이미 풀린 것)로는 전환하지 않는다', async (t) => {
  const x = world(t, [L.assistant(T - 5 * DAY, 'claude-fable-5-2')], { status: 'idle' });
  const tr = new TranscriptTracker(x.file);
  tr.update();
  x.state.transcripts[x.sid] = { ...tr.save(), seenAt: T - 5 * DAY };
  appendJsonl(x.file, [L.fableLimitHit(T - 4 * DAY, (T - 2 * DAY) / 1000), L.assistant(T - DAY, 'claude-fable-5-2')]);
  await x.mon.tick();
  assert.deepEqual([x.state.mode, x.state.fableBlockedUntil, x.actions().filter((a) => /한도|전환/.test(a))], ['fable', null, []]);
});

test('사용량: 값은 그 세션의 마지막 응답 시각으로 가른다 — 쉬던 세션의 기록 파일이 바뀐 것만으로 옛 100% 가 되살아나지 않는다', async (t) => {
  const x = world(t, [say(T - 3 * 60 * MIN)], { status: 'idle' });
  const file = path.join(x.home, 'csm-rate-limits.json');
  const write = (pct, at, more) => {
    fs.writeFileSync(file, JSON.stringify({ rate_limits: { seven_day: { used_percentage: pct, resets_at: (T + 2 * DAY) / 1000 } }, at: at / 1000, ...more }));
    fs.utimesSync(file, new Date(at), new Date(at));
  };
  write(4, T - MIN, { transcript_at: (T - 2 * MIN) / 1000, session_id: uuid() }); // 다른 세션이 방금 받은 값 (초기화권 뒤)
  await x.mon.tick();
  assert.equal(x.mon.snap.usage.sevenDay.pct, 4);
  write(100, T, { transcript_at: T / 1000, session_id: x.sid }); // 데몬이 /model 을 넣어 기록 파일만 새로워졌다
  await x.mon.tick();
  assert.equal(x.mon.snap.usage.sevenDay.pct, 4);
  appendJsonl(x.file, [say(T + 1000)]);
  x.setNow(T + 5000);
  await x.mon.tick();
  write(5, T + 5000, { transcript_at: (T + 1000) / 1000, session_id: x.sid });
  await x.mon.tick();
  assert.deepEqual([x.mon.snap.usage.sevenDay.pct, x.mon.snap.usage.at], [5, T + 1000], '값의 때 = 그 응답');
});

test('생존 확인: 프로세스 조회가 한 번 실패해도 앞서 확인한 부모 · 이름은 그대로 (「기존 탭」으로 보이지 않게) · 끄는 동작은 여전히 막힌다', async () => {
  let now = 0;
  let fail = false;
  const live = new Liveness({
    exists: () => true,
    now: () => now,
    query: async () => {
      if (fail) throw new Error('x');
      return new Map([[5, { start: '1', name: 'claude', ppid: 9 }]]);
    },
  });
  await live.check([{ pid: 5, procStart: '1' }]);
  now = 2 * MIN;
  fail = true;
  for (let i = 0; i < 2; i++) assert.deepEqual((await live.check([{ pid: 5, procStart: '1' }])).get('5:1'), { alive: true, verified: false, ppid: 9, name: 'claude' });
  assert.equal((await live.check([{ pid: 5, procStart: '2' }])).get('5:2').ppid, null, '다른 프로세스면 모른다');
});

test('폴더 설정 파일: 바꿔 넣기가 막히면 임시 파일을 남기지 않는다', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, '.claude', 'settings.local.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{}');
  const rename = fs.renameSync;
  let n = 0;
  t.after(() => (fs.renameSync = rename));
  fs.renameSync = () => {
    n++;
    throw Object.assign(new Error('x'), { code: 'EPERM' });
  };
  assert.throws(() => writeLocal(dir, { autoCompactEnabled: false }), { code: 'EPERM' });
  fs.renameSync = rename;
  assert.ok(n > 1, '조금씩 기다려 다시 해 본다');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['settings.local.json']);
});

/* ───── 누른 순간의 상태로 정한다 (monitor.look) ───── */

test('돌고 있는 점검이 있어도 지금을 다시 본다: 그새 일을 시작한 세션은 끄지 않는다 · 질문 창이 뜬 세션에 카드 글을 치지 않는다 · 「지금」 적용은 다시 묻게 한다', async (t) => {
  const cmdline = 'node C:\\csm\\bin\\tab.js --slot a';
  const procs = new Map([
    [200, { start: '7', name: 'node', ppid: 1, cmdline }],
    [101, { start: '134388269599407281', name: 'claude', ppid: 200 }],
  ]);
  const x = world(t, [say(T - MIN)], {
    status: 'idle',
    state: { slots: { a: { wrapperPid: 200, wrapperStart: '7', claudePid: 101 } } },
    ppid: (p) => (procs.get(p) || {}).ppid,
    procQuery: async (ps) => new Map(ps.filter((p) => procs.has(p)).map((p) => [p, procs.get(p)])),
    config: { dryRun: false, cardCommand: { slot: 'a', text: '카드 {n}번' } },
  });
  await x.mon.tick();
  /** 화면 묶음을 만든 뒤 오래 걸리는 점검이 도는 동안 세션이 바뀐다 */
  const during = async (change, ask) => {
    let go;
    const real = x.mon.restarter.tick.bind(x.mon.restarter);
    x.mon.restarter.tick = () => new Promise((r) => (go = r));
    const slow = x.mon.tick();
    while (!go) await flush();
    x.mon.restarter.tick = real;
    change();
    const res = ask();
    await flush();
    go();
    await slow;
    return res;
  };
  const off = await during(() => x.put('busy', T), () => x.mon.slotOff('a', { idleSeen: true }));
  assert.deepEqual([off.error, x.calls.kills], ['busy', []]);
  x.put('idle', T);
  await x.mon.tick();
  assert.equal(await during(() => x.put('busy', T), () => x.mon.wouldCut('a')), true);
  x.put('idle', T);
  await x.mon.tick();
  const card = await during(() => x.put('waiting', T, { waitingFor: 'dialog open' }), () => x.mon.sendCard('a', 3));
  assert.deepEqual([card.why, x.calls.inputs], ['ask', []]);
});

test('전체 설정 「지금」: 쉬는 줄 알고 눌렀는데 그새 일을 시작했으면 아무것도 바꾸지 않는다 (409 busy)', async (t) => {
  const x = world(t, [say(T - MIN)], { status: 'idle' });
  await x.mon.tick();
  x.put('busy', T);
  const r = await x.mon.updateAllSettings({ effort: 'high', apply: 'now', idleSeen: true });
  assert.deepEqual([r.ok, r.status, r.error, x.mon.slots[0].effort], [false, 409, 'busy', 'auto']);
  assert.equal((await x.mon.updateAllSettings({ effort: 'high', apply: 'now' })).ok, true, '경고를 보고 누른 것은 그대로');
});

/* ───── 알림 ───── */

test('답 대기: 1분 안의 두 번째 질문도 쉬는 시간이 지나면 알린다 (버리지 않는다)', async (t) => {
  const sent = [];
  const x = world(t, [say(T - MIN)], { pushSend: async (d, p) => (sent.push(p.tag), { status: 201 }) });
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  x.mon.notify.subscribe({ endpoint: 'https://fcm.googleapis.com/fcm/send/d', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') }, name: 'Android · Chrome' });
  const at = async (s, status) => {
    x.setNow(T + s * 1000);
    if (status) x.put(status, T + s * 1000, status === 'waiting' ? { waitingFor: 'permission prompt' } : {});
    await x.mon.tick();
    await flush();
  };
  await at(5, 'waiting');
  await at(36);
  assert.equal(sent.length, 1);
  await at(40, 'busy');
  await at(50, 'waiting');
  for (let s = 55; s <= 110; s += 5) await at(s);
  assert.deepEqual(sent, ['ask:a', 'ask:a']);
});

test('답 대기: 데몬이 다시 떠도 같은 질문을 로그 · 알림에 또 남기지 않는다 · 막 뜬 질문(앞 데몬이 알리기 전)은 다시 남긴다', async (t) => {
  const x = world(t, [say(T - MIN)], { status: 'waiting' });
  await x.mon.tick();
  const again = async (ms) => {
    const y = makeMonitor(t, { cfg: x.cfg, home: x.home, now: T + ms, state: JSON.parse(JSON.stringify(x.state)) });
    await y.mon.tick();
    return y.events.read({ limit: 50 }).filter((e) => e.action === '답 대기').length;
  };
  assert.equal(await again(60 * MIN), 1);
  assert.equal(await again(10_000), 2);
});

/* ───── 데몬 · 파일 ───── */

test('로그 파일에 못 써도 데몬이 죽지 않는다 — 그 줄만 버리고 다음 줄에 새로 연다', async (t) => {
  const { openLog } = require('../src/daemon.js');
  const file = path.join(tmp(t), 'daemon.log');
  fs.mkdirSync(file); // 폴더라서 열 수 없다 (EISDIR · 디스크 꽉 참 · 백신 대신)
  const log = openLog(file);
  await new Promise((r) => log.write('하나\n', r));
  await flush();
  fs.rmdirSync(file);
  await new Promise((r) => log.write('둘\n', r));
  assert.equal(fs.readFileSync(file, 'utf8'), '둘\n');
  await new Promise((r) => log.close(r));
});

test('저장이 실패하면 임시 파일을 남기지 않는다', (t) => {
  const dir = tmp(t);
  const write = fs.writeSync;
  t.after(() => (fs.writeSync = write));
  fs.writeSync = () => {
    throw Object.assign(new Error('x'), { code: 'ENOSPC' });
  };
  assert.throws(() => writeJsonAtomic(path.join(dir, 'state.json'), {}), { code: 'ENOSPC' });
  fs.writeSync = write;
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('상태 저장: 응답 시각만 바뀌는 것은 15초에 한 번 (일하는 세션이 있어도 점검마다 쓰지 않는다) · 모드가 바뀌면 바로', () => {
  const st = initialState(T);
  let n = 0;
  let now = T;
  const s = new StateSaver({ write: () => n++, now: () => now });
  for (let i = 0; i < 60; i++) {
    now += 1000;
    st.lastOkAt = now;
    st.lastFableOkAt = now;
    st.modelSeen = { opus: { label: 'Opus 5.6', t: now } };
    s.changed(st, now);
  }
  assert.ok(n <= 5, `60초에 ${n}번`);
  const was = n;
  st.mode = 'sonnet';
  s.changed(st, now);
  assert.equal(n, was + 1);
});

test('--check: 관리 목록(slots.json)이 틀리면 알린다 · 없으면 만들지 않는다', (t) => {
  const dir = tmp(t);
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir);
  const config = path.join(dir, 'config.json');
  fs.writeFileSync(config, JSON.stringify({ workspace: dir, dataDir, access: 'local', port: 8799, allowedHosts: ['127.0.0.1:8799'], defaultSlots: [] }));
  const check = () => spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'daemon.js'), '--check', '--config', config], { encoding: 'utf8' });
  const ok = check();
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(fs.readdirSync(dataDir), []);
  fs.writeFileSync(path.join(dataDir, 'slots.json'), JSON.stringify({ version: 1, slots: [{ id: 'a' }] }));
  const bad = check();
  assert.deepEqual([bad.status, /slots\[0\]/.test(bad.stderr)], [2, true]);
});

test('--check 의 슬롯: 지금 관리 목록을 찍는다 — 아직 없을 때만 설정의 defaultSlots (2026-12-25)', (t) => {
  const { buildConfig } = require('../src/config.js');
  const { checkSlots, newSlot, saveSlots } = require('../src/slots.js');
  const { summary } = require('../src/daemon.js');
  const dir = tmp(t);
  const cfg = buildConfig({ workspace: dir, dataDir: path.join(dir, 'data'), defaultSlots: [{ id: 'old', title: 'old', dir: 'old' }] });
  const line = () => summary(cfg, checkSlots(cfg)).split('\n').find((l) => l.startsWith('작업 창'));
  assert.match(line(), /슬롯 1개 \(처음 뜰 때 만듦\): old$/);
  saveSlots(cfg, [newSlot({ id: 'a', title: 'a', dir: 'a', order: 1, protected: true }), newSlot({ id: 'b', title: 'b', dir: 'b', order: 2, parked: true })]);
  assert.match(line(), /슬롯 2개: a\(보호\) b\(꺼 둠\)$/);
});
