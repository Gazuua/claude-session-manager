'use strict';
/* 세션 목록 (~/.claude/sessions/<pid>.json · FINDINGS 3 · 10.2 · 10.4)
 * - <pid>.<hash>.key 파일은 열지 않는다 (이름이 숫자.json 인 것만)
 * - 필요한 필드만 꺼낸다: messagingSocketPath · pidDomain 은 버린다 (SPEC 15) · bridgeSessionId 는 형식이 맞을 때 rc 로만 (Remote Control 열기 링크)
 * - 살아 있는지는 pid 가 있고 실제 시작 시각이 procStart 와 같을 때만 (SPEC 18)
 * - 백그라운드 세션 (Claude Code 의 /bg · ← · claude --bg · FINDINGS 10.70): kind bg · jobId = 작업 번호 · spare = 미리 띄워 둔 빈 세션
 *   · parkedJobId = 탭의 claude 가 제 대화를 맡겨 둔 작업 (그 탭은 그 작업을 보여 주기만 한다) */
const fs = require('node:fs');
const path = require('node:path');
const { pidExists, queryProcesses } = require('../win/proc.js');
const { normDir } = require('../lib/paths.js');

// name · nameSource: 세션 이름과 누가 붙였나 (user = 사람 · derived = 아무도 안 붙임 — 폴더에서 딴 임시 이름) — 탭 제목으로 탭을 찾을 때 (SPEC 14.7)
const FIELDS = ['pid', 'sessionId', 'cwd', 'startedAt', 'procStart', 'version', 'kind', 'entrypoint', 'name', 'nameSource', 'status', 'statusUpdatedAt', 'updatedAt', 'waitingFor', 'jobId', 'parkedJobId', 'spare'];
const JOB_RE = /^[0-9a-f]{8}$/; // 백그라운드 작업 번호 (claude stop 에 넘긴다 — 이 모양만 받는다)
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
  // 백그라운드 세션의 값: 모양이 맞을 때만 남긴다
  for (const k of ['jobId', 'parkedJobId']) if (typeof o[k] !== 'string' || !JOB_RE.test(o[k])) delete o[k];
  if (o.spare !== true) delete o.spare;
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
      // 상태 값이 아예 없는 것은 막 뜬 세션이다 (파일을 만들고 곧 상태를 적는다 · 폴더가 바뀌는 순간에 읽으면 보인다) → 알리지 않는다
      if (!BUSY_LIKE.has(e.status) && e.status !== undefined) notices.push({ file: name, status: typeof e.status === 'string' ? e.status.slice(0, 40) : typeof e.status });
      e.statusRaw = e.status;
      e.status = 'busy';
    }
    entries.push(e);
  }
  return { entries, errors, notices };
}

/** 읽기 오류 가운데 이어지는 것만 고른다 — 파일이 써지는 순간에 읽으면 한 번은 깨져 보일 수 있다 (폴더가 바뀌면 바로 읽는다 · watchSessions)
 *  seen: Map(파일:오류 → 처음 본 때) 을 고쳐 쓴다 · holdMs 넘게 이어진 것만 돌려준다 */
