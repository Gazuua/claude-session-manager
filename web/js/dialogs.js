/* 겹치는 것의 내용 (SPEC 14.4): 확인 창 · 아래 시트(폰 세션 상세 · 전체 · 모델 상세) · 설정 창 · 셸 목록 · 쉴 때/지금 팝업
 * 설정 창은 셋이 같은 칸 · 같은 차례다 (2026-11-26 사용성 정리): 세션 하나(slot) · 전체(all — 칸마다 「그대로」가 맨 앞) · 폴더 추가(add)
 *   모델(전체는 계기판의 모델 고르기와 같은 것 · SPEC 7.2) · effort · 자동 압축(한 줄 고르기 — PC 표의 고르기 칸과 같은 목록) · 쉴 때 압축(자동 압축이 켜졌을 때만 · SPEC 6.6) · Ultracode(스위치 · 전체는 그대로 · 켬 · 끔 · SPEC 6.7) · 적용(쉴 때 · 지금 — 하나 · 전체)
 * 켜고 끄는 것은 스위치 (hyper_hq 6.4.1 · fmt.js sw) — 폴더 추가의 「새 대화」 · 「바로 켜기」
 * ui.layer = { kind, …, busy } — busy 동안은 단추를 막는다 · 여닫기는 frame.js · 누름은 events.js
 * 창이 보여 줄 계산(전체 설정의 바뀌는 세션 수 등)은 여는 쪽(actions.js)이 함수로 넘긴다 — 여기는 그리기만
 * 낭독기 (2026-12-02 리뷰): 창마다 이름 (aria-labelledby → 제목 #ly-t · 확인 창의 영향 줄은 describedby #ly-d — 겹치는 것은 한 번에 하나라 id 가 겹치지 않는다)
 *   고른 값은 aria-pressed · 시트도 열면 포커스가 시트로 (data-autofocus — Tab 이 뒤 화면으로 새지 않게) */
import { data, MODELS, EFFORTS, WINDOWS, WIN, policyName, slotOf, scopeLabel, scopeWhole } from './state.js';
import { I, esc, runFor, sw, pressed } from './fmt.js';
import { bulkMenuBody, ALL, IDLE_NAME } from './screens/menus.js';
import { statusTime, subLine, stateOf } from './screens/slot.js';
import { detailSheetBody } from './screens/detail.js';
import { dashSheetBody } from './screens/dash.js';

/** 시트의 손잡이 (끌어내리면 닫힌다 · sheet.js) */
const GRAB = '<div class="grab" aria-hidden="true"></div>';
/** 전체 설정 창의 「그대로」 (칸마다 맨 앞 · 고르면 그 칸은 보내지 않는다) */
export const KEEP = 'keep';
/** 자동 압축 고르기의 값: 기준(auto · 200k · 500k · 1m) 또는 꺼짐 */
const AC_KEYS = [...WINDOWS, 'off'];
/** 쉴 때 압축 (Claude Code 의 idleCompaction · SPEC 6.6): 20만부터(기본) · 10만부터 · 끔 — 이름과 같은 목록 (screens/menus.js IDLE_NAME) */
const IDLE_KEYS = Object.keys(IDLE_NAME);

