/* 자원 화면 (SPEC 14.15 · DESIGN 8): 이 PC 가 지금 얼마나 바쁜가 — 구역 셋 (PC · 세션 · 프로세스)
 *   PC       CPU · 메모리 · GPU · 디스크 · 네트워크 (이름 · 덧글 · 값 / 그 아래 막대) + 최근 1시간 선 (CPU · 메모리)
 *   세션     세션마다 그 claude 와 그 아래 프로세스 전부의 CPU · 메모리 — 자리는 세션 화면 그대로 · 맨 아래 「그 밖」
 *   프로세스 이름으로 묶어 많이 쓰는 것부터 (메모리 · CPU 를 골라 줄 세운다) — 보기만 한다 (끄는 단추 없음)
 * 막대는 값 바로 아래 (무엇의 막대인지 자리로 안다) · CPU 는 PC 전체 대비 (작업 관리자와 같다)
 * 값은 고른 주기로 (설정 › 화면 › 자원 갱신 · 기본 1초 · api.js pollRes) · 아직 못 읽은 값은 – */
import { ui, data } from '../state.js';
import { esc, pageHead, cardHead, gauge, size, rate, hm, pct1 as pctText, pressed } from '../fmt.js';
import { levelOf, PC_LV, DISK_LV } from '../watch.js';

/** 값 한 칸: 이름 · 덧글 · % / 막대 */
function cell(name, sub, pct, lv) {
  return `<div class="rs-c"><div class="rs-h"><span class="rs-k">${name}</span><span class="rs-s num">${sub}</span><span class="rs-p num${lv ? ` p-${lv}` : ''}">${pct === null ? '–' : `${pct}%`}</span></div>${gauge(pct === null ? 0 : pct, { h: 7, lv })}</div>`;
}

function pcCells(pc) {
  const lv = (p) => (p === null ? '' : levelOf(p, ...PC_LV));
  const out = [cell('CPU', `${pc.cores}코어`, pc.cpu, lv(pc.cpu)), cell('메모리', `${size(pc.memUsed, 'GB')} / ${size(pc.memTotal).replace('.0GB', 'GB')}`, pc.mem, lv(pc.mem))];
  if (pc.gpu) out.push(cell('GPU', pc.gpu.mem !== null ? `메모리 ${size(pc.gpu.mem)}` : '', pc.gpu.pct, lv(pc.gpu.pct)));
  for (const d of pc.disks || []) {
    const used = Math.round((1 - d.free / d.total) * 100);
    out.push(cell(`디스크 ${esc(d.name)}`, `남은 ${size(d.free)}`, used, levelOf(used, ...DISK_LV)));
  }
  if (pc.net) out.push(`<div class="rs-c"><div class="rs-h"><span class="rs-k">네트워크</span><span class="rs-net num">↓ ${rate(pc.net.rx)} · ↑ ${rate(pc.net.tx)}</span></div></div>`);
  return out.join('');
}

/** 선 하나: 빈 칸에서 끊는다 (데몬이 쉬었던 동안) · 점 하나만 있으면 점으로 */
function series(cls, vals) {
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length) out.push(`<polyline class="${cls}" points="${(run.length === 1 ? [run[0], run[0]] : run).join(' ')}"/>`);
    run = [];
  };
  vals.forEach((v, i) => {
    if (v === null || v === undefined) flush();
    else run.push(`${i},${100 - v}`);
  });
  flush();
  return out.join('');
}

/** 최근 1시간 (hyper_hq 6.3: 축 하나 · 선 2px · 칸의 실제 폭대로 · 범례 · 올리면 그때 값)
 *  그림은 가로로만 늘어난다 (선 굵기는 그대로) · 글자는 그림 밖에 둔다 — 줄여 그리지 않는다 */
function chart(h) {
  if (!h || !h.cpu) return '';
  const n = h.cpu.length;
  const hv = Number.isInteger(ui.resHover) && ui.resHover >= 0 && ui.resHover < n ? ui.resHover : null;
  const val = (a) => (hv !== null && a[hv] !== null && a[hv] !== undefined ? ` <span class="num">${a[hv]}%</span>` : '');
  const head = hv !== null ? `<b class="num">${hm(h.end - (n - 1 - hv) * h.step * 1000)}</b>` : '<b>최근 1시간</b>';
  const grid = [0, 50, 100].map((y) => `<line class="${y === 100 ? 'grid0' : 'grid'}" x1="0" x2="${n - 1}" y1="${y}" y2="${y}"/>`).join('');
  const line = hv !== null ? `<line class="hv" x1="${hv}" x2="${hv}" y1="0" y2="100"/>` : '';
  return `<div class="rs-ch"><div class="rs-ch-h">${head}<span class="rs-lg"><span><i class="l1"></i>CPU${val(h.cpu)}</span><span><i class="l2"></i>메모리${val(h.mem)}</span></span></div><div class="rs-pl"><div class="rs-y num"><span>100%</span><span>50</span><span>0</span></div><svg class="rs-plot" viewBox="0 0 ${n - 1} 100" preserveAspectRatio="none" data-n="${n}" role="img" aria-label="최근 1시간 CPU · 메모리">${grid}${series('s2', h.mem)}${series('s1', h.cpu)}${line}</svg><span></span><div class="rs-x"><span>1시간 전</span><span>지금</span></div></div></div>`;
}

