'use strict';
/* 기록(transcript) 따라가기 (SPEC 7.4 · 7.5): 슬롯 세션마다 기록 파일 끝을 따라 읽고 새 줄에 반응한다
 * - Fable 한도 → 모드(mode.js)에 알림 · Fable 응답 → 마지막 Fable 성공 시각
 * - 압축 · 탭에서 친 /model · /effort → 로그 · 시킨 압축이 5분 안에 안 보이면 경고 · 훅이 알린 압축(SPEC 8.4)은 끝 줄에서 거둔다 (hooks.js)
 * - 압축 실패(/compact 오류 줄) → 기한을 기다리지 않고 거둔다 (전환 전 압축이면 그대로 전환) · 이유가 Fable 한도면 Fable 한도로도 알린다 (FINDINGS 10.35)
 * - 시킨 압축이 흔적 없이 끝난 것도 기한을 기다리지 않는다: 압축할 것 없음(방금 압축함 · 기록의 한 줄) · 탭에서 취소(Esc · 기록에 없음 → 세션 상태로) (FINDINGS 10.60)
 * - 데몬이 처음 뜰 때: 기록만 보고 지금 Fable 이 막혀 있는지 정한다 (initialMode · 관찰만)
 * - API 오류(과부하 · 서버 오류) → 장애 묶기(outage.js) · 형식 점검(버전마다 · SPEC 14.12) · 오늘 한 일(「작업 중」 시간 · 압축 수 · state.days · SPEC 14.13)
 * 대화 내용은 읽지 않는다 — 줄의 형식 · 모델 · 시각 · 오류 종류만 (claude/transcripts.js · CLAUDE.md) */
const { findTranscript } = require('../claude/projects.js');
const { TranscriptTracker } = require('../claude/transcripts.js');
const { blockedUntil, fmtStamp, dayKey, dayStart } = require('../lib/schedule.js');
const { OUTAGE_ERRORS } = require('./outage.js');
const { kTok } = require('../lib/format.js');
const { authError } = require('./login.js');
const { fallbackModel } = require('./state.js');
const { noteModel, seedModels } = require('./modelnames.js');
const { limitKind, LIMIT_NAME, WINDOW } = require('../lib/limits.js');
const { daemonLine } = require('./live-ack.js');

const KEEP_TRANSCRIPT_STATE_MS = 14 * 24 * 3600 * 1000; // 끝난 세션의 읽은 자리를 기억해 두는 기간
const COMPACT_CANCEL_MS = 10_000; // 시킨 압축: 작업 중이던 세션이 압축 흔적 없이 쉰 지 이만큼이면 탭에서 취소한 것 (끝난 압축은 쉴 즈음에 흔적이 적힌다 — 늦어도 0.25초 · FINDINGS 10.60)

class Records {
  /** m: 감시(monitor) — cfg · state · events · now · warnOnce · wake · mode(Fable 한도) · outage(API 오류) · login(인증 오류) · hooks(훅이 알린 압축의 끝) */
  constructor(m) {
    this.m = m;
    this.trackers = new Map(); // sessionId → TranscriptTracker
    this.slotOfSid = new Map(); // sessionId → slot id (이번 점검에서 본 것)
    this.fresh = []; // 이번 점검에서 새로 붙은 줄 [slot, r] — 모든 슬롯 것을 모아 시각 순으로 처리한다 (한꺼번에 몰린 한도)
    seedModels(m.state); // 저장해 둔 기록 요약에서 계열별 모델 이름 (Fable 5.2 · Opus 5.5 — 화면이 쓴다)
  }

  /** 점검 시작 */
  begin() {
    this.slotOfSid.clear();
    this.fresh = [];
  }

