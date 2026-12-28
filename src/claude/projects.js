'use strict';
/* 기록 파일 찾기 (~/.claude/projects/<폴더>/<sessionId>.jsonl · FINDINGS 4 · 10.4)
 * 폴더 이름 규칙을 코드에 박지 않는다 — 기록 파일마다 앞부분의 "cwd" · "entrypoint" 필드만 본다 (대화 내용은 보지 않음)
 * 기록 폴더 하나를 여러 폴더가 같이 쓸 수 있다: Claude Code 는 영문 · 숫자 밖의 글자를 모두 - 로 바꿔 이름을 짓는다
 *   (my_app · my-app · a\b · a-b · 길이가 같은 한글 이름 → 같은 기록 폴더 · 2026-12-02 리뷰) → 폴더째가 아니라 파일마다 cwd 를 견준다
 * 예외 하나 — 옮긴 기록 (FINDINGS 10.80): 폴더를 옮기며 기록 폴더 이름도 바꾸면 기록 앞부분의 cwd 는 옛 경로로 남는다
 *   → cwd 가 제 기록 폴더 이름과 안 맞는 기록만 폴더 이름으로 짝짓는다 (claude --resume 도 폴더 이름으로 찾는다 · 규칙이 바뀌면 이 예외만 안 걸린다) */
const fs = require('node:fs');
const path = require('node:path');
const { normDir } = require('../lib/paths.js');
const { UUID_RE } = require('./registry.js');

