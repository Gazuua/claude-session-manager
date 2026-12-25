'use strict';
/* 슬롯 목록 (SPEC 4 · 12): data/slots.json — 없으면 config.defaultSlots 로 만든다. 순서(order)가 곧 탭 순서
 * group = 묶음 이름 (SPEC 12.7 · 없으면 키 없음): 같이 움직이는 세션들 — 대시보드 「전체」 메뉴가 묶음 하나만 대상으로 할 수 있다
 * parked = 꺼 둠 (SPEC 12.4): 대시보드에서 끈 세션 — 켜기 전까지 재부팅 · 배치 · 빠진 세션 띄우기로도 띄우지 않는다 (없으면 false)
 * 폴더: 워크스페이스 기준 상대 경로 (`a` · `a/b/c` · 저장은 / · 2026-11-26 전에는 바로 아래만) · 실제 경로(realpath)로 다시 검사 (SPEC 12.1 · 15)
 *   진짜 폴더 = 실제 경로가 글자 그대로의 경로와 같다 — 중간 어디에도 링크 · 정션이 없고 워크스페이스 밖으로 나가지 않는다 */
const fs = require('node:fs');
const path = require('node:path');
const { ID_RE, MODEL_POLICIES, EFFORT_POLICIES, IDLE_COMPACT } = require('./config.js');
const { readJson, writeJsonAtomic } = require('./lib/store.js');
const { MAX_DEPTH, SEG_BAD, dirParts, normRel } = require('./lib/paths.js');

const lower = (p) => p.toLowerCase();
const slotsFile = (cfg) => path.join(cfg.dataDir, 'slots.json');
// 묶음 이름: 글자 · 숫자로 시작 · 글자 숫자 띄어쓰기 _ - · 20자까지 · 「전체」는 화면이 쓰는 이름이라 안 됨
const GROUP_RE = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,19}$/u;
const validGroupName = (g) => typeof g === 'string' && GROUP_RE.test(g) && g.trim() === g && g !== '전체';

/** 자동 압축 값 다듬기: 켬/끔 · 기준 · 쉴 때 압축 (없으면 on · config.js IDLE_COMPACT) */
const normAc = (ac = {}) => ({ enabled: ac.enabled !== false, window: ac.window || 'auto', idle: IDLE_COMPACT.includes(ac.idle) ? ac.idle : 'on' });

function newSlot({ id, title, dir, order, protected: prot = false, model = 'auto', effort = 'auto', autocompact = { enabled: true, window: 'auto' }, ultracode = false, parked = false }, now = Date.now()) {
  return { id, title, dir, order, protected: !!prot, model, effort, autocompact: normAc(autocompact), ...(ultracode ? { ultracode: true } : {}), ...(parked ? { parked: true } : {}), addedAt: new Date(now).toISOString() };
}

/** 꺼 둠을 켜거나 푼다 (새 레코드 · 풀면 키를 뺀다) */
function withParked(slot, on) {
  const { parked: _was, ...rest } = slot;
  return on ? { ...rest, parked: true } : rest;
}

/** 범위의 슬롯 (대시보드 「전체」 메뉴 · SPEC 12.7 · 12.8): 없으면 전체 · 글자 = 그 묶음 · { ids } = 화면에서 고른 세션들 (목록에 있는 것만 · 슬롯 순서대로)
 *  없는 묶음 · 아는 세션이 하나도 없는 고름이면 null */
function scopeSlots(slots, scope) {
  if (scope === undefined || scope === null) return slots;
  const ids = typeof scope === 'object' ? new Set(Array.isArray(scope.ids) ? scope.ids : []) : null;
  const list = slots.filter((s) => (ids ? ids.has(s.id) : s.group === scope));
  return list.length ? list : null;
}
/** 범위의 이름 (로그의 머리): 전체 · 묶음 이름 · 선택 */
const scopeLabel = (scope) => (scope === undefined || scope === null ? '전체' : typeof scope === 'object' ? '선택' : scope);
/** 범위가 틀렸을 때의 오류 이름 (없는 묶음 · 모르는 세션) */
const scopeError = (scope) => (scope && typeof scope === 'object' ? 'slots' : 'group');

function initSlots(cfg, now = Date.now()) {
  return cfg.defaultSlots.map((s, i) => newSlot({ ...s, dir: normRel(s.dir) || s.dir, order: i + 1 }, now)); // 하위 폴더는 / 로 적어 둔다 (a\b → a/b)
}

