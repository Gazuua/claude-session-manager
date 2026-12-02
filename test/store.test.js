'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeJsonAtomic, readJson, readJsonOrQuarantine, EventLog } = require('../src/lib/store.js');

function tmpdir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('원자적 쓰기: 덮어써도 임시 파일이 남지 않는다', (t) => {
  const dir = tmpdir(t);
  const f = path.join(dir, 'sub', 'state.json');
  writeJsonAtomic(f, { a: 1 });
  writeJsonAtomic(f, { a: 2, b: '한글' });
  assert.deepEqual(readJson(f), { a: 2, b: '한글' });
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['state.json']);
});

test('readJson: 없으면 fallback · 깨졌으면 EBADJSON', (t) => {
  const dir = tmpdir(t);
  assert.deepEqual(readJson(path.join(dir, 'none.json'), { x: 1 }), { x: 1 });
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, '{"a":');
  assert.throws(() => readJson(bad, {}), (e) => e.code === 'EBADJSON');
});

test('readJsonOrQuarantine: 깨진 파일은 옆으로 옮기고 fallback', (t) => {
  const dir = tmpdir(t);
  const bad = path.join(dir, 'state.json');
  fs.writeFileSync(bad, 'garbage');
  const warns = [];
  assert.deepEqual(readJsonOrQuarantine(bad, { ok: true }, (m) => warns.push(m)), { ok: true });
  assert.equal(warns.length, 1);
  assert.ok(fs.readdirSync(dir).some((n) => n.startsWith('state.json.corrupt-')));
  assert.equal(fs.existsSync(bad), false);
});

test('이벤트 로그: 최근 것부터 · 걸러 보기 · 더 보기', (t) => {
  const dir = tmpdir(t);
  let now = 1000;
  const log = new EventLog(path.join(dir, 'events.jsonl'), { now: () => now++ });
  log.append({ kind: 'switch', action: '전환', text: 'Fable → Opus' });
  log.append({ kind: 'restart', action: '재시작', slot: 'wt2' });
  log.append({ kind: 'restart', level: 'warn', action: '다시 시도', slot: 'wt3' });
  log.append({ kind: 'settings', action: '설정', slot: 'wt2' });
  assert.deepEqual(
    log.read().map((r) => r.action),
    ['설정', '다시 시도', '재시작', '전환'],
  );
  assert.deepEqual(
    log.read({ kind: 'restart' }).map((r) => r.slot),
    ['wt3', 'wt2'],
  );
  assert.deepEqual(
    log.read({ level: 'warn' }).map((r) => r.slot),
    ['wt3'],
  );
  assert.deepEqual(
    log.read({ slot: 'wt2' }).map((r) => r.action),
    ['설정', '재시작'],
    '세션 하나의 로그 (PC 세션 상세)',
  );
  const first = log.read({ limit: 2 });
  const more = log.read({ limit: 2, before: first.at(-1).t });
  assert.deepEqual(
    more.map((r) => r.action),
    ['재시작', '전환'],
  );
});

test('이벤트 로그: 크기가 넘으면 회전하고 옛 파일도 읽는다 · 반쯤 쓴 줄은 건너뜀', (t) => {
  const dir = tmpdir(t);
  const f = path.join(dir, 'events.jsonl');
  const log = new EventLog(f, { maxBytes: 400, keep: 2 });
  for (let i = 0; i < 30; i++) log.append({ kind: 'restart', action: '재시작', slot: `s${i}` });
  assert.ok(fs.existsSync(f.replace('.jsonl', '.1.jsonl')));
  assert.ok(fs.existsSync(f.replace('.jsonl', '.2.jsonl')));
  assert.equal(fs.existsSync(f.replace('.jsonl', '.3.jsonl')), false);
  const got = log.read({ limit: 100 });
  assert.equal(got[0].slot, 's29');
  for (let i = 1; i < got.length; i++) assert.ok(got[i - 1].t >= got[i].t);
  fs.appendFileSync(f, '{"t": 1, "kind": "rest');
  assert.equal(log.read({ limit: 1 })[0].slot, 's29');
});

test('이벤트 로그: 파일에 못 써도 던지지 않는다 · 듣는 쪽(알림)에는 넘긴다 · 다음에 쓸 수 있을 때 「로그 쓰기 실패」 한 줄 (2026-12-02 리뷰)', (t) => {
  const f = path.join(tmpdir(t), 'events.jsonl');
  const log = new EventLog(f);
  const heard = [];
  log.onAppend((r) => heard.push(r.action));
  log.append({ kind: 'system', action: 'a' });
  const orig = fs.appendFileSync;
  fs.appendFileSync = (p, ...a) => {
    if (path.resolve(String(p)) === path.resolve(f)) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return orig(p, ...a);
  };
  try {
    assert.equal(log.append({ kind: 'switch', level: 'warn', action: 'Fable 한도' }).action, 'Fable 한도');
    log.append({ kind: 'system', action: 'b' });
  } finally {
    fs.appendFileSync = orig;
  }
  log.append({ kind: 'system', action: 'c' });
  assert.deepEqual(heard, ['a', 'Fable 한도', 'b', 'c', '로그 쓰기 실패']);
  assert.deepEqual(
    log.read().map((r) => [r.action, r.text || '']),
    [
      ['로그 쓰기 실패', '2줄 · EBUSY'],
      ['c', ''],
      ['a', ''],
    ],
  );
  log.append({ kind: 'system', action: 'd' });
  assert.equal(log.read({ level: 'warn' }).length, 1, '한 번만');
});

test('이벤트 로그 더 보기: 같은 밀리초에 쓴 것이 여럿이어도 건너뛰지 않는다 (마지막으로 본 것의 번호로 이어서)', (t) => {
  let now = 1000;
  const log = new EventLog(path.join(tmpdir(t), 'events.jsonl'), { now: () => now });
  for (let i = 0; i < 5; i++) log.append({ kind: 'system', action: `a${i}` }); // 모두 t = 1000
  now = 2000;
  log.append({ kind: 'system', action: 'b' });
  const p1 = log.read({ limit: 3 });
  assert.deepEqual(p1.map((e) => e.action), ['b', 'a4', 'a3']);
  const last = p1[p1.length - 1];
  assert.deepEqual(log.read({ limit: 3, before: last.t, beforeId: last.id }).map((e) => e.action), ['a2', 'a1', 'a0']);
  assert.deepEqual(log.read({ limit: 3, before: last.t }).map((e) => e.action), [], '번호 없이 시각만이면 그 시각보다 앞만 (옛 화면)');
  assert.deepEqual(log.read({ limit: 9, before: 1500, beforeId: 'ffffffffff' }).map((e) => e.action), ['a4', 'a3', 'a2', 'a1', 'a0'], '없는 번호 = 그 시각보다 앞');
});
