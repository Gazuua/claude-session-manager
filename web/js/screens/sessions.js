/* 세션 화면 (SPEC 14.2): 답 대기 · 로그인 만료 · API 장애 같음 · 모델 · 세션 목록(폰 = 두 줄 줄 · PC = 표) · 최근 로그(PC)
 * 줄마다 전원 스위치 (SPEC 12.4 · DESIGN 6.4.1) — 켜기는 바로 · 끄기는 확인 창 · 기존 탭(데몬이 다룰 수 없음)은 숨김
 * ⋯ 메뉴는 두 가지가 같은 모양이다 (SPEC 14.2 · 2026-11-26 사용성 정리)
 *   세션 하나 (줄 끝 ⋯) = 작업 · 세션 · 빼기
 *   전체 (세션 카드 머리 「전체」) = 작업 · 세션 · 탭 · 묶음 — 같은 이름에 대상 수만 붙는다 · 한꺼번에 하는 것은 모두 여기
 * 묶음 (SPEC 12.7): 카드 머리 아래 걸러 보기(전체 · 묶음 이름들) — 고른 묶음의 세션만 보이고 「전체」 메뉴도 그 묶음만 (단추 이름 = 묶음 이름)
 * 폰은 아래 시트(dialogs.js) · PC 는 펼침 메뉴 — 줄은 여기서 정한다 */
import { ui, data, ST, POLICY, FAMILY, MODELS, EFFORTS, WINDOWS, WIN, slotTitle, can, groupNames, scopeName, scopeSlots } from '../state.js';
import { I, esc, stamp, left, ago, span, tokens, acLabel, pageHead, cardHead, sw } from '../fmt.js';
import { evRow } from './log.js';

/** 전체 메뉴 · 시트의 id (세션 id 는 영문 숫자 _ - 라서 겹치지 않는다) */
export const ALL = '*';

function modeButton(cls) {
  const m = data.status.mode;
  return m.mode === 'opus'
    ? `<button type="button" class="btn ghost ${cls}" data-act="mode" data-target="fable">${I('redo')}Fable 복귀</button>`
    : `<button type="button" class="btn ghost ${cls}" data-act="mode" data-target="opus">${I('swap')}Opus 전환</button>`;
}

/** 자동 전환 스위치 (글자를 눌러도 바뀐다 · 설정 화면과 같은 것) */
export const autoSwitchCtl = () => `<label class="sw-l">${sw(data.status.mode.autoSwitch, 'data-act="auto-switch"')}자동 전환</label>`;

function modelCard(pc) {
  const s = data.status;
  const m = s.mode;
  let st = '';
  if (m.blocked) st = '<span class="st-bad">Fable 한도</span>';
  else if (m.returnDue) st = '<span class="st-bad">복귀 시각 지남</span>';
  const lines = [];
  if (m.fableBlockedUntil) lines.push(`<div class="kv">복귀 <span class="num nobr">${stamp(m.fableBlockedUntil)}</span>${m.blocked ? ` · ${left(m.fableBlockedUntil - s.now)}` : ''}</div>`);
  if ((m.mode === 'opus' || m.blocked) && m.lastLimit) lines.push(`<div class="kv muted">감지 <span class="num nobr">${stamp(m.lastLimit.t)}</span> · ${esc(slotTitle(m.lastLimit.slot))}</div>`);
  const act = can() ? autoSwitchCtl() + (pc ? modeButton('sm') : '') : '';
  const bottom = can() && !pc ? modeButton('full') : '';
  return `<section class="card">${cardHead('sync', '모델', '', act)}<div class="mode-big"><b>${m.mode === 'opus' ? 'Opus' : 'Fable'}</b>${st}</div>${lines.join('')}${usageRows()}${bottom}</section>`;
}

/** 사용량 (SPEC 14.9 · statusline 의 세션 한도 · 주간 한도와 같은 값): 막대 · 사용률(50% 강조색 · 80% 빨강) / 초기화까지 · 시각
 *  값이 없는 한도는 — · 그 주기가 끝났으면 초기화됨 · 10분 넘게 새 값이 없으면(도는 세션 없음) 언제 값인지 */
