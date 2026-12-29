/* ⋯ 메뉴 (SPEC 14.2 · 2026-11-26 사용성 정리) — 줄 = [아이콘, 이름, 동작, 빨강, 대상 수] · 지금 할 수 없는 것은 숨김 · 묶음이 비면 머리도 숨김
 *   세션 하나 (상세의 동작 · PC 줄 끝 ⋯) = 작업 · 세션 · 빼기
 *   전체 (PC 화면 머리 · 폰 세션 줄 머리의 「전체」) = 작업 · 세션 · 탭 · 묶음 — 같은 이름에 대상 수만 붙는다 · 한꺼번에 하는 것은 모두 여기
 * 폰은 아래 시트(dialogs.js) · PC 는 펼침 메뉴 — 줄은 여기서 정한다
 * PC 표의 고르기 (모델 · effort · 자동 압축 · 쉴 때 압축): 칸은 평소 글자 · 누르면 같은 펼침 메뉴에 고를 값 (DESIGN 7)
 * 펼침 메뉴의 안은 열렸을 때만 그린다 (perf#4 2026-12-02 — 닫힌 메뉴가 표 HTML 의 63% 였다) */
import { ui, data, MODELS, EFFORTS, WINDOWS, WIN, modelName, policyName, can, canOpen, scopeName, scopeSlots, scopeLabel, viewSlots } from '../state.js';
import { I, esc, pressed } from '../fmt.js';
import { canOn, managedRun } from './slot.js';

/** 전체 메뉴 · 시트의 id (세션 id 는 영문 숫자 _ - 라서 겹치지 않는다) */
export const ALL = '*';

/** 세션 하나: 「작업」(세션 안에서 하던 일 · 그 탭에 입력) / 「세션」(Claude 프로세스 자체) / 빼기 (SPEC 14.2 · 18.1)
 *  켜고 끄는 것은 스위치 — 메뉴에는 스위치로 할 수 없는 것만 (새 대화로 켜기 · 꺼 두기) */
export function slotMenuGroups(v) {
  const cmds = v.cmds || []; // 서버가 정한 지금 보낼 수 있는 작업 명령
  const work = [];
  if (cmds.includes('resume')) work.push(['play', '재개', 'cmd-resume']);
  if (cmds.includes('finish')) work.push(['pause', '마치고 중단', 'cmd-finish']);
  if (cmds.includes('stop')) work.push(['stop', '즉시 중단', 'cmd-stop', true]);
  const ses = [];
  if (canOpen(v)) ses.push(['right', '열기', 'open']); // 이 PC 면 터미널 탭 · 아니면 Remote Control (state.js opensTab)
  if (managedRun(v)) {
    ses.push(['refresh', '재시작', 'restart']);
    if (data.status.caps.compact && !v.compacting) ses.push(['compact', '지금 압축', 'compact']); // 이미 압축 중이면 없다 (전체 압축과 같다)
  }
  if (canOn(v) && v.conv) ses.push(['plus', '새 대화로 켜기', 'on-new']); // 지난 대화를 잇지 않고 (SPEC 12.4)
  if (v.shells && v.shells.length) ses.push(['stop', '셸 종료', 'shells']); // 백그라운드 셸 (SPEC 18) · 아이콘 stop — 「전원」 줄(power)과 같은 그림이면 무엇이 다른지 모른다 · 「즉시 중단」(stop)은 셸이 없을 때만이라 한 메뉴에 같이 안 나온다
  // 꺼 두기: 이미 꺼진 세션을 재부팅 · 배치로도 안 뜨게 (탭은 그대로) — 스위치는 이미 꺼짐이라 할 수 없다
  //  아이콘은 pause (멈춰 둠): 바로 위 「전원」 스위치 줄과 같은 power 면 무엇이 다른지 모른다 (uiux#14 2026-12-02) · 「마치고 중단」(pause)은 떠 있을 때만이라 한 메뉴에 같이 안 나온다
  if (!v.running && !v.starting && !v.parked) ses.push(['pause', '꺼 두기', 'off']);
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
  on: scopeSlots().filter((v) => canOn(v) || v.offing),
  off: scopeSlots().filter((v) => !v.offing && !v.protected && !(v.running && !v.wrapper) && (v.running || !v.parked)),
});

/** 전체 재시작의 대상: 관리 탭으로 떠 있는 세션 (세션 하나의 「재시작」이 보이는 것과 같다 · 서버 slot-actions.js restartAll) */
export const restartTargets = () => scopeSlots().filter(managedRun);

