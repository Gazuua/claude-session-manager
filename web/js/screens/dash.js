/* 계기판 · 이상 (SPEC 14.2 · DESIGN 7) — 세션 화면의 위 두 구역
 * 계기판: 모드 한 낱말 + 게이지 넷 (세션 한도 · 주간 한도 · CPU · 메모리) — 폰은 누르면 상세(아래 시트) · PC 는 한 줄에 조작까지
 *   조작 = 모델 고르기 (세그먼트 Fable · Opus · Sonnet — 「자동」 세션이 쓸 모델 · SPEC 7.2) · 자동 전환 (스위치)
 *   사용량 게이지의 눈금 = 그 주기가 지난 만큼 (채움이 눈금을 앞서면 빨리 쓰는 중 — 뜻은 모델 상세의 범례 「지난 시간」 · PC 는 올리면) · 색은 평소 회색 · 가까워지면 강조색 · 빨강
 * 이상: 볼 일이 있을 때만 · 한 줄에 하나 (점 · 이름 · 무엇 · 할 일 하나) — 무엇이 볼 일인지는 watch.js 가 정한다
 *   무엇 = 세션 이름 · 시간이 앞 (좁은 폰에서는 뒤부터 잘린다) */
import { ui, data, CHECK, LIMIT, modelName, slotOf, slotTitle, can, canOpen } from '../state.js';
import { I, esc, stamp, left, ago, sw, gauge, lamp, size, pressed } from '../fmt.js';
import { alertsOf, levelOf, USE_LV, PC_LV, USE_WINDOW, elapsedPct } from '../watch.js';
import { managedRun } from './slot.js';

const STALE_MS = 10 * 60_000; // 사용량 값이 이보다 오래됐으면 흐리게 (도는 세션이 없으면 새 값이 안 온다)

/** 지금 모드의 이름 (「자동」 세션이 쓰는 모델) — 버전까지: Fable 5.2 · Opus 5.5 */
const modeName = () => modelName(data.status.mode.mode);

/** 모델 고르기 (SPEC 7.2 · 사용자 요청 2026-11-28 — Fable ↔ Opus 단추와 전체 설정의 모델 칸을 하나로): 고를 수 있는 모델들 · 지금 것이 켜짐 · 다른 것을 누르면 확인 창 */
function modeSeg() {
  const m = data.status.mode;
  return `<span class="seg mode-seg" role="group" aria-label="모델">${(m.models || ['fable', 'opus']).map((k) => `<button type="button" data-act="mode" data-target="${k}" class="${m.mode === k ? 'on' : ''}"${pressed(m.mode === k)}>${esc(modelName(k))}</button>`).join('')}</span>`;
}

/** Fable 복귀 단추 (「복귀 시각 지남」 줄의 할 일) */
const returnButton = () => `<button type="button" class="btn ghost sm" data-act="mode" data-target="fable">${I('redo')}Fable 복귀</button>`;

/** 자동 전환 스위치 (글자를 눌러도 바뀐다 · 설정 화면과 같은 것) */
const autoSwitchCtl = () => `<label class="sw-l">자동 전환${sw(data.status.mode.autoSwitch, 'data-act="auto-switch"')}</label>`;

/** 모드 옆 상태 — 평소에는 없다
 *  Fable 한도 (한도 오류를 봤다 · 남은 시간) · 복귀 시각 지남 · 손으로 다른 모델을 골랐으면 「Fable 복귀」까지 남은 시간 (자동 전환이 켜져 있을 때 — 다음 초기화 때 돌아온다) · 자동 전환을 꺼 두었으면 그것 */
function modeState() {
  const s = data.status;
  const m = s.mode;
  const out = [];
  if (m.limited) {
    out.push('<span class="dash-s w-bad">Fable 한도</span>');
    if (m.fableBlockedUntil) out.push(`<span class="dash-s muted num">${left(m.fableBlockedUntil - s.now)}</span>`);
  } else if (m.returnDue) out.push('<span class="dash-s w-bad">복귀 시각 지남</span>');
  else if (m.mode !== 'fable' && m.autoSwitch && m.blocked) out.push(`<span class="dash-s muted">Fable 복귀 · <span class="num">${left(m.fableBlockedUntil - s.now)}</span></span>`);
  if (!m.autoSwitch) out.push('<span class="dash-s muted">자동 전환 끔</span>');
  return out.join('');
}

const gb = (n) => (n / 2 ** 30).toFixed(n >= 10 * 2 ** 30 ? 0 : 1);

