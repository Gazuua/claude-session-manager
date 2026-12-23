/* 글자 · HTML 조각 (화면 공용): 이스케이프 · 아이콘 · 시각 · 걸린 시간 · 토큰 수 · 쪽 머리 · 카드 머리
 * 시각은 서버가 준 시간대(status.tz)로 · 「~전」은 서버 시각(status.now) 기준 */
import { data, WD, WD_EN } from './state.js';

export const I = (name, cls = '') => window.hqIcon(name, cls);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let fmt = null;
let fmtTz = null;
function tzParts(ms) {
  const tz = (data.status && data.status.tz) || 'Asia/Seoul';
  if (fmtTz !== tz) {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
    fmtTz = tz;
  }
  const o = {};
  for (const p of fmt.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: o.year, mo: o.month, d: o.day, h: o.hour, mi: o.minute, wd: WD_EN.indexOf(o.weekday) };
}
export const day = (ms) => {
  const p = tzParts(ms);
  return `${p.y}-${p.mo}-${p.d} (${WD[p.wd]})`;
};
export const hm = (ms) => {
  const p = tzParts(ms);
  return `${p.h}:${p.mi}`;
};
export const stamp = (ms) => {
  const p = tzParts(ms);
  return `${p.y}-${p.mo}-${p.d} (${WD[p.wd]}) ${p.h}:${p.mi}`;
};
export function ago(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return '방금';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간`;
  return `${Math.floor(h / 24)}일`;
}
export function span(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mi = m % 60;
  if (d) return `${d}일 ${h}시간`;
  if (h) return `${h}시간 ${mi}분`;
  return `${mi}분`;
}
export const left = (ms) => (ms > 0 ? `${span(ms + 59999)} 남음` : '지남');
/** 토큰 수: 999 · 233k · 1.2M — 먼저 반올림하고 단위를 고른다 (999,600 이 「1000k」가 되던 것 · 서버 lib/format.js kTok 과 같은 규칙 · 2차 리뷰) */
export function tokens(n) {
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1000) return String(n);
  const k = Math.round(n / 1000);
  return k < 1000 ? `${k}k` : `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
}
/** 바이트 → 1.8GB · 512MB · 1,373GB — 1GB 아래는 MB 로 (한 칸에 0.1GB 와 101MB 가 섞이지 않게) · bare = 'GB' 면 숫자만: 13.4 */
export function size(n, bare = '') {
  if (!Number.isFinite(n) || n < 0) return '–';
  const gb = n / 2 ** 30;
  const big = gb >= 100 ? Math.round(gb).toLocaleString('en-US') : gb.toFixed(1);
  if (bare === 'GB') return big;
  return gb >= 1 ? `${big}GB` : `${Math.round(n / 2 ** 20)}MB`;
}
/** 초당 바이트 → 1.2MB/s · 80KB/s */
export function rate(n) {
  if (!Number.isFinite(n) || n < 0) return '–';
  return n >= 2 ** 20 ? `${(n / 2 ** 20).toFixed(1)}MB/s` : `${Math.round(n / 1024)}KB/s`;
}
/** % 한 낱말: 10 아래는 소수 한 자리 (3.1%) · 못 쟀으면 – */
export const pct1 = (n) => (n === null || n === undefined || !Number.isFinite(n) ? '–' : `${n < 10 ? Math.round(n * 10) / 10 : Math.round(n)}%`);
/** 백그라운드 셸이 얼마나 돌았나 (SPEC 18) */
export const runFor = (since) => (!since ? '' : data.status.now - since < 60_000 ? '방금 시작' : `<span class="num">${ago(data.status.now - since)}</span>째`);

/** 화면 머리 (hyper_hq PageHead · DESIGN 2.6): [앞(‹ 세션)] [아이콘 제목] [흐린 요약] ··· [동작] [주 추가] — 한 줄 · PC 는 본문 맨 위에 붙는다
 *  o = { sub, before, acts, add } (sub = HTML · 좁으면 이것부터 줄인다 · add = 채운 단추 하나 · 화면에 하나)
 *  종이 한 장(v4)이라 화면 이름은 여기 한 번만 — 같은 이름의 카드 머리를 또 두지 않는다 */
export const pageHead = (icon, name, o = {}) =>
  `<div class="ph">${o.before || ''}<h1>${I(icon)}${esc(name)}</h1>${o.sub ? `<span class="sub">${o.sub}</span>` : ''}${o.acts ? `<span class="acts">${o.acts}</span>` : ''}${o.add || ''}</div>`;
export const cardHead = (icon, title, meta, act) =>
  `<div class="ch">${I(icon)}<h3>${esc(title)}</h3>${meta !== undefined && meta !== '' ? `<span class="meta">${meta}</span>` : ''}${act ? `<span class="act">${act}</span>` : ''}</div>`;

/** 스위치 (hyper_hq parts/Switch.tsx · DESIGN 6.4.1 · 2026-11-25): 켜고 끄는 것만 — 단추 role="switch" · aria-checked · Space · Enter
 *  글자를 붙이려면 <label>${sw(…)} 글자</label> (글자를 눌러도 바뀐다) · 글자가 없으면 attrs 에 aria-label
 *  attrs: data-act · data-id · data-name · data-v · aria-label · disabled (속성 글자 그대로) */
export const sw = (on, attrs = '') => `<button type="button" role="switch" aria-checked="${on ? 'true' : 'false'}" class="tgl"${attrs ? ` ${attrs}` : ''}></button>`;

/** 고른 값 (세그먼트 · 고르기 칸 · class="on" 과 같이): 낭독기도 지금 것을 안다 (2026-12-02 리뷰) */
export const pressed = (on) => ` aria-pressed="${on ? 'true' : 'false'}"`;

/** 등 (상태 점 · DESIGN 7): kind = bad · ask · pend · run · idle · off (watch.js lampOf) */
export const lamp = (kind) => `<span class="lamp l-${kind}"></span>`;

/** 게이지 (DESIGN 7 · SVG — CSP 가 style= 를 막아 폭을 속성으로 준다): 채움 % · lv 색 단계('' · warn · bad) · tick = 눈금 % · w 폭(px · 없으면 칸 폭) · h 두께 */
export function gauge(pct, { w = '100%', h = 6, lv = '', tick = null } = {}) {
  const t = tick !== null && Number.isFinite(tick);
  const H = t ? h + 4 : h;
  const y = t ? 2 : 0;
  const p = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
  const fill = p > 0 ? `<rect class="gg-v" y="${y}" width="${Math.max(3, Math.round(p * 10) / 10)}%" height="${h}" rx="${h / 2}"/>` : '';
  const mark = t ? `<rect class="gg-t" x="${Math.max(0, Math.min(99, tick))}%" width="2" height="${H}" rx="1"/>` : '';
  return `<svg class="gg${lv ? ` gg-${lv}` : ''}" width="${w}" height="${H}" aria-hidden="true"><rect class="gg-b" y="${y}" width="100%" height="${h}" rx="${h / 2}"/>${fill}${mark}</svg>`;
}