  /** 슬롯 세션 하나: 기록을 끝까지 읽는다 → { cur: 지금 상태, summary } (기록 파일이 아직 없으면 둘 다 null)
   *  initial = 데몬이 뜬 뒤 첫 점검 (그때의 첫 읽기는 initialMode 가 한꺼번에 본다) */
  read(slot, ent, t, { initial }) {
    this.slotOfSid.set(ent.sessionId, slot.id);
    const tr = this.trackerFor(ent.sessionId);
    if (!tr) return { cur: null, summary: null };
    const first = tr.offset === null;
    const days = this.m.state.days || (this.m.state.days = {});
    if (!days[slot.id] && !first) this.fillDay(slot, tr, t); // 읽은 자리까지 · 그 뒤 새 줄은 onRecord 가 센다
    let recs = [];
    const scan = tr.lastScan;
    try {
      recs = tr.update();
    } catch (e) {
      this.m.warnOnce(`tr:${slot.id}:${e.code || e.message}`, { kind: 'system', action: '기록 읽기 실패', slot: slot.id, text: e.code || '' });
    }
    const rescan = !first && tr.lastScan !== scan; // 데몬이 꺼진 동안 많이 뒤처졌거나 파일이 줄어 처음부터 다시 읽었다 — 새 줄이 비어 있으니 그 안의 한도를 처음 읽은 것처럼 본다 (놓치면 자동 전환이 안 된다 · 2026-12-22 리뷰)
    if (!first) for (const r of recs) this.fresh.push([slot, r]);
    if (rescan || (first && !initial)) this.catchInitialLimit(slot, tr, t);
    if (!days[slot.id] && first) this.fillDay(slot, tr, t); // 처음 읽은 파일 (새 줄로 넘기지 않았다)
    this.checkFormat(slot, tr);
    if (tr.parseFails > 20 && tr.parseFails > tr.seen) this.m.warnOnce(`fmt:${slot.id}`, { kind: 'system', action: '기록 형식', slot: slot.id });
    const last = tr.summary.lastAssistant;
    if (last && last.model) noteModel(this.m.state, last.model, last.t); // 그 계열의 실제 버전 이름을 적어 둔다
    return { cur: tr.current(), summary: tr.summary };
  }

  /** 오늘 한 일 처음 세기 (이 기능이 들어온 뒤 슬롯마다 한 번 · 지금 기록 파일에서 오늘 0시부터) */
  fillDay(slot, tr, t) {
    const tz = this.m.cfg.fableReset.tz;
    let r = { work: 0, compacts: 0 };
    try {
      r = tr.scanDay(dayStart(t, tz));
    } catch (e) {
      this.m.warnOnce(`day:${slot.id}:${e.code || e.message}`, { kind: 'system', action: '기록 읽기 실패', slot: slot.id, text: e.code || '' });
    }
    this.m.state.days[slot.id] = { key: dayKey(t, tz), ...r };
  }

  /** 그 슬롯의 그날 칸 (날이 바뀌면 새로 · 지난 날이면 null) */
  dayOf(id, t) {
    const key = dayKey(t, this.m.cfg.fableReset.tz);
    const days = this.m.state.days || (this.m.state.days = {});
    const d = days[id];
    if (d && d.key > key) return null; // 지난 날 줄 (늦게 읽힘)
    return d && d.key === key ? d : (days[id] = { key, work: 0, compacts: 0 });
  }

  /** 새 줄 하나 → 오늘 압축 수 (알림 줄로 안 쉴 때 압축은 압축 줄에서 이미 셌다) */
  countDay(slot, r) {
    if (r.k !== 'compact' || r.note) return;
    const d = this.dayOf(slot.id, r.t);
    if (d) d.compacts++;
  }

  /** 점검마다: 「작업 중」인 슬롯에 지난 점검부터의 시간을 더한다 (1분까지 — 데몬이 멈췄던 시간은 넣지 않는다) */
  countBusy(views, t) {
    const dt = this.lastBusyAt ? Math.min(60_000, Math.max(0, t - this.lastBusyAt)) : 0;
    this.lastBusyAt = t;
    if (!dt) return;
    for (const v of views) {
      if (v.status !== 'busy') continue;
      const d = this.dayOf(v.id, t);
      if (d) d.work += dt;
    }
  }

