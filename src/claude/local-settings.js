'use strict';
/* 세션 폴더의 Claude Code 설정 (`<폴더>/.claude/settings.local.json`) — 자동 압축 설정을 세션을 끄지 않고 바꾼다 (SPEC 6.3 · 6.6 · 2026-12-03)
 * Claude Code 는 설정 파일이 바뀌면 떠 있는 세션에도 바로 다시 읽는다 (2.1.335 · FINDINGS 10.69): 자동 압축 끔 · 기준(env) · 쉴 때 압축
 *   - 실행 옵션(--settings · --autocompact)은 이 파일보다 앞서서, 그것으로 띄운 세션은 이 파일로 못 바꾼다 → 띄울 때도 이 파일로만 준다
 *   - 세션은 폴더마다 하나라 이 파일이 그 세션의 설정이다 (손으로 띄운 claude 도 같은 값을 받는다)
 * 데몬이 다루는 키만 고치고 나머지(사용자의 권한 설정 등)는 그대로 둔다 · 기본값이면 키를 지운다 · 고칠 것이 없으면 파일을 만들지 않는다
 * 파일이 JSON 이 아니면 건드리지 않는다 (오류)
 * 훅 하나도 여기에 둔다 (SPEC 8.4 · 2026-12-06): 압축이 시작될 때 데몬에 알리는 PreCompact 훅 (bin/hook.js) — 떠 있는 세션도 바로 읽는다 (2.1.337 · FINDINGS 10.72)
 *   넣고 빼는 것은 자동 압축 값과 따로다 (ensureHook · engine/hooks.js 가 부른다) · 남이 넣은 훅은 건드리지 않는다 */
const fs = require('node:fs');
const path = require('node:path');
const { renameRetry } = require('../lib/store.js');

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

/** 파일을 읽어 change 로 고친 것을 바꿔 넣는다 → { changed } · 파일이 JSON 이 아니면 throw (건드리지 않는다)
 *  change(지금 값) → 고친 값 (새 객체) · same(지금 값, 고친 값) → 다루는 값이 그대로인가 (그대로면 쓰지 않는다 — 쓰면 Claude Code 가 다시 읽는다)
 *  이 파일에는 Claude Code 도 쓴다 (권한 「다시 묻지 않기」 등) — 읽은 뒤 바꿔 넣기 전에 Claude Code 가 쓴 것을 덮으면 그 설정이 사라진다
 *  → 바꿔 넣기 직전에 다시 읽어 처음 읽은 글자와 다르면 버리고 다시 읽어 합친다 (2026-12-04 · 리뷰)
 *    잠금을 같이 쓰는 것이 아니라 틈을 다 없애지는 못한다 — 다시 읽기와 이름 바꾸기 사이만 남는다 (임시 파일 쓰기 · 합치기 동안은 막는다)
 *  hooks.beforeSwap: 시험용 (바꿔 넣기 직전 — 그사이 남이 쓴 것을 흉내 낸다) */
function swap(dir, change, same, hooks = {}) {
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
    const next = change(cur || {});
    if (cur === null && !Object.keys(next).length) return { changed: false }; // 기본값뿐 — 파일을 만들지 않는다
    if (cur !== null && same(cur, next)) return { changed: false }; // 다루는 값이 그대로면 쓰지 않는다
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
    renameRetry(tmp, file); // 백신 등이 잠깐 잡고 있으면 조금씩 기다려 다시 · 끝내 안 되면 임시 파일을 지우고 던진다 (남으면 git 이 무시하지 않는 이름이라 이 PC 의 경로가 커밋에 섞일 수 있다 · 2026-12-22 리뷰)
    return { changed: true };
  }
  throw Object.assign(new Error('settings.local.json'), { code: 'BUSY_LOCAL' }); // 계속 바뀐다 — 이번에는 쓰지 않는다 (부르는 쪽이 알린다 · 보류)
}

