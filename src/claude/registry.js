'use strict';
/* 세션 목록 (~/.claude/sessions/<pid>.json · FINDINGS 3 · 10.2 · 10.4)
 * - <pid>.<hash>.key 파일은 열지 않는다 (이름이 숫자.json 인 것만)
 * - 필요한 필드만 꺼낸다: messagingSocketPath · pidDomain 은 버린다 (SPEC 15) · bridgeSessionId 는 형식이 맞을 때 rc 로만 (Remote Control 열기 링크)
 * - 살아 있는지는 pid 가 있고 실제 시작 시각이 procStart 와 같을 때만 (SPEC 18) */
const fs = require('node:fs');
const path = require('node:path');
const { pidExists, queryProcesses } = require('../win/proc.js');
const { normDir } = require('../lib/paths.js');

const FIELDS = ['pid', 'sessionId', 'cwd', 'startedAt', 'procStart', 'version', 'kind', 'entrypoint', 'name', 'status', 'statusUpdatedAt', 'updatedAt', 'waitingFor'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RC_RE = /^session_[A-Za-z0-9]{8,64}$/;

function pick(j) {
  const o = {};
  for (const k of FIELDS) if (j[k] !== undefined) o[k] = j[k];
  // 답 대기 이유 (status "waiting" 일 때 · Claude Code 가 정한 이름표: input needed · dialog open … · 대화 내용 아님 · FINDINGS 10.23)
  if (typeof o.waitingFor === 'string') o.waitingFor = o.waitingFor.slice(0, 40);
  else delete o.waitingFor;
  // Remote Control 로 그 세션 열기 (claude.ai/code/<id> · 사용자 요청 2026-11-12) — 형식이 맞을 때만 rc 로 남긴다
  if (typeof j.bridgeSessionId === 'string' && RC_RE.test(j.bridgeSessionId)) o.rc = j.bridgeSessionId;
  return o;
}

/** 형식이 맞는지 — 틀리면 그 파일은 쓰지 않는다 (Claude Code 업데이트로 형식이 바뀌었을 수 있음 · SPEC 18)
 *  status 는 따로: busy · idle 이 아닌 값은 버리지 않고 「작업 중」으로 본다 (아래 readSessionFiles · FINDINGS 10.20)
 *  — 파일을 버리면 그 슬롯이 「안 떠 있음」으로 보여, 살아 있는 세션 옆에 같은 대화를 또 띄울 수 있다 */
function checkEntry(e) {
  const p = [];
  if (!Number.isInteger(e.pid) || e.pid <= 0) p.push('pid');
  if (typeof e.sessionId !== 'string' || !UUID_RE.test(e.sessionId)) p.push('sessionId');
  if (typeof e.cwd !== 'string' || !path.isAbsolute(e.cwd)) p.push('cwd');
  if (typeof e.procStart !== 'string' || !/^\d{10,20}$/.test(e.procStart)) p.push('procStart');
  return p;
}

const KNOWN_STATUS = new Set(['busy', 'idle']);
// 아는 값 (작업 중으로 보고 statusRaw 로 구분 · 경고 안 함): 사용자 답을 기다림 · 턴은 끝났지만 백그라운드 셸이 돎 (FINDINGS 10.20 · 10.23)
const BUSY_LIKE = new Set(['waiting', 'shell']);

/** @returns {{entries: object[], errors: {file: string, error: string}[]}} */
function readSessionFiles(claudeHome) {
  const dir = path.join(claudeHome, 'sessions');
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return { entries: [], errors: [], notices: [] };
    throw e;
  }
  const entries = [];
  const errors = [];
  const notices = []; // status 가 처음 보는 값 (작업 중으로 봄)
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue;
    let j;
    try {
      j = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') continue; // 읽는 사이에 지워짐 (세션 종료)
      errors.push({ file: name, error: 'parse' });
      continue;
    }
    const e = pick(j);
    const bad = checkEntry(e);
    if (bad.length) {
      errors.push({ file: name, error: `fields: ${bad.join(',')}` });
      continue;
    }
    if (!KNOWN_STATUS.has(e.status)) {
      if (!BUSY_LIKE.has(e.status)) notices.push({ file: name, status: typeof e.status === 'string' ? e.status.slice(0, 40) : typeof e.status });
      e.statusRaw = e.status;
      e.status = 'busy';
    }
    entries.push(e);
  }
  return { entries, errors, notices };
}

