'use strict';
/* 기록 파일 찾기 (~/.claude/projects/<폴더>/<sessionId>.jsonl · FINDINGS 4 · 10.4)
 * 폴더 이름 규칙을 코드에 박지 않는다 — 폴더마다 기록 앞부분의 "cwd" · "entrypoint" 필드만 본다 (대화 내용은 보지 않음) */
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

const projCwd = new Map(); // projects 아래 폴더 → 그 기록들의 cwd (한 번 읽으면 기억)

/** projects 아래 폴더 하나의 cwd: 기록 파일 앞부분에서 "cwd" 필드만 찾는다 (내용은 보지 않음) */
function projectCwd(dirPath) {
  if (projCwd.has(dirPath)) return projCwd.get(dirPath);
  let cwd = null;
  let names = [];
  try {
    names = fs.readdirSync(dirPath).filter((n) => n.endsWith('.jsonl'));
  } catch {
    // 없으면 null
  }
  for (const n of names.slice(0, 3)) {
    let fd;
    try {
      fd = fs.openSync(path.join(dirPath, n), 'r');
      const buf = Buffer.alloc(256 * 1024);
      const got = fs.readSync(fd, buf, 0, buf.length, 0);
      const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(buf.toString('utf8', 0, got));
      if (m) cwd = JSON.parse(`"${m[1]}"`);
    } catch {
      // 다음 파일
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
    if (cwd) break;
  }
  if (cwd) projCwd.set(dirPath, cwd);
  return cwd;
}

/** 그 폴더에서 한 대화가 있는지 (새 슬롯 첫 실행이면 --session-id 로 새로 시작 · SPEC 6.4) */
function hasConversation(claudeHome, dir) {
  const root = path.join(claudeHome, 'projects');
  const want = normDir(dir);
  let dirs;
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const p = path.join(root, d.name);
    const c = projectCwd(p);
    if (c && normDir(c) === want) return true;
  }
  return false;
}

/** 그 폴더의 가장 최근 대화 (수정 시각 순 · 대화형(cli)을 먼저 · 없으면 print 모드(sdk-cli))
 *  --continue 대신 쓴다: --continue 는 무엇을 이을지 불투명하고, print 모드 대화만 있는 폴더에서는 바로 끝났다 (FINDINGS 10.11) */
function latestSession(claudeHome, dir) {
  const root = path.join(claudeHome, 'projects');
  const want = normDir(dir);
  const files = [];
  let dirs;
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const p = path.join(root, d.name);
    const c = projectCwd(p);
    if (!c || normDir(c) !== want) continue;
    for (const n of fs.readdirSync(p)) {
      if (!n.endsWith('.jsonl') || !UUID_RE.test(n.slice(0, -6))) continue;
      try {
        files.push({ file: path.join(p, n), sessionId: n.slice(0, -6), mtime: fs.statSync(path.join(p, n)).mtimeMs });
      } catch {
        // 사이에 지워짐
      }
    }
  }
  files.sort((a, b) => b.mtime - a.mtime);
  let sdk = null;
  for (const f of files) {
    const ep = entrypointOf(f.file);
    if (ep === 'cli') return { ...f, entrypoint: ep };
    if (!sdk && ep) sdk = { ...f, entrypoint: ep };
  }
  return sdk;
}

/** 기록 앞부분의 entrypoint (cli = 대화형 · sdk-cli = print) — 내용은 보지 않는다 */
function entrypointOf(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(256 * 1024);
    const got = fs.readSync(fd, buf, 0, buf.length, 0);
    const m = /"entrypoint":"([a-z-]{1,20})"/.exec(buf.toString('utf8', 0, got));
    return m ? m[1] : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

module.exports = { findTranscript, hasConversation, latestSession };
