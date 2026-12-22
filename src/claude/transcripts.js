'use strict';
/* 세션 기록 따라 읽기 (~/.claude/projects/<폴더>/<sessionId>.jsonl · FINDINGS 4 · 10.4)
 * - 한 파일이 60~170MB 라 읽은 위치(offset)를 기억하고 새로 붙은 것만 읽는다 (SPEC 7.5)
 * - 처음에는 끝에서부터 거꾸로, 「마지막 응답」과 「Fable 흔적(성공 응답이나 한도 오류)」을 찾을 때까지 읽는다
 *   (Fable 한도 오류가 끝에서 21~43MB 떨어져 있었다 · FINDINGS 10.9)
 * 줄을 무엇으로 읽는지(분류 · 요약)는 transcript-lines.js · 파일을 찾는 것은 projects.js */
const fs = require('node:fs');
const path = require('node:path');
const { modelFamily } = require('./models.js');
const { parseLine, isRequest, classify, reduce, emptySummary, currentOf, formatCheck } = require('./transcript-lines.js');

const NL = 0x0a;
// 오늘 한 일을 처음 셀 때 볼 줄 (응답 · 압축)
const DAY_MARKERS = ['"type":"assistant"', '"subtype":"compact_boundary"'].map((s) => Buffer.from(s));
const DAY_GAP_MS = 5 * 60_000; // 응답 줄 사이가 이보다 짧으면 일하던 시간으로 본다
const FMT_KEEP = 4; // 형식 점검: 최근 버전 몇 개만
// 표지가 맞는 줄(응답 · 압축 · 명령 · 차례 끝 …) 없이 표지 없는 대화 줄이 이만큼 이어지면 표지 글자가 바뀐 것으로 본다 (noteMiss)
//   일하는 세션은 응답마다 표지 줄이 붙는다 (이 PC 기록에서 이어진 대화 줄은 많아야 수십) — 넉넉히
const MISS_WARN_LINES = 2000;
const VER_FIELD_RE = /"version"\s*:\s*"(\d{1,4}\.\d{1,4}\.\d{1,6})"/;
// 표지 없는 줄 가운데 대화 줄일 수 있는 것만 센다: type 이 assistant · user 이거나 version 필드가 있는 줄
//   version 없는 메타 줄(data-flow-records · last-prompt · session-owner …)은 워크플로를 기다리는 동안 30분에 1,500줄쯤 붙는다 (2026-12-02)
const TALK_TYPE_RE = /"type"\s*:\s*"(?:assistant|user)"/;
const MISS_HEAD = 4096; // 줄 앞부분만 본다 (user 줄의 version 은 message 뒤라 더 멀 수 있다 — type 으로 잡힌다)

/** 끝(endOffset)에서부터 거꾸로 줄을 넘긴다. onLine(buf) 가 false 를 돌려주면 멈춘다 */
function scanBackward(fd, endOffset, onLine, { chunk = 4 * 1024 * 1024, maxBytes = Infinity } = {}) {
  let pos = endOffset;
  let carry = null;
  let scanned = 0;
  while (pos > 0 && scanned < maxBytes) {
    const start = Math.max(0, pos - chunk);
    const len = pos - start;
    const buf = Buffer.allocUnsafe(len);
    fs.readSync(fd, buf, 0, len, start);
    const data = carry ? Buffer.concat([buf, carry]) : buf;
    let end = data.length;
    let i = data.lastIndexOf(NL, end - 1);
    while (i !== -1) {
      if (end > i + 1 && onLine(data.subarray(i + 1, end)) === false) return { stopped: true, scanned: scanned + len };
      end = i;
      i = end > 0 ? data.lastIndexOf(NL, end - 1) : -1;
    }
    carry = data.subarray(0, end);
    pos = start;
    scanned += len;
  }
  if (pos === 0 && carry && carry.length) onLine(carry);
  return { stopped: false, scanned, reachedStart: pos === 0 };
}

