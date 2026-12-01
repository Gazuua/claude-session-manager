/* 관제 (SPEC 14.2): 상태 묶음 → 볼 일 목록 · 종합 등 · 등 색 · 게이지 값
 * 값만 받아 값만 돌려준다 (그리지 않고 · 다른 모듈을 모른다 — 시험은 node 로 · test/watch.test.js)
 * 새 기능은 여기 볼 일 하나를 더한다 — 세션 화면에 카드를 새로 만들지 않는다 (DESIGN 7) */

/** 한도로 멈춘 세션인가 (상태 limit · glimit — 화면의 이름은 둘 다 「멈춤」 · 어느 한도인지는 v.stopped.kind) */
export const stoppedBy = (v) => v.status === 'limit' || v.status === 'glimit';

/** 세션 한 줄의 등: bad(빨강 · 이상) · ask · pend(강조색 · 내 차례 · 적용 대기 · 한도로 멈춤) · run(초록) · idle(빈 고리) · off
 *  한도로 멈춘 세션은 빨강이 아니다 — 한도는 계정의 일이라 이상 구역의 한 줄이 빨강이고, 그 세션은 풀리기를 기다린다 (SPEC 7.7) */
export function lampOf(v) {
  if (v.starting) return 'pend';
  if (v.stall || v.status === 'check') return 'bad';
  if (v.status === 'ask') return 'ask';
  if (v.status === 'pending' || stoppedBy(v)) return 'pend';
  if (v.status === 'busy' || v.status === 'shell') return 'run';
  return v.status === 'off' ? 'off' : 'idle';
}

/** 볼 일 목록 — 빨강(이상)이 앞 · 그 안에서는 세션 순서
 *  { lv: 'bad' | 'todo', kind, slot?, … } · kind: limit · stall · check · outage · login · daemon · return · mem · disk · ask · stopped
 *  한도 (SPEC 7.7): 걸려 있는 계정 한도마다 한 줄 (limit — 세션마다가 아니다 · which = fiveHour · sevenDay · fable · other · slots = 그 한도로 멈춘 세션 수)
 *    한도가 풀렸는데 아직 멈춰 있는 세션은 내 차례 (stopped — 이어서 시킨다) */
export function alertsOf(s) {
  if (!s) return [];
  const limits = s.limits || [];
  const bad = limits.map((l) => ({ lv: 'bad', kind: 'limit', which: l.kind, until: l.until, slots: l.slots }));
  const todo = [];
  for (const v of s.slots || []) {
    if (v.stall) bad.push({ lv: 'bad', kind: 'stall', slot: v.id, what: v.stall.kind, since: v.stall.at });
    else if (stoppedBy(v) && !limits.some((l) => v.stopped && l.kind === v.stopped.kind)) todo.push({ lv: 'todo', kind: 'stopped', slot: v.id, since: v.since, resume: (v.cmds || []).includes('resume') });
    else if (v.status === 'check') bad.push({ lv: 'bad', kind: 'check', slot: v.id });
    if (v.status === 'ask') todo.push({ lv: 'todo', kind: 'ask', slot: v.id, reason: v.ask ? v.ask.reason : '', since: v.since, rc: !!v.rc });
  }
  if (s.outage) bad.push({ lv: 'bad', kind: 'outage', since: s.outage.since, slots: s.outage.slots });
  if (s.daemon && s.daemon.procCheck && s.daemon.procCheck !== 'ok') bad.push({ lv: 'bad', kind: 'daemon' });
  if (s.mode && s.mode.returnDue) bad.push({ lv: 'bad', kind: 'return' });
  // 이 PC (SPEC 14.15): 메모리가 90% 이상인 채로 1분 넘게 · 디스크가 거의 찼다 (5% 아래로 남음)
  const pc = s.pc;
  if (pc && pc.memHotAt && s.now - pc.memHotAt >= MEM_HOT_MS) bad.push({ lv: 'bad', kind: 'mem', pct: pc.mem, since: pc.memHotAt });
  for (const d of (pc && pc.disks) || []) if (d.total > 0 && (1 - d.free / d.total) * 100 >= DISK_LV[1]) bad.push({ lv: 'bad', kind: 'disk', name: d.name, free: d.free });
  const l = s.login;
  if (l && l.level) (l.level === 'soon' ? todo : bad).push({ lv: l.level === 'soon' ? 'todo' : 'bad', kind: 'login', level: l.level, expiresAt: l.expiresAt || null });
  return bad.concat(todo);
}

