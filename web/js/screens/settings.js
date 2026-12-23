/* 설정 화면 (SPEC 14.2 · 14.3 · DESIGN 7 · 2026-11-28 설정 뎁스 — 그전에는 한 화면에 24줄)
 * 첫 화면은 항목 목록 (아이콘 · 이름 · 지금 값 · ›) — 볼 일이 있는 항목은 지금 값이 색으로 (강조색 = 할 일 · 빨강 = 이상)
 *   모델 전환 · 이어서 진행 · 알림 · 화면 · 앱(받을 앱이 있을 때) · 시스템
 * 자세한 것은 한 단계 아래: 폰은 줄을 누르면 그 항목의 화면 (위 띠의 「‹」 · 뒤로 키로 나온다 · 주소 #settings/<항목>) · PC 는 왼쪽 목록 + 오른쪽 내용 (눌러 들어가지 않는다)
 * 줄 = [이름, 값(HTML), 스위치 줄인가] — 켜고 끄는 칸은 스위치 (hyper_hq 6.4.1 · 줄 글자를 눌러도 바뀐다) · 줄마다 할 일은 하나 · 조작에는 이름 (아이콘만 두지 않는다)
 * 세션을 한꺼번에 하는 일(기존 탭 교체 · 탭 다시 만들기)은 세션 카드의 「전체」 메뉴 (2026-11-26) */
import { ui, data, WD, RESUME_RS, SET_PAGES, PUSH_GROUP, modelName, can, pushOn, appState, appNewer, RES_EVERY, POLL_EVERY } from '../state.js';
import { I, esc, span, stamp, left, pageHead, cardHead, sw, pressed } from '../fmt.js';
import { sysNote, pushNote, newerVer } from '../watch.js';

const val = (html) => `<span class="set-v muted">${html}</span>`;
const onOff = (b) => (b ? '켜짐' : '꺼짐');
/** 스위치 (못 바꾸는 화면에서는 글자) — 줄이 <label> 이라 글자를 눌러도 바뀐다 */
const toggle = (act, on, attrs = '') => (can() ? sw(on, `data-act="${act}"${attrs}`) : val(onOff(on)));
const btn = (act, icon, name, attrs = '') => `<button type="button" class="btn ghost sm" data-act="${act}"${attrs}>${icon ? I(icon) : ''}${name}</button>`;
/** 고르기 (세그먼트): [값, 이름] 들 · 고른 값 · 누름 속성 (data-…) */
const seg = (list, cur, attr) => `<span class="seg">${list.map(([k, n]) => `<button type="button" ${attr(k)} class="${cur === k ? 'on' : ''}"${pressed(cur === k)}>${n}</button>`).join('')}</span>`;

const THEMES = [
  ['system', '시스템'],
  ['light', '라이트'],
  ['dark', '다크'],
];
const themePref = () => (window.csmTheme ? window.csmTheme.pref() : 'system');
/** 앱 버전 글자: v1.M.m (번호 체계가 아닌 값은 그대로 — 개발 빌드 dev · 번호 없던 옛 빌드) */
const appVer = (v) => (/^\d+\.\d+\.\d+$/.test(v) ? `v${v}` : v);

/* ───── 항목마다: 지금 값(요약 [글자, 색]) · 묶음들 [[머리 | null, 줄들]] ───── */

/** 모델 전환 (SPEC 7.3): 자동 전환 · 한도 때 모델 / Fable 한도의 정해진 값 */
function modelPage(s) {
  const m = s.mode;
  const fbs = m.fallbacks || [];
  const fb = can() ? seg(fbs.map((k) => [k, esc(modelName(k))]), m.fallback, (k) => `data-act="fallback" data-v="${k}"`) : val(esc(modelName(m.fallback)));
  const fr = s.settings.fableReset;
  return {
    sum: [m.autoSwitch ? `자동 · 한도 때 ${esc(modelName(m.fallback))}` : '자동 전환 끔', ''],
    groups: [
      [null, [['자동 전환', toggle('auto-switch', m.autoSwitch), true], fbs.length ? ['한도 때 모델', `<span class="set-v">${fb}</span>`] : null]],
      [
        'Fable 한도',
        [
          ['초기화', val(`<span class="num">${WD[fr.weekday]} ${esc(fr.time)}</span>`)],
          ['풀렸는지 확인', val(`<span class="num">${s.settings.probeRetryMinutes}분마다</span>`)], // 한 칸에 (값 칸은 조각 사이를 8px 띄운다 · 「15분  마다」가 됐다)
        ],
      ],
    ],
  };
}