export function layerHtml(L) {
  const dis = L.busy ? ' disabled' : '';
  if (L.kind === 'confirm') {
    const seg = L.seg ? `<span class="seg">${L.seg.options.map(([k, n]) => `<button type="button" data-act="seg" data-v="${k}" class="${L.seg.value === k ? 'on' : ''}"${pressed(L.seg.value === k)}>${n}</button>`).join('')}</span>` : '';
    const detail = typeof L.detail === 'function' ? L.detail(L) : L.detail;
    // off: 고른 것으로는 할 일이 없음 → 확인 단추를 숨긴다 (할 수 없는 동작은 숨김 · DESIGN 2.1)
    // 첫 포커스: 위험하면(빨간 확인 단추 — 끄기 · 빼기 · 즉시 중단 · 지금 적용 …) 취소에 — Enter 한 번에 넘어가지 않게 (2026-12-02 리뷰) · 아니면 확인 단추
    const danger = !!L.danger;
    const okBtn = L.off && L.off(L) ? '' : `<button type="button" class="btn${danger ? ' danger' : ''}" data-act="ok"${danger ? '' : ' data-autofocus'}${dis}>${esc(L.ok)}</button>`;
    return `<div class="modal-bg" data-bg="1"><div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="ly-t"${detail ? ' aria-describedby="ly-d"' : ''} tabindex="-1"><h4 id="ly-t">${esc(L.title)}</h4>${seg}${detail ? `<p id="ly-d">${detail}</p>` : ''}<div class="mbtn"><button type="button" class="btn ghost" data-act="close"${danger ? ' data-autofocus' : ''}${dis}>취소</button>${okBtn}</div></div></div>`;
  }
  if (L.kind === 'sheet') {
    if (L.id === ALL) return sheet(`${scopeLabel()} 세션`, bulkMenuBody());
    // 세션 하나 = 상세 (머리 · 상태 · 값 · 동작 — screens/detail.js)
    const v = slotOf(L.id);
    return v ? `<div class="sheet-bg" data-bg="1"><div class="sheet dsheet" role="dialog" aria-modal="true" aria-label="${esc(v.title)}" tabindex="-1" data-autofocus>${GRAB}${detailSheetBody(v)}</div></div>` : '';
  }
  // 모델 상세 (폰 계기판을 누르면 — screens/dash.js)
  if (L.kind === 'dash') return `<div class="sheet-bg" data-bg="1"><div class="sheet dsheet" role="dialog" aria-modal="true" aria-labelledby="ly-t" tabindex="-1" data-autofocus>${GRAB}<div class="sheet-h" id="ly-t">모델</div>${dashSheetBody()}</div></div>`;
  if (L.kind === 'slot') return slotDialog(L, dis);
  if (L.kind === 'all') return allDialog(L, dis);
  if (L.kind === 'shells') return shellsDialog(L, dis);
  if (L.kind === 'add') return addDialog(L, dis);
  if (L.kind === 'group') return groupDialog(L, dis);
  if (L.kind === 'pop') {
    return `<div class="pop-bg" data-bg="1"><div class="pop" role="dialog" aria-modal="true" aria-labelledby="ly-t" tabindex="-1">${GRAB}<div class="pop-h" id="ly-t">${esc(L.title)}</div>${applySeg('seg', L.apply)}<div class="pop-f"><button type="button" class="btn ghost" data-act="close"${dis}>취소</button><button type="button" class="btn" data-act="ok" data-autofocus${dis}>적용</button></div></div></div>`;
  }
  return '';
}

/** 아래 시트 (전체): 창이다 (menu 가 아니다 — 줄은 보통 단추) */
const sheet = (title, body) => `<div class="sheet-bg" data-bg="1"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="ly-t" tabindex="-1" data-autofocus>${GRAB}<div class="sheet-h" id="ly-t">${esc(title)}</div>${body}</div></div>`;

function choices(name, list, cur, label = (x) => x) {
  return `<div class="choices">${list.map((x) => `<button type="button" class="choice${cur === x ? ' on' : ''}"${pressed(cur === x)} data-act="pick" data-name="${name}" data-v="${x}">${esc(label(x))}</button>`).join('')}</div>`;
}

/** 쉴 때 · 지금 (세션 하나 · 전체 설정 창 · PC 표의 팝업 — 같은 세그먼트) */
function applySeg(act, cur) {
  return `<span class="seg">${[
    ['idle', '쉴 때'],
    ['now', '지금'],
  ]
    .map(([k, n]) => `<button type="button" data-act="${act}"${act === 'pick' ? ' data-name="apply"' : ''} data-v="${k}" class="${cur === k ? 'on' : ''}"${pressed(cur === k)}>${n}</button>`)
    .join('')}</span>`;
}

const keepLabel = (f) => (x) => (x === KEEP ? '그대로' : f(x));
const modelChoice = (m) => policyName(m); // 자동 · Fable 5.2 · Opus 5.5 · Sonnet (버전까지)
const effortName = (e) => (e === 'auto' ? '자동' : e);
const acName = (k) => (k === 'off' ? '꺼짐' : WIN[k]);
const idleName = (k) => IDLE_NAME[k];
const UC_NAME = { on: '켬', off: '끔' };
const ucName = (k) => UC_NAME[k];

/** 설정 칸: 모델 · effort · 자동 압축 · 쉴 때 압축 · Ultracode (세 창이 같은 것) — keep = 전체 설정 (칸마다 「그대로」가 맨 앞)
 *  쉴 때 압축은 자동 압축이 꺼져 있으면 숨긴다 (Claude Code 에서 같이 꺼진다)
 *  Ultracode (SPEC 6.7): 켜고 끄는 것이라 스위치 · 전체 설정만 「그대로」가 있어 고르기 (그대로 · 켬 · 끔) — 값은 'on' · 'off'
 *  models = 모델 칸에서 고를 것 (기본: 자동 · Fable · Opus · Sonnet) */