/** 종합 등: 볼 일이 없으면 good · 이상이 섞였으면 bad · 아니면 warn — n = 볼 일 수 */
export function masterOf(items) {
  if (!items.length) return { lv: 'good', n: 0 };
  return { lv: items.some((a) => a.lv === 'bad') ? 'bad' : 'warn', n: items.length };
}

/** 게이지 색 단계: '' (평소 · 회색) · warn (강조색) · bad (빨강) */
export const levelOf = (pct, warn, bad) => (pct >= bad ? 'bad' : pct >= warn ? 'warn' : '');
export const USE_LV = [50, 80]; // 사용량 (statusline 과 같은 단계 · SPEC 14.9)
export const PC_LV = [75, 90]; // CPU · 메모리 · GPU
export const DISK_LV = [90, 95]; // 디스크 (쓴 비율)
export const MEM_HOT_MS = 60_000; // 메모리가 높은 채로 이만큼 이어지면 볼 일

/** 사용량 게이지의 눈금: 그 주기가 지난 만큼 (0 ~ 100) — 채움이 눈금을 앞서면 빨리 쓰는 중 · 모르면 null */
export const USE_WINDOW = { fiveHour: 5 * 3600_000, sevenDay: 7 * 86400_000 };
export function elapsedPct(resetsAt, now, windowMs) {
  if (!resetsAt || !windowMs) return null;
  const left = resetsAt - now;
  if (left <= 0 || left > windowMs) return null;
  return Math.round((1 - left / windowMs) * 100);
}

/** 문맥 막대: 채움 % (기준 = ctxMax) · 곧 압축이면 warn (쉴 때 압축 10분 안 · 기준의 90% 이상) */
export function ctxOf(v, now) {
  const ctx = v.actual && v.actual.ctx;
  if (!v.running || !ctx || !v.ctxMax) return null;
  const pct = Math.max(0, Math.min(100, (ctx / v.ctxMax) * 100));
  const soon = !!v.idleCompactAt && v.idleCompactAt - now < 10 * 60_000;
  return { pct, lv: soon || pct >= 90 ? 'warn' : '' };
}

/* ───── 설정 항목의 지금 값 (SPEC 14.2 · 설정 첫 화면의 줄) — 가장 급한 것 하나 ───── */

/** 버전 비교 (서버 claude/releases.js cmpVer 와 같은 규칙) */
const cmpVer = (a, b) => {
  const x = String(a || '').split('.').map(Number);
  const y = String(b || '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
};
/** 설치된 것보다 새 Claude Code 가 있나 */
export const newerVer = (u) => !!(u && u.latest && u.installed && cmpVer(u.latest, u.installed) > 0);

/** 시스템: 데몬 확인 필요 → 로그아웃 → 로그인 끝남 → 로그인 곧 끝남 → Claude Code 새 버전 → 옛 버전 세션 → 정상
 *  { lv: 'bad' | 'todo' | '', kind: daemon · logout · expired · login · update · outdated · ok } */
export function sysNote(s) {
  if (s.daemon && s.daemon.procCheck && s.daemon.procCheck !== 'ok') return { lv: 'bad', kind: 'daemon' };
  const l = s.login;
  if (l && (l.loggedIn === false || l.level === 'out')) return { lv: 'bad', kind: 'logout' };
  if (l && l.level === 'expired') return { lv: 'bad', kind: 'expired' };
  if (l && l.level === 'soon') return { lv: 'todo', kind: 'login' };
  const u = s.updates;
  if (u && !u.updating && newerVer(u)) return { lv: 'todo', kind: 'update' };
  if (u && u.outdated > 0) return { lv: 'todo', kind: 'outdated' };
  return { lv: '', kind: 'ok' };
}

/** 알림: 앱 기기가 끊겼으면 그것 → 이 기기가 켜져 있으면 그것 → 받는 기기 수 → 꺼짐 (on = 이 기기 알림이 켜져 있나)
 *  앱 끊김은 여기(설정 줄)에만 — 세션 화면의 볼 일 목록에는 올리지 않는다 (폰이 꺼져 있거나 tailnet 밖이면 늘 떠 있게 된다 · 사용자 결정 2026-11-28) */
export function pushNote(s, on) {
  const devs = (s.push && s.push.devices) || [];
  if (devs.some((d) => d.kind === 'app' && !d.live)) return { lv: 'todo', kind: 'app-down' };
  if (on) return { lv: '', kind: 'on' };
  return devs.length ? { lv: '', kind: 'devices', n: devs.length } : { lv: '', kind: 'off' };
}