  /** 형식 점검 (SPEC 14.12): 그 버전의 응답 줄을 거의 못 읽음 · 모르는 압축 · 오류 종류 → 경고 한 번 (데몬이 뜬 동안) */
  checkFormat(slot, tr) {
    for (const [ver, f] of tr.fmt || []) {
      if ((f.a >= 10 && f.aOk === 0) || (f.a >= 20 && f.aOk * 2 < f.a)) this.m.warnOnce(`fmt-a:${ver}`, { kind: 'system', action: '기록 형식', slot: slot.id, text: `Claude Code ${ver} · 응답 줄 못 읽음` });
      for (const k of f.odd.keys()) {
        const [what, val] = k.split(':');
        this.m.warnOnce(`fmt-odd:${ver}:${k}`, { kind: 'system', action: '기록 형식', slot: slot.id, text: `Claude Code ${ver} · 모르는 ${what === 'compact' ? '압축' : '오류'} 종류 ${val}` });
      }
    }
  }

  trackerFor(sid) {
    let tr = this.trackers.get(sid);
    if (tr) return tr;
    const saved = this.m.state.transcripts[sid];
    const file = findTranscript(this.m.cfg.claudeHome, sid, saved && saved.file);
    if (!file) return null; // 새 세션은 첫 메시지 전에는 기록 파일이 없다
    tr = new TranscriptTracker(file, saved && saved.file === file ? { offset: saved.offset, summary: saved.summary } : {});
    this.trackers.set(sid, tr);
    return tr;
  }

  /** 데몬이 도는 중에 처음 읽은 기록 파일(/clear · 새 대화 · 처음 보는 세션)의 첫 읽기는 요약만 만든다 (새 줄로 넘기지 않음)
   *  → 그 안의 Fable 한도가 지금도 막고 있고 아직 모르는 것이면 새 줄로 넘긴다 — 첫 메시지가 바로 한도에 걸려도 자동 전환이 놓치지 않게 */
  catchInitialLimit(slot, tr, t) {
    const l = tr.summary.lastFableLimit;
    if (!l) return;
    const st = this.m.state;
    const until = blockedUntil(l, this.m.cfg.fableReset);
    if (until <= t) return; // 이미 풀렸을 시각 (옛 대화의 지난 한도)
    if (st.lastFableOkAt && l.t <= st.lastFableOkAt) return; // 그 뒤에 Fable 로 응답을 받았다
    if (st.mode !== 'fable' && st.fableBlockedUntil && st.fableBlockedUntil >= until) return; // 이미 알고 있음
    this.fresh.push([slot, l]);
  }

  /** 모은 새 줄을 시각 순으로 처리 — 한 줄에서 난 오류가 남은 줄(같은 점검에 몰린 한도 등)을 버리지 않게 줄마다 (읽은 자리는 이미 넘어갔다) */
  apply() {
    const fresh = this.fresh.sort((x, y) => x[1].t - y[1].t);
    this.fresh = [];
    for (const [slot, r] of fresh) {
      try {
        this.onRecord(slot, r);
      } catch (e) {
        this.m.warnOnce(`line:${e.code || e.message}`, { kind: 'system', action: '기록 처리 오류', slot: slot.id, text: String(e.code || e.message).slice(0, 60) });
      }
    }
  }

  /** 세션 · 주간 한도 (Fable 한도가 아닌 것): 계정의 일이라 그 주기에 한 번만 경고로 남긴다 (알림 한 번) · 세션마다는 「멈춤」 한 줄 (SPEC 7.7)
   *  같은 주기 = 오류에 적힌 초기화 시각이 1분 안에서 같다 · 시각이 없으면 그 주기 길이로 나눈 칸 */
  onAccountLimit(slot, r) {
    const m = this.m;
    const kind = limitKind(r);
    const seen = m.state.limitWarned && typeof m.state.limitWarned === 'object' ? m.state.limitWarned : (m.state.limitWarned = {});
    const key = r.resetsAt || Math.floor(r.t / (WINDOW[kind] || 3600_000));
    const same = typeof seen[kind] === 'number' && (r.resetsAt ? Math.abs(seen[kind] - key) < 60_000 : seen[kind] === key);
    if (!same) {
      seen[kind] = key;
      m.events.append({ kind: 'system', level: 'warn', action: LIMIT_NAME[kind], text: r.resetsAt ? `초기화 ${fmtStamp(r.resetsAt, m.cfg.fableReset.tz)}` : r.rateLimitType || r.error || '' });
    }
    m.events.append({ kind: 'system', action: '멈춤', slot: slot.id, text: LIMIT_NAME[kind] });
  }

