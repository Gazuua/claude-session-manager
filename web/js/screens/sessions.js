/* 세션 화면 (SPEC 14.2 · DESIGN 7 · 2026-11-28 관제 화면) — 구역은 셋으로 고정: 계기판 · 이상(있을 때만) · 세션
 *   새 기능은 카드를 새로 만들지 않는다 — 이상의 한 줄(watch.js) · 세션 줄의 한 표시 · 상세의 한 줄 가운데 하나로
 *   폰: 화면 전체가 종이 한 장 · 세션 줄은 높이가 같은 한 줄 (등 · 이름 · 상태 시간 / 문맥 막대와 크기 · 태그) — 누르면 상세 (아래 시트 · 전원 · 동작 · 설정)
 *   PC (디자인 v4 「두 칸」): 종이 한 장을 세로 선으로 나눈다 — 옆 칸(계기판) | 목록(이상 · 세션 표 · 최근 로그) | 상세(고른 세션 · 안 골랐으면 맨 앞)
 *        화면 이름 · 상태별 수 · 묶음 · 선택 · 전체 · 추가는 화면 머리 한 줄에 (같은 이름의 카드 머리를 또 두지 않는다)
 *        표의 모델 · 문맥 칸은 평소 글자 — 누르면 고르는 메뉴 (모델 · effort · 자동 압축)
 * 묶음 (SPEC 12.7): 걸러 보기(전체 · 묶음 이름들) — 고른 묶음의 세션만 보이고 「전체」 메뉴도 그 묶음만 (단추 이름 = 묶음 이름)
 * 여러 개 고르기 (SPEC 12.8 · 사용자 요청 2026-12-04): 머리의 「선택」 → 줄을 눌러 고른다 (줄 앞에 고름 칸) → 「전체」 메뉴가 「선택 n」이 되어 고른 세션만 다룬다 → 「취소」 */
import { ui, data, ST, paneSlot, can, groupNames, scopeName, viewSlots } from '../state.js';
import { I, esc, tokens, pageHead, pressed } from '../fmt.js';
import { evList } from './log.js';
import { phoneDash, pcDash, alertsCard } from './dash.js';
import { detailPane } from './detail.js';
import { slotLamp, stateWord, ctxGauge, ctxMeter, powerSwitch, modelLine, pendingModel, fixedTag, bgTag, ucOn, todayWork, gitLine } from './slot.js';
import { pcMenu, rowMenu, bulkButton, modelMenuBody, acMenuBody } from './menus.js';

/** 상태별 수 (묶음을 보면 그 묶음만 · 서버 counts 와 같은 셈) */
function countsOf(list) {
  const n = (st) => list.filter((v) => v.status === st).length;
  return { ask: n('ask'), busy: n('busy'), shell: n('shell'), idle: n('idle'), pending: list.filter((v) => v.pending).length, off: n('off'), limit: n('limit') + n('glimit') };
}

/** 카드 머리의 상태별 수 차례 (이름은 state.js ST · limit = 한도로 멈춘 세션 모두) */
const COUNT_ORDER = 'ask busy shell idle pending limit off'.split(' '); // 배열 글자로 쓰면 시험(web-ui)이 메뉴 줄로 읽는다

/** PC 화면 머리의 요약: 상태별 수 · 예약해 둔 탭 작업 (기존 탭 교체 · 탭 다시 만들기 — 취소는 전체 메뉴) */
function countsMeta() {
  const s = data.status;
  const c = scopeName() ? countsOf(viewSlots()) : s.counts;
  const parts = COUNT_ORDER.filter((k) => c[k]).map((k) => esc(`${ST[k][0]} ${c[k]}`));
  return parts.concat(reservations().map((r) => `<span class="st-pend">${r}</span>`)).join(' · ');
}
function reservations() {
  const s = data.status;
  const cut = s.cutover || {};
  const rec = s.recreate || {};
  return [cut.pending && '교체 대기', cut.running && '교체 중', rec.pending && '다시 만들기 대기', rec.running && '다시 만들기 중'].filter(Boolean);
}

/** 묶음 걸러 보기 (SPEC 12.7): 묶음이 있을 때만 · 전체 · 묶음 이름들 */
function groupSeg() {
  const names = groupNames();
  if (!names.length) return '';
  const cur = scopeName();
  const btn = (v, n) => `<button type="button" data-act="group-pick" data-v="${esc(v)}" class="${(cur || '') === v ? 'on' : ''}"${pressed((cur || '') === v)} title="${esc(n)}">${esc(n)}</button>`;
  return `<span class="seg grp-seg">${btn('', '전체')}${names.map((n) => btn(n, n)).join('')}</span>`;
}

