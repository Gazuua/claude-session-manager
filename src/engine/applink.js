'use strict';
/* 안드로이드 앱으로 가는 알림 길 (SPEC 14.14 · 사용자 승인 2026-11-28)
 * 앱이 tailnet 으로 요청 하나를 길게 걸어 둔다 (GET /api/app/poll) — 알릴 것이 생기면 그 요청에 바로 답하고, 앱은 곧 다음 요청을 건다
 *   다음 요청의 ack = 「거기까지 받았다」 · 줄(q)의 알림은 ack 가 올 때까지 남는다 (답이 가다 사라졌으면 다음 요청에 다시)
 * 놓치지 않게: 붙어 있는 앱이 없으면 push 는 넣지 않는다 (부르는 쪽이 예비 길 = 웹 푸시로) · 넣었는데 ACK_MS 안에 ack 가 없으면 onMiss 로 예비 길
 *   예비 길도 없으면 줄에 둔다 (hold · 2026-12-22 리뷰 — 전에는 말없이 버렸다) → 앱이 다시 붙으면 준다 · 그새 답한 답 대기 · 조용한 시간의 것은 뺀다 (stale)
 *   붙어 있음 = 걸어 둔 요청이 있다 · 또는 마지막 요청이 끝난 지 LIVE_MS 안 (요청과 요청 사이)
 * 지금 답 대기(asking)가 바뀌면 걸어 둔 요청에 답한다 — 앱이 그새 답한 답 대기 알림을 스스로 지운다
 * 여기는 값만: 기기 목록 · 무엇을 알릴지 · 예비 길은 engine/notify.js (받을 수 있는 앱 파일을 읽는 appFile 만 빼고) */
const fs = require('node:fs');
const path = require('node:path');

const ACK_MS = 15_000;
const LIVE_MS = 10_000;
const KEEP_MS = 120_000; // 못 가져간 알림을 줄에 두는 시간 (예비 길 없이 넣은 것 · 시험 알림)
const MAX_Q = 50;
const WAIT_SEC = { min: 1, max: 600, def: 240 }; // 앱 v1.2.8 ~ 600 (깨우는 횟수 · 폰 배터리 · FINDINGS 10.76)

class AppLink {
  /** now: 시계 · onMiss(payload, g, ids): 받았다는 답이 없는 알림 → 예비 길이 없으면 줄에 둘 시간(ms) · stale(n): 줄에 둔 것을 이제 버리나 · timer: 시험에서 가짜로 (기본 setTimeout) */
  constructor({ now, onMiss, stale = () => false, timer = setTimeout }) {
    this.now = now;
    this.onMiss = onMiss;
    this.stale = stale;
    this.timer = timer;
    this.devs = new Map(); // id → { q: 알림[], wait: 걸어 둔 요청 | null, seen: 마지막 요청이 끝난 때, asked: 마지막으로 준 답 대기 }
    this.pend = []; // 답을 기다리는 알림 { seq, payload, g, at, ids: Set }
    this.seq = 0;
    this.asking = [];
  }

  dev(id) {
    let d = this.devs.get(id);
    if (!d) this.devs.set(id, (d = { q: [], wait: null, seen: 0, asked: null }));
    return d;
  }

  live(id) {
    const d = this.devs.get(id);
    return !!d && (!!d.wait || this.now() - d.seen < LIVE_MS);
  }

  /** 번호는 시각에서 (데몬을 다시 띄워도 앱이 기억하는 ack 보다 작아지지 않게) */
  nextSeq() {
    this.seq = Math.max(this.seq + 1, this.now());
    return this.seq;
  }

  /** 붙어 있는 앱의 줄에 넣는다 → 넣은 기기 수 (0 이면 부르는 쪽이 예비 길로) · backup: 답이 없으면 onMiss */
  push(ids, payload, g, { backup = true } = {}) {
    const to = ids.filter((id) => this.live(id));
    if (!to.length) return 0;
    const n = { seq: this.nextSeq(), g, title: payload.title, body: payload.body || '', tag: payload.tag || '', url: payload.url || './', t: payload.t };
    for (const id of to) {
      const d = this.dev(id);
      d.q.push(n);
      if (d.q.length > MAX_Q) d.q.splice(0, d.q.length - MAX_Q);
    }
    if (backup) {
      this.pend.push({ seq: n.seq, payload, g, at: this.now(), ids: new Set(to) });
      const tm = this.timer(() => this.check(), ACK_MS + 200);
      if (tm && typeof tm.unref === 'function') tm.unref();
    }
    for (const id of to) this.flush(id);
    return to.length;
  }

  /** 붙어 있는 앱이 없고 예비 길도 없는 알림: 줄에 두고 다시 붙으면 준다 (ttlMs 까지 · 같은 꼬리표는 새것만) */
  hold(ids, payload, g, ttlMs) {
    const n = { seq: this.nextSeq(), g, title: payload.title, body: payload.body || '', tag: payload.tag || '', url: payload.url || './', t: payload.t, until: this.now() + ttlMs };
    for (const id of ids) {
      const d = this.dev(id);
      d.q = d.q.filter((x) => !(x.until && x.tag === n.tag));
      d.q.push(n);
      if (d.q.length > MAX_Q) d.q.splice(0, d.q.length - MAX_Q);
      this.flush(id); // 그새 다시 붙었으면 바로
    }
  }