function settingRows(f, keep = false, models = MODELS) {
  const list = (xs) => (keep ? [KEEP, ...xs] : xs);
  const label = (fn) => (keep ? keepLabel(fn) : fn);
  return `<div class="fr"><span>모델</span>${choices('model', list(models), f.model, label(modelChoice))}</div>
<div class="fr"><span>effort</span>${choices('effort', list(EFFORTS), f.effort, label(effortName))}</div>
<div class="fr"><span>자동 압축</span>${choices('ac', list(AC_KEYS), f.ac, label(acName))}</div>${f.ac === 'off' ? '' : `
<div class="fr"><span>쉴 때 압축</span>${choices('idle', list(IDLE_KEYS), f.idle, label(idleName))}</div>`}
<div class="fr"><span>Ultracode</span>${keep ? choices('uc', [KEEP, 'on', 'off'], f.uc, keepLabel(ucName)) : sw(f.uc === 'on', `data-act="pick" data-name="uc" data-v="${f.uc === 'on' ? 'off' : 'on'}" aria-label="Ultracode"`)}</div>`;
}

/** 창 틀 (편집 창 .edm): 머리 · 몸 · 바닥 (취소 · 확인 단추 — saveText 가 없으면 확인 단추를 숨긴다) */
function editor({ icon, title, body, saveText, dis }) {
  return `<div class="edm-bg" data-bg="1"><div class="edm" role="dialog" aria-modal="true" aria-labelledby="ly-t" tabindex="-1">${GRAB}
<div class="edm-h">${I(icon)}<div class="edm-t"><h3 id="ly-t">${title}</h3></div><button type="button" class="ic edm-x" data-act="close" aria-label="닫기" tabindex="-1">${I('x')}</button></div>
<div class="edm-b">${body}</div>
<div class="edm-f"><span class="edm-sp"></span><button type="button" class="btn ghost" data-act="close"${dis}>취소</button>${saveText ? `<button type="button" class="btn" data-act="save"${dis}>${I('check')}${saveText}</button>` : ''}</div>
</div></div>`;
}

function slotDialog(L, dis) {
  const v = slotOf(L.id);
  if (!v) return '';
  const f = L.form;
  const [label, cls] = stateOf(v);
  const now = [`<span class="${cls}">${label}</span>`];
  const t = statusTime(v);
  if (t) now.push(t);
  now.push(subLine(v));
  // 적용(쉴 때 · 지금)은 물을 까닭이 있을 때만: 작업 중이거나 다시 띄워야 하는 세션 — 꺼진 세션 · 쉬고 있는 명령 넣기 세션은 저장하면 바로다 (SPEC 8.3 · 14.4 · plan.js asksWhen 과 같다)
  const asks = v.running && !(v.live && !v.busy);
  const body = `<div class="kv">${now.join(' · ')}</div>
${settingRows(f)}${asks ? `
<div class="fr"><span>적용</span>${applySeg('pick', f.apply)}</div>` : ''}`;
  return editor({ icon: 'list', title: esc(v.title), body, saveText: '저장', dis });
}

/** 전체 설정: 세션 하나의 창과 같은 칸 + 「그대로」 · 바뀌는 세션 · 다시 시작 · 먼저 압축 수 (L.summary) · 바뀌는 것이 없으면 저장 단추를 숨긴다 (L.off)
 *  모델 칸 (SPEC 7.2 · 사용자 요청 2026-11-30): 모든 세션이 대상이면 계기판의 모델 고르기와 같은 것 — 고를 것도 같고(Fable · Opus · Sonnet) 저장하면 계기판의 모델이 바뀐다
 *  · 세션 일부만 든 묶음이면 그 세션들에 따로 정한다 (자동 · Fable · Opus · Sonnet) */
function allDialog(L, dis) {
  const f = L.form;
  const sum = L.summary ? L.summary(L) : '';
  const body = `${settingRows(f, true, scopeWhole() ? data.status.mode.models || ['fable', 'opus'] : MODELS)}
<div class="fr"><span>적용</span>${applySeg('pick', f.apply)}</div>
${sum ? `<div class="kv edm-sum">${sum}</div>` : ''}`;
  return editor({ icon: 'settings', title: `${esc(scopeLabel())} 설정`, body, saveText: L.off && L.off(L) ? '' : '저장', dis });
}