/** 표 한 줄: 이름 · CPU · 메모리 (그 아래 막대 — 가장 큰 것 대비) */
function row({ name, cpu, mem, bar, dim, last }) {
  const c = `${last ? ' last' : ''}${dim ? ' dim' : ''}`;
  return `<div class="rt-a${c}"><span class="rt-n">${name}</span></div><div class="rt-v num${c}">${cpu}</div><div class="rt-m${c}"><span class="num">${mem}</span>${bar === null ? '' : gauge(bar, { h: 4 })}</div>`;
}
const table = (first, rows) => `<div class="rt"><div class="rt-h">${first}</div><div class="rt-h n">CPU</div><div class="rt-h n">메모리</div>${rows.map((r, i) => row({ ...r, last: i === rows.length - 1 })).join('')}</div>`;

/** 세션: 세션 화면의 자리 그대로 (묶음을 가리지 않는다) · 꺼진 세션은 흐리게 · 맨 아래 「그 밖」 = 세션이 아닌 나머지 */
function sessionsCard(r) {
  const slots = data.status.slots || [];
  const usage = (r && r.slotUse) || null;
  const on = slots.filter((v) => usage && usage[v.id]);
  const max = Math.max(1, ...on.map((v) => usage[v.id].mem));
  const rows = slots.map((v) => {
    const u = usage && usage[v.id];
    if (!u) return { name: esc(v.title), cpu: '', mem: v.running ? '–' : '꺼짐', bar: null, dim: true };
    return { name: esc(v.title), cpu: pctText(u.cpu), mem: size(u.mem), bar: (u.mem / max) * 100 };
  });
  if (r && r.rest) rows.push({ name: '그 밖', cpu: pctText(r.rest.cpu), mem: size(r.rest.mem), bar: null, dim: true });
  const sum = on.reduce((a, v) => ({ cpu: a.cpu === null || usage[v.id].cpu === null ? null : a.cpu + usage[v.id].cpu, mem: a.mem + usage[v.id].mem }), { cpu: 0, mem: 0 });
  const meta = on.length ? `<span class="num">${on.length}</span> · CPU <span class="num">${pctText(sum.cpu)}</span> · 메모리 <span class="num">${size(sum.mem)}</span>` : '';
  return `<section class="card">${cardHead('list', '세션', meta)}${rows.length ? table('세션', rows) : '<div class="empty">없음</div>'}</section>`;
}

/** 프로세스: 이름으로 묶은 것 — 고른 것(메모리 · CPU)이 큰 순 · 폰 5 · PC 12 줄 */
function procsCard(r, phone) {
  const by = ui.resSort === 'cpu' ? 'cpu' : 'mem';
  const seg = `<span class="seg" role="group" aria-label="줄 세우기">${[
    ['mem', '메모리'],
    ['cpu', 'CPU'],
  ]
    .map(([k, n]) => `<button type="button" data-act="res-sort" data-v="${k}" class="${by === k ? 'on' : ''}"${pressed(by === k)}>${n}</button>`)
    .join('')}</span>`;
  const list = [...((r && r.procs) || [])].sort((a, b) => (b[by] || 0) - (a[by] || 0)).slice(0, phone ? 5 : 12);
  const max = Math.max(1, ...list.map((p) => p.mem));
  const rows = list.map((p) => ({ name: `${esc(p.name)}${p.n > 1 ? `<span class="cnt"><span class="num">${p.n}</span>개</span>` : ''}`, cpu: pctText(p.cpu), mem: size(p.mem), bar: (p.mem / max) * 100 }));
  return `<section class="card">${cardHead('brief', '프로세스', '', seg)}${rows.length ? table('이름', rows) : '<div class="empty">읽는 중</div>'}</section>`;
}

export function resScreen(phone) {
  const r = data.res;
  const pc = (r && r.pc) || data.status.pc; // 자원 값이 오기 전에는 계기판의 값으로 먼저
  if (!pc) return phone ? '' : `${pageHead('gauge', '자원')}<div class="pn-one"></div>`;
  const pcCard = `<section class="card">${cardHead('gauge', 'PC')}<div class="rs-g">${pcCells({ cores: 0, disks: [], gpu: null, net: null, ...pc })}</div>${chart(r && r.hist)}</section>`;
  if (phone) return `${pcCard}${sessionsCard(r)}${procsCard(r, true)}`;
  return `${pageHead('gauge', '자원')}<div class="res pn-one">${pcCard}<div class="res-2">${sessionsCard(r)}${procsCard(r, false)}</div></div>`;
}