/** 이어서 진행 (SPEC 9): 데몬이 세션을 다시 띄울 때 이어서 진행 메시지를 누구에게 보낼지 · 재부팅 뒤에도 보낼지 */
function resumePage(s) {
  const rsr = RESUME_RS.some(([k]) => k === s.settings.resumeOnRestart) ? s.settings.resumeOnRestart : 'all';
  const name = RESUME_RS.find(([k]) => k === rsr)[1];
  const cell = can() ? seg(RESUME_RS, rsr, (k) => `data-rsr="${k}"`) : val(name);
  return {
    sum: [name, ''],
    groups: [[null, [['다시 띄울 때', `<span class="set-v">${cell}</span>`], ['재부팅 후', toggle('boot', s.settings.resumePromptOnBoot), true]]]],
  };
}

/** 안드로이드 앱 안에서만 (SPEC 14.14): 알림을 켰는데 아직 안 된 것 — 알림 권한 · 배터리 제한 (된 것은 줄을 숨긴다) */
function appRows(on) {
  const a = ui.push.app && on ? appState() : null;
  if (!a || !can()) return [];
  return [a.notify ? null : ['알림 권한', `<span class="set-v">${btn('app-ask', '', '허용', ' data-v="permit"')}</span>`], a.battery ? null : ['배터리 제한', `<span class="set-v">${btn('app-ask', '', '풀기', ' data-v="battery"')}</span>`]].filter(Boolean);
}

/** 기기 줄: 이름 / 그 아래 상태 (이 기기 · 연결됨 · 끊김 · 예비) — 끝에 시험(이 기기) · 빼기 */
function deviceRow(d) {
  const mine = d.id === ui.push.id;
  // 앱 기기: 지금 붙어 있나 · 앱이 있을 때 그 폰의 브라우저 구독은 예비 (SPEC 14.14)
  const st = d.kind === 'app' ? (d.live ? '<span class="st-run">연결됨</span>' : '<span class="st-bad">끊김</span>') : d.backup ? '예비 · 앱이 끊겼을 때' : '';
  const sub = [mine ? '이 기기' : '', st].filter(Boolean).join(' · ');
  const ops = can() ? `${mine ? btn('push-test', 'bell', '시험') : ''}${btn('push-remove', '', '빼기', ` data-id="${esc(d.id)}"`)}` : '';
  return [`<span class="dev"><span class="dev-n">${esc(d.name)}</span>${sub ? `<span class="dev-s">${sub}</span>` : ''}</span>`, `<span class="set-v">${ops}</span>`];
}

/** 알림 (SPEC 14.8 · 로컬 모드는 받는 곳 = PC 트레이 · 15.1): 이 기기 · 받을 알림 넷 · 조용한 시간 · 기기
 *  이 기기는 브라우저가 알림을 못 받으면 글자(지원 안 함 · 차단됨) — 켤 수 없는 것은 스위치를 숨긴다 */