function usageRows() {
  const s = data.status;
  const u = s.usage;
  if (!u) return '';
  const row = (label, x) => {
    if (!x || x.pct == null) return `<div class="use-r"><div class="use-a"><span class="use-k">${label}</span><span class="muted">${x && x.reset ? '초기화됨' : '—'}</span></div></div>`;
    const lv = x.pct >= 80 ? 'bad' : x.pct >= 50 ? 'warn' : 'ok';
    const when = x.resetsAt ? `<div class="use-s">${left(x.resetsAt - s.now)} · <span class="num nobr">${stamp(x.resetsAt)}</span></div>` : '';
    return `<div class="use-r"><div class="use-a"><span class="use-k">${label}</span><progress class="use-bar use-${lv}" max="100" value="${Math.min(100, Math.max(0, x.pct))}"></progress><span class="use-p num use-${lv}">${Math.round(x.pct)}%</span></div>${when}</div>`;
  };
  const old = s.now - u.at > 10 * 60_000 ? `<div class="use-s">값 <span class="num">${ago(s.now - u.at)}</span> 전</div>` : '';
  return `<div class="use">${row('세션 한도', u.fiveHour)}${row('주간 한도', u.sevenDay)}${old}</div>`;
}

/** 상태 글자 · 색: 켜는 중 · 꺼 둠(대시보드에서 끈 것 — 켜기 전까지 스스로 뜨지 않는다 · SPEC 12.4)은 여기서 덧씌운다 */
export function stOf(v) {
  if (v.starting) return ['켜는 중', 'st-pend'];
  if (v.status === 'off' && v.parked) return ['꺼 둠', 'st-idle'];
  return ST[v.status] || ST.off;
}

/** 꺼져 있고 켜는 중이 아니다 → 켤 수 있다 */
const canOn = (v) => !v.running && !v.starting;
/** 데몬이 다룰 수 있는 탭의 세션 (기존 탭 = 래퍼 없이 뜬 claude 가 아니다) */
const managedRun = (v) => v.running && v.wrapper;

/** 전원 스위치: 켜짐 = 떠 있음 · 켜는 중 (누를 수 없음) / 꺼짐 = 안 떠 있음 — 기존 탭은 숨김 (끄고 켤 수 없다) */
function powerSwitch(v) {
  if (!can() || (v.running && !v.wrapper)) return '';
  const on = v.running || v.starting;
  return sw(on, `data-act="power" data-id="${esc(v.id)}" aria-label="${esc(v.title)} 세션"${v.starting ? ' disabled' : ''}`);
}

function tagsOf(v) {
  return [v.protected && '보호', v.legacy && '기존 탭', v.manual && '수동']
    .filter(Boolean)
    .map((t) => `<span class="tg">${t}</span>`)
    .join('');
}

/** 실제 모델 · effort · 문맥 (기록이 없으면 띄울 모델) */
export function subLine(v) {
  const a = v.actual;
  const parts = [esc(a && a.model ? a.model : FAMILY[v.target.model] || v.target.model)];
  const eff = (a && a.effort) || v.target.effort;
  if (eff) parts.push(esc(eff));
  if (a && a.ctx) parts.push(`<span class="num">${tokens(a.ctx)}</span>`);
  const ic = idleCompactText(v);
  if (ic) parts.push(ic);
  return parts.join(' · ');
}

/** 쉴 때 압축 예정 (SPEC 6.6): 대기 중이고 Claude Code 가 곧 스스로 압축할 세션 — 10분 안이면 강조색 */
export function idleCompactText(v) {
  if (!v.idleCompactAt) return '';
  const ms = v.idleCompactAt - data.status.now;
  const t = ms > 0 ? `압축 <span class="num">${span(ms + 59_999)}</span> 뒤` : '압축 곧';
  return ms < 10 * 60_000 ? `<span class="st-pend">${t}</span>` : t;
}

/** 오늘 한 일 (SPEC 14.13): 「작업 중」이던 시간 · 오늘 만든 커밋 · 압축 (0 은 뺀다) — 덩어리 목록 (첫 덩어리에 「오늘」) */
function todayParts(v) {
  const d = v.today;
  if (!d) return [];
  const parts = [];
  if (d.work >= 60_000) parts.push(`<span class="num">${span(d.work)}</span>`);
  if (d.commits) parts.push(`커밋 <span class="num">${d.commits}</span>`);
  if (d.compacts) parts.push(`압축 <span class="num">${d.compacts}</span>`);
  if (parts.length) parts[0] = `오늘 ${parts[0]}`;
  return parts;
}

