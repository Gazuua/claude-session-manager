'use strict';
/* 모델 이름 (engine/modelnames.js · SPEC 6.1): 계열마다 최근에 본 실제 버전 이름 — 값만 넣고 값만 본다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { noteModel, seedModels, modelNames } = require('../src/engine/modelnames.js');
const { buildConfig } = require('../src/config.js');
const { slotView } = require('../src/engine/views.js');

test('본 적이 없으면 정해 둔 이름 (Sonnet 5.6 — 계열 이름만 두지 않는다) · 보면 그 이름 · 새 버전을 보면 스스로 바뀐다', () => {
  const st = {};
  const DEF = { fable: 'Fable 5.2', opus: 'Opus 5.6', sonnet: 'Sonnet 5.6' };
  assert.deepEqual(modelNames(st), DEF);
  assert.deepEqual(modelNames(null), DEF);
  assert.deepEqual(st, {}, '정해 둔 이름은 적어 두지 않는다 (본 것만 적는다)');
  assert.equal(noteModel(st, 'claude-fable-5-2', 100), true);
  assert.equal(noteModel(st, 'claude-opus-5-5[1m]', 50), true);
  assert.deepEqual(modelNames(st), { ...DEF, opus: 'Opus 5.5' });
  assert.deepEqual(st.modelSeen, { fable: { label: 'Fable 5.2', t: 100 }, opus: { label: 'Opus 5.5', t: 50 } });
  // 새 버전이 나왔다 (별칭으로 띄우니 새 버전으로 떴고, 그 응답을 봤다) → 이름이 따라간다 · 정해 둔 이름보다 본 이름이 이긴다
  assert.equal(noteModel(st, 'claude-sonnet-5-6', 200), true);
  assert.equal(noteModel(st, 'claude-fable-6', 300), true);
  assert.deepEqual(modelNames(st), { fable: 'Fable 6', opus: 'Opus 5.5', sonnet: 'Sonnet 5.6' });
});

test('계열마다 가장 최근에 본 것 — 옛 응답은 덮지 않는다 · 같은 이름이면 시각만 · 버전 없는 이름 · 모르는 계열은 적지 않는다', () => {
  const st = {};
  noteModel(st, 'claude-opus-5-5', 200);
  assert.equal(noteModel(st, 'claude-opus-4-8', 100), false, '더 옛 응답');
  assert.equal(modelNames(st).opus, 'Opus 5.5');
  assert.equal(noteModel(st, 'claude-opus-5-5', 300), false, '같은 이름 (바뀐 것은 아니다)');
  assert.equal(st.modelSeen.opus.t, 300);
  assert.equal(noteModel(st, 'claude-opus-5-6', 400), true, '새 버전이 나왔다');
  assert.equal(modelNames(st).opus, 'Opus 5.6');
  for (const [id, t] of [['opus', 500], ['gpt-9', 500], ['', 500], [null, 500], ['claude-opus-5-7', NaN], ['claude-opus-5-7', undefined]]) assert.equal(noteModel(st, id, t), false, `${id} · ${t}`);
  assert.equal(modelNames(st).opus, 'Opus 5.6');
  assert.equal(noteModel(st, 'claude-haiku-5-5', 1), true, '고를 수 없는 계열도 적어는 둔다');
  assert.deepEqual(Object.keys(modelNames(st)), ['fable', 'opus', 'sonnet'], '화면에 주는 것은 고를 수 있는 계열만');
});

test('데몬이 뜰 때: 저장해 둔 기록 요약에서 훑는다 (지금은 안 쓰는 계열의 이름도)', () => {
  const st = {
    transcripts: {
      a: { summary: { lastAssistant: { t: 300, model: 'claude-fable-5-2' } } },
      b: { summary: { lastAssistant: { t: 100, model: 'claude-opus-5-5' } } },
      c: { summary: { lastAssistant: null } },
      d: { summary: {} },
      e: {},
      f: null,
    },
  };
  seedModels(st);
  assert.deepEqual(modelNames(st), { fable: 'Fable 5.2', opus: 'Opus 5.5', sonnet: 'Sonnet 5.6' });
  assert.deepEqual(Object.keys(st.modelSeen), ['fable', 'opus']);
  seedModels({});
  seedModels(null);
});

test('다시 띄운 뒤 아직 응답이 없는 세션: 띄운 계열의 최근에 본 이름으로 (「Fable」이 아니라 「Fable 5.2」) · 모르면 계열 이름', () => {
  const cfg = buildConfig({ workspace: 'C:\\w' });
  const slot = { id: 'a', title: 'A', dir: 'a', order: 1, protected: false, model: 'auto', effort: 'auto', autocompact: { enabled: true, window: 'auto' } };
  const ent = { pid: 11, sessionId: 's1', status: 'idle', statusRaw: 'idle', version: '2.1.322' };
  const st = { wrapperPid: 900, claudePid: 11, claudeStartedAt: 2000, launchedSpec: { modelKey: 'fable', model: 'fable', effort: null, autocompact: { enabled: true, window: null, idle: 'on' } } };
  const view = (names, cur = null) => slotView({ slot, ent, live: { alive: true, verified: true, ppid: 900 }, wrapperAlive: true, st, mode: 'fable', cfg, cur, names }).actual;
  assert.equal(view({ fable: 'Fable 5.2', opus: 'Opus 5.5', sonnet: 'Sonnet' }).model, 'Fable 5.2');
  assert.equal(view(null).model, 'Fable');
  assert.equal(view({}).model, 'Fable');
  // 응답을 받은 뒤에는 기록의 이름 그대로
  const cur = { model: { label: 'Fable 5.3', family: 'fable' }, effort: null, ctx: 1000, lastAt: 3000 };
  assert.equal(view({ fable: 'Fable 5.2' }, cur).model, 'Fable 5.3');
});