function pushPage(s) {
  const p = s.push;
  if (!p) return null;
  const on = pushOn();
  const usable = ui.push.supported && ui.push.permission !== 'denied' && can();
  let dev = sw(on, `data-act="push-device"${ui.push.busy ? ' disabled' : ''}`);
  if (!ui.push.supported) dev = val('지원 안 함');
  else if (ui.push.permission === 'denied') dev = '<span class="set-v st-bad">차단됨</span>';
  else if (!can()) dev = val(onOff(on));
  const tray = p.channel === 'tray'; // 로컬 모드 (SPEC 15.1): 받는 곳은 이 PC 트레이 (알림 창) — 폰 · 브라우저 구독 없음
  const first = tray ? ['받는 곳', `<span class="set-v"><span class="muted">PC 트레이</span>${can() ? btn('push-test', 'bell', '시험') : ''}</span>`] : ['이 기기', dev, usable];
  const group = (g) => toggle('push-group', p.groups[g], ` data-v="${g}"`);
  const groups = [
    [null, [first, ...appRows(on)]],
    ['받을 알림', Object.entries(PUSH_GROUP).map(([g, name]) => [name, group(g), can()])],
  ];
  // 조용한 시간 (SPEC 14.8): 스위치 · 켜져 있으면 시각(몇 시 ~ 몇 시)과 그동안 보낼 것 (답 대기만 · 모두 끔)
  const q = p.quiet;
  if (q) {
    const rows = [[`<span class="row-k">조용한 시간${q.enabled && q.now ? '<span class="tag">지금</span>' : ''}</span>`, toggle('push-quiet', q.enabled), can()]];
    if (q.enabled) {
      const hours = (name, cur) => `<select class="sel qt-sel" data-quiet="${name}" aria-label="조용한 시간 ${name === 'from' ? '시작' : '끝'}"${can() ? '' : ' disabled'}>${Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === cur ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select>`;
      rows.push(['시간', `<span class="set-v qt">${hours('from', q.from)}<span class="muted">~</span>${hours('to', q.to)}</span>`]);
      const keeps = [
        ['ask', '답 대기만'],
        ['none', '모두 끔'],
      ];
      rows.push(['그동안', `<span class="set-v">${can() ? seg(keeps, q.keep, (k) => `data-act="push-keep" data-v="${k}"`) : `<span class="muted">${q.keep === 'ask' ? '답 대기만' : '모두 끔'}</span>`}</span>`]);
    }
    groups.push([null, rows]);
  }
  if ((p.devices || []).length) groups.push(['기기', p.devices.map(deviceRow)]);
  const note = pushNote(s, on);
  const sum = tray ? ['PC 트레이', ''] : note.kind === 'app-down' ? ['앱 끊김', 'st-pend'] : note.kind === 'on' ? ['이 기기 켬', ''] : note.kind === 'devices' ? [`기기 <span class="num">${note.n}</span>`, ''] : ['꺼짐', ''];
  return { sum, groups };
}

function screenPage() {
  const pref = themePref();
  // 자원 갱신 = 자원 화면을 새로 읽는 주기 (SPEC 14.15) — 테마처럼 이 기기에만 (폰은 느리게 · PC 는 빠르게 둘 수 있다)
  const sec = (n) => [n, `<span class="num">${n}</span>초`];
  const every = RES_EVERY.map(sec);
  // 화면 갱신 = 상태를 새로 읽는 주기 (SPEC 14.5 · 사용자 요청 2026-12-04) — 이 기기에만 · 서버는 읽을 때마다 새 값을 준다
  const poll = POLL_EVERY.map(sec);
  return {
    sum: [THEMES.find(([k]) => k === pref)[1], ''],
    groups: [
      [
        null,
        [
          ['테마', `<span class="set-v">${seg(THEMES, pref, (k) => `data-theme="${k}"`)}</span>`],
          ['화면 갱신', `<span class="set-v">${seg(poll, ui.pollEvery, (k) => `data-act="poll-every" data-v="${k}"`)}</span>`],
          ['자원 갱신', `<span class="set-v">${seg(every, ui.resEvery, (k) => `data-act="res-every" data-v="${k}"`)}</span>`],
        ],
      ],
    ],
  };
}

/** 앱 (SPEC 14.14): 받을 수 있는 안드로이드 앱이 있을 때만 — 브라우저에서는 받기 · 앱 안에서는 이 앱 버전과 새 버전 받기
 *  새 버전 = 서버의 번호가 이 앱보다 클 때 (이 앱이 더 높으면 최신으로 본다 · 번호 없던 옛 빌드는 늘 새 버전)
 *  받기: 앱이 직접 받아 설치한다 (v1.2.0 부터 · 받는 동안 그 자리에 「받는 중 45%」 · 「설치 중」) — 그 전 앱은 브라우저로 내려받는다 */
