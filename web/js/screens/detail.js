/* 세션 상세 (SPEC 14.2 · DESIGN 7 · 디자인 v4): 줄에서 뺀 것이 여기 있다 — 폰은 줄을 누르면 아래 시트 · PC 는 목록 옆의 상세 칸 (늘 보인다)
 *   머리 (등 · 이름 ··· 「전원」 스위치) · 상태 줄 (태그) · 동작 (네모 단추 · 작업) · 값 (모델 · 문맥 · 자원 · 오늘 · git · 폴더) · 끝에 빼기 — 두 곳이 같은 차례
 *   PC 는 설정(모델 · effort · 자동 압축 · 쉴 때 압축 · Ultracode)을 그 자리에서 고르고 · 그 세션의 로그를 아래에 */
import { data, MODELS, EFFORTS, WINDOWS, WIN, modelName, policyName, can } from '../state.js';
import { I, esc, tokens, size, pct1, sw } from '../fmt.js';
import { slotLamp, stateLine, tagsOf, powerSwitch, modelLine, pendingModel, fixedTag, ctxGauge, idleCompactText, todayParts, gitLine } from './slot.js';
import { actionTiles, removeRow, IDLE_NAME } from './menus.js';
import { evList } from './log.js';

/** 값 줄: 모델 (바꿔 둔 것이 있으면 → 그것) · 문맥 (막대 · 지금 / 기준 · 곧 압축) · 자원 (그 세션의 프로세스 전부 · SPEC 14.15) · 오늘 · git · 폴더(PC) — 없는 것은 줄을 뺀다 */
function infoRows(v, pc) {
  const pend = pendingModel(v);
  const ctx = v.running && v.actual && v.actual.ctx;
  const ic = idleCompactText(v);
  const today = todayParts(v);
  const git = gitLine(v);
  const use = v.running && data.status.slotUse ? data.status.slotUse[v.id] : null;
  const rows = [
    // 모델 줄의 끝: 누가 정하는가 — 자동(계기판의 모델을 따른다 · 흐리게) · 고정(이 세션에 따로 정했다 · 태그)
    ['모델', `<span>${modelLine(v)}${pend ? ` <span class="st-pend">→ ${pend}</span>` : ''}</span>${fixedTag(v) || '<span class="muted">자동</span>'}`],
    ctx ? ['문맥', `${ctxGauge(v, 96, 6)}<span class="num">${tokens(ctx)} / ${tokens(v.ctxMax)}</span>${ic ? `<span>${ic}</span>` : ''}`] : null,
    use ? ['자원', `<span>CPU <span class="num">${pct1(use.cpu)}</span> · 메모리 <span class="num">${size(use.mem)}</span></span>`] : null,
    today.length ? ['오늘', `<span>${today.join(' · ')}</span>`] : null,
    git ? ['git', `<span>${git}</span>`] : null,
    pc ? ['폴더', `<span class="muted">${esc(v.dir)}</span>`] : null,
  ].filter(Boolean);
  return `<dl class="ds-kv">${rows.map(([k, val]) => `<div><dt>${k}</dt><dd>${val}</dd></div>`).join('')}</dl>`;
}

/** 머리: 등 · 이름 ··· 「전원」 (이름 붙은 스위치 · 글자를 눌러도 바뀐다) [닫기 — 좁은 창에서 떠 있을 때만] / 상태 · 태그 — 이름은 자르지 않는다 (길면 두 줄) */
function headRow(v, close = '') {
  const power = powerSwitch(v);
  return `<div class="ds-h">${slotLamp(v)}<b class="ds-n">${esc(v.title)}</b><span class="ds-r">${power ? `<label class="sw-l">전원${power}</label>` : ''}${close}</span></div><div class="ds-st"><span>${stateLine(v)}</span>${tagsOf(v)}</div>`;
}

/** 폰: 아래 시트의 안 — 한 화면에 다 들어온다 (손잡이 · 머리를 끌어내리면 닫힘 · sheet.js) */
export function detailSheetBody(v) {
  const edit = can();
  return `${headRow(v)}${edit ? actionTiles(v, true) : ''}${infoRows(v, false)}${edit ? removeRow(v) : ''}`;
}

/* PC 상세의 설정: 고르기 칸 (바꿔서 적용 대기인 칸은 강조색) — 고르면 「쉴 때 · 지금」 팝업 */
function modelSelect(v) {
  const auto = `자동 · ${(v.actual && v.model === 'auto' && v.actual.model) || modelName(v.target.model)}`;
  const on = v.launched && v.launched.model !== v.target.model ? ' sel-on' : '';
  return `<select class="sel${on}" data-field="model" data-id="${esc(v.id)}" aria-label="${esc(v.title)} 모델">${MODELS.map((m) => `<option value="${m}"${v.model === m ? ' selected' : ''}>${esc(m === 'auto' ? auto : policyName(m))}</option>`).join('')}</select>`;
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
/** 쉴 때 압축 (SPEC 6.6 · uiux#5): 자동 압축이 켜졌을 때만 (부르는 쪽이 본다) — 띄운 사양에 없으면 20만부터(on)로 본다 */
function idleSelect(v) {
  const cur = v.autocompact.idle || 'on';
  const l = v.launched && v.launched.autocompact;
  const on = l && l.enabled && (l.idle || 'on') !== (v.target.autocompact.idle || 'on') ? ' sel-on' : '';
  return `<select class="sel${on}" data-field="idle" data-id="${esc(v.id)}" aria-label="${esc(v.title)} 쉴 때 압축">${Object.entries(IDLE_NAME).map(([k, n]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${n}</option>`).join('')}</select>`;
}

/** Ultracode 스위치 (SPEC 6.7): 누르면 「쉴 때 · 지금」 팝업 (다른 칸과 같다) */
const ucSwitch = (v) => sw(!!v.ultracode, `data-act="set" data-id="${esc(v.id)}" data-field="uc" data-v="${v.ultracode ? 'off' : 'on'}" aria-label="${esc(v.title)} Ultracode"`);

/** PC: 목록 옆의 상세 칸 */
export function detailPane(v) {
  const edit = can();
  const idle = v.autocompact.enabled ? `<span>쉴 때 압축</span>${idleSelect(v)}` : '';
  const set = edit ? `<div class="dc-h">설정</div><div class="dc-set"><span>모델</span>${modelSelect(v)}<span>effort</span>${effortSelect(v)}<span>자동 압축</span>${acSelect(v)}${idle}<span>Ultracode</span>${ucSwitch(v)}</div>` : '';
  const log = data.slotLog && data.slotLog.id === v.id ? data.slotLog.events : [];
  const close = `<button type="button" class="ic ds-x" data-act="unpick" aria-label="닫기">${I('x')}</button>`;
  return `<section class="card dcard">${headRow(v, close)}${edit ? actionTiles(v, false) : ''}${infoRows(v, true)}${set}${log.length ? `<div class="dc-h">로그</div>${evList(log, { brief: true, named: false })}` : ''}${edit ? removeRow(v) : ''}</section>`;
}
