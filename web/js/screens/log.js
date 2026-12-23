/* 로그 화면 (SPEC 14.2 · 디자인 v4): 날마다 묶어 한 줄씩 (시각 · 동작 · 이름 · 내용 — 날짜는 묶음 머리에 한 번) · 종류와 세션으로 걸러 보기 · 더 보기
 *   PC 는 왼쪽 옆 칸에 거를 것 (종류 · 세션) · 폰은 위에 (종류 = 세그먼트 · 세션 = 고르기 칸)
 * 이벤트 줄(evList)은 세션 화면의 최근 로그 · PC 상세의 로그도 쓴다 */
import { ui, data, LOG_KINDS, logSlot, slotTitle } from '../state.js';
import { esc, day, hm, pageHead, pressed } from '../fmt.js';

/** 글 속 날짜는 날짜 · 요일 사이에서 줄이 갈리지 않게 (hyper_hq 6.2.3) */
const dates = (s) => esc(s).replace(/\d{4}-\d{2}-\d{2} \([일월화수목금토]\)(?: \d{2}:\d{2})?/g, (m) => `<span class="num nobr">${m}</span>`);

/** 한 줄: 시각 · 동작 · 이름 · 내용 — named = false 면 이름을 뺀다 (그 세션의 상세 · 한 세션만 볼 때) */
function evRow(e, named = true) {
  const title = e.slot && named ? `${e.action} · ${slotTitle(e.slot)}` : e.action;
  return `<div class="ev"><span class="ev-h num">${hm(e.t)}</span><span class="ev-t${e.level === 'warn' ? ' st-bad' : ''}">${esc(title)}</span>${e.text ? `<span class="ev-s">${dates(e.text)}</span>` : ''}</div>`;
}

/** 날마다 묶은 줄들: 머리 「오늘 2026-11-12 (목)」 · 「2026-11-11 (수)」 — brief = 오늘 것뿐이면 머리를 뺀다 (최근 로그 · 상세) */
export function evList(list, { brief = false, named = true } = {}) {
  const today = day(data.status ? data.status.now : Date.now());
  let cur = brief ? today : null;
  return list
    .map((e) => {
      const d = day(e.t);
      const head = d === cur ? '' : `<div class="grp-h">${d === today ? '<span class="grp-now">오늘</span>' : ''}<span class="num">${d}</span></div>`;
      cur = d;
      return `${head}${evRow(e, named)}`;
    })
    .join('');
}

const sessions = () => (data.status ? data.status.slots : []);

/** PC 옆 칸: 거를 것 (고른 것 하나씩) */
function filters() {
  const row = (attr, on, name) => `<button type="button" class="sd-i${on ? ' on' : ''}" ${attr}${pressed(on)}>${esc(name)}</button>`;
  const kinds = LOG_KINDS.map(([k, n]) => row(`data-kind="${k}"`, ui.logKind === k, n)).join('');
  const slots = [['', '모든 세션'], ...sessions().map((v) => [v.id, v.title])].map(([id, n]) => row(`data-act="log-slot" data-v="${esc(id)}"`, (logSlot() || '') === id, n)).join('');
  return `<div class="pn-stick lg-side"><div class="sd-h">종류</div>${kinds}<div class="sd-h">세션</div>${slots}</div>`;
}

export function logScreen(phone) {
  const list = (data.events || []).concat(data.eventsMore);
  const rows = list.length ? evList(list, { named: !logSlot() }) : data.events ? '<div class="empty">없음</div>' : '';
  const more = list.length && !data.eventsEnd ? '<button type="button" class="btn ghost full" data-act="more">더 보기</button>' : '';
  if (!phone) return `${pageHead('clock', '로그')}<div class="pn-wrap"><div class="panes pn-s"><div class="pn-side">${filters()}</div><div class="pn-list"><section class="card log-card">${rows}${more}</section></div></div></div>`;
  const seg = `<span class="seg">${LOG_KINDS.map(([k, n]) => `<button type="button" data-kind="${k}" class="${ui.logKind === k ? 'on' : ''}"${pressed(ui.logKind === k)}>${n}</button>`).join('')}</span>`;
  const pick = `<select class="sel" data-logslot="1" aria-label="세션">${[['', '모든 세션'], ...sessions().map((v) => [v.id, v.title])].map(([id, n]) => `<option value="${esc(id)}"${(logSlot() || '') === id ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  return `<section class="card log-card"><div class="lg-top">${seg}${pick}</div>${rows}${more}</section>`;
}
