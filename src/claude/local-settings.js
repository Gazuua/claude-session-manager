'use strict';
/* 세션 폴더의 Claude Code 설정 (`<폴더>/.claude/settings.local.json`) — 자동 압축 설정을 세션을 끄지 않고 바꾼다 (SPEC 6.3 · 6.6 · 2026-12-03)
 * Claude Code 는 설정 파일이 바뀌면 떠 있는 세션에도 바로 다시 읽는다 (2.1.335 · FINDINGS 10.69): 자동 압축 끔 · 기준(env) · 쉴 때 압축
 *   - 실행 옵션(--settings · --autocompact)은 이 파일보다 앞서서, 그것으로 띄운 세션은 이 파일로 못 바꾼다 → 띄울 때도 이 파일로만 준다
 *   - 세션은 폴더마다 하나라 이 파일이 그 세션의 설정이다 (손으로 띄운 claude 도 같은 값을 받는다)
 * 데몬이 다루는 키만 고치고 나머지(사용자의 권한 설정 등)는 그대로 둔다 · 기본값이면 키를 지운다 · 고칠 것이 없으면 파일을 만들지 않는다
 * 파일이 JSON 이 아니면 건드리지 않는다 (오류) */
const fs = require('node:fs');
const path = require('node:path');

const ENV_KEYS = ['CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS'];
const TOP_KEYS = ['autoCompactEnabled', 'idleCompaction'];

/** 기준 글자 → 토큰 수 글자 (200k → 200000 · 1m → 1000000 · auto · 모르는 것은 null) */
function windowValue(w) {
  const k = /^([1-9]\d{2})k$/i.exec(w || '');
  if (k) return String(Number(k[1]) * 1000);
  return /^1m$/i.test(w || '') ? '1000000' : null;
}

/** 실행 사양의 자동 압축 → 이 파일에 둘 값 (기본값은 넣지 않는다 — 켜짐 · auto · 쉴 때 압축 20만부터)
 *  쉴 때 압축 100k = 10만부터 (Claude Code 기본 20만 · FINDINGS 10.44) · off = 끔 */
function localOf(ac) {
  const out = {};
  const env = {};
  if (!ac || ac.enabled === false) out.autoCompactEnabled = false;
  else {
    const w = windowValue(ac.window);
    if (w) env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = w;
    if (ac.idle === 'off') out.idleCompaction = false;
    else if (ac.idle === '100k') env.CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS = '100000';
  }
  if (Object.keys(env).length) out.env = env;
  return out;
}

const fileOf = (dir) => path.join(dir, '.claude', 'settings.local.json');
/** 데몬이 다루는 값만 (견주기용) */
const managed = (o) => JSON.stringify([TOP_KEYS.map((k) => o[k] ?? null), ENV_KEYS.map((k) => (o.env && o.env[k]) ?? null)]);

/** 파일 글자 그대로 (없으면 null) */
function readRaw(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

const SWAP_TRIES = 3; // 바꿔 넣기 직전에 파일이 바뀌어 있으면 다시 읽어 합치는 횟수

/** 데몬이 다루는 키를 want 로 맞춘다 → { changed } · 파일이 JSON 이 아니면 throw (건드리지 않는다)
 *  이 파일에는 Claude Code 도 쓴다 (권한 「다시 묻지 않기」 등) — 읽은 뒤 바꿔 넣기 전에 Claude Code 가 쓴 것을 덮으면 그 설정이 사라진다
 *  → 바꿔 넣기 직전에 다시 읽어 처음 읽은 글자와 다르면 버리고 다시 읽어 합친다 (2026-12-04 · 리뷰)
 *    잠금을 같이 쓰는 것이 아니라 틈을 다 없애지는 못한다 — 다시 읽기와 이름 바꾸기 사이만 남는다 (임시 파일 쓰기 · 합치기 동안은 막는다)
 *  hooks.beforeSwap: 시험용 (바꿔 넣기 직전 — 그사이 남이 쓴 것을 흉내 낸다) */
function writeLocal(dir, want, hooks = {}) {
  const file = fileOf(dir);
  for (let i = 0; i < SWAP_TRIES; i++) {
    let raw;
    let cur = null;
    try {
      raw = readRaw(file);
      if (raw !== null) cur = JSON.parse(raw);
    } catch {
      throw Object.assign(new Error('settings.local.json'), { code: 'BAD_LOCAL' });
    }
    if (cur !== null && (typeof cur !== 'object' || Array.isArray(cur))) throw Object.assign(new Error('settings.local.json'), { code: 'BAD_LOCAL' });
    const next = { ...(cur || {}) };
    for (const k of TOP_KEYS) delete next[k];
    const env = { ...(next.env && typeof next.env === 'object' ? next.env : {}) };
    for (const k of ENV_KEYS) delete env[k];
    for (const k of TOP_KEYS) if (k in want) next[k] = want[k];
    Object.assign(env, want.env || {});
    if (Object.keys(env).length) next.env = env;
    else delete next.env;
    if (cur === null && !Object.keys(next).length) return { changed: false }; // 기본값뿐 — 파일을 만들지 않는다
    if (cur !== null && managed(cur) === managed(next)) return { changed: false }; // 다루는 값이 그대로면 쓰지 않는다 (쓰면 Claude Code 가 다시 읽는다)
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
    if (typeof hooks.beforeSwap === 'function') hooks.beforeSwap(i);
    let now;
    try {
      now = readRaw(file);
    } catch {
      now = undefined;
    }
    if (now !== raw) {
      fs.rmSync(tmp, { force: true }); // 그새 누가 고쳤다 — 그 위에 다시 합친다
      continue;
    }
    fs.renameSync(tmp, file);
    return { changed: true };
  }
  throw Object.assign(new Error('settings.local.json'), { code: 'BUSY_LOCAL' }); // 계속 바뀐다 — 이번에는 쓰지 않는다 (부르는 쪽이 알린다 · 보류)
}

module.exports = { localOf, writeLocal, windowValue };