  /** 거기까지 받았다 */
  ack(id, seq) {
    const d = this.devs.get(id);
    if (!d || !Number.isFinite(seq)) return;
    d.q = d.q.filter((n) => n.seq > seq);
    this.pend = this.pend.filter((p) => !(p.ids.has(id) && p.seq <= seq)); // 한 기기라도 받았으면 예비 길로 가지 않는다
  }

  /** 받았다는 답이 없는 알림 → 줄에서 빼고 예비 길로 · 오래된 줄 정리 (점검마다 · 넣을 때 건 타이머) */
  check(t = this.now()) {
    const late = this.pend.filter((p) => t - p.at >= ACK_MS);
    if (late.length) {
      this.pend = this.pend.filter((p) => !late.includes(p));
      for (const p of late) {
        const keep = this.onMiss(p.payload, p.g, [...p.ids]) || 0;
        // 예비 길이 없으면 번호 그대로 줄에 남긴다 — 답만 못 받은 것이면 다음 요청의 ack 가 지운다 (두 번 울리지 않는다)
        for (const d of this.devs.values()) d.q = d.q.flatMap((n) => (n.seq !== p.seq ? [n] : keep ? [{ ...n, until: t + keep }] : []));
      }
    }
    for (const d of this.devs.values()) d.q = d.q.filter((n) => (n.until ? t < n.until : t - n.t < KEEP_MS));
  }

  /** 지금 답 대기 (점검마다) — 바뀌었으면 걸어 둔 요청에 답한다 */
  setAsking(list) {
    this.asking = list;
    const key = JSON.stringify(list);
    for (const [id, d] of this.devs) if (d.wait && d.asked !== key) this.flush(id);
  }

  /** 걸어 둔 요청에 답한다 (없으면 아무것도 안 함) */
  flush(id) {
    const d = this.devs.get(id);
    if (d && d.wait) d.wait.done();
  }

  /** 기기를 뺐다: 걸어 둔 요청을 끝낸다 (앱은 다음 요청에서 404 를 받고 스스로 끈다) */
  forget(id) {
    const d = this.devs.get(id);
    if (!d) return;
    this.devs.delete(id);
    if (d.wait) d.wait.done();
  }

  /** 앱의 요청: 줄에 있거나 답 대기가 바뀌었거나 다시 붙은 것이면 바로 · 아니면 waitSec 까지 기다린다
   *  다시 붙은 것 = 붙어 있지 않던 기기의 요청 · 또는 걸어 둔 요청이 있는데 또 온 요청 (앱 쪽에서 먼저 끊겼다)
   *    앱은 답을 받아야 「닿았다」를 안다 — 여기서 기다리게 하면 닿아 있는데도 4분까지 `PC에 못 닿음`으로 남는다 (FINDINGS 10.50)
   *  onClose(fn): 앱이 끊으면 fn 을 부르게 건다 (http 응답의 close)
   *  → { seq, notices, asking } */
  poll(id, ack, waitSec, onClose = () => {}) {
    const d = this.dev(id);
    this.ack(id, ack);
    const back = !!d.wait || this.now() - d.seen >= LIVE_MS;
    if (d.wait) d.wait.done(); // 같은 기기의 새 요청 — 옛 것은 지금 답으로 끝낸다
    const clean = () => (d.q = d.q.filter((n) => !(n.until && this.stale(n))));
    clean();
    const body = () => {
      clean();
      d.wait = null;
      d.seen = this.now();
      d.asked = JSON.stringify(this.asking);
      return { seq: d.q.length ? d.q[d.q.length - 1].seq : Number.isFinite(ack) ? ack : 0, notices: [...d.q], asking: [...this.asking] };
    };
    if (back || d.q.length || d.asked !== JSON.stringify(this.asking)) return Promise.resolve(body());
    const sec = Number.isFinite(waitSec) ? Math.min(WAIT_SEC.max, Math.max(WAIT_SEC.min, waitSec)) : WAIT_SEC.def;
    return new Promise((resolve) => {
      let over = false;
      const tm = this.timer(() => w.done(), sec * 1000);
      if (tm && typeof tm.unref === 'function') tm.unref();
      const w = {
        done: () => {
          if (over) return;
          over = true;
          clearTimeout(tm);
          resolve(body());
        },
      };
      d.wait = w;
      onClose(() => {
        if (over) return;
        over = true;
        clearTimeout(tm);
        if (d.wait === w) d.wait = null;
        d.seen = 0; // 답 없이 끊김 — 바로 「안 붙어 있음」 (그사이 알림은 예비 길로)
        resolve(null);
      });
    });
  }
}

/** 받을 수 있는 안드로이드 앱 (tools/apk.js 가 <dataDir>/app/csm.json 에 적는다) → { version, code } | null */
function appFile(dataDir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dataDir, 'app', 'csm.json'), 'utf8'));
    return typeof j.version === 'string' && /^[0-9A-Za-z._-]{1,40}$/.test(j.version) && Number.isInteger(j.code) ? { version: j.version, code: j.code } : null;
  } catch {
    return null;
  }
}

module.exports = { AppLink, appFile, ACK_MS, LIVE_MS, KEEP_MS };