function appPage(s) {
  if (!s.app) return null;
  const a = appState();
  const get = `<a class="btn ghost sm" href="apk">${I('download')}받기</a>`;
  const ver = `<span class="num">${esc(appVer(s.app.version))}</span>`;
  if (!a) return { sum: [ver, ''], groups: [[null, [['안드로이드', `<span class="set-v"><span class="muted">${ver}</span>${get}</span>`]]]] };
  const mine = `<span class="num">${esc(appVer(a.version))}</span>`;
  if (!appNewer(a, s.app)) return { sum: [`${mine} · 최신`, ''], groups: [[null, [['이 앱', `<span class="set-v muted">${mine}<span>최신</span></span>`]]]] };
  const up = ui.push.update;
  const act = up ? `<span class="muted">${up.state === 'install' ? '설치 중' : `받는 중 <span class="num">${up.pct}%</span>`}</span>` : a.canUpdate ? btn('app-update', 'download', '받기') : get;
  return {
    sum: [`새 버전 ${ver}`, 'st-pend'],
    groups: [[null, [['이 앱', val(mine)], ['새 버전', `<span class="set-v"><span class="st-pend">${ver}</span>${act}</span>`]]]],
  };
}

/** 로그인 값 (2026-11-28): 끝나는 시각 · 7일 안이면 강조 · 끝남 · 로그아웃 — 확인은 Claude Code 의 확인 단추 (버전과 같이 본다) */
function loginValue(l) {
  if (l.loggedIn === false) return '<span class="set-v st-bad">로그아웃</span>';
  if (!l.expiresAt) return l.error ? `<span class="set-v st-bad">${esc(l.error)}</span>` : val(l.loggedIn ? '로그인' : '확인 중');
  const cls = l.level === 'expired' ? 'st-bad' : l.level === 'soon' ? 'st-pend' : 'muted';
  return `<span class="set-v ${cls}"><span class="nobr"><span class="num">${stamp(l.expiresAt)}</span>${l.level === 'expired' ? ' · 끝남' : '까지'}</span></span>`;
}

/** Claude Code (SPEC 14.3 · FINDINGS 10.24): 줄마다 할 일 하나 — 설치된 버전 [확인] · 새 버전 [업데이트] · 옛 버전 세션 n [재시작] */
function claudeRows(s) {
  const u = s.updates;
  const inst = `<span class="num">${esc((u && u.installed) || s.daemon.claudeVersion || '')}</span>`;
  if (!u) return [['설치된 버전', val(inst)]];
  const newer = newerVer(u);
  const check = can() ? btn('upd-check', 'sync', '확인', u.checking || u.updating ? ' disabled' : '') : '';
  const rows = [['설치된 버전', `<span class="set-v"><span class="muted">${inst}</span>${!newer && u.latest ? '<span class="muted">최신</span>' : ''}${check}</span>`]];
  if (u.updating) rows.push(['새 버전', '<span class="set-v st-pend">업데이트 중</span>']);
  else if (newer) rows.push(['새 버전', `<span class="set-v"><span class="st-pend num">${esc(u.latest)}</span>${can() ? btn('upd-install', 'download', '업데이트') : ''}</span>`]);
  if (u.outdated > 0) rows.push(['옛 버전 세션', `<span class="set-v"><span class="st-pend num">${u.outdated}</span>${can() ? btn('upd-restart', 'refresh', '재시작') : ''}</span>`]);
  if (u.error) rows.push(['확인 실패', `<span class="set-v st-bad">${esc(u.error)}</span>`]);
  return rows;
}