/** git 상태 (SPEC 14.11): 브랜치 · 바뀐 파일(새 파일 포함) · ↑올리지 않은 · ↓받지 않은 커밋 · 충돌
 *  quiet = 폰 줄: 기본 브랜치(main · master)에 할 일이 없으면 안 보인다 (줄을 늘리지 않게) */
export function gitLine(v, quiet = false) {
  const g = v.git;
  if (!g) return '';
  const files = g.changed + g.untracked;
  const parts = [esc(g.detached ? '분리된 HEAD' : g.branch || '')];
  if (g.conflicts) parts.push(`<span class="st-bad">충돌 <span class="num">${g.conflicts}</span></span>`);
  if (files) parts.push(`변경 <span class="num">${files}</span>`);
  if (g.ahead) parts.push(`<span class="num">↑${g.ahead}</span>`);
  if (g.behind) parts.push(`<span class="num">↓${g.behind}</span>`);
  if (quiet && parts.length === 1 && /^(main|master)$/.test(g.branch || '')) return '';
  return parts.join(' · ');
}

/** 상태가 이어진 시간 (답 대기면 이유 · 시킨 압축이 도는 중이면 그것 · 적용 대기인데 작업 중이면 그것도)
 *  멈춘 듯 (SPEC 14.10): 작업 중인데 기록이 오래 안 늘었다 — 무엇을 기다리는지 · 마지막 움직임부터 */
export function statusTime(v) {
  if (!v.running || !v.since) return '';
  if (v.stall) return `<span class="st-bad">${v.stall.kind === 'tool' ? '도구 실행' : '응답 없음'} · <span class="num">${ago(data.status.now - v.stall.at)}</span></span>`; // 빨강 = 멈춘 듯 (줄이 좁아 「멈춘 듯」은 로그 · 알림에만)
  const t = `<span class="num">${ago(data.status.now - v.since)}</span>`;
  if (v.status === 'ask' && v.ask) return `${esc(v.ask.reason)} · ${t}`;
  if (v.compacting) return `압축 중 · ${t}`;
  return v.status === 'pending' && v.busy ? `${v.shell != null ? '셸' : '작업 중'} · ${t}` : t;
}

/** 덩어리들 — 좁으면 덩어리 사이에서 줄이 바뀐다 (.g-b · app.css) */
const chunks = (parts) => parts.map((p) => `<span class="g-b">${p}</span>`).join('');

/** 폰 줄의 셋째 줄: 오늘 한 일 · git 상태 (둘 다 없으면 없음) */
const gitRow = (v) => {
  const parts = [...todayParts(v), gitLine(v, true)].filter(Boolean);
  return parts.length ? `<div class="row2-g">${chunks(parts)}</div>` : '';
};

function sessionRow(v) {
  const [label, cls] = stOf(v);
  const ops = can() ? `<div class="row2-ops">${powerSwitch(v)}<button type="button" class="ic" data-act="sheet" data-id="${esc(v.id)}" aria-label="${esc(v.title)} 더보기">${I('more')}</button></div>` : '';
  return `<div class="row2${can() ? ' row2-go' : ''}" ${can() ? `data-act="edit" data-id="${esc(v.id)}"` : ''}><div class="row2-a"><div class="row2-t">${esc(v.title)}${tagsOf(v)}</div><div class="row2-s">${subLine(v)}</div>${gitRow(v)}</div><div class="row2-m"><div class="row2-m1 ${cls}">${label}</div><div class="row2-m2">${statusTime(v)}</div></div>${ops}</div>`;
}

/** 상태별 수 (묶음을 보면 그 묶음만 · 서버 counts 와 같은 셈) */
function countsOf(list) {
  const n = (st) => list.filter((v) => v.status === st).length;
  return { ask: n('ask'), busy: n('busy'), shell: n('shell'), idle: n('idle'), pending: list.filter((v) => v.pending).length, off: n('off'), limit: n('limit') + n('glimit') };
}