function lastingErrors(seen, errors, t, holdMs = 10_000) {
  const keyOf = (e) => `${e.file}:${e.error}`;
  const keys = new Set(errors.map(keyOf));
  for (const k of [...seen.keys()]) if (!keys.has(k)) seen.delete(k);
  for (const k of keys) if (!seen.has(k)) seen.set(k, t);
  return errors.filter((e) => t - seen.get(keyOf(e)) >= holdMs);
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


/** 생존 확인 결과의 키: pid + 시작 시각 { pid, procStart }
 *  pid 만으로는 모자란다 — 끝난 세션의 목록 파일에 남은 pid 를 지금은 다른 탭의 셸이 쓰기도 한다. 한 점검에 둘을 같이 물으면 뒤의 답이 앞의 답을 덮었다 (FINDINGS 10.80) */
const liveKey = (e) => `${e.pid}:${e.procStart}`;

/** 살아 있는지 확인 (캐시: 한 번 확인한 pid + procStart 는 ttl 동안 다시 묻지 않는다 · 있는지는 매번) */
class Liveness {
  constructor({ query = queryProcesses, exists = pidExists, now = Date.now, ttlMs = 60_000 } = {}) {
    this.query = query;
    this.exists = exists;
    this.now = now;
    this.ttlMs = ttlMs;
    this.cache = new Map(); // pid → { start, name, ppid, at } — 그 pid 를 지금 쓰는 프로세스 (물은 쪽이 아니라 답 그대로)
    this.gone = new Map(); // liveKey → 마지막에 본 때 — 그 pid 를 지금은 다른 프로세스가 쓴다 (지난 목록 파일 · 닫힌 탭)
    this.lastError = null;
  }

  /** @returns {Promise<Map<string, {alive: boolean, verified: boolean, ppid: number|null, name: string|null}>>} 키는 liveKey */
  async check(entries) {
    const out = new Map();
    const need = [];
    const t = this.now();
    for (const e of entries) {
      const key = liveKey(e);
      if (!this.exists(e.pid)) {
        this.cache.delete(e.pid);
        this.gone.delete(key);
        out.set(key, { alive: false, verified: true, ppid: null, name: null });
        continue;
      }
      // 한 번 아니라고 확인한 것은 다시 묻지 않는다 — 그 pid 가 남의 것이 됐으면 그 세션은 다시 살아나지 않는다
      //   점검마다 다시 물으면 PowerShell 이 늘 뜨고, 못 물은 점검에서는 지난 세션이 「살아 있음」이 된다 (FINDINGS 10.80)
      if (this.gone.has(key)) {
        this.gone.set(key, t);
        out.set(key, { alive: false, verified: true, ppid: null, name: null, stale: true });
        continue;
      }
      const c = this.cache.get(e.pid);
      if (c && c.start === e.procStart && t - c.at < this.ttlMs) out.set(key, { alive: true, verified: true, ppid: c.ppid, name: c.name });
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
        const key = liveKey(e);
        if (!res) {
          // 확인하지 못함: 화면에는 살아 있게 보이되 verified=false (끄는 동작은 verified 만 받는다)
          // 부모 · 이름은 앞서 확인한 것 그대로 (같은 프로세스면 바뀌지 않는다) — 없는 것으로 주면 그 점검 동안 관리 탭의 세션이 「기존 탭」이 된다 (2026-12-22 리뷰)
          const c = this.cache.get(e.pid);
          const same = c && c.start === e.procStart;
          out.set(key, { alive: true, verified: false, ppid: same ? c.ppid : null, name: same ? c.name : null });
          continue;
        }
        const r = res.get(e.pid);
        if (r) this.cache.set(e.pid, { ...r, at: t });
        else this.cache.delete(e.pid);
        if (r && r.start === e.procStart) out.set(key, { alive: true, verified: true, ppid: r.ppid, name: r.name });
        else {
          if (r) this.gone.set(key, t); // 답에 없는 것(그새 끝남 · 못 읽음)은 기억하지 않는다
          out.set(key, { alive: false, verified: true, ppid: null, name: null, stale: true }); // pid 재사용 · 지난 목록 파일
        }
      }
    }
    // ttl 이 지난 항목은 어차피 다시 묻는다 — 지운다 (끝난 세션 · 래퍼 · 셸 pid 는 다시 넘어오지 않아 쌓였다 · 2026-12-02 리뷰)
    // 이번에 안 넘어온 것만으로는 지우지 않는다 (래퍼 · 셸 pid 를 번갈아 넘기는 점검이 있다)
    // 못 물은 점검에서는 두었다가 물어본 점검에서 지운다 (위의 「앞서 확인한 것」)
    if (!this.lastError) for (const [pid, c] of this.cache) if (t - c.at >= this.ttlMs) this.cache.delete(pid);
    for (const [key, at] of this.gone) if (t - at >= this.ttlMs) this.gone.delete(key); // 목록 파일이 없어져 안 넘어오는 것
    return out;
  }
}

/** 슬롯마다 그 폴더의 세션을 고른다 (SPEC 5 · 10.5)
 *  - 탭의 세션: 그 폴더에서 도는 대화형 세션 (백그라운드 세션이 아닌 것) — 여럿이면 가장 늦게 뜬 것 + 경고
 *    경고는 프로세스를 확인한 것만 센다 — 못 물은 점검에서는 지난 목록 파일도 살아 있는 것으로 온다 (Liveness · FINDINGS 10.80)
 *  - 백그라운드로 넘어간 대화 (FINDINGS 10.70): 그 폴더의 kind bg 세션 가운데 이 슬롯의 대화를 잇는 것만 —
 *      탭의 세션이 맡겨 둔 작업(parkedJobId = jobId) · 탭의 세션이 없으면 그 슬롯의 대화에서 갈라져 나온 것 (chainOf(슬롯 id) → 이어진 sessionId 들 · 필요할 때만 부른다)
 *    그 밖의 bg 세션(따로 시킨 백그라운드 작업 · 미리 띄워 둔 빈 세션 spare)은 슬롯의 세션으로 보지 않는다 — 전에는 폴더만 보고 잡아 「기존 탭」이 됐다
 *  @returns bySlot = 상태 · 기록을 볼 세션 (백그라운드로 넘어갔으면 그쪽) · tabs = 탭에 떠 있는 claude
 *           bg = 슬롯 → 'tab' (탭의 claude 가 그 세션을 보여 주는 중) · 'only' (탭 없이 돈다) · 'lost' (맡겨 둔 작업이 없어졌다 — 탭의 claude 는 빈 목록 화면) */