  /** 새로 붙은 줄 하나 (처음 훑은 것은 여기 오지 않는다) */
  onRecord(slot, r) {
    const m = this.m;
    const tz = m.cfg.fableReset.tz;
    this.countDay(slot, r);
    if ((r.k === 'compact' || r.k === 'compactNone' || r.k === 'compactErr') && m.hooks) m.hooks.ended(slot.id, r); // 훅이 알린 압축의 끝 (SPEC 8.4 · 탭에서 친 것 · 자동 압축도)
    if (r.k === 'a' && r.model && (!m.state.lastOkAt || r.t > m.state.lastOkAt)) m.state.lastOkAt = r.t; // 어느 모델로든 응답을 받았다 — 계정 한도가 풀렸는지 (lib/limits.js)
    if (r.k === 'a' && m.hooks) m.hooks.answered(slot.id, r); // 압축 알림 뒤에 응답이 왔다 = 압축하는 중이 아니다 (SPEC 8.4)
    if (r.k === 'limit' && r.fable) {
      const until = blockedUntil(r, m.cfg.fableReset);
      if (until <= m.now()) return; // 데몬이 꺼진 동안 걸렸다가 이미 풀린 한도 — 지금 전환할 일이 아니다 (2026-12-22 리뷰)
      // 어느 규칙으로 잡았는지 남긴다 (형식이 바뀌면 알아채려고 · SPEC 7.4)
      m.events.append({ kind: 'switch', level: 'warn', action: LIMIT_NAME.fable, slot: slot.id, text: `복귀 ${fmtStamp(until, tz)} · ${r.rule}` });
      m.mode.onFableLimit(slot.id, r); // 자동 전환이 켜져 있으면 Opus 로 (SPEC 7.2)
    } else if (r.k === 'a' && r.model && /fable/i.test(r.model)) {
      if (!m.state.lastFableOkAt || r.t > m.state.lastFableOkAt) m.state.lastFableOkAt = r.t; // Fable 로 응답을 받았다
    } else if (r.k === 'limit') {
      this.onAccountLimit(slot, r);
    } else if (r.k === 'compact' && r.trigger === 'manual') {
      const st = m.state.slots[slot.id];
      if (st) {
        st.compactWatch = null;
        if (st.preCompact && st.preCompact.phase === 'running') st.preCompact.phase = 'done'; // 전환 전 압축이 끝났다 → 재시작기가 전환을 잇는다 (SPEC 8.2)
      }
      m.events.append({ kind: 'restart', action: '압축', slot: slot.id, text: `${kTok(r.pre)} → ${kTok(r.post)}` });
    } else if (r.k === 'compact' && r.trigger === 'idle') {
      m.events.append({ kind: 'restart', action: '쉴 때 압축', slot: slot.id, text: `${kTok(r.pre)} → ${kTok(r.post)}` }); // Claude Code 가 스스로 (SPEC 6.6)
    } else if (r.k === 'compactNone') {
      // 압축할 것이 없다 (방금 압축해 새 메시지가 없다) — 압축 흔적이 안 생긴다 → 기한을 기다리지 않는다 · 전환 전 압축이면 한 것으로 치고 전환을 잇는다
      const st = m.state.slots[slot.id];
      const pre = !!(st && st.preCompact && st.preCompact.phase === 'running');
      if (!st || (!st.compactWatch && !pre)) return; // 시킨 압축이 아니다 (탭에서 친 것)
      st.compactWatch = null;
      if (pre) st.preCompact.phase = 'done';
      m.events.append({ kind: 'restart', action: pre ? '전환 전 압축' : '압축', slot: slot.id, text: `압축할 것 없음${pre ? ' · 그대로 전환' : ''}` });
    } else if (r.k === 'compactErr') {
      // 압축이 실패했다 — 기한(지금 압축 5분 · 전환 전 압축 10분)을 기다리지 않는다
      const st = m.state.slots[slot.id];
      const pre = !!(st && st.preCompact && st.preCompact.phase === 'running');
      if (st) {
        st.compactWatch = null;
        if (pre) st.preCompact.phase = 'failed'; // 재시작기가 다음 점검에서 그대로 전환한다 (SPEC 8.2)
      }
      m.events.append({ kind: 'restart', level: 'warn', action: pre ? '전환 전 압축 실패' : '압축 실패', slot: slot.id, text: `${r.fable ? LIMIT_NAME.fable : '압축 오류'}${pre ? ' · 그대로 전환' : ''}` });
      const lim = { k: 'limit', t: r.t, fable: true, rule: 'compact', resetsAt: null, rateLimitType: null };
      if (r.fable && blockedUntil(lim, m.cfg.fableReset) > m.now()) {
        // Fable 이 막혀 있다 — 한도 오류와 같이 알린다 (자동 전환 · 다음 세션은 Fable 로 먼저 압축하지 않는다 · fableLimited)
        m.events.append({ kind: 'switch', level: 'warn', action: LIMIT_NAME.fable, slot: slot.id, text: `복귀 ${fmtStamp(blockedUntil(lim, m.cfg.fableReset), tz)} · compact` });
        m.mode.onFableLimit(slot.id, lim);
      }
    } else if ((r.k === 'model' || r.k === 'effort' || r.k === 'ultra') && daemonLine(m.state.slots[slot.id], r)) {
      // 데몬이 떠 있는 세션에 넣은 /model · /effort · /effort ultracode 의 결과 (SPEC 8.3 · live.js runLive) — 「탭에서」가 아니다 (넣은 값과 같고 넣은 때부터 기한 안 · live-ack.js)
    } else if (r.k === 'ultra') {
      m.events.append({ kind: 'settings', action: '탭에서 Ultracode', slot: slot.id, text: r.on ? '켬' : '끔' });
    } else if (r.k === 'model') {
      m.events.append({ kind: 'settings', action: '탭에서 모델', slot: slot.id, text: r.label });
    } else if (r.k === 'effort') {
      m.events.append({ kind: 'settings', action: '탭에서 effort', slot: slot.id, text: r.level });
    } else if (r.k === 'err' && OUTAGE_ERRORS.includes(r.error)) {
      m.outage.onError(slot.id, r); // 여러 세션이면 「API 장애 같음」 하나 · 하나면 「API 오류」 (SPEC 14.12)
    } else if (authError(r)) {
      m.login.soon(m.now()); // 인증 오류 → 로그인을 곧 다시 확인 (판단은 claude auth status · SPEC 14.2)
    }
  }