/** 게이지 넷의 값: { name, pct, lv, tick, sub, when, old } — 값이 없는 칸은 none (— · 초기화됨) */
function gaugeCells() {
  const s = data.status;
  const cells = [];
  const u = s.usage;
  if (u) {
    const old = s.now - u.at > STALE_MS;
    for (const k of ['fiveHour', 'sevenDay']) {
      const name = LIMIT[k];
      const x = u[k];
      if (!x || x.pct == null) cells.push({ name, use: true, none: x && x.reset ? '초기화됨' : '—' });
      else cells.push({ name, use: true, pct: Math.round(x.pct), lv: levelOf(x.pct, ...USE_LV), tick: elapsedPct(x.resetsAt, s.now, USE_WINDOW[k]), sub: x.resetsAt ? left(x.resetsAt - s.now) : '', when: x.resetsAt || null, old });
    }
  }
  if (s.pc) {
    cells.push(s.pc.cpu == null ? { name: 'CPU', none: '—' } : { name: 'CPU', pct: s.pc.cpu, lv: levelOf(s.pc.cpu, ...PC_LV) });
    cells.push({ name: '메모리', pct: s.pc.mem, lv: levelOf(s.pc.mem, ...PC_LV), sub: `${gb(s.pc.memUsed)} / ${gb(s.pc.memTotal)}GB` });
  }
  return cells;
}

const pctText = (c) => (c.none ? `<span class="muted">${c.none}</span>` : `${c.pct}%`);

/** 눈금의 범례: 사용량 막대 위의 세로 눈금 = 그 주기에서 지난 시간 (모양 + 이름 — 눌러 보기 전에 안다) */
const tickMark = '<svg class="gg" width="2" height="12" aria-hidden="true"><rect class="gg-t" width="2" height="12" rx="1"/></svg>지난 시간';

/** 폰: 계기판 카드 — 누르면 모델 상세 (아래 시트) */
export function phoneDash() {
  const m = data.status.mode;
  const cells = gaugeCells()
    .map((c) => `<span class="gc${c.old ? ' old' : ''}"><span class="gc-h"><span class="gc-k">${c.name}</span><span class="gc-p num${c.lv ? ` p-${c.lv}` : ''}">${pctText(c)}</span></span>${gauge(c.none ? 0 : c.pct, { lv: c.lv, tick: c.tick ?? null })}</span>`)
    .join('');
  return `<button type="button" class="card dash" data-act="dash"><span class="dash-m"><b class="dash-mode">${esc(modeName())}</b>${modeState()}<span class="dash-go">${I('right')}</span></span>${cells ? `<span class="dash-g">${cells}</span>` : ''}</button>`;
}

/** PC: 계기판 (옆 칸 · 좁은 창에서는 목록 위) — 모드 · 복귀 시각 · 모델 고르기 · 자동 전환 / 게이지 넷 (아래 줄에 남은 시간 · 쓰는 양 · 눈금이 있으면 그 범례 · CPU · 메모리를 누르면 자원 화면) */
export function pcDash() {
  const s = data.status;
  const m = s.mode;
  const back = m.fableBlockedUntil > s.now && (m.blocked || m.mode !== 'fable') ? `<div class="pd-m2">복귀 <span class="num nobr">${stamp(m.fableBlockedUntil)}</span></div>` : '';
  const ctl = can() ? `<div class="pd-m3">${modeSeg()}${autoSwitchCtl()}</div>` : '';
  const cells = gaugeCells()
    .map((c) => {
      const sub = c.old ? `값 <span class="num">${ago(s.now - s.usage.at)}</span> 전` : c.sub ? `<span class="num">${c.sub}</span>` : '';
      const tip = c.when ? ` title="초기화 ${stamp(c.when)}"` : '';
      const lg = c.tick != null ? `<span class="pg-lg">${tickMark}</span>` : '';
      const [open, close] = c.use ? ['div', 'div'] : ['a href="#res" data-tab="res"', 'a']; // 이 PC 의 값은 자원 화면으로
      return `<${open} class="pg${c.old ? ' old' : ''}"${tip}><div class="pg-h"><span class="pg-k">${c.name}</span><span class="pg-p num${c.lv ? ` p-${c.lv}` : ''}">${pctText(c)}</span></div>${gauge(c.none ? 0 : c.pct, { lv: c.lv, tick: c.tick ?? null, h: 7 })}<div class="pg-s"><span class="pg-st">${sub}</span>${lg}</div></${close}>`;
    })
    .join('');
  return `<section class="card dash"><div class="pd"><div class="pd-m"><div class="pd-m1"><b class="dash-mode">${esc(modeName())}</b>${modeState()}</div>${back}${ctl}</div>${cells ? `<div class="pd-g">${cells}</div>` : ''}</div></section>`;
}