/** 백그라운드 셸 목록 (SPEC 18): 무엇 · 얼마나 · 종료 — 실행 시간을 보고 사용자가 직접 끈다 */
function shellsDialog(L, dis) {
  const v = slotOf(L.id);
  if (!v) return '';
  const list = v.shells || [];
  const rows = list.length
    ? list
        .map(
          (x) =>
            `<div class="row2"><div class="row2-a"><div class="row2-t">${esc(x.shell)} · ${esc(x.what)}</div><div class="row2-s">${runFor(x.since)}</div></div><div class="row2-ops"><button type="button" class="btn ghost sm danger" data-act="shell-kill" data-pid="${x.pid}" data-start="${esc(x.start || '')}"${dis || (x.start ? '' : ' disabled')}>${I('power')}종료</button></div></div>`,
        )
        .join('')
    : '<div class="muted">셸 없음</div>';
  return `<div class="edm-bg" data-bg="1"><div class="edm" role="dialog" aria-modal="true" aria-labelledby="ly-t" tabindex="-1">${GRAB}
<div class="edm-h">${I('power')}<div class="edm-t"><h3 id="ly-t">${esc(v.title)} 셸</h3></div><button type="button" class="ic edm-x" data-act="close" aria-label="닫기" tabindex="-1">${I('x')}</button></div>
<div class="edm-b shells">${rows}</div>
<div class="edm-f"><span class="edm-sp"></span><button type="button" class="btn ghost" data-act="close"${dis}>닫기</button></div>
</div></div>`;
}

/** 스위치 칸 (이름표 · 스위치) — 누르면 그 값의 반대 (data-v) */
const switchRow = (name, label, on) => `<div class="fr"><span>${label}</span>${sw(on, `data-act="pick" data-name="${name}" data-v="${on ? 'off' : 'on'}" aria-label="${label}"`)}</div>`;

/** 폴더 추가 · 새 폴더: 이름 · 위치 + 설정 칸(세 창이 같은 것) + 새 대화(지난 대화가 있을 때) · 바로 켜기 */
function addDialog(L, dis) {
  const f = L.form;
  const slots = data.status ? data.status.slots : [];
  const n = slots.length;
  const pos = [[n + 1, `맨 끝 · ${n + 1}`], ...[...slots].reverse().map((s) => [s.order + 1, `${s.title} 다음 · ${s.order + 1}`]).filter((x) => x[0] !== n + 1), [1, `맨 앞 · 1`]];
  const seen = new Set();
  const posOpts = pos.filter(([k]) => (seen.has(k) ? false : seen.add(k)));
  const name = L.create
    ? `<div class="fr"><span>폴더 이름</span><input class="inp" data-name="dir" value="${esc(f.dir)}" placeholder="폴더 이름" maxlength="40" autocapitalize="off" autocomplete="off" spellcheck="false" data-autofocus></div>`
    : `<div class="fr"><span>탭 이름</span><input class="inp" data-name="title" value="${esc(f.title)}" placeholder="탭 이름" maxlength="40" data-autofocus></div>`;
  const where = L.create && L.parent ? `<div class="fr"><span>상위 폴더</span><span class="muted">.workspace\\${esc(L.parent.replace(/\//g, '\\'))}</span></div>` : '';
  const body = `${where}${name}
<div class="fr"><span>위치</span><select class="sel" data-name="position">${posOpts.map(([k, nm]) => `<option value="${k}"${f.position === k ? ' selected' : ''}>${esc(nm)}</option>`).join('')}</select></div>
${settingRows(f)}
${L.conv ? switchRow('newConv', '새 대화', f.newConv) : ''}
${switchRow('launchNow', '바로 켜기', f.launchNow)}`;
  return editor({ icon: L.create ? 'folder' : 'plus', title: L.create ? '새 폴더' : `${esc(L.dir)} 추가`, body, saveText: L.create ? '만들기' : '추가', dis });
}

/** 묶음 (SPEC 12.7): 이름 · 세션마다 스위치 (묶음에 넣음) — 다른 묶음에 있는 세션은 그 이름이 태그로 (넣으면 옮겨진다) */
function groupDialog(L, dis) {
  const slots = data.status ? data.status.slots : [];
  const rows = slots
    .map((v) => {
      const other = v.group && v.group !== L.old ? `<span class="tag">${esc(v.group)}</span>` : '';
      const on = L.form.members.includes(v.id);
      return `<div class="fr grp-m"><span>${esc(v.title)}${other}</span>${sw(on, `data-act="pick" data-name="member" data-v="${esc(v.id)}" aria-label="${esc(v.title)}"`)}</div>`;
    })
    .join('');
  const body = `<div class="fr"><span>이름</span><input class="inp" data-name="gname" value="${esc(L.form.name)}" placeholder="묶음 이름" maxlength="20" autocomplete="off" data-autofocus></div>${rows}`;
  return editor({ icon: 'list', title: L.old ? `${esc(L.old)} 묶음` : '새 묶음', body, saveText: '저장', dis });
}