/** 카드 머리 글: 상태별 수 · 예약해 둔 탭 작업 (기존 탭 교체 · 탭 다시 만들기 — 취소는 전체 메뉴) */
function countsMeta() {
  const s = data.status;
  const c = scopeName() ? countsOf(scopeSlots()) : s.counts;
  const parts = [c.ask && `답 대기 ${c.ask}`, c.busy && `작업 중 ${c.busy}`, c.shell && `셸 ${c.shell}`, c.idle && `대기 ${c.idle}`, c.pending && `적용 대기 ${c.pending}`, c.limit && `한도 ${c.limit}`, c.off && `꺼짐 ${c.off}`].filter(Boolean).map(esc);
  return parts.concat(reservations().map((r) => `<span class="st-pend">${r}</span>`)).join(' · ');
}
function reservations() {
  const s = data.status;
  const cut = s.cutover || {};
  const rec = s.recreate || {};
  return [cut.pending && '교체 대기', cut.running && '교체 중', rec.pending && '다시 만들기 대기', rec.running && '다시 만들기 중'].filter(Boolean);
}

/* PC 표: 모델 · effort · 자동 압축을 고르기 칸에서 바로 (바뀌어 적용 대기인 칸은 강조색) */
function modelSelect(v) {
  const auto = `자동 · ${(v.actual && v.model === 'auto' && v.actual.model) || FAMILY[v.target.model]}`;
  const on = v.launched && v.launched.model !== v.target.model ? ' sel-on' : '';
  return `<select class="sel${on}" data-field="model" data-id="${esc(v.id)}" aria-label="${esc(v.title)} 모델">${MODELS.map((m) => `<option value="${m}"${v.model === m ? ' selected' : ''}>${m === 'auto' ? esc(auto) : POLICY[m]}</option>`).join('')}</select>`;
}
function effortSelect(v) {
  const eff = (v.actual && v.actual.effort) || v.target.effort;
  const on = v.launched && (v.launched.effort || null) !== (v.target.effort || null) ? ' sel-on' : '';
  return `<select class="sel${on}" data-field="effort" data-id="${esc(v.id)}" aria-label="${esc(v.title)} effort">${EFFORTS.map((e) => `<option value="${e}"${v.effort === e ? ' selected' : ''}>${e === 'auto' ? (eff ? `자동 · ${esc(eff)}` : '자동') : e}</option>`).join('')}</select>`;
}
function acSelect(v) {
  const cur = v.autocompact.enabled ? v.autocompact.window : 'off';
  const l = v.launched && v.launched.autocompact;
  const on = l && (l.enabled !== v.target.autocompact.enabled || (l.window || null) !== (v.target.autocompact.window || null)) ? ' sel-on' : '';
  const opts = [...WINDOWS.map((w) => [w, `켜짐 · ${WIN[w]}`]), ['off', '꺼짐']];
  return `<select class="sel${on}" data-field="ac" data-id="${esc(v.id)}" aria-label="${esc(v.title)} 자동 압축">${opts.map(([k, n]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${n}</option>`).join('')}</select>`;
}

/* ───── ⋯ 메뉴 — 줄 = [아이콘, 이름, 동작, 빨강, 대상 수] · 지금 할 수 없는 것은 숨김 · 묶음이 비면 머리도 숨김 ───── */

/** 세션 하나: 「작업」(세션 안에서 하던 일 · 그 탭에 입력) / 「세션」(Claude 프로세스 자체) / 빼기 (SPEC 14.2 · 18.1)
 *  켜고 끄는 것은 줄의 스위치 — 메뉴에는 스위치로 할 수 없는 것만 (새 대화로 켜기 · 꺼 두기) */
function slotMenuGroups(v) {
  const cmds = v.cmds || []; // 서버가 정한 지금 보낼 수 있는 작업 명령
  const work = [];
  if (cmds.includes('resume')) work.push(['play', '재개', 'cmd-resume']);
  if (cmds.includes('finish')) work.push(['pause', '마치고 중단', 'cmd-finish']);
  if (cmds.includes('stop')) work.push(['stop', '즉시 중단', 'cmd-stop', true]);
  const ses = [];
  if (v.rc) ses.push(['right', '열기', 'rc']); // Remote Control 로 그 세션 (claude.ai)
  if (managedRun(v)) {
    ses.push(['refresh', '재시작', 'restart']);
    if (data.status.caps.compact) ses.push(['compact', '지금 압축', 'compact']);
  }
  if (canOn(v) && v.conv) ses.push(['plus', '새 대화로 켜기', 'on-new']); // 지난 대화를 잇지 않고 (SPEC 12.4)
  if (v.shells && v.shells.length) ses.push(['power', '셸 종료', 'shells']); // 백그라운드 셸 (SPEC 18)
  // 꺼 두기: 이미 꺼진 세션을 재부팅 · 배치로도 안 뜨게 (탭은 그대로) — 스위치는 이미 꺼짐이라 할 수 없다
  if (!v.running && !v.starting && !v.parked) ses.push(['power', '꺼 두기', 'off']);
  const danger = v.protected ? [] : [['x', '빼기', 'remove', true]];
  return [
    ['작업', work],
    ['세션', ses],
    [null, danger],
  ];
}

/** 전체 켜기 · 끄기의 대상 (SPEC 12.4 · 서버 slot-actions.js 의 onAll · offAll 과 같다)
 *  켜기 = 꺼져 있고 켜는 중이 아닌 것 (꺼 둔 것도) · 끄기 = 떠 있는 것 · 꺼졌는데 꺼 둔 것은 아닌 것 (보호 슬롯 · 기존 탭은 빼고) */
export const powerTargets = () => ({
  on: scopeSlots().filter(canOn),
  off: scopeSlots().filter((v) => !v.protected && !(v.running && !v.wrapper) && (v.running || !v.parked)),
});

/** 전체 작업 명령을 보낼 세션 (서버가 정한 슬롯마다의 cmds) */
export const cmdTargets = (k) => scopeSlots().filter((v) => (v.cmds || []).includes(k));

/** 전체: 세션 하나의 메뉴와 같은 묶음 · 같은 이름 (대상 수가 붙는다) + 탭 (기존 탭 교체 · 탭 다시 만들기 — 예약 중이면 취소 · 전체를 볼 때만) + 묶음 (새 묶음 · 고치기 · 풀기) */
function bulkMenuGroups() {
  const s = data.status;
  const work = [];
  for (const [k, ic, n, del] of [
    ['resume', 'play', '재개'],
    ['finish', 'pause', '마치고 중단'],
    ['stop', 'stop', '즉시 중단', true],
  ]) {
    const c = cmdTargets(k).length;
    if (c) work.push([ic, n, `all-cmd-${k}`, del, c]);
  }
  const p = powerTargets();
  const ses = [];
  if (scopeSlots().length) ses.push(['settings', '설정', 'all-edit']);
  if (p.on.length) ses.push(['power', '켜기', 'all-on', false, p.on.length]);
  if (p.off.length) ses.push(['power', '끄기', 'all-off', false, p.off.length]);
  // 탭 (SPEC 11 · 11.1): 기존 탭이 있으면 교체 · 없고 탭이 하나라도 있으면 다시 만들기 (교체를 예약해 두었으면 그 뒤에) · 예약 중이면 취소
  const tabs = [];
  const cut = s.cutover || {};
  const rec = s.recreate || {};
  const g = scopeName();
  if (!g && s.caps.cutover && s.legacy > 0 && !cut.pending) tabs.push(['swap', '기존 탭 교체', 'cutover', false, s.legacy]);
  if (!g && cut.pending) tabs.push(['x', '교체 취소', 'cutover-cancel']);
  if (!g && s.caps.recreate && (!s.legacy || cut.pending) && !rec.pending && !rec.running && !cut.running && s.slots.some((v) => v.tab)) tabs.push(['refresh', '탭 다시 만들기', 'recreate']);
  if (!g && rec.pending) tabs.push(['x', '다시 만들기 취소', 'recreate-cancel']);
  // 묶음 (SPEC 12.7): 전체를 볼 때 새 묶음 · 묶음을 볼 때 그 묶음 고치기 · 풀기
  const grp = g ? [['settings', '묶음 고치기', 'group-edit'], ['x', '묶음 풀기', 'group-del']] : s.slots.length > 1 ? [['plus', '새 묶음', 'group-new']] : [];
  return [
    ['작업', work],
    ['세션', ses],
    ['탭', tabs],
    ['묶음', grp],
  ];
}

function groupsHtml(groups, id) {
  const row = ([ic, n, act, del, count]) => `<button type="button" class="mm-i${del ? ' del' : ''}" data-act="${act}" data-id="${esc(id)}">${I(ic)}<span>${n}</span>${count ? `<span class="mm-n num">${count}</span>` : ''}</button>`;
  return groups
    .filter(([, rows]) => rows.length)
    .map(([head, rows]) => `${head ? `<div class="mm-h">${head}</div>` : ''}${rows.map(row).join('')}`)
    .join('<hr>');
}

/** 메뉴 안 (폰 아래 시트 · PC 펼침이 같이 씀) — 세션 하나: 폰 시트에는 맨 위에 「설정」(PC 는 표의 고르기 칸에서 바꾼다) */
export function menuBody(v, withSettings) {
  const groups = slotMenuGroups(v);
  if (withSettings) groups[1][1].unshift(['settings', '설정', 'edit']);
  return groupsHtml(groups, v.id);
}
export const bulkMenuBody = () => groupsHtml(bulkMenuGroups(), ALL);

/** PC 펼침 메뉴 (줄 끝 ⋯ · 카드 머리 「전체」 — 같은 부품) */
function pcMenu(id, body, btn) {
  if (!body) return '';
  const open = ui.menu === id;
  return `<span class="more${open ? ' mm-open' : ''}">${btn(open)}<span class="mmenu">${body}</span></span>`;
}
const rowMenu = (v) =>
  can() ? pcMenu(v.id, menuBody(v, false), (open) => `<button type="button" class="ic" data-act="menu" data-id="${esc(v.id)}" aria-label="${esc(v.title)} 더보기" aria-haspopup="menu" aria-expanded="${open}">${I('more')}</button>`) : '';

/** 세션 카드 머리의 「전체」 — 폰은 아래 시트 · PC 는 펼침 메뉴 */
function bulkButton(phone) {
  if (!can() || !data.status.slots.length) return '';
  const label = `${I('more')}${esc(scopeName() || '전체')}`;
  if (phone) return `<button type="button" class="btn sm ghost" data-act="sheet" data-id="${ALL}">${label}</button>`;
  return pcMenu(ALL, bulkMenuBody(), (open) => `<button type="button" class="btn sm ghost" data-act="menu" data-id="${ALL}" aria-haspopup="menu" aria-expanded="${open}">${label}</button>`);
}

/** 묶음 걸러 보기 (SPEC 12.7): 묶음이 있을 때만 · 전체 · 묶음 이름들 */
function groupSeg() {
  const names = groupNames();
  if (!names.length) return '';
  const cur = scopeName();
  const btn = (v, n) => `<button type="button" data-act="group-pick" data-v="${esc(v)}" class="${(cur || '') === v ? 'on' : ''}">${esc(n)}</button>`;
  return `<span class="seg grp-seg">${btn('', '전체')}${names.map((n) => btn(n, n)).join('')}</span>`;
}

function sessionsTable() {
  const actions = can();
  const rows = scopeSlots()
    .map((v) => {
      const [label, cls] = stOf(v);
      const time = statusTime(v);
      const cells = actions
        ? `<td>${modelSelect(v)}</td><td>${effortSelect(v)}</td><td>${acSelect(v)}</td>`
        : `<td>${esc(POLICY[v.model])}</td><td>${esc(v.effort)}</td><td>${acLabel(v.autocompact)}</td>`;
      return `<tr><td class="n num muted">${v.order}</td><td><b>${esc(v.title)}</b>${tagsOf(v)}</td><td class="dir">${esc(v.dir)}${v.git ? `<div class="git-l">${gitLine(v)}</div>` : ''}${v.today ? `<div class="git-l">${chunks(todayParts(v))}</div>` : ''}</td><td><span class="${cls}">${label}</span>${time ? ` <span class="muted">${time}</span>` : ''}${v.idleCompactAt ? `<div class="git-l">${idleCompactText(v)}</div>` : ''}</td>${cells}<td class="n num">${v.actual ? tokens(v.actual.ctx) : ''}</td>${actions ? `<td class="ops">${powerSwitch(v)}${rowMenu(v)}</td>` : ''}</tr>`;
    })
    .join('');
  const head = `<th class="n h-n">#</th><th class="h-name">세션</th><th class="h-dir">폴더</th><th class="h-st">상태</th><th class="h-model">모델</th><th class="h-eff">effort</th><th class="h-ac">자동 압축</th><th class="n h-ctx">문맥</th>${actions ? '<th class="h-ops"></th>' : ''}`;
  const seg = groupSeg();
  return `<section class="card ses-card">${cardHead('list', '세션', countsMeta(), bulkButton(false))}${seg ? `<div class="grp-row">${seg}</div>` : ''}<table class="tbl ses"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></section>`;
}