/** 여러 개 고르기 (SPEC 12.8): 「선택」 → 고르는 중에는 「취소」 (고르기를 끝낸다 · 고른 것을 비운다 — 전의 「완료」는 확정처럼 읽혔다 · 사용자 지적 2026-12-05) · 세션이 둘 이상일 때만
 *  폰은 「선택」이 없다 — 줄을 길게 눌러 들어간다 · 그 손가락으로 끌면 더 고른다 (hold.js) · 머리에는 고르는 중의 「취소」만 */
const pickButton = () => (!can() || data.status.slots.length < 2 ? '' : ui.picking ? `<button type="button" class="btn sm ghost" data-act="pick-mode">취소</button>` : `<button type="button" class="btn sm ghost" data-act="pick-mode">선택</button>`);
/** 줄 앞의 고름 칸 (고르는 중에만 · 등 자리) */
const pickBox = (v) => {
  const on = ui.picks.includes(v.id);
  return `<span class="pk${on ? ' on' : ''}">${on ? I('check') : ''}</span>`;
};

/** 세션 넣기 = 폴더 화면으로 (SPEC 12) — 화면의 주 추가 (hyper_hq v3 「주 추가 = 화면 머리 끝 한 자리」 · 화면에 하나뿐인 채운 단추)
 *  PC 는 화면 머리 끝 · 폰은 위 띠 끝 (frame.js 가 그 자리에 그린다) · 고르는 중 · 보기만 하는 기기면 없음 */
export function topAdd(phone = true) {
  if (ui.tab !== 'sessions' || ui.picking || !can() || !data.status) return '';
  return `<button type="button" class="btn ${phone ? 'sm ph-top-add' : 'ph-add'}" data-tab="folders">${I('plus')}추가</button>`;
}

/* ───── 폰: 세션 줄 ───── */

/** 줄 머리: 묶음 걸러 보기 (묶음이 없으면 「세션 n」) · 예약해 둔 탭 작업 · 고르는 중에는 「취소」 · 전체 */
function phoneHead() {
  const seg = groupSeg();
  const left = seg ? `<div class="grp-row">${seg}</div>` : `<span class="shead-n">세션 <span class="num muted">${viewSlots().length}</span></span>`;
  const res = reservations()
    .map((r) => `<span class="shead-m st-pend">${r}</span>`)
    .join('');
  return `<div class="shead">${left}${res}<span class="shead-r">${ui.picking ? pickButton() : ''}${bulkButton(true)}</span></div>`;
}

/** 줄의 속성 태그 「고정」 · 「Ultracode」: 둘째 줄 끝 (상태 칸 밑까지 쓴다)
 *  이름 옆에 두면 폭 360 에서 이름이 6~8자로 잘려 끝만 다른 세션(`*-wt1` · `*-wt2`)을 못 가른다 (2026-12-02 리뷰 · DESIGN 7 「이름 20자에서 잘리지 않게」) */
function rowTags(v) {
  const tags = `${bgTag(v)}${fixedTag(v)}${ucOn(v) ? '<span class="tag">Ultracode</span>' : ''}`;
  return tags ? `<span class="srow-g">${tags}</span>` : '';
}

/** 한 줄 (높이 46 · 두 단): 등 · 이름 · 상태 낱말과 시간 / 문맥 막대와 크기 · 속성 태그 */
function sessionRow(v) {
  // 고르는 중 (SPEC 12.8): 줄을 누르면 고르고 푼다 · 등 자리에 고름 칸
  if (ui.picking) return `<button type="button" class="srow srow-pk${v.status === 'off' ? ' srow-off' : ''}" data-act="pick-toggle" data-id="${esc(v.id)}"${pressed(ui.picks.includes(v.id))}>${pickBox(v)}<span class="srow-t">${esc(v.title)}</span><span class="srow-st">${stateWord(v)}</span>${ctxMeter(v, rowTags(v))}</button>`;
  return `<button type="button" class="srow${v.status === 'off' ? ' srow-off' : ''}" data-act="sheet" data-id="${esc(v.id)}">${slotLamp(v)}<span class="srow-t">${esc(v.title)}</span><span class="srow-st">${stateWord(v)}</span>${ctxMeter(v, rowTags(v))}</button>`;
}

/* ───── PC: 세션 표 ───── */