/** 자동 압축: 데몬이 다루는 키를 want 로 맞춘다 → { changed } (swap) */
function writeLocal(dir, want, hooks = {}) {
  const change = (cur) => {
    const next = { ...cur };
    for (const k of TOP_KEYS) delete next[k];
    const env = { ...(next.env && typeof next.env === 'object' ? next.env : {}) };
    for (const k of ENV_KEYS) delete env[k];
    for (const k of TOP_KEYS) if (k in want) next[k] = want[k];
    Object.assign(env, want.env || {});
    if (Object.keys(env).length) next.env = env;
    else delete next.env;
    return next;
  };
  return swap(dir, change, (cur, next) => managed(cur) === managed(next), hooks);
}

/* ───── 훅 (SPEC 8.4): 압축이 시작될 때 데몬에 알리는 훅 하나 ───── */
const HOOK_EVENT = 'PreCompact';
const HOOK_MARK = 'csm-hook'; // 데몬이 넣은 훅의 표시 (args 의 한 칸) — 이것으로 제 것을 알아본다

/** 데몬이 넣는 훅 항목: 셸을 거치지 않고 바로 실행한다 (args — 경로의 빈칸 · 셸 종류와 무관) · async = 압축이 이것을 기다리지 않는다 */
const hookEntry = ({ node, script, port, dataDir }) => ({ type: 'command', command: node, args: [script, HOOK_MARK, String(port), dataDir], timeout: 5, async: true });

const isOurs = (h) => !!h && typeof h === 'object' && h.type === 'command' && Array.isArray(h.args) && h.args.includes(HOOK_MARK);
const hasOurs = (g) => !!g && typeof g === 'object' && Array.isArray(g.hooks) && g.hooks.some(isOurs);
const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** 설정에 든 데몬의 훅들 (견주기용 · 어느 사건에 무엇이) */
const oursOf = (o) => JSON.stringify(Object.entries(plain(o.hooks) ? o.hooks : {}).flatMap(([ev, groups]) => (Array.isArray(groups) ? groups.filter(hasOurs).flatMap((g) => g.hooks.filter(isOurs).map((h) => [ev, g.hooks.length, h])) : [])));

/** 설정의 hooks 에서 데몬의 것을 빼고 entry 가 있으면 하나 넣는다 → 새 설정 (남의 훅 · 다른 키는 그대로) · hooks 가 모르는 모양이면 그대로 둔다 */
function withHook(o, entry) {
  if (o.hooks !== undefined && !plain(o.hooks)) return o;
  const out = {};
  for (const [ev, groups] of Object.entries(o.hooks || {})) {
    if (!Array.isArray(groups) || !groups.some(hasOurs)) {
      out[ev] = groups;
      continue;
    }
    const kept = groups.map((g) => (hasOurs(g) ? { ...g, hooks: g.hooks.filter((h) => !isOurs(h)) } : g)).filter((g) => !plain(g) || !Array.isArray(g.hooks) || g.hooks.length);
    if (kept.length) out[ev] = kept;
  }
  if (entry) {
    if (out[HOOK_EVENT] !== undefined && !Array.isArray(out[HOOK_EVENT])) return o;
    out[HOOK_EVENT] = [...(out[HOOK_EVENT] || []), { hooks: [entry] }];
  }
  const next = { ...o };
  if (Object.keys(out).length) next.hooks = out;
  else delete next.hooks;
  return next;
}

/** 그 폴더의 설정에 데몬의 훅을 entry 하나로 맞춘다 (null = 뺀다) → { changed } · 이미 그대로면 쓰지 않는다 (swap) */
function ensureHook(dir, entry, hooks = {}) {
  return swap(dir, (cur) => withHook(cur, entry), (cur, next) => oursOf(cur) === oursOf(next), hooks);
}

module.exports = { localOf, writeLocal, windowValue, hookEntry, withHook, ensureHook };
