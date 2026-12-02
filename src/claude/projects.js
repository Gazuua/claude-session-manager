'use strict';
/* 기록 파일 찾기 (~/.claude/projects/<폴더>/<sessionId>.jsonl · FINDINGS 4 · 10.4)
 * 폴더 이름 규칙을 코드에 박지 않는다 — 기록 파일마다 앞부분의 "cwd" · "entrypoint" 필드만 본다 (대화 내용은 보지 않음)
 * 기록 폴더 하나를 여러 폴더가 같이 쓸 수 있다: Claude Code 는 영문 · 숫자 밖의 글자를 모두 - 로 바꿔 이름을 짓는다
 *   (my_app · my-app · a\b · a-b · 길이가 같은 한글 이름 → 같은 기록 폴더 · 2026-12-02 리뷰) → 폴더째가 아니라 파일마다 cwd 를 견준다 */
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

/** 그 폴더(cwd)의 기록 파일들 — projects 아래 모든 기록 가운데 앞부분 cwd 가 같은 것만 */
function* filesOf(claudeHome, dir) {
  const root = path.join(claudeHome, 'projects');
  const want = normDir(dir);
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
      if (h.cwd && normDir(h.cwd) === want) yield { file, sessionId: n.slice(0, -6), entrypoint: h.entrypoint };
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

module.exports = { findTranscript, hasConversation, latestSession };