/** 세션 목록 파일 하나 (필요한 필드만) */
function readSessionFile(claudeHome, pid) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(claudeHome, 'sessions', `${pid}.json`), 'utf8'));
    const o = {};
    for (const k of FIELDS) if (j[k] !== undefined) o[k] = j[k];
    return o;
  } catch {
    return null;
  }
}


/** 살아 있는지 확인 (캐시: 한 번 확인한 pid + procStart 는 ttl 동안 다시 묻지 않는다 · 있는지는 매번) */
class Liveness {
  constructor({ query = queryProcesses, exists = pidExists, now = Date.now, ttlMs = 60_000 } = {}) {
    this.query = query;
    this.exists = exists;
    this.now = now;
    this.ttlMs = ttlMs;
    this.cache = new Map(); // pid → { start, name, ppid, at }
    this.lastError = null;
  }

  /** @returns {Promise<Map<number, {alive: boolean, verified: boolean, ppid: number|null, name: string|null}>>} */
  async check(entries) {
    const out = new Map();
    const need = [];
    const t = this.now();
    for (const e of entries) {
      if (!this.exists(e.pid)) {
        this.cache.delete(e.pid);
        out.set(e.pid, { alive: false, verified: true, ppid: null, name: null });
        continue;
      }
      const c = this.cache.get(e.pid);
      if (c && c.start === e.procStart && t - c.at < this.ttlMs) out.set(e.pid, { alive: true, verified: true, ppid: c.ppid, name: c.name });
      else need.push(e);
    }
    if (need.length) {
      let res = null;
      try {
        res = await this.query(need.map((e) => e.pid));
        this.lastError = null;
      } catch (err) {
        this.lastError = String(err && err.message ? err.message : err);
      }
      for (const e of need) {
        if (!res) {
          // 확인하지 못함: 화면에는 살아 있게 보이되 verified=false (끄는 동작은 verified 만 받는다)
          out.set(e.pid, { alive: true, verified: false, ppid: null, name: null });
          continue;
        }
        const r = res.get(e.pid);
        if (r && r.start === e.procStart) {
          this.cache.set(e.pid, { ...r, at: t });
          out.set(e.pid, { alive: true, verified: true, ppid: r.ppid, name: r.name });
        } else {
          this.cache.delete(e.pid);
          out.set(e.pid, { alive: false, verified: true, ppid: null, name: null, stale: true }); // pid 재사용 · 지난 목록 파일
        }
      }
    }
    return out;
  }
}

/** 슬롯마다 그 폴더에서 도는 대화형 세션을 고른다. 같은 폴더에 여럿이면 가장 늦게 뜬 것 + 경고 */
function matchSlots(slots, entries, live, workspace) {
  const bySlot = new Map();
  const warnings = [];
  const claimed = new Set();
  for (const s of slots) {
    const dir = normDir(path.join(workspace, s.dir));
    const mine = entries
      .filter((e) => e.entrypoint === 'cli' && normDir(e.cwd) === dir && live.get(e.pid)?.alive)
      .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    if (mine.length > 1) warnings.push({ slot: s.id, text: `같은 폴더 세션 ${mine.length}개` });
    if (mine[0]) {
      bySlot.set(s.id, mine[0]);
      for (const e of mine) claimed.add(e.pid);
    }
  }
  const others = entries.filter((e) => !claimed.has(e.pid) && live.get(e.pid)?.alive);
  return { bySlot, others, warnings };
}

module.exports = { UUID_RE, readSessionFiles, readSessionFile, Liveness, matchSlots };