/** 답 대기 (질문 · 선택 창 · 입력 요청): 있을 때만 맨 위에 · 열기 = Remote Control 로 그 세션 (SPEC 14.2) */
function askCard() {
  const list = data.status.slots.filter((v) => v.status === 'ask');
  if (!list.length) return '';
  const row = (v) => {
    const open = v.rc ? `<div class="row2-ops"><a class="btn sm" href="${esc(v.rc)}" target="_blank" rel="noopener noreferrer">${I('right')}열기</a></div>` : '';
    return `<div class="row2"><div class="row2-a"><div class="row2-t">${esc(v.title)}${tagsOf(v)}</div><div class="row2-s">${statusTime(v)}</div></div>${open}</div>`;
  };
  return `<section class="card ask-card">${cardHead('bell', '답 대기', `<span class="num">${list.length}</span>`)}${list.map(row).join('')}</section>`;
}

/** 로그인 만료 (SPEC 14.2 · 2026-11-28): 끝나기 7일 전부터 · 끝났거나 로그아웃이면 — 있을 때만 맨 위 · 하는 일은 PC 에서 claude auth login */
function loginCard() {
  const l = data.status.login;
  if (!l || !l.level) return '';
  const st = l.level === 'out' ? '<span class="st-bad">로그아웃</span>' : l.level === 'expired' ? '<span class="st-bad">끝남</span>' : `<span class="st-pend">${left(l.expiresAt - data.status.now)}</span>`;
  const when = l.level !== 'out' && l.expiresAt ? `<span class="num nobr">${stamp(l.expiresAt)}</span>` : 'Claude Code';
  return `<section class="card ask-card">${cardHead('info', '로그인', st)}<div class="row2"><div class="row2-a"><div class="row2-t">${when}</div><div class="row2-s num">claude auth login</div></div></div></section>`;
}