/** 폰: 모델 상세 (아래 시트 안) — 복귀 · 감지 시각 · 사용량 (초기화 시각까지) · 자동 전환 · 수동 전환 */
export function dashSheetBody() {
  const s = data.status;
  const m = s.mode;
  let st = '';
  if (m.limited) st = '<span class="st-bad">Fable 한도</span>';
  else if (m.returnDue) st = '<span class="st-bad">복귀 시각 지남</span>';
  const lines = [];
  if (m.fableBlockedUntil > s.now) lines.push(`<div class="kv">복귀 <span class="num nobr">${stamp(m.fableBlockedUntil)}</span>${m.blocked ? ` · ${left(m.fableBlockedUntil - s.now)}` : ''}</div>`);
  if (m.limited && m.lastLimit) lines.push(`<div class="kv muted">감지 <span class="num nobr">${stamp(m.lastLimit.t)}</span> · ${esc(slotTitle(m.lastLimit.slot))}</div>`);
  const u = s.usage;
  const rows = gaugeCells()
    .filter((c) => c.use)
    .map((c) => {
      const when = c.when ? `<div class="use-s">${c.sub} · <span class="num nobr">${stamp(c.when)}</span></div>` : '';
      return `<div class="use-r"><div class="use-a"><span class="use-k">${c.name}</span>${gauge(c.none ? 0 : c.pct, { lv: c.lv, tick: c.tick ?? null, h: 8 })}<span class="use-p num${c.lv ? ` p-${c.lv}` : ''}">${pctText(c)}</span></div>${when}</div>`;
    })
    .join('');
  const old = u && s.now - u.at > STALE_MS ? `<div class="use-s">값 <span class="num">${ago(s.now - u.at)}</span> 전</div>` : '';
  // 범례: 막대 위의 눈금이 무엇인지 (눈금이 하나라도 그려졌을 때만)
  const legend = gaugeCells().some((c) => c.use && c.tick != null) ? `<div class="use-lg">${tickMark}</div>` : '';
  // 조작: 모델 고르기 (이름표 「모델」 + 세그먼트) · 자동 전환 (스위치)
  const ctl = can() ? `<hr><div class="ds-row ds-col">모델${modeSeg()}</div><label class="ds-row">자동 전환${sw(m.autoSwitch, 'data-act="auto-switch"')}</label>` : '';
  return `<div class="mode-big"><b>${esc(modeName())}</b>${st}</div>${lines.join('')}${rows ? `<div class="use">${rows}${legend}${old}</div>` : ''}${ctl}`;
}

/* ───── 이상 (볼 일): 있을 때만 ───── */

const chev = `<span class="arow-go">${I('right')}</span>`;

