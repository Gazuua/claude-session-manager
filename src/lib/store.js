'use strict';
/* 파일 저장 (SPEC 16): 임시 파일에 먼저 쓰고 이름을 바꾼다 — 쓰다가 꺼져도 반쯤 쓴 파일이 남지 않는다.
 * 이벤트 로그는 한 줄에 JSON 하나 · 크기가 넘으면 events.1.jsonl … 로 밀어낸다 (대화 내용은 넣지 않는다 · SPEC 15) */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Windows: 읽는 쪽 · 백신이 잠깐 잡고 있으면 EPERM · EBUSY · EACCES — 조금씩 기다리며 다시 시도 */
function renameRetry(from, to) {
  let last;
  for (let i = 0; i < 8; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      last = e;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) break;
      sleepSync(15 * (i + 1));
    }
  }
  try {
    fs.unlinkSync(from);
  } catch {
    // 임시 파일 정리 실패는 무시 (다음 쓰기와 이름이 겹치지 않는다)
  }
  throw last;
}

function writeFileAtomic(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  const fd = fs.openSync(tmp, 'w');
  try {
    try {
      fs.writeSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch (e) {
    fs.rmSync(tmp, { force: true }); // 못 쓴 임시 파일을 남기지 않는다 (디스크가 꽉 찬 동안 점검마다 하나씩 쌓였다 · 2026-12-22 리뷰)
    throw e;
  }
  renameRetry(tmp, file);
}

const writeJsonAtomic = (file, obj) => writeFileAtomic(file, `${JSON.stringify(obj, null, 2)}\n`);

/** 없으면 fallback · 깨졌으면 EBADJSON 을 던진다 (조용히 빈 값으로 바꾸지 않는다) */
function readJson(file, fallback) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
  try {
    return JSON.parse(text.replace(/^﻿/, ''));
  } catch (e) {
    const err = new Error(`JSON 파싱 실패: ${file}: ${e.message}`);
    err.code = 'EBADJSON';
    throw err;
  }
}

/** 깨진 파일은 옆에 남겨 두고(.corrupt-<시각>) fallback 으로 — 사람이 나중에 볼 수 있게 */
function readJsonOrQuarantine(file, fallback, onWarn = () => {}) {
  try {
    return readJson(file, fallback);
  } catch (e) {
    if (e.code !== 'EBADJSON') throw e;
    const keep = `${file}.corrupt-${Date.now()}`;
    try {
      fs.renameSync(file, keep);
    } catch {
      // 옮기지 못해도 fallback 으로 계속
    }
    onWarn(`${path.basename(file)} 깨짐 → ${path.basename(keep)}`);
    return fallback;
  }
}

/* ───── 이벤트 로그 ───── */
class EventLog {
  /** @param {string} file events.jsonl · maxBytes 넘으면 회전 · keep = 남길 옛 파일 수 */
  constructor(file, { maxBytes = 2 * 1024 * 1024, keep = 2, now = Date.now } = {}) {
    this.file = file;
    this.maxBytes = maxBytes;
    this.keep = keep;
    this.now = now;
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  old(n) {
    return this.file.replace(/\.jsonl$/, `.${n}.jsonl`);
  }

  rotateIfNeeded(adding) {
    let size = 0;
    try {
      size = fs.statSync(this.file).size;
    } catch {
      return;
    }
    if (size + adding <= this.maxBytes) return;
    for (let n = this.keep; n >= 1; n--) {
      const from = n === 1 ? this.file : this.old(n - 1);
      try {
        if (n === this.keep) fs.rmSync(this.old(n), { force: true });
        fs.renameSync(from, this.old(n));
      } catch {
        // 없는 단계는 건너뜀
      }
    }
  }

  /** ev = { kind, level?, action, slot?, text? } → 시각(t) · 번호(id)를 붙여 쓴다
   *  파일에 못 써도 던지지 않는다 (백신 등이 잠깐 잡음 — 던지면 점검이 멈추고 그 점검에 읽은 기록 줄을 잃는다 · 2026-12-02 리뷰):
   *  못 쓴 줄을 세어 두었다가 다음에 쓸 수 있을 때 「로그 쓰기 실패」 한 줄 · 듣는 쪽(알림)에는 그대로 넘긴다 */
  append(ev) {
    const rec = { t: this.now(), id: crypto.randomBytes(5).toString('hex'), level: 'info', ...ev };
    const line = `${JSON.stringify(rec)}\n`;
    let ok = true;
    try {
      this.rotateIfNeeded(Buffer.byteLength(line));
      fs.appendFileSync(this.file, line);
    } catch (e) {
      ok = false;
      this.lost = { n: ((this.lost && this.lost.n) || 0) + 1, code: e.code || 'error' };
    }
    for (const fn of this.listeners || []) {
      try {
        fn(rec);
      } catch {
        // 받는 쪽(알림)의 오류가 로그 쓰기를 막지 않는다
      }
    }
    if (ok && this.lost) {
      const { n, code } = this.lost;
      this.lost = null;
      this.append({ kind: 'system', level: 'warn', action: '로그 쓰기 실패', text: `${n}줄 · ${code}` });
      if (this.lost) this.lost = { n, code: this.lost.code }; // 그 한 줄도 못 썼다 — 다음에 다시
    }
    return rec;
  }

  /** 쓴 기록을 받을 함수 (폰 알림 · engine/notify.js) */
  onAppend(fn) {
    (this.listeners || (this.listeners = [])).push(fn);
  }

  /** 최근 것부터. kind = 걸러 보기 · level = 'warn' 이면 경고만
   *  더 보기: before = 마지막으로 본 것의 시각 · beforeId = 그 번호 → 그것 바로 다음(더 옛것)부터
   *  (같은 밀리초에 쓴 것이 여럿이어도 건너뛰지 않는다 · beforeId 없으면 그 시각보다 앞만) */
  read({ limit = 50, kind = null, level = null, slot = null, before = null, beforeId = null } = {}) {
    const out = [];
    let passed = before === null; // 커서를 지났나 (여기부터 모은다)
    const files = [this.file];
    for (let n = 1; n <= this.keep; n++) files.push(this.old(n));
    for (const f of files) {
      let text;
      try {
        text = fs.readFileSync(f, 'utf8');
      } catch {
        continue;
      }
      const lines = text.split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        const s = lines[i];
        if (!s) continue;
        let r;
        try {
          r = JSON.parse(s);
        } catch {
          continue; // 끝 줄이 반쯤 쓰였으면 건너뜀
        }
        if (!passed) {
          if (r.t < before) passed = true; // 더 옛것 (커서가 회전으로 없어졌어도 여기서부터)
          else {
            if (beforeId && r.t === before && r.id === beforeId) passed = true; // 커서 자신 — 다음 줄부터
            continue;
          }
        }
        if (kind && r.kind !== kind) continue;
        if (level && r.level !== level) continue;
        if (slot && r.slot !== slot) continue;
        out.push(r);
        if (out.length >= limit) return out;
      }
    }
    return out;
  }
}

/* ───── 내부 토큰 (SPEC 15 · 래퍼 ↔ 데몬): data/internal-token · 64자 16진수 ───── */
const TOKEN_RE = /^[0-9a-f]{64}$/;

function readToken(dataDir) {
  try {
    const t = fs.readFileSync(path.join(dataDir, 'internal-token'), 'utf8').trim();
    return TOKEN_RE.test(t) ? t : null;
  } catch {
    return null;
  }
}

function ensureToken(dataDir) {
  const t = readToken(dataDir);
  if (t) return t;
  const fresh = crypto.randomBytes(32).toString('hex');
  writeFileAtomic(path.join(dataDir, 'internal-token'), fresh);
  return fresh;
}

module.exports = { renameRetry, writeJsonAtomic, readJson, readJsonOrQuarantine, EventLog, readToken, ensureToken };