  /** 시킨 압축(첫 입력 /compact · wrappers.js 가 기한을 적는다)이 기한 안에 기록에 안 보이면 경고
   *  탭에서 취소(Esc)한 것은 기한을 기다리지 않는다 — 기록에는 아무것도 안 남아서 세션 상태로 안다 (FINDINGS 10.60):
   *  압축하는 동안은 「작업 중」이고, 끝나면 쉴 즈음에 압축 흔적이 적힌다 → 작업 중이던 세션이 흔적 없이 쉰 지 10초면 취소한 것
   *  전환 전 압축이었으면 재시작기가 이 점검에서 그대로 전환을 잇는다 (SPEC 8.2)
   *  @param bySlot 슬롯 → 세션 목록 항목 (이번 점검) */
  watchCompact(slots, t, bySlot = new Map()) {
    for (const slot of slots) {
      const st = this.m.state.slots[slot.id];
      const w = st && st.compactWatch;
      const ent = w && bySlot.get(slot.id);
      if (ent && ent.status === 'busy' && ent.statusRaw !== 'shell') w.busy = true; // 압축이 돌기 시작했다 (백그라운드 셸만 도는 것은 쉬는 것이다 — 취소를 5분 동안 못 알아봤다 · 2026-12-22 리뷰)
      else if (ent && w.busy) {
        const left = (ent.statusUpdatedAt || ent.updatedAt || ent.startedAt || t) + COMPACT_CANCEL_MS - t;
        if (left > 0) this.m.wake(left); // 그때 다시 본다 (점검 주기를 기다리지 않는다)
        else {
          const pre = !!(st.preCompact && st.preCompact.phase === 'running');
          st.compactWatch = null;
          if (pre) st.preCompact.phase = 'failed';
          this.m.events.append({ kind: 'restart', action: pre ? '전환 전 압축 취소' : '압축 취소', slot: slot.id, text: `흔적 없이 멈춤${pre ? ' · 그대로 전환' : ''}` });
          continue;
        }
      }
      if (st && st.compactWatch && t > st.compactWatch.deadline) {
        if (st.preCompact && st.preCompact.phase === 'running') continue; // 전환 전 압축의 기한은 재시작기가 본다 (preSwitchCompact.timeoutSec)
        st.compactWatch = null;
        this.m.events.append({ kind: 'restart', level: 'warn', action: '압축 흔적 없음', slot: slot.id, text: '5분' });
      }
    }
  }