/** 볼 일 한 줄 → [이름, 무엇(조각들), 단추, 누르면 할 일(data-act …)] */
function alertParts(a, pc) {
  const s = data.status;
  const v = a.slot ? slotOf(a.slot) : null;
  const title = v ? esc(v.title) : '';
  const t = (ms) => (ms ? `<span class="num">${ago(s.now - ms)}</span>` : '');
  const open = v ? ` data-act="${pc ? 'pick' : 'sheet'}" data-id="${esc(v.id)}"` : '';
  switch (a.kind) {
    case 'stall': {
      const btn = pc && can() && v && managedRun(v) ? `<button type="button" class="btn ghost sm" data-act="restart" data-id="${esc(v.id)}">${I('refresh')}재시작</button>` : '';
      return ['멈춘 듯', [title, t(a.since), pc ? (a.what === 'tool' ? '도구 실행' : '응답 없음') : ''], btn, open];
    }
    case 'limit': // 계정 한도 — 세션마다가 아니라 한 줄 (SPEC 7.7) · 남은 시간 · PC 는 풀리는 시각 · 그 한도로 멈춘 세션 수 · 누르면 모델 상세 (사용량)
      return [LIMIT[a.which] || LIMIT.other, [a.until ? `<span class="num">${left(a.until - s.now)}</span>` : '', pc && a.until ? `<span class="num nobr">${stamp(a.until)}</span>` : '', a.slots ? `멈춘 세션 <span class="num">${a.slots}</span>` : ''], '', pc ? '' : ' data-act="dash"'];
    case 'stopped': {
      // 한도는 풀렸는데 멈춰 있다 → 이어서 시킨다 (재개 = 그 탭에 정해 둔 글 · SPEC 18.1)
      const btn = pc && can() && v && a.resume ? `<button type="button" class="btn sm" data-act="cmd-resume" data-id="${esc(v.id)}">${I('play')}재개</button>` : '';
      return ['멈춤', [title, t(a.since), pc && v && v.stopped ? LIMIT[v.stopped.kind] || '' : ''], btn, open];
    }
    case 'check':
      return ['확인 필요', [title, v ? CHECK[v.check] || '' : ''], '', open];
    case 'outage':
      return ['API 장애 같음', [`세션 <span class="num">${a.slots}</span>`, t(a.since), ...(pc && s.outage ? s.outage.why.map(esc) : [])], '', ''];
    case 'daemon':
      return ['데몬', ['확인 필요'], '', ''];
    case 'return':
      return ['복귀 시각 지남', ['Fable'], pc && can() ? returnButton() : '', pc ? '' : ' data-act="dash"'];
    case 'login': {
      const what = a.level === 'out' ? '로그아웃' : a.level === 'expired' ? '끝남' : `<span class="num">${left(a.expiresAt - s.now)}</span>`;
      const when = pc && a.level !== 'out' && a.expiresAt ? `<span class="num nobr">${stamp(a.expiresAt)}</span>` : '';
      return ['로그인', [what, when, '<span class="num">claude auth login</span>'], '', ''];
    }
    case 'ask': {
      const btn = v && canOpen(v) ? `<button type="button" class="btn ghost sm" data-act="open" data-id="${esc(v.id)}">${I('right')}열기</button>` : '';
      return ['답 대기', [title, t(a.since), pc ? esc(a.reason) : ''], btn, open]; // 이유(선택 창 등)는 폰에서는 상세에
    }
    // 이 PC (SPEC 14.15) — 누르면 자원 화면
    case 'mem':
      return ['메모리', [`<span class="num">${a.pct}%</span>`, t(a.since)], '', ' data-tab="res"'];
    case 'disk':
      return ['디스크', [esc(a.name), `남은 <span class="num">${size(a.free)}</span>`], '', ' data-tab="res"'];
    default:
      return null;
  }
}

/** 앞의 셋(이상이 먼저)은 늘 보이고 그 뒤의 세션 일은 「n건 더」로 접는다 — 폰에서 볼 일 일곱이 세션 줄을 화면 밖으로 밀었다 (디자인 v4)
 *  접는 것은 세션의 일뿐이다: 그 세션의 줄에 색으로 보인다 · 로그인 · 디스크 · 데몬처럼 세션이 없는 것은 접으면 어디에도 안 보인다 (2026-12-23 리뷰)
 *  접을 것이 하나면 접지 않는다 (「1건 더」 한 줄이 그 줄을 보이는 것과 같은 자리다) */
const ALERTS_CUT = 3;
const folds = (a, i) => i >= ALERTS_CUT && !!a.slot;

/** 이상 구역 — 볼 일이 없으면 구역이 없다 */
export function alertsCard(pc) {
  const all = alertsOf(data.status);
  const extra = all.filter(folds).length;
  const cut = extra > 1 && !ui.alertsAll;
  const rows = (cut ? all.filter((a, i) => !folds(a, i)) : all)
    .map((a) => {
      const p = alertParts(a, pc);
      if (!p) return '';
      const [name, sub, btn, open] = p;
      const kind = a.lv === 'bad' ? 'bad' : 'ask';
      const body = `<b class="w-${kind}">${name}</b><span class="arow-s">${sub.filter(Boolean).join(' · ')}</span>`;
      // 누르면 열리는 줄: 이름 · 무엇은 단추 (키보드로도 연다 · 2026-12-02 리뷰) — 점 · › 를 눌러도 같다 (줄의 data-act)
      const main = open ? `<button type="button" class="arow-a"${open}>${body}</button>` : `<span class="arow-a">${body}</span>`;
      return `<div class="arow"${open}>${lamp(kind)}${main}${btn || (open ? chev : '')}</div>`;
    })
    .join('');
  const more = extra > 1 ? `<button type="button" class="arow-m" data-act="alerts-more" aria-expanded="${!cut}"><span>${cut ? `<span class="num">${extra}</span>건 더` : '접기'}</span>${I('down', cut ? '' : 'up')}</button>` : '';
  return rows ? `<section class="card alist">${rows}${more}</section>` : '';
}