/** 파일 끝에서 마지막 줄바꿈 바로 뒤 위치 (끝에 쓰는 중인 반쪽 줄은 빼고) */
function lastLineEnd(fd, size) {
  const CH = 64 * 1024;
  let pos = size;
  while (pos > 0) {
    const start = Math.max(0, pos - CH);
    const buf = Buffer.allocUnsafe(pos - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const i = buf.lastIndexOf(NL);
    if (i !== -1) return start + i + 1;
    pos = start;
  }
  return 0;
}

/** 세션 기록 하나를 따라간다. 저장해 둔 { offset, summary } 가 있으면 거기서 잇는다 */
class TranscriptTracker {
  constructor(file, { offset = null, summary = null, backScanMaxBytes = 512 * 1024 * 1024, rescanIfBehindBytes = 64 * 1024 * 1024, missWarnLines = MISS_WARN_LINES } = {}) {
    this.file = file;
    this.offset = Number.isInteger(offset) ? offset : null;
    this.summary = summary || emptySummary();
    this.backScanMaxBytes = backScanMaxBytes;
    this.rescanIfBehindBytes = rescanIfBehindBytes;
    this.parseFails = 0;
    this.seen = 0; // 파싱한 줄 수
    this.lastScan = null; // { kind, bytes, ms }
    this.fileAt = null; // 기록 파일이 마지막으로 바뀐 때 (멈춘 세션 · SPEC 14.10)
    this.fmt = new Map(); // 형식 점검 (SPEC 14.12): 버전 → { a, aOk, odd: Map('what:값' → 수) } · 새로 붙은 줄만
    this.missWarnLines = missWarnLines;
    this.missRun = 0; // 마지막 표지 줄 뒤로 이어진 표지 없는 줄 수 (아직 센 적 없는 것)
  }

  fmtOf(ver) {
    let f = this.fmt.get(ver);
    if (!f) {
      f = { a: 0, aOk: 0, odd: new Map() };
      this.fmt.set(ver, f);
      if (this.fmt.size > FMT_KEEP) this.fmt.delete(this.fmt.keys().next().value);
    }
    return f;
  }

  /** 표지 없는 줄 하나 (파싱하지 않은 줄) — 표지가 통째로 안 맞으면 형식 점검이 아무것도 못 세서 경고 없이 0줄을 읽는다
   *  (JSON 에 빈칸이 들어가거나 type 값이 바뀌면 · 2026-12-02 리뷰) → 표지 없는 대화 줄이 missWarnLines 넘게 이어지면
   *  그 줄들을 그 버전의 「못 읽은 응답 줄」로 센다 → records.js checkFormat 이 「응답 줄 못 읽음」으로 알린다
   *  대화 줄 = type 이 assistant · user 이거나 version 필드가 있는 줄 — version 없는 메타 줄은 세지도 끊지도 않는다
   *  버전은 그 줄 앞부분의 "version" 필드만 본다 (파싱하지 않는다 · 버전이 든 줄을 만날 때까지 미룬다) */
  noteMiss(line) {
    const head = line.subarray(0, MISS_HEAD).toString('latin1');
    const m = VER_FIELD_RE.exec(head);
    if (!m && !TALK_TYPE_RE.test(head)) return;
    this.missRun++;
    if (!m || this.missRun < this.missWarnLines) return;
    this.fmtOf(m[1]).a += this.missRun;
    this.missRun = 0;
  }

  /** 새 줄 하나의 형식 점검을 센다 */
  countFormat(j) {
    const c = formatCheck(j);
    if (!c) return;
    const f = this.fmtOf(c.ver);
    if (c.what === 'a') {
      f.a++;
      if (c.ok) f.aOk++;
    } else if (!c.ok) {
      const k = `${c.what}:${c.odd || '?'}`;
      f.odd.set(k, (f.odd.get(k) || 0) + 1);
    }
  }

  /** 오늘 한 일 처음 세기 (SPEC 14.13 · 이 기능이 들어온 날 한 번): end(읽은 자리)에서 거꾸로 since 까지
   *  일한 시간 = 이 세션 응답 줄 사이가 5분 이하인 구간의 합 (그 뒤로는 감시가 「작업 중」을 잰다) · 압축 수
   *  줄은 대체로 시각 순이라 since 보다 한 시간 넘게 이른 줄이 나오면 멈춘다 */
  scanDay(since, end = this.offset, { maxBytes = 256 * 1024 * 1024 } = {}) {
    const out = { work: 0, compacts: 0 };
    let next = null; // 거꾸로 읽으니 바로 뒤 응답 시각
    if (!Number.isInteger(end) || end <= 0) return out;
    const fd = fs.openSync(this.file, 'r');
    try {
      scanBackward(
        fd,
        end,
        (buf) => {
          if (!DAY_MARKERS.some((m) => buf.indexOf(m) !== -1)) return true;
          const j = parseLine(buf);
          const r = j && classify(j);
          if (!r) return true;
          if (r.t < since) return r.t >= since - 3_600_000;
          if (r.k === 'a') {
            if (next !== null && next - r.t <= DAY_GAP_MS && next >= r.t) out.work += next - r.t;
            next = r.t;
          } else if (r.k === 'compact') out.compacts++;
          return true;
        },
        { maxBytes },
      );
    } finally {
      fs.closeSync(fd);
    }
    return out;
  }

  /** 새 줄을 읽어 요약에 넣고, 새로 생긴 기록(처음 읽을 때는 빈 배열)을 돌려준다 */
  update({ maxBytes = 32 * 1024 * 1024 } = {}) {
    let st;
    try {
      st = fs.statSync(this.file);
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    this.fileAt = st.mtimeMs;
    if (this.offset !== null && (st.size < this.offset || st.size - this.offset > this.rescanIfBehindBytes)) this.offset = null; // 줄었거나 너무 뒤처짐 → 처음부터
    if (this.offset === null) {
      this.initialScan(st.size);
      return [];
    }
    if (st.size === this.offset) return [];
    return this.readForward(st.size, maxBytes);
  }

  initialScan(size) {
    const t0 = Date.now();
    const fd = fs.openSync(this.file, 'r');
    try {
      const end = lastLineEnd(fd, size);
      const recs = [];
      let haveAssistant = false;
      let haveFable = false;
      let asked = null; // 요청 줄: 마지막 응답보다 뒤에 있나
      let trailing = true; // 끝에서 첫 표지 줄을 만나기 전 (그 줄들만 표지 없는 줄로 센다)
      this.missRun = 0;
      const res = scanBackward(
        fd,
        end,
        (buf) => {
          const j = parseLine(buf);
          if (j === null) {
            if (asked === null && isRequest(buf)) asked = !haveAssistant;
            if (trailing) this.noteMiss(buf);
            return true;
          }
          trailing = false;
          if (j === undefined) {
            this.parseFails++;
            return true;
          }
          if (!j) return true;
          this.seen++;
          const r = classify(j);
          if (!r) return true;
          recs.push(r);
          if (r.k === 'a') {
            haveAssistant = true;
            if (modelFamily(r.model) === 'fable') haveFable = true;
          }
          if (r.k === 'limit' && r.fable === true) haveFable = true;
          return !(haveAssistant && haveFable);
        },
        { maxBytes: this.backScanMaxBytes },
      );
      this.summary = emptySummary();
      for (let i = recs.length - 1; i >= 0; i--) reduce(this.summary, recs[i]); // 앞에서 뒤로
      this.summary.asked = asked;
      this.offset = end;
      this.lastScan = { kind: 'back', bytes: res.scanned, ms: Date.now() - t0, complete: res.stopped || res.reachedStart };
    } finally {
      fs.closeSync(fd);
    }
  }

  readForward(size, maxBytes) {
    const len = Math.min(size - this.offset, maxBytes);
    const buf = Buffer.allocUnsafe(len);
    const fd = fs.openSync(this.file, 'r');
    try {
      fs.readSync(fd, buf, 0, len, this.offset);
    } finally {
      fs.closeSync(fd);
    }
    const lastNl = buf.lastIndexOf(NL);
    if (lastNl === -1) {
      if (len === maxBytes) this.offset += len; // 한 줄이 maxBytes 보다 김 — 건너뛴다 (다음 줄바꿈부터 다시 맞춰짐)
      return [];
    }
    const out = [];
    let s = 0;
    while (s <= lastNl) {
      const e = buf.indexOf(NL, s);
      if (e > s) {
        const line = buf.subarray(s, e);
        const j = parseLine(line);
        if (j === null) {
          if (isRequest(line)) this.summary.asked = true;
          this.noteMiss(line);
        } else this.missRun = 0;
        if (j === undefined) this.parseFails++;
        else if (j) {
          this.seen++;
          this.countFormat(j);
          const r = classify(j);
          if (r) out.push(reduce(this.summary, r));
        }
      }
      s = e + 1;
    }
    this.offset += lastNl + 1;
    return out;
  }

  current() {
    return { ...currentOf(this.summary), fileAt: this.fileAt };
  }

  /** 이 세션의 부속 에이전트 기록(<세션 id>/subagents/*.jsonl) 중 가장 늦게 바뀐 때 — 없으면 0 (이름 · 시각만) */
  subagentAt() {
    const dir = path.join(path.dirname(this.file), path.basename(this.file, '.jsonl'), 'subagents');
    let max = 0;
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.jsonl')) continue;
        try {
          max = Math.max(max, fs.statSync(path.join(dir, f)).mtimeMs);
        } catch {
          /* 그새 지워짐 */
        }
      }
    } catch {
      return 0;
    }
    return max;
  }

  /** 저장할 것 (state.json) */
  save() {
    return { file: this.file, offset: this.offset, summary: this.summary };
  }
}

module.exports = { TranscriptTracker };