function matchSlots(slots, entries, live, workspace, chainOf = null) {
  const bySlot = new Map();
  const tabs = new Map();
  const bg = new Map();
  const warnings = [];
  const claimed = new Set();
  const late = (a, b) => (b.startedAt || 0) - (a.startedAt || 0);
  for (const s of slots) {
    const dir = normDir(path.join(workspace, s.dir));
    const mine = entries.filter((e) => e.entrypoint === 'cli' && !e.spare && normDir(e.cwd) === dir && live.get(liveKey(e))?.alive);
    const front = mine.filter((e) => e.kind !== 'bg').sort(late);
    const back = mine.filter((e) => e.kind === 'bg' && e.jobId).sort(late);
    const sure = front.filter((e) => live.get(liveKey(e)).verified).length;
    if (sure > 1) warnings.push({ slot: s.id, text: `같은 폴더 세션 ${sure}개` });
    const tab = front[0] || null;
    let job = null;
    if (tab && tab.parkedJobId) {
      job = back.find((e) => e.jobId === tab.parkedJobId) || null;
      bg.set(s.id, job ? 'tab' : 'lost');
    } else if (!tab && back.length && chainOf) {
      const chain = chainOf(s.id) || [];
      job = back.find((e) => chain.includes(e.sessionId)) || null;
      if (job) bg.set(s.id, 'only');
    }
    if (tab) tabs.set(s.id, tab);
    if (job || tab) bySlot.set(s.id, job || tab);
    for (const e of front) claimed.add(e.pid);
    if (job) claimed.add(job.pid);
  }
  const others = entries.filter((e) => !claimed.has(e.pid) && live.get(liveKey(e))?.alive);
  return { bySlot, tabs, bg, others, warnings };
}

/** 세션 목록 폴더를 지켜본다 — 파일이 생기거나 · 바뀌거나 · 없어지면 onChange (몰려 와도 debounceMs 에 한 번 · 파일은 열지 않는다)
 *  Claude Code 는 상태가 바뀔 때만 이 파일을 쓴다 (가만히 있는 20초 동안 0번 · FINDINGS 10.53) → 세션이 뜸 · 끝남 · 작업 중 · 쉼을 점검 주기보다 먼저 안다
 *  못 지켜보면(폴더 없음 · 오류) retryMs 뒤에 다시 건다 — 그동안은 점검 주기가 대신한다 → 그만 지켜보는 함수 */
function watchSessions(claudeHome, onChange, { debounceMs = 200, retryMs = 60_000, watch = fs.watch } = {}) {
  const dir = path.join(claudeHome, 'sessions');
  let w = null;
  let timer = null;
  let retry = null;
  let closed = false;
  const fire = () => {
    if (timer || closed) return;
    timer = setTimeout(() => {
      timer = null;
      if (!closed) onChange();
    }, debounceMs);
  };
  const drop = () => {
    try {
      if (w) w.close();
    } catch {
      // 이미 닫힘
    }
    w = null;
  };
  const rearm = () => {
    drop();
    if (closed || retry) return;
    retry = setTimeout(() => {
      retry = null;
      arm();
    }, retryMs);
    if (typeof retry.unref === 'function') retry.unref();
  };
  const arm = () => {
    if (closed) return;
    try {
      w = watch(dir, { persistent: false }, fire);
      w.on('error', rearm);
    } catch {
      rearm();
    }
  };
  arm();
  return () => {
    closed = true;
    clearTimeout(timer);
    clearTimeout(retry);
    drop();
  };
}

module.exports = { UUID_RE, JOB_RE, readSessionFiles, readSessionFile, lastingErrors, liveKey, Liveness, matchSlots, watchSessions };