/** 전체 압축의 대상: 그 가운데 이미 압축 중 · 한도로 멈춘 세션은 빼고 (서버 restartAll 의 compact 와 같다) · 지금 압축을 쓸 수 없으면 없음 */
export const compactTargets = () => (data.status.caps.compact ? restartTargets().filter((v) => !v.compacting && !v.stopped) : []);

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
  const re = restartTargets().length;
  if (re) ses.push(['refresh', '재시작', 'all-restart', false, re]);
  const co = compactTargets().length;
  if (co) ses.push(['compact', '지금 압축', 'all-compact', false, co]);
  if (p.on.length) ses.push(['power', '켜기', 'all-on', false, p.on.length]);
  if (p.off.length) ses.push(['power', '끄기', 'all-off', false, p.off.length]);
  // 탭 (SPEC 11 · 11.1): 기존 탭이 있으면 교체 · 없고 탭이 하나라도 있으면 다시 만들기 (교체를 예약해 두었으면 그 뒤에) · 예약 중이면 취소
  const tabs = [];
  const cut = s.cutover || {};
  const rec = s.recreate || {};
  const g = scopeName();
  const all = !g && !ui.picking; // 탭 작업은 모든 세션을 볼 때만 (묶음 · 고른 세션들만 할 수 없다)
  if (all && s.caps.cutover && s.legacy > 0 && !cut.pending) tabs.push(['swap', '기존 탭 교체', 'cutover', false, s.legacy]);
  if (all && cut.pending) tabs.push(['x', '교체 취소', 'cutover-cancel']);
  if (all && s.caps.recreate && (!s.legacy || cut.pending) && !rec.pending && !rec.running && !cut.running && s.slots.some((v) => v.tab)) tabs.push(['refresh', '탭 다시 만들기', 'recreate']);
  if (all && s.caps.arrange && !rec.running && !cut.running && s.slots.filter((v) => v.tab).length > 1) tabs.push(['list', '탭 정렬', 'tabs-arrange']); // 떠 있는 탭을 이 순서대로 (SPEC 14.16)
  if (all && rec.pending) tabs.push(['x', '다시 만들기 취소', 'recreate-cancel']);
  // 묶음 (SPEC 12.7): 전체를 볼 때 새 묶음 · 묶음을 볼 때 그 묶음 고치기 · 풀기 · 고르는 중이면 고른 세션들로 새 묶음 (12.8)
  const grp = ui.picking ? [['plus', '새 묶음', 'group-new']] : g ? [['settings', '묶음 고치기', 'group-edit'], ['x', '묶음 풀기', 'group-del']] : s.slots.length > 1 ? [['plus', '새 묶음', 'group-new']] : [];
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

/** PC 줄 끝 ⋯ 의 펼침 메뉴: 세션 하나 (전원은 줄의 「전원」 칸 · 설정은 표 · 상세에서 바로 고른다) */
export const menuBody = (v) => groupsHtml(slotMenuGroups(v), v.id);

/** 상세의 동작 (디자인 v4 · 폰 시트 · PC 상세 칸이 같은 것): 세션 묶음 = 아이콘 위 · 이름 아래의 네모 단추 한 줄 (굴리지 않고 다 보인다 — 전에는 폰 시트의 여덟째 줄까지 내려야 했다)
 *  작업 묶음 = 그 아래 줄 단추 · 빼기는 맨 끝에 따로 (removeRow) · 「열기」가 맨 앞 · 채운 단추 · 폰에는 「설정」 (PC 는 그 자리에서 고른다) */
export function actionTiles(v, withSettings) {
  const [[, work], [, ses]] = slotMenuGroups(v);
  const rows = [...ses, ...(withSettings ? [['settings', '설정', 'edit']] : [])];
  const tile = ([ic, n, act]) => `<button type="button" class="tile${act === 'open' ? ' main' : ''}" data-act="${act}" data-id="${esc(v.id)}">${I(ic)}<span>${n}</span></button>`;
  const wbtn = ([ic, n, act, del]) => `<button type="button" class="btn ghost${del ? ' danger' : ''}" data-act="${act}" data-id="${esc(v.id)}">${I(ic)}${n}</button>`;
  return `${rows.length ? `<div class="tiles">${rows.map(tile).join('')}</div>` : ''}${work.length ? `<div class="works">${work.map(wbtn).join('')}</div>` : ''}`;
}
/** 상세의 맨 끝: 빼기 (보호 슬롯이면 없음) */
export const removeRow = (v) =>
  slotMenuGroups(v)[2][1]
    .map(([ic, n, act]) => `<div class="ds-end"><button type="button" class="btn sm ghost danger quiet" data-act="${act}" data-id="${esc(v.id)}">${I(ic)}${n}</button></div>`)
    .join('');
export const bulkMenuBody = () => groupsHtml(bulkMenuGroups(), ALL);

/** PC 펼침 메뉴 (줄 끝 ⋯ · 카드 머리 「전체」 · 표의 고르기 칸 — 같은 부품) · left = 왼쪽에 맞춰 펼침 · up = 위로 펼침 (표의 아래쪽 줄)
 *  body = 안 (글자 또는 () => 글자 — 열렸을 때만 부른다 · 비었으면 단추도 숨긴다: 함수면 부르는 쪽이 비었을 때 null 을 준다) */