/** 시스템: 데몬 · 로그인 · 접속 / Claude Code / 정보 (바꾸는 것은 설정 파일 — 보기만) */
function sysPage(s) {
  const ok = s.daemon.procCheck === 'ok';
  const n = sysNote(s);
  const SUM = {
    daemon: ['확인 필요', 'st-bad'],
    logout: ['로그아웃', 'st-bad'],
    expired: ['로그인 끝남', 'st-bad'],
    login: [`로그인 <span class="num">${s.login && s.login.expiresAt ? left(s.login.expiresAt - s.now) : ''}</span>`, 'st-pend'],
    update: [`새 버전 <span class="num">${esc((s.updates && s.updates.latest) || '')}</span>`, 'st-pend'],
    outdated: [`옛 버전 세션 <span class="num">${(s.updates && s.updates.outdated) || 0}</span>`, 'st-pend'],
    ok: ['<span class="st-run">정상</span>', ''],
  };
  return {
    sum: SUM[n.kind] || SUM.ok,
    groups: [
      [
        null,
        [
          ['데몬', `<span class="set-v">${ok ? '<span class="st-run">정상</span>' : '<span class="st-bad">확인 필요</span>'}<span class="muted"><span class="num">${span(s.now - s.daemon.startedAt)}</span>째</span></span>`],
          s.login ? ['로그인', loginValue(s.login)] : null,
          ['접속', val(s.access === 'tailscale' ? 'Tailscale' : '로컬')],
          s.daemon.dryRun ? ['실행', val('dry-run')] : null,
        ],
      ],
      ['Claude Code', claudeRows(s)],
      ['정보', [s.daemon.workspace ? ['워크스페이스', `<span class="set-v path">${esc(s.daemon.workspace)}</span>`] : null, ['대기 판정', val(`<span class="num">${s.settings.idleDebounceSec}초</span>`)]]],
    ],
  };
}

const PAGE = {
  model: ['sync', '모델 전환', modelPage],
  resume: ['play', '이어서 진행', resumePage],
  push: ['bell', '알림', pushPage],
  screen: ['sun', '화면', screenPage],
  app: ['download', '앱', appPage],
  sys: ['info', '시스템', sysPage],
};

/** 지금 있는 항목들: [{ key, icon, name, sum, groups }] (알림 기능이 없거나 받을 앱이 없으면 그 항목은 없다) */
function pages() {
  const s = data.status;
  return SET_PAGES.map((key) => {
    const [icon, name, fn] = PAGE[key];
    const p = fn(s);
    return p ? { key, icon, name, sum: p.sum, groups: p.groups.map(([h, rows]) => [h, rows.filter(Boolean)]).filter(([, rows]) => rows.length) } : null;
  }).filter(Boolean);
}

/** 항목 줄: 아이콘 · 이름 · 지금 값 · › (PC 는 고른 항목에 on) */
const navRow = (p, on) => `<button type="button" class="set-nav${on ? ' on' : ''}" data-act="set-page" data-v="${p.key}"${on ? ' aria-current="page"' : ''}>${I(p.icon)}<span class="set-n">${p.name}</span><span class="set-sum ${p.sum[1]}">${p.sum[0]}</span><span class="set-go">${I('right')}</span></button>`;

/** 줄: 스위치 줄이면 <label> (글자를 눌러도 바뀐다) */
const rowHtml = (cls) => ([k, v, label]) => (label && can() ? `<label class="${cls}"><span class="row-n">${k}</span>${v}</label>` : `<div class="${cls}"><span class="row-n">${k}</span>${v}</div>`);

/** 항목의 이름 (폰의 위 띠 「‹ 알림」 — frame.js) */
export const setPageName = (key) => (PAGE[key] ? PAGE[key][1] : '');

export function settingsScreen(phone) {
  const list = pages();
  const cur = list.find((p) => p.key === ui.setPage) || null;
  if (phone) {
    if (!cur) return `<div class="ph-list">${list.map((p) => navRow(p, false)).join('')}</div>`;
    const body = cur.groups.map(([h, rows]) => `${h ? `<div class="sub-g">${h}</div>` : ''}<div class="ph-list">${rows.map(rowHtml('row')).join('')}</div>`).join('');
    return body; // 「‹ 알림」은 위 띠에 (frame.js · 이름은 setPageName)
  }
  // PC: 왼쪽 목록 + 오른쪽 내용 — 고른 것이 없으면 첫 항목
  const sel = cur || list[0];
  const body = sel.groups.map(([h, rows]) => `${h ? `<div class="sub-g">${h}</div>` : ''}${rows.map(rowHtml('set-row')).join('')}`).join('');
  return `${pageHead('settings', '설정')}<div class="pn-wrap"><div class="panes pn-s"><div class="pn-side"><div class="pn-stick set-menu">${list.map((p) => navRow(p, p.key === sel.key)).join('')}</div></div><div class="pn-list"><section class="card set-page">${cardHead(sel.icon, sel.name)}${body}</section></div></div></div>`;
}