/** projects/*\/<sessionId>.jsonl 을 찾는다 (hint = 지난번 찾은 경로) */
function findTranscript(claudeHome, sessionId, hint = null) {
  if (typeof sessionId !== 'string' || !UUID_RE.test(sessionId)) return null;
  if (hint && path.basename(hint) === `${sessionId}.jsonl` && fs.existsSync(hint)) return hint;
  const root = path.join(claudeHome, 'projects');
  let dirs;
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const f = path.join(root, d.name, `${sessionId}.jsonl`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

const HEAD_FIRST = 16 * 1024; // 보통 여기 안에 둘 다 있다
const HEAD_MAX = 256 * 1024;
const HEADS_KEEP = 20_000;
const heads = new Map(); // 기록 파일 → { cwd, entrypoint } (앞부분은 안 바뀐다 · 다 읽은 것만 기억)

/** 기록 파일 앞부분의 cwd · entrypoint (cli = 대화형 · sdk-cli = print) — 필드만 찾는다 (내용은 보지 않음) */
function headOf(file) {
  const hit = heads.get(file);
  if (hit) return hit;
  let r = { cwd: null, entrypoint: null };
  let done = false;
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    for (const size of [HEAD_FIRST, HEAD_MAX]) {
      const buf = Buffer.alloc(size);
      const got = fs.readSync(fd, buf, 0, size, 0);
      const s = buf.toString('utf8', 0, got);
      const c = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(s);
      const e = /"entrypoint":"([a-z-]{1,20})"/.exec(s);
      r = { cwd: c ? JSON.parse(`"${c[1]}"`) : null, entrypoint: e ? e[1] : null };
      done = (!!r.cwd && !!r.entrypoint) || got === HEAD_MAX; // 아직 짧은 파일은 다음에 다시 읽는다 (줄이 더 붙는다)
      if (done || got < size) break;
    }
  } catch {
    r = { cwd: null, entrypoint: null };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  if (done && r.cwd) {
    if (heads.size >= HEADS_KEEP) heads.clear();
    heads.set(file, r);
  }
  return r;
}

/** Claude Code 가 그 폴더의 기록을 두는 폴더 이름 (소문자) · 너무 길면(뒤에 해시가 붙는다) null */
function projectName(dir) {
  const n = path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-');
  return n.length > 200 ? null : n.toLowerCase();
}

/** 이 폴더(dir)로 옮겨 온 기록인가 — 기록 폴더 이름은 dir 의 것인데 앞부분 cwd 는 다른 곳 (name = projectName(dir))
 *  이름이 같아지는 옆 폴더(my_app · my-app)의 것은 아니다: 마지막 마디가 글자만 다르고 이름이 같으면 그 옆 폴더에서 온 것으로 본다 */
function movedHere(cwd, dir, name) {
  if (projectName(cwd) === name) return false;
  const [a, b] = [cwd, dir].map((p) => path.basename(path.resolve(p)).toLowerCase());
  return a === b || a.replace(/[^a-z0-9]/g, '-') !== b.replace(/[^a-z0-9]/g, '-');
}

/** 그 폴더(cwd)의 기록 파일들 — projects 아래 모든 기록 가운데 앞부분 cwd 가 같은 것 · 이 폴더로 옮겨 온 것 */
function* filesOf(claudeHome, dir) {
  const root = path.join(claudeHome, 'projects');
  const want = normDir(dir);
  const name = projectName(dir);
  let dirs;
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const p = path.join(root, d.name);
    let names;
    try {
      names = fs.readdirSync(p);
    } catch {
      continue; // 사이에 지워짐
    }
    for (const n of names) {
      if (!n.endsWith('.jsonl') || !UUID_RE.test(n.slice(0, -6))) continue;
      const file = path.join(p, n);
      const h = headOf(file);
      if (h.cwd && (normDir(h.cwd) === want || (name && d.name.toLowerCase() === name && movedHere(h.cwd, dir, name)))) yield { file, sessionId: n.slice(0, -6), entrypoint: h.entrypoint };
    }
  }
}

/** 그 폴더에서 한 대화가 있는지 (새 슬롯 첫 실행이면 --session-id 로 새로 시작 · SPEC 6.4) */
function hasConversation(claudeHome, dir) {
  return !filesOf(claudeHome, dir).next().done;
}

/** 그 폴더의 가장 최근 대화 (수정 시각 순 · 대화형(cli)을 먼저 · 없으면 print 모드(sdk-cli))
 *  --continue 대신 쓴다: --continue 는 무엇을 이을지 불투명하고, print 모드 대화만 있는 폴더에서는 바로 끝났다 (FINDINGS 10.11) */
function latestSession(claudeHome, dir) {
  const files = [];
  for (const f of filesOf(claudeHome, dir)) {
    try {
      files.push({ ...f, mtime: fs.statSync(f.file).mtimeMs });
    } catch {
      // 사이에 지워짐
    }
  }
  files.sort((a, b) => b.mtime - a.mtime);
  return files.find((f) => f.entrypoint === 'cli') || files.find((f) => f.entrypoint) || null;
}

/* ───── 백그라운드로 넘어간 대화 (Claude Code 의 /bg · ← · FINDINGS 10.70) ─────
 * 세션을 백그라운드로 보내면 대화가 새 sessionId 로 갈라지고, 원래 기록 끝에 {"type":"continued-in","continuedInSessionId":…} 줄이 남는다
 * 넘어간 쪽은 일을 하기 전에는 기록 파일이 없거나 이름표 줄뿐이고, 한 번이라도 일하면 대화 전체가 든 제 기록 파일이 생긴다
 * → 원래 ID 로 이으면 갈라지기 전의 옛 대화가 뜬다 (claude --continue 는 넘어간 쪽을 연다) — 이어 갈 대화를 여기서 따라가 찾는다 */
const TAIL_MAX = 512 * 1024; // 끝에서 이만큼만 본다 (표지 뒤에는 짧은 줄 몇 개뿐이다 · 더 뒤에 있으면 그 뒤로 대화가 이어진 것)
const CONT_MARK = Buffer.from('"type":"continued-in"');
const TURN_RE = /^(user|assistant)$/;
const conts = new Map(); // 기록 파일 → { size, mtime, next } (안 바뀐 파일은 다시 읽지 않는다)

/** 그 기록의 대화가 넘어간 곳 (sessionId) — 표지 뒤로 이 대화에서 주고받은 말이 없을 때만 · 없으면 null
 *  줄의 종류와 넘어간 ID 만 본다 (대화 내용은 꺼내지 않는다) */
function continuedIn(file) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return null;
  }
  const hit = conts.get(file);
  if (hit && hit.size === st.size && hit.mtime === st.mtimeMs) return hit.next;
  let next = null;
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const len = Math.min(st.size, TAIL_MAX);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    const at = buf.lastIndexOf(CONT_MARK);
    if (at !== -1) {
      const from = buf.lastIndexOf(10, at) + 1; // 그 줄의 처음
      const lines = buf.toString('utf8', from).split('\n').filter(Boolean);
      const mark = JSON.parse(lines[0]);
      const id = mark && mark.type === 'continued-in' ? mark.continuedInSessionId : null;
      const went = lines.slice(1).some((l) => {
        try {
          return TURN_RE.test(JSON.parse(l).type);
        } catch {
          return false; // 써지는 중인 마지막 줄
        }
      });
      if (typeof id === 'string' && UUID_RE.test(id) && !went) next = id;
    }
  } catch {
    next = null; // 못 읽으면 넘어가지 않은 것으로 (원래 대화를 잇는다)
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  if (conts.size >= HEADS_KEEP) conts.clear();
  conts.set(file, { size: st.size, mtime: st.mtimeMs, next });
  return next;
}

/** 그 대화에서 이어진 sessionId 들 [그 ID, 넘어간 곳, 거기서 또 넘어간 곳 …] — 넘어간 쪽에 기록이 아직 없어도 넣는다 (떠 있는 백그라운드 세션을 알아볼 때) */
function chainOf(claudeHome, sessionId) {
  const chain = [];
  let cur = sessionId;
  while (typeof cur === 'string' && UUID_RE.test(cur) && !chain.includes(cur) && chain.length < 16) {
    chain.push(cur);
    const f = findTranscript(claudeHome, cur);
    cur = f ? continuedIn(f) : null;
  }
  return chain;
}

/** 이어 갈 대화: 그 대화가 백그라운드로 넘어가 거기서 일이 더 진행됐으면 넘어간 쪽 (끝까지 따라간다) · 아니면 그 ID 그대로
 *  넘어간 쪽에 대화가 든 기록이 없으면(일한 적 없음) 원래 것 — 그 ID 로 이으면 빈 대화가 뜬다 */
function resolveSession(claudeHome, sessionId) {
  let best = sessionId;
  for (const id of chainOf(claudeHome, sessionId).slice(1)) {
    const f = findTranscript(claudeHome, id);
    if (!f || !headOf(f).cwd) break;
    best = id;
  }
  return best;
}

module.exports = { findTranscript, headOf, projectName, hasConversation, latestSession, continuedIn, chainOf, resolveSession };
