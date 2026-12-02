/* 로그 화면 (SPEC 14.2): 종류 걸러 보기 · 더 보기 · 이벤트 한 줄은 세션 화면(PC 최근 로그)도 쓴다 */
import { ui, data, LOG_KINDS, slotTitle } from '../state.js';
import { esc, stamp, pageHead, cardHead, pressed } from '../fmt.js';

/** 글 속 날짜는 날짜 · 요일 사이에서 줄이 갈리지 않게 (hyper_hq 6.2.3) */
const dates = (s) => esc(s).replace(/\d{4}-\d{2}-\d{2} \([일월화수목금토]\)(?: \d{2}:\d{2})?/g, (m) => `<span class="num nobr">${m}</span>`);

export function evRow(e) {
  const title = e.slot ? `${e.action} · ${slotTitle(e.slot)}` : e.action;
  return `<div class="ev"><div class="ev-t${e.level === 'warn' ? ' st-bad' : ''}">${esc(title)}</div><div class="ev-s"><span class="num nobr">${stamp(e.t)}</span>${e.text ? ` · ${dates(e.text)}` : ''}</div></div>`;
}

export function logScreen(phone) {
  const seg = `<span class="seg">${LOG_KINDS.map(([k, n]) => `<button type="button" data-kind="${k}" class="${ui.logKind === k ? 'on' : ''}"${pressed(ui.logKind === k)}>${n}</button>`).join('')}</span>`;
  const list = (data.events || []).concat(data.eventsMore);
  const rows = list.length ? list.map(evRow).join('') : data.events ? '<div class="empty">없음</div>' : '';
  const more = list.length && !data.eventsEnd ? '<button type="button" class="btn ghost full" data-act="more">더 보기</button>' : '';
  const card = `<section class="card log-card">${cardHead('clock', '로그', '', seg)}${rows}${more}</section>`;
  return phone ? card : `${pageHead('clock', '로그')}<div class="narrow">${card}</div>`;
}