export function pcMenu(id, body, btn, left = false, up = false) {
  if (!body) return '';
  const open = ui.menu === id;
  const inner = open ? `<span class="mmenu">${typeof body === 'function' ? body() : body}</span>` : '';
  return `<span class="more${left ? ' mm-l' : ''}${up ? ' mm-up' : ''}${open ? ' mm-open' : ''}">${btn(open)}${inner}</span>`;
}
/** 표의 아래쪽 세 줄은 메뉴를 위로 편다 (세션이 6개부터 · 화면 밖으로 안 나가게 — 모델 · 문맥 칸 · 줄 끝 ⋯ 이 같은 규칙 · uiux#8) */
function menuUp(v) {
  const list = viewSlots();
  const i = list.findIndex((x) => x.id === v.id);
  return list.length > 5 && i >= list.length - 3;
}
export const rowMenu = (v) =>
  can() && slotMenuGroups(v).some(([, rows]) => rows.length)
    ? pcMenu(v.id, () => menuBody(v), (open) => `<button type="button" class="ic" data-act="menu" data-id="${esc(v.id)}" aria-label="${esc(v.title)} 더보기" aria-haspopup="menu" aria-expanded="${open}">${I('more')}</button>`, false, menuUp(v))
    : '';

/** 세션 카드 머리의 「전체」 — 폰은 아래 시트 · PC 는 펼침 메뉴 (세션이 있으면 「설정」이 늘 있어 비지 않는다)
 *  묶음을 보면 그 이름 · 여러 개 고르는 중이면 「선택 n」 (고른 것이 없으면 숨긴다 · SPEC 12.8) */
export function bulkButton(phone) {
  if (!can() || !data.status.slots.length || (ui.picking && !scopeSlots().length)) return '';
  const label = `${I('more')}${esc(scopeLabel())}`;
  if (phone) return `<button type="button" class="btn sm ghost" data-act="sheet" data-id="${ALL}">${label}</button>`;
  return pcMenu(ALL, bulkMenuBody, (open) => `<button type="button" class="btn sm ghost" data-act="menu" data-id="${ALL}" aria-haspopup="menu" aria-expanded="${open}">${label}</button>`);
}

/* ───── PC 표에서 바로 고르기: 값 목록 (고른 것에 ✓ · 낭독기는 aria-pressed — 세그먼트 · 고르기 단추와 같다 · 2차 리뷰) — 고르면 「쉴 때 · 지금」 팝업 (actions.js pickSetting) ───── */

const opt = (id, field, value, name, on) => `<button type="button" class="mm-i${on ? ' on' : ''}"${pressed(on)} data-act="set" data-id="${esc(id)}" data-field="${field}" data-v="${value}"><span>${name}</span>${on ? I('check', 'chk') : ''}</button>`;

/** 모델 · effort · Ultracode (표의 모델 칸) */
export function modelMenuBody(v) {
  const auto = `자동 · ${esc((v.actual && v.model === 'auto' && v.actual.model) || modelName(v.target.model))}`;
  const eff = (v.actual && v.actual.effort) || v.target.effort;
  const models = MODELS.map((m) => opt(v.id, 'model', m, m === 'auto' ? auto : esc(policyName(m)), v.model === m)).join('');
  const efforts = EFFORTS.map((e) => opt(v.id, 'effort', e, e === 'auto' ? (eff ? `자동 · ${esc(eff)}` : '자동') : e, v.effort === e)).join('');
  const uc = [['on', '켬'], ['off', '끔']].map(([k, n]) => opt(v.id, 'uc', k, n, (k === 'on') === !!v.ultracode)).join('');
  return `<div class="mm-h">모델</div>${models}<hr><div class="mm-h">effort</div>${efforts}<hr><div class="mm-h">Ultracode</div>${uc}`;
}

/** 쉴 때 압축 (SPEC 6.6): 20만부터(기본) · 10만부터 · 끔 — 설정 창(dialogs.js) · 표의 문맥 칸 · PC 상세가 같은 이름 */
export const IDLE_NAME = { on: '20만부터', '100k': '10만부터', off: '끔' };

/** 자동 압축 · 쉴 때 압축 (표의 문맥 칸 · uiux#5 2026-12-02 — PC 에서도 세션 하나의 쉴 때 압축을 바꾼다) · 쉴 때 압축은 자동 압축이 켜졌을 때만 */
export function acMenuBody(v) {
  const ac = v.autocompact;
  const cur = ac.enabled ? ac.window : 'off';
  const rows = [...WINDOWS.map((w) => [w, `켜짐 · ${WIN[w]}`]), ['off', '꺼짐']];
  const idle = ac.enabled ? `<hr><div class="mm-h">쉴 때 압축</div>${Object.entries(IDLE_NAME).map(([k, n]) => opt(v.id, 'idle', k, n, (ac.idle || 'on') === k)).join('')}` : '';
  return `<div class="mm-h">자동 압축</div>${rows.map(([k, n]) => opt(v.id, 'ac', k, n, cur === k)).join('')}${idle}`;
}
