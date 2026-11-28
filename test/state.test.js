'use strict';
/* 데몬 상태 파일 (data/state.json · engine/state.js): 처음 · 이어서 · 값이 이상하면 · 깨졌으면 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { initialState, loadState, saveState } = require('../src/engine/state.js');
const { tmp } = require('./helpers.js');

test('상태 파일: 없으면 처음(fresh) · 저장한 것은 잇고 빠진 값은 기본값 · 모드가 이상하면 fable · 깨졌으면 옆으로 옮기고 처음', (t) => {
  const cfg = buildConfig({ dataDir: tmp(t, 'csm-st-') });
  const warns = [];
  const onWarn = (m) => warns.push(m);

  let r = loadState(cfg, { now: 1000, onWarn });
  assert.equal(r.fresh, true);
  assert.deepEqual(r.state, initialState(1000));

  const st = { ...initialState(1000), mode: 'opus', autoSwitch: false, slots: { a: { sessionId: 's' } }, transcripts: { s: { offset: 5 } } };
  delete st.bootLogonId; // 옛 버전 파일에는 없던 값
  delete st.resumeOnRestart;
  saveState(cfg, st);
  r = loadState(cfg, { now: 2000, onWarn });
  assert.equal(r.fresh, false);
  assert.deepEqual([r.state.mode, r.state.autoSwitch, r.state.slots, r.state.transcripts, r.state.bootLogonId], ['opus', false, { a: { sessionId: 's' } }, { s: { offset: 5 } }, null]);
  assert.equal(r.state.resumeOnRestart, 'all', '옛 파일 → 전과 같이 모두에게');
  assert.deepEqual(warns, []);

  // 모드 (SPEC 7 · 2026-11-28): fable · opus · sonnet 은 그대로 · 모르는 값은 fable — 한도 때 모델: opus · sonnet · 옛 파일(없음)은 opus (조용히) · 이상한 값은 opus + 경고
  saveState(cfg, { ...st, mode: 'sonnet', fallbackModel: 'sonnet' });
  r = loadState(cfg, { onWarn });
  assert.deepEqual([r.state.mode, r.state.fallbackModel], ['sonnet', 'sonnet']);
  const old = { ...st };
  delete old.fallbackModel;
  saveState(cfg, old);
  assert.equal(loadState(cfg, { onWarn }).state.fallbackModel, 'opus');
  assert.deepEqual(warns, []);
  saveState(cfg, { ...st, mode: 'haiku', fallbackModel: 'fable' });
  r = loadState(cfg, { onWarn });
  assert.deepEqual([r.state.mode, r.state.fallbackModel], ['fable', 'opus']);
  assert.equal(warns.length, 2);
  assert.match(warns[0], /state.mode/);
  assert.match(warns[1], /fallbackModel/);
  warns.length = 0;
  // 이어서 진행 (SPEC 9): 아는 값은 잇고 · 이상하면 모두(all)
  saveState(cfg, { ...st, resumeOnRestart: 'cut' });
  assert.equal(loadState(cfg, { onWarn }).state.resumeOnRestart, 'cut');
  assert.deepEqual(warns, []);
  saveState(cfg, { ...st, resumeOnRestart: 'sometimes' });
  assert.equal(loadState(cfg, { onWarn }).state.resumeOnRestart, 'all');
  assert.match(warns.at(-1), /resumeOnRestart/);
  // 옛 이름(resumeOnSwitch · 2026-11-16 에 잠깐 쓴 이름)으로 저장된 값은 새 이름으로 옮긴다 · 새 이름이 있으면 그것이 이긴다
  const nWarn = warns.length;
  saveState(cfg, { ...st, resumeOnSwitch: 'cut' });
  r = loadState(cfg, { onWarn });
  assert.deepEqual([r.state.resumeOnRestart, 'resumeOnSwitch' in r.state], ['cut', false]);
  saveState(cfg, { ...st, resumeOnSwitch: 'cut', resumeOnRestart: 'none' });
  assert.equal(loadState(cfg, { onWarn }).state.resumeOnRestart, 'none');
  assert.equal(warns.length, nWarn);

  saveState(cfg, { ...st, mode: 'turbo' });
  assert.equal(loadState(cfg, { onWarn }).state.mode, 'fable');
  assert.match(warns.at(-1), /mode/);

  fs.writeFileSync(path.join(cfg.dataDir, 'state.json'), '{ 깨짐');
  r = loadState(cfg, { now: 3000, onWarn });
  assert.equal(r.fresh, true, '깨진 파일 → 처음처럼 (기록에서 다시 판단)');
  assert.ok(fs.readdirSync(cfg.dataDir).some((f) => /^state\.json\.corrupt-\d+$/.test(f)), '깨진 파일은 지우지 않고 옆으로');
  assert.match(warns.at(-1), /깨짐/);
});