function validateSlot(s, cfg) {
  const p = [];
  if (!s || typeof s !== 'object') return ['객체 아님'];
  if (typeof s.id !== 'string' || !ID_RE.test(s.id)) p.push('id');
  if (typeof s.title !== 'string' || !ID_RE.test(s.title)) p.push('title');
  if (!dirParts(s.dir)) p.push('dir');
  if (!Number.isInteger(s.order) || s.order < 1) p.push('order');
  if (typeof s.protected !== 'boolean') p.push('protected');
  if (s.parked !== undefined && typeof s.parked !== 'boolean') p.push('parked');
  if (s.group !== undefined && !validGroupName(s.group)) p.push('group');
  if (!MODEL_POLICIES.includes(s.model)) p.push('model');
  if (!EFFORT_POLICIES.includes(s.effort)) p.push('effort');
  const ac = s.autocompact;
  if (!ac || typeof ac.enabled !== 'boolean' || !cfg.autocompactWindows.includes(ac.window) || (ac.idle !== undefined && !IDLE_COMPACT.includes(ac.idle))) p.push('autocompact');
  if (s.ultracode !== undefined && typeof s.ultracode !== 'boolean') p.push('ultracode'); // Claude Code 의 Ultracode (없으면 꺼짐 · SPEC 6.7)
  return p;
}

/** 관리 목록 파일이 있으면 읽어서 검사만 한다 (만들지도 고치지도 않는다 · npm run check) — 읽은 목록 · 파일이 없으면 null · 틀리면 던진다 */
function checkSlots(cfg) {
  return fs.existsSync(slotsFile(cfg)) ? loadSlots(cfg).slots : null;
}

/** 읽기 (없으면 만든다). 깨졌거나 값이 틀리면 던진다 — 슬롯 목록을 추측으로 고치지 않는다 */
function loadSlots(cfg, { now = Date.now() } = {}) {
  const file = slotsFile(cfg);
  const data = readJson(file, null);
  if (data === null) {
    const slots = initSlots(cfg, now);
    writeJsonAtomic(file, { version: 1, slots });
    return { slots, created: true };
  }
  const list = Array.isArray(data.slots) ? data.slots : null;
  if (!list) throw new Error(`${file}: slots 배열 없음`);
  const problems = [];
  const ids = new Set();
  const dirs = new Set();
  const titles = new Set();
  list.forEach((s, i) => {
    const bad = validateSlot(s, cfg);
    if (bad.length) problems.push(`slots[${i}]: ${bad.join(', ')}`);
    for (const [set, v, k] of [
      [ids, s.id, 'id'],
      [dirs, s.dir, 'dir'],
      [titles, s.title, 'title'],
    ]) {
      const key = typeof v === 'string' ? (k === 'dir' ? relKey(v) : lower(v)) : v;
      if (set.has(key)) problems.push(`slots[${i}].${k} 겹침`);
      set.add(key);
    }
  });
  if (list.length > cfg.maxSlots) problems.push(`슬롯 ${list.length}개 > maxSlots ${cfg.maxSlots}`);
  if (problems.length) throw new Error(`${file}:\n  - ${problems.join('\n  - ')}`);
  return { slots: [...list].sort((a, b) => a.order - b.order), created: false };
}

function saveSlots(cfg, slots) {
  const ordered = [...slots].sort((a, b) => a.order - b.order).map((s, i) => ({ ...s, order: i + 1 }));
  writeJsonAtomic(slotsFile(cfg), { version: 1, slots: ordered });
  return ordered;
}

const slotPath = (cfg, slot) => path.join(cfg.workspace, slot.dir);