  /** 처음 뜰 때: 기록에서 Fable 이 지금 막혀 있는지 판단한다 (SPEC 7.5 · 관찰만) */
  initialMode(t) {
    const m = this.m;
    let okAt = null;
    for (const tr of this.trackers.values()) if (tr.summary.lastFableOk && (!okAt || tr.summary.lastFableOk > okAt)) okAt = tr.summary.lastFableOk;
    // 마지막 Fable 성공 뒤의 한도 오류들 중 가장 이른 것 = 처음 감지한 슬롯 (계정 단위라 몇십 초 사이에 몰린다)
    let first = null;
    let firstSlot = null;
    let latest = null;
    for (const [sid, tr] of this.trackers) {
      const slotId = this.slotOfSid.get(sid);
      if (!slotId) continue;
      const l = tr.summary.lastFableLimit;
      if (!l || (okAt && l.t <= okAt)) continue;
      if (!first || l.t < first.t) {
        first = l;
        firstSlot = slotId;
      }
      if (!latest || l.t > latest.t) latest = l;
    }
    const st = m.state;
    st.lastFableOkAt = okAt;
    for (const tr of this.trackers.values()) {
      const a = tr.summary.lastAssistant;
      if (a && (!st.lastOkAt || a.t > st.lastOkAt)) st.lastOkAt = a.t;
    }
    if (latest) {
      const until = blockedUntil(latest, m.cfg.fableReset);
      st.lastLimitEvent = { slot: firstSlot, t: first.t, resetsAt: latest.resetsAt, rateLimitType: latest.rateLimitType, rule: latest.rule };
      if (until > t) {
        st.mode = fallbackModel(st); // 한도 때 모델 (기본 opus)
        st.modeReason = 'auto-limit';
        st.modeSince = first.t;
        st.fableBlockedUntil = until;
      }
    }
    const tz = m.cfg.fableReset.tz;
    m.events.append({
      kind: 'system',
      action: '기록 확인',
      text: st.mode !== 'fable' ? `Fable 한도 · 복귀 ${fmtStamp(st.fableBlockedUntil, tz)}` : 'Fable',
    });
  }

  /** 상태 파일에 남길 읽은 자리: 이번에 본 세션 + 최근 14일 안에 본 세션 · 끝난 세션은 따라가지 않는다 */
  saved(seenSids, t) {
    const out = {};
    for (const [sid, tr] of this.trackers) {
      if (seenSids.has(sid)) out[sid] = { ...tr.save(), seenAt: t };
      else this.trackers.delete(sid);
    }
    for (const [sid, v] of Object.entries(this.m.state.transcripts)) if (!out[sid] && v && t - (v.seenAt || 0) < KEEP_TRANSCRIPT_STATE_MS) out[sid] = v;
    return out;
  }
}

module.exports = { Records };