/** API 장애 같음 (SPEC 14.12): 여러 세션이 한꺼번에 API 오류 · 응답 없음 — 있을 때만 맨 위 */
function outageCard() {
  const o = data.status.outage;
  if (!o) return '';
  return `<section class="card ask-card">${cardHead('info', 'API 장애 같음', `<span class="st-bad num">${ago(data.status.now - o.since)}</span>`)}<div class="row2"><div class="row2-a"><div class="row2-t">세션 <span class="num">${o.slots}</span>개</div><div class="row2-s">${o.why.map(esc).join(' · ')}</div></div></div></section>`;
}

export function sessionsScreen(phone) {
  const s = data.status;
  if (phone) {
    const list = scopeSlots();
    const meta = [`<span class="num">${list.length}</span>`, ...reservations().map((r) => `<span class="st-pend">${r}</span>`)].join(' · ');
    const seg = groupSeg();
    return `${askCard()}${outageCard()}${loginCard()}${modelCard(false)}<section class="card">${cardHead('list', '세션', meta, bulkButton(true))}${seg ? `<div class="grp-row">${seg}</div>` : ''}${list.map(sessionRow).join('')}</section>`;
  }
  const recent = data.recent || [];
  const log = `<section class="card">${cardHead('clock', '로그', '', '<a class="lnk" href="#log" data-tab="log">전체</a>')}${recent.length ? recent.map(evRow).join('') : '<div class="empty">없음</div>'}</section>`;
  return `${pageHead('list', '세션', s.slots.length)}${askCard()}${outageCard()}${loginCard()}<div class="grid2">${modelCard(true)}${log}</div>${sessionsTable()}`;
}