/** 모델 칸: 실제 모델 · effort (바꿔 두었으면 그것을 강조색으로) · 모델을 따로 정한 세션이면 태그 「고정」 — 누르면 모델 · effort 를 고른다 */
function modelCell(v, up) {
  const pend = pendingModel(v);
  const text = `${pend || modelLine(v)}${fixedTag(v)}`;
  if (!can()) return `<span class="cellt${pend ? ' pend' : ''}">${text}</span>`;
  return pcMenu(`m:${v.id}`, modelMenuBody(v), (open) => `<button type="button" class="cellb${pend ? ' pend' : ''}${open ? ' open' : ''}" data-act="menu" data-id="m:${esc(v.id)}" aria-label="${esc(v.title)} 모델" aria-haspopup="menu" aria-expanded="${open}">${text}</button>`, true, up);
}

/** 문맥 칸: 막대 + 지금 크기 (기준은 상세) — 누르면 자동 압축을 고른다 */
function ctxCell(v, up) {
  const ctx = v.running && v.actual && v.actual.ctx;
  const inner = ctx ? `${ctxGauge(v, 56, 6)}<span class="num">${tokens(ctx)}</span>` : '<span class="muted">—</span>';
  if (!can()) return `<span class="cellt">${inner}</span>`;
  return pcMenu(`c:${v.id}`, acMenuBody(v), (open) => `<button type="button" class="cellb${open ? ' open' : ''}" data-act="menu" data-id="c:${esc(v.id)}" aria-label="${esc(v.title)} 자동 압축" aria-haspopup="menu" aria-expanded="${open}">${inner}</button>`, true, up);
}

function sessionsTable() {
  const actions = can();
  const list = viewSlots();
  const picking = ui.picking;
  const cur = paneSlot();
  const rows = list
    .map((v, i) => {
      const up = list.length > 5 && i >= list.length - 3; // 아래쪽 줄의 고르기 메뉴는 위로 (화면 밖으로 안 나가게)
      // 고르는 중 (SPEC 12.8): 줄을 누르면 고르고 푼다 (상세는 그대로) · 이름 칸 앞에 고름 칸
      const cls = [picking ? (ui.picks.includes(v.id) ? 'on' : '') : cur && v.id === cur.id ? 'on' : '', v.status === 'off' ? 'off' : ''].filter(Boolean).join(' ');
      return `<tr class="${cls}" data-act="${picking ? 'pick-toggle' : 'pick'}" data-id="${esc(v.id)}"><td class="c-n">${picking ? pickBox(v) : slotLamp(v)}<b>${esc(v.title)}</b>${bgTag(v)}</td><td class="c-st">${stateWord(v)}</td><td class="c-md">${modelCell(v, up)}</td><td class="c-cx">${ctxCell(v, up)}</td><td class="c-git">${gitLine(v)}</td><td class="c-td">${todayWork(v)}</td>${actions ? `<td class="ops c-op"><span class="ops-in">${powerSwitch(v)}${rowMenu(v)}</span></td>` : ''}</tr>`;
    })
    .join('');
  const head = `<th class="c-n">세션</th><th class="c-st">상태</th><th class="c-md">모델</th><th class="c-cx">문맥</th><th class="c-git">git</th><th class="c-td">오늘</th>${actions ? '<th class="c-op">전원</th>' : ''}`;
  return `<section class="card ses-card"><table class="tbl con-t"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></section>`;
}

/** PC 목록 아래: 최근 로그 (세션 줄이 몇 안 되어 비던 자리 — 전에는 세션을 고르면 가려졌다) */
function recentLog() {
  const recent = data.recent || [];
  return `<section class="card lcard"><div class="lc-h"><h3>최근 로그</h3><a class="lnk" href="#log" data-tab="log">전체</a></div>${recent.length ? evList(recent, { brief: true }) : '<div class="empty">없음</div>'}</section>`;
}

export function sessionsScreen(phone) {
  const list = viewSlots();
  if (phone) return `${phoneDash()}${alertsCard(false)}<section class="card scard">${phoneHead()}${list.length ? list.map(sessionRow).join('') : '<div class="empty">없음</div>'}</section>`;
  const cur = paneSlot();
  const head = pageHead('term', '세션', { sub: countsMeta(), acts: `${groupSeg()}${pickButton()}${bulkButton(false)}`, add: topAdd(false) });
  // auto = 고르지 않아 맨 앞 세션이 보이는 상세 — 옆에 칸을 둘 폭이 없는 창에서는 띄우지 않는다 (app.css)
  return `${head}<div class="pn-wrap"><div class="panes pn3"><div class="pn-side">${pcDash()}</div><div class="pn-list">${alertsCard(true)}${sessionsTable()}${recentLog()}</div><aside class="pn-detail${ui.sel ? '' : ' auto'}">${cur ? detailPane(cur) : ''}</aside></div></div>`;
}
