'use strict';
/* 백그라운드 셸 (세션 목록 status "shell" · 턴은 끝났는데 뒤에서 셸이 돎 · SPEC 18 · FINDINGS 10.22)
 * - 누가 · 무엇을 돌리는지 로그: 들어갈 때 · 무엇이 바뀔 때 · 끝날 때 (프로세스 표는 그런 슬롯이 있을 때만 1분에 한 번)
 * - 대시보드 「셸 종료」: 그 슬롯 claude 바로 아래 셸(과 그 아래)만 · 끄기 직전에 다시 확인 (win/kill.js verifyShell)
 * 명령줄 읽기(무엇을 돌리는지 · 비밀 가리기)는 claude/shell-cmd.js */
const { shellTasks } = require('../claude/shell-cmd.js');
const { verifyShell } = require('../win/kill.js');
const { dur } = require('../lib/format.js');

const SHELL_REQUERY_MS = 60_000; // 셸이 도는 동안 무엇이 도는지 다시 보는 간격

class ShellWatch {
  /** m: 감시(monitor) — slots · events · cfg · procTable · procQuery · readSession · killFn · lastBySlot · now · kick · warnOnce · clearWarns */
  constructor(m) {
    this.m = m;
    this.state = new Map(); // slot → { since, queriedAt, text, pid(claude), tasks }
  }

  async watch(bySlot, t) {
    const m = this.m;
    const cur = new Map();
    for (const slot of m.slots) {
      const e = bySlot.get(slot.id);
      if (e && e.statusRaw === 'shell') cur.set(slot.id, e);
    }
    for (const [id, s] of this.state) {
      if (cur.has(id)) continue;
      this.state.delete(id);
      m.events.append({ kind: 'system', action: '백그라운드 셸 끝', slot: id, text: dur(t - s.since) });
    }
    const due = [...cur].filter(([id, e]) => {
      const s = this.state.get(id);
      return !s || s.pid !== e.pid || t - s.queriedAt >= SHELL_REQUERY_MS;
    });
    if (!due.length) return;
    let table = null;
    try {
      table = await m.procTable();
      m.clearWarns('shellq:'); // 풀렸다 — 다시 못 읽으면 다시 남긴다 (리뷰 2026-12-02)
    } catch (e) {
      m.warnOnce(`shellq:${e.code || e.message}`, { kind: 'system', level: 'warn', action: '셸 확인 실패', text: String(e.code || '').slice(0, 40) });
    }
    for (const [id, e] of due) {
      const prev = this.state.get(id);
      const tasks = table ? shellTasks(e.pid, table) : [];
      const text = !table ? '확인 못 함' : tasks.length ? tasks.map((x) => `${x.shell} · ${x.what}`).join(' / ') : '셸 못 찾음';
      const started = tasks.map((x) => x.since).filter(Boolean).sort((a, b) => a - b)[0];
      const since = prev && prev.pid === e.pid ? prev.since : started || t;
      this.state.set(id, { since, queriedAt: t, text, pid: e.pid, tasks });
      if (!prev || prev.text !== text) m.events.append({ kind: 'system', action: '백그라운드 셸', slot: id, text });
    }
  }

  /** 화면용: 셸이면 { shell: 글자, shells: [{pid, start, shell, what, since}] } · 아니면 둘 다 null */
  view(slotId, ent) {
    if (!(ent && ent.statusRaw === 'shell')) return { shell: null, shells: null };
    const s = this.state.get(slotId) || {};
    return { shell: s.text || '', shells: (s.tasks || []).map(({ pid, start, shell, what, since }) => ({ pid, start, shell, what, since })) };
  }

  /** 대시보드 「셸 종료」 */
  async kill(id, { pid, start }) {
    const m = this.m;
    const slot = m.slots.find((s) => s.id === id);
    if (!slot) return { ok: false, status: 404, error: 'slot' };
    const entry = m.lastBySlot && m.lastBySlot.get(id);
    const r = await verifyShell({ cfg: m.cfg, slot, entry, pid, start, query: m.procQuery, readSession: m.readSession });
    const known = ((this.state.get(id) || {}).tasks || []).find((x) => x.pid === pid);
    const what = known ? `${known.shell} · ${known.what}${known.since ? ` · ${dur(m.now() - known.since)}` : ''}` : `pid ${pid}`;
    if (!r.ok) {
      m.events.append({ kind: 'restart', level: 'warn', action: '셸 종료 안 함', slot: id, text: `${r.why} · ${what}` });
      return { ok: false, status: 409, error: r.why };
    }
    if (m.cfg.dryRun) {
      m.events.append({ kind: 'restart', action: '셸 종료 (dry-run)', slot: id, text: what });
      return { ok: true, dryRun: true };
    }
    try {
      await m.killFn(pid);
    } catch (e) {
      m.events.append({ kind: 'restart', level: 'warn', action: '셸 종료 실패', slot: id, text: `${e.code || 'error'} · ${what}` });
      return { ok: false, status: 500, error: 'kill' };
    }
    m.events.append({ kind: 'restart', action: '셸 종료', slot: id, text: what });
    const s = this.state.get(id);
    if (s) s.queriedAt = 0; // 다음 점검에서 바로 다시 본다
    m.kick();
    return { ok: true };
  }
}

module.exports = { ShellWatch };
