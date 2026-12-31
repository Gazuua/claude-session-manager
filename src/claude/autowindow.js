'use strict';
/* 자동 압축 기준 `auto` 가 실제로 몇 토큰인가 (SPEC 14.2 · FINDINGS 10.88)
 * Claude Code 는 2.1.334 부터 문맥 100만 모델의 auto 를 40만으로 잡는다 (약 36.7만에서 압축) — 그 전에는 100만이었다
 *   https://code.claude.com/docs/en/model-config#compaction-near-400k-on-a-1m-model
 * 탭의 상태 줄 · /context 의 % 도 이 기준에 대한 값이다 (2.1.336) — 화면의 문맥 막대가 그것과 같게 */
const fs = require('node:fs');
const path = require('node:path');
const { cmpVer } = require('./releases.js');
const { modelLabel } = require('./models.js');

const FULL = 1_000_000;
const AUTO = 400_000;
const AUTO_SINCE = '2.1.334';
const NONE = { all: null, models: {} };

/** 설정의 크기 값 → 토큰 수 · 'auto' · 모르는 값은 null */
const sizeOf = (v) => (v === 'auto' ? 'auto' : Number.isFinite(v) && v >= 100_000 ? Math.min(v, FULL) : null);

const cache = new Map(); // claudeHome → { key, saved } (파일이 그대로면 다시 읽지 않는다 — 상태를 읽을 때마다 부른다)

/** 사용자가 탭에서 /autocompact 로 저장해 둔 크기 (settings.json 읽기만) → { all, models: { 'Opus 5.6': 크기 } } */
function savedWindows(claudeHome) {
  const file = path.join(claudeHome, 'settings.json');
  let key;
  try {
    const s = fs.statSync(file);
    key = `${s.mtimeMs}:${s.size}`;
  } catch {
    return NONE;
  }
  const c = cache.get(claudeHome);
  if (c && c.key === key) return c.saved;
  let j;
  try {
    j = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return c ? c.saved : NONE; // 쓰는 중에 읽었다 — 다음에 다시
  }
  const models = {};
  for (const [id, v] of Object.entries((j && j.modelSettings) || {})) {
    const size = sizeOf(v && v.autoCompactWindow);
    if (size) models[modelLabel(id)] = size;
  }
  const saved = { all: sizeOf(j && j.autoCompactWindow), models };
  cache.set(claudeHome, { key, saved });
  return saved;
}

/** auto 로 뜬 세션의 실제 기준 (토큰)
 *  version = 그 세션의 Claude Code · model = 화면 이름 (Opus 5.6) · ctx = 지금 문맥 · saved = savedWindows */
function autoWindow({ version = null, model = null, ctx = null, saved = NONE } = {}) {
  const own = saved.models[model] || saved.all;
  if (own && own !== 'auto') return own;
  if (version && cmpVer(version, AUTO_SINCE) < 0) return FULL;
  return ctx > AUTO ? FULL : AUTO; // 40만을 넘긴 대화를 이어 띄우면 압축될 때까지 100만이다
}

module.exports = { savedWindows, autoWindow };
