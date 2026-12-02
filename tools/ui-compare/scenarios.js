'use strict';
/* 화면 비교 시나리오: [이름, 기기, 주소, 단계]
 * 단계: 'c:<선택자>' 누르기 · 'e:<js>' 실행 · 'k:<키>' 키 · 'w:<ms>' 기다리기
 * 슬롯 id 는 fixture.js: sm(보호 · 작업 중) · ask1(답 대기 · 링크) · lim(Fable 한도) · pend(적용 대기 · 작업 중)
 *                       sh(셸 둘) · off(꺼짐) · leg(기존 탭 · 수동 · Sonnet) · ask2(입력 요청 · 링크 없음)
 *                       uc1 · uc2 (끝만 다른 20자 이름 · 고정 · Ultracode · uc2 는 도구 실행 3시간) */
const PHONE = { w: 390, h: 844, scale: 2 };
const PC = { w: 1440, h: 900, scale: 1 };

const change = (s, v) => `e:(() => { const el = document.querySelector(${JSON.stringify(s)}); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`;
const typeIn = (s, v) => `e:(() => { const el = document.querySelector(${JSON.stringify(s)}); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('input', { bubbles: true })); })()`;
const enterIn = (s) => `e:document.querySelector(${JSON.stringify(s)}).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`;

module.exports = [
  // 화면 넷
  ['p-sessions', PHONE, '#sessions', []],
  ['p-folders', PHONE, '#folders', []],
  ['p-log', PHONE, '#log', []],
  ['p-settings', PHONE, '#settings', []],
  ['c-sessions', PC, '#sessions', []],
  ['c-folders', PC, '#folders', []],
  ['c-log', PC, '#log', []],
  ['c-settings', PC, '#settings', []],
  // 로그
  ['p-log-warn', PHONE, '#log', ['c:[data-kind=warn]', 'w:600']],
  ['p-log-more', PHONE, '#log', ['c:[data-act=more]', 'w:600']],
  // 폰: 아래 시트 · 설정 창
  ['p-sheet', PHONE, '#sessions', ['c:[data-act=sheet]']],
  ['p-sheet-shell', PHONE, '#sessions', ['c:[data-act=sheet][data-id=sh]']],
  ['p-sheet-legacy', PHONE, '#sessions', ['c:[data-act=sheet][data-id=leg]']],
  ['p-sheet-edit', PHONE, '#sessions', ['c:[data-act=sheet][data-id=ask1]', 'c:#layer [data-act=edit]']],
  ['p-edit', PHONE, '#sessions', ['c:.row2-go[data-id=pend]']],
  ['p-edit-pick', PHONE, '#sessions', ['c:.row2-go[data-id=pend]', 'c:[data-act=pick][data-name=model][data-v=sonnet]', 'c:[data-act=pick][data-name=acOn][data-v=off]', 'c:[data-act=pick][data-name=effort][data-v=high]']],
  ['p-edit-save-now', PHONE, '#sessions', ['c:.row2-go[data-id=pend]', 'c:[data-act=pick][data-name=apply][data-v=now]', 'c:[data-act=save]']],
  ['p-edit-enter', PHONE, '#sessions', ['c:.row2-go[data-id=ask1]', enterIn('#layer .edm'), 'w:500']],
  // 셸
  ['p-shells', PHONE, '#sessions', ['c:[data-act=sheet][data-id=sh]', 'c:#layer [data-act=shells]']],
  ['p-shellkill', PHONE, '#sessions', ['c:[data-act=sheet][data-id=sh]', 'c:#layer [data-act=shells]', 'c:#layer [data-act=shell-kill]']],
  ['p-shellkill-ok', PHONE, '#sessions', ['c:[data-act=sheet][data-id=sh]', 'c:#layer [data-act=shells]', 'c:#layer [data-act=shell-kill]', 'c:#layer [data-act=ok]', 'w:600']],
  // 작업 명령
  ['p-bulk', PHONE, '#sessions', ['c:[data-act=bulk]']],
  ['p-bulk-stop', PHONE, '#sessions', ['c:[data-act=bulk]', 'c:#layer [data-act=seg][data-v=stop]']],
  ['p-bulk-ok', PHONE, '#sessions', ['c:[data-act=bulk]', 'c:#layer [data-act=ok]', 'w:600']],
  ['p-cmd-stop', PHONE, '#sessions', ['c:[data-act=sheet][data-id=sm]', 'c:#layer [data-act=cmd-stop]']],
  ['p-cmd-resume', PHONE, '#sessions', ['c:[data-act=sheet][data-id=sh]', 'c:#layer [data-act=cmd-resume]', 'w:600']],
  ['p-cmd-finish', PHONE, '#sessions', ['c:[data-act=sheet][data-id=sm]', 'c:#layer [data-act=cmd-finish]', 'w:600']],
  // 모드 · 자동 전환
  ['p-mode', PHONE, '#sessions', ['c:[data-act=mode]']],
  ['p-mode-ok', PHONE, '#sessions', ['c:[data-act=mode]', 'c:#layer [data-act=ok]', 'w:600']],
  ['p-mode-force', PHONE, '#sessions', ['c:[data-act=mode]', 'c:#layer [data-act=ok]', 'w:600', 'c:#layer [data-act=ok]', 'w:600']],
  ['p-autoswitch', PHONE, '#sessions', ['c:[data-act=auto-switch]', 'w:600']],
  // 세션 동작
  ['p-compact', PHONE, '#sessions', ['c:[data-act=sheet][data-id=pend]', 'c:#layer [data-act=compact]']],
  ['p-compact-idle', PHONE, '#sessions', ['c:[data-act=sheet][data-id=lim]', 'c:#layer [data-act=compact]']],
  ['p-restart', PHONE, '#sessions', ['c:[data-act=sheet][data-id=sm]', 'c:#layer [data-act=restart]']],
  ['p-remove', PHONE, '#sessions', ['c:[data-act=sheet][data-id=ask1]', 'c:#layer [data-act=remove]']],
  ['p-remove-seg', PHONE, '#sessions', ['c:[data-act=sheet][data-id=lim]', 'c:#layer [data-act=remove]', 'c:#layer [data-act=seg][data-v=stop]']],
  ['p-esc', PHONE, '#sessions', ['c:[data-act=sheet]', 'k:Escape']],
  ['p-bg', PHONE, '#sessions', ['c:[data-act=sheet]', 'c:#layer .sheet-bg']],
  // 폴더
  ['p-folder-remove', PHONE, '#folders', ['c:[data-act=remove][data-id=lim]']],
  ['p-add', PHONE, '#folders', ['c:[data-act=add]']],
  ['p-add-bad', PHONE, '#folders', ['c:[data-act=add]', typeIn('[data-name=title]', 'bad name'), 'c:#layer [data-act=save]', 'w:300']],
  ['p-add-ok', PHONE, '#folders', ['c:[data-act=add]', typeIn('[data-name=title]', 'new_one'), change('#layer [data-name=position]', '1'), 'c:#layer [data-act=save]', 'w:600']],
  // 설정
  ['p-upd', PHONE, '#settings', ['c:[data-act=upd-install]']],
  ['p-upd-restart', PHONE, '#settings', ['c:[data-act=upd-restart]']],
  ['p-upd-check', PHONE, '#settings', ['c:[data-act=upd-check]', 'w:600']],
  ['p-cutover', PHONE, '#settings', ['c:[data-act=cutover]']],
  ['p-launch-missing', PHONE, '#settings', ['c:[data-act=launch-missing]', 'w:600']],
  ['p-boot-cb', PHONE, '#settings', ['c:[data-act=boot-cb]', 'w:600']],
  ['p-rsr', PHONE, '#settings', ['c:[data-rsr=none]', 'w:600']],
  ['p-auto-cb', PHONE, '#settings', ['c:[data-act=auto-switch-cb]', 'w:600']],
  ['p-theme', PHONE, '#settings', ['c:[data-theme=dark]']],
  ['p-tab', PHONE, '#sessions', ['c:#tabs [data-tab=log]', 'w:600']],
  // PC: ⋯ 펼침 · 표의 고르기 칸
  ['c-menu', PC, '#sessions', ['c:[data-act=menu][data-id=sh]']],
  ['c-menu-close', PC, '#sessions', ['c:[data-act=menu][data-id=sh]', 'c:.brand']],
  ['c-menu-esc', PC, '#sessions', ['c:[data-act=menu][data-id=sh]', 'k:Escape']],
  ['c-menu-restart', PC, '#sessions', ['c:[data-act=menu][data-id=sh]', 'c:.mm-open [data-act=restart]']],
  ['c-menu-shells', PC, '#sessions', ['c:[data-act=menu][data-id=sh]', 'c:.mm-open [data-act=shells]']],
  ['c-menu-rc', PC, '#sessions', ['e:window.open = (u) => { document.title = "open " + u; }', 'c:[data-act=menu][data-id=pend]', 'c:.mm-open [data-act=rc]']],
  ['c-select', PC, '#sessions', [change('select[data-field=model][data-id=leg]', 'opus')]],
  ['c-select-now', PC, '#sessions', [change('select[data-field=ac][data-id=leg]', '500k'), 'c:#layer [data-act=seg][data-v=now]', 'c:#layer [data-act=ok]', 'w:600']],
  ['c-select-busy', PC, '#sessions', [change('select[data-field=effort][data-id=sm]', 'low'), 'c:#layer [data-act=seg][data-v=now]', 'c:#layer [data-act=ok]']],
  ['c-bulk', PC, '#sessions', ['c:[data-act=bulk]', 'c:#layer [data-act=seg][data-v=finish]']],
  ['c-mode', PC, '#sessions', ['c:[data-act=mode]']],
  ['c-tab', PC, '#sessions', ['c:#tabs [data-tab=settings]', 'w:600']],
  ['c-tab-log-link', PC, '#sessions', ['c:.lnk[data-tab=log]', 'w:600']],
  ['c-tabkey', PC, '#sessions', ['c:[data-act=mode]', 'k:Tab', 'k:Tab', 'k:Tab']],
  ['c-theme', PC, '#settings', ['c:[data-theme=light]']],
];