function realOrNull(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

/* ───── 폴더 경로 (SPEC 12.1 · 2026-11-26 여러 단계) — 모양 검사(dirParts · normRel · MAX_DEPTH)는 lib/paths.js (설정 검사와 같은 규칙) ───── */

const SKIP_NAMES = new Set(['node_modules']); // 후보에서 뺄 이름 (점으로 시작하는 폴더도 뺀다)

const relKey = (dir) => lower(normRel(dir) || String(dir));

/** 워크스페이스 안의 진짜 폴더인가 (rel = '' 이면 워크스페이스 자신) — 실제 경로 = 글자 그대로의 경로 (링크 · 정션이 끼면 아니다) */
function realFolder(cfg, rel) {
  const parts = rel === '' ? [] : dirParts(rel);
  if (!parts) return false;
  const rootReal = realOrNull(cfg.workspace);
  if (!rootReal) return false;
  const real = realOrNull(path.join(cfg.workspace, ...parts));
  if (!real || lower(real) !== lower(path.join(rootReal, ...parts))) return false;
  try {
    return fs.statSync(real).isDirectory();
  } catch {
    return false;
  }
}

/** 후보가 될 수 있는 이름 (점 폴더 · node_modules · 못 쓰는 글자는 아니다) */
const listable = (name) => !name.startsWith('.') && !SKIP_NAMES.has(lower(name)) && !SEG_BAD.test(name);

/** 들어갈 하위 폴더가 있는가 (진짜 폴더 하나라도) */
function hasSub(cfg, rel) {
  if (rel.split('/').length >= MAX_DEPTH) return false;
  let ents;
  try {
    ents = fs.readdirSync(path.join(cfg.workspace, ...rel.split('/')), { withFileTypes: true });
  } catch {
    return false;
  }
  return ents.some((d) => d.isDirectory() && !d.isSymbolicLink() && listable(d.name));
}

/** 폴더 하나의 하위 폴더들 (SPEC 12.1): 진짜 폴더만 · 점 폴더 · node_modules · 링크 · 정션 · 파일은 뺀다
 *  → [{ name, dir(상대 경로), managed, sub(들어갈 하위 폴더가 있다) }] · parent 가 진짜 폴더가 아니면 null */
function folderChildren(cfg, slots, parent = '') {
  const rel = parent === '' ? '' : normRel(parent);
  if (rel === null || !realFolder(cfg, rel)) return null;
  if (rel && rel.split('/').length >= MAX_DEPTH) return [];
  const managed = new Set(slots.map((s) => relKey(s.dir)));
  let ents;
  try {
    ents = fs.readdirSync(rel ? path.join(cfg.workspace, ...rel.split('/')) : cfg.workspace, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const d of ents) {
    if (!d.isDirectory() || d.isSymbolicLink() || !listable(d.name)) continue;
    const dir = rel ? `${rel}/${d.name}` : d.name;
    if (!realFolder(cfg, dir)) continue;
    out.push({ name: d.name, dir, managed: managed.has(lower(dir)), sub: hasSub(cfg, dir) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** 슬롯으로 넣을 수 있는 폴더인가 → 저장할 모양 (마디를 /) · 아니면 null — 진짜 폴더 · 워크스페이스 자신이 아님 · 관리 중 아님 · 점 폴더 · node_modules 아님 */
function addableDir(cfg, slots, dir) {
  const rel = normRel(dir);
  if (!rel || !rel.split('/').every(listable)) return null;
  if (slots.some((s) => relKey(s.dir) === lower(rel))) return null;
  return realFolder(cfg, rel) ? rel : null;
}

/** 새 폴더 이름 (SPEC 12.5): 영문 · 숫자로 시작 · 영문 숫자 _ - 만 · 40자까지 — 경로가 될 글자(\\ / : . 띄어쓰기)는 받지 않는다 · Windows 예약 이름도 */
const NEW_FOLDER_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const RESERVED_RE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const validFolderName = (name) => typeof name === 'string' && NEW_FOLDER_RE.test(name) && !RESERVED_RE.test(name);

/** 빈 폴더를 만든다 (SPEC 12.5) — dir = 상대 경로 (`이름` · `a/b/이름`): 마지막 마디만 새로 · 그 위는 이미 있는 진짜 폴더여야 한다
 *  마지막 마디는 새 폴더 이름 규칙 (validFolderName) · 이미 있으면(대소문자 무시 · 파일이어도) 만들지 않는다 · 지우는 일은 어디에도 없다
 *  @returns {{ok: true} | {ok: false, error: 'name' | 'parent' | 'exists' | 'mkdir', code?: string}} */
function createFolder(cfg, dir) {
  const parts = dirParts(dir);
  if (!parts || !validFolderName(parts[parts.length - 1])) return { ok: false, error: 'name' };
  const name = parts[parts.length - 1];
  const parent = parts.slice(0, -1);
  if (!parent.every(listable)) return { ok: false, error: 'parent' };
  if (!realFolder(cfg, parent.join('/'))) return parent.length ? { ok: false, error: 'parent' } : { ok: false, error: 'mkdir', code: 'ENOENT' };
  const base = path.join(cfg.workspace, ...parent);
  let ents;
  try {
    ents = fs.readdirSync(base);
  } catch (e) {
    return { ok: false, error: 'mkdir', code: e.code || 'error' };
  }
  if (ents.some((n) => lower(n) === lower(name))) return { ok: false, error: 'exists' };
  try {
    fs.mkdirSync(path.join(base, name)); // 한 단계만 (recursive 아님)
  } catch (e) {
    return e.code === 'EEXIST' ? { ok: false, error: 'exists' } : { ok: false, error: 'mkdir', code: e.code || 'error' };
  }
  return { ok: true };
}

module.exports = { normAc, validGroupName, newSlot, withParked, scopeSlots, scopeLabel, scopeError, checkSlots, initSlots, validateSlot, loadSlots, saveSlots, slotPath, realFolder, folderChildren, addableDir, validFolderName, createFolder };
