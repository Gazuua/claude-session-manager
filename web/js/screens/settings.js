/* 설정 화면 (SPEC 14.2 · 14.3): 화면(테마) · 자동 · 알림(14.8) · 데몬(Claude Code 버전 · 업데이트 · 로그인)
 * 켜고 끄는 칸은 스위치 (hyper_hq 6.4.1 · 줄 글자를 눌러도 바뀐다) · 세션을 한꺼번에 하는 일(기존 탭 교체 · 탭 다시 만들기)은 세션 카드의 「전체」 메뉴 (2026-11-26) */
import { ui, data, WD, RESUME_RS, modelName, can, pushOn, appState, appNewer } from '../state.js';
import { I, esc, span, stamp, pageHead, cardHead, sw } from '../fmt.js';

/** 버전 비교 (서버 claude/releases.js cmpVer 와 같은 규칙) */
const cmpVer = (a, b) => {
  const x = String(a || '').split('.').map(Number);
  const y = String(b || '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
};

/** Claude Code 버전 칸 (설정 → 데몬 · SPEC 14.3): 설치 버전 · 최신 · 확인 · 업데이트 · 옛 버전 세션 재시작 */
function verCell(s) {
  const u = s.updates;
  const inst = (u && u.installed) || s.daemon.claudeVersion || '';
  if (!u) return `<span class="muted num">${esc(inst)}</span>`;
  const newer = !!(u.latest && u.installed && cmpVer(u.latest, u.installed) > 0);
  const parts = [`<span class="num">${esc(inst)}</span>`];
  if (u.updating) parts.push('<span class="st-pend">업데이트 중</span>');
  else if (newer) parts.push(`<span class="st-pend">최신 <span class="num">${esc(u.latest)}</span></span>`);
  else if (u.latest) parts.push('<span class="ver-dim">최신</span>');
  if (u.error) parts.push(`<span class="st-bad">${esc(u.error)}</span>`);
  let btns = '';
  if (can()) {
    btns += `<button type="button" class="ic" data-act="upd-check" aria-label="Claude Code 확인"${u.checking || u.updating ? ' disabled' : ''}>${I('sync')}</button>`;
    if (newer && !u.updating) btns += `<button type="button" class="btn ghost sm" data-act="upd-install">${I('download')}업데이트</button>`;
    if (u.outdated > 0) btns += `<button type="button" class="btn ghost sm" data-act="upd-restart">${I('refresh')}세션 재시작 <span class="num">${u.outdated}</span></button>`;
  }
  return `<span class="ver">${parts.join('<span class="ver-dim">·</span>')}${btns}</span>`;
}

/** 로그인 칸 (설정 → 데몬 · 2026-11-28): 끝나는 시각 · 7일 안이면 강조 · 끝남 · 로그아웃 — 확인은 Claude Code 줄의 확인 단추 */
function loginCell(s) {
  const l = s.login;
  if (!l) return null;
  if (l.loggedIn === false) return '<span class="st-bad">로그아웃</span>';
  if (!l.expiresAt) return l.error ? `<span class="st-bad">${esc(l.error)}</span>` : `<span class="muted">${l.loggedIn ? '로그인' : '확인 중'}</span>`;
  const cls = l.level === 'expired' ? 'st-bad' : l.level === 'soon' ? 'st-pend' : 'muted';
  return `<span class="${cls}"><span class="num">${stamp(l.expiresAt)}</span>${l.level === 'expired' ? ' · 끝남' : '까지'}</span>`;
}

/** 알림 묶음 (SPEC 14.8 · 2026-11-28 · 로컬 모드는 받는 곳 = PC 트레이 · 15.1): 이 기기 · 묶음 넷(답 대기 · 모드 전환 · 사용량 · 경고) · 알림을 켠 기기 (이 기기면 시험 · 빼기)
 *  이 기기는 브라우저가 알림을 못 받으면 글자(지원 안 함 · 차단됨) — 켤 수 없는 것은 스위치를 숨긴다 */
function pushGroup(s) {
  const p = s.push;
  if (!p) return null;
  const on = pushOn();
  const usable = ui.push.supported && ui.push.permission !== 'denied' && can();
  let dev = sw(on, `data-act="push-device"${ui.push.busy ? ' disabled' : ''}`);
  if (!ui.push.supported) dev = '<span class="muted">지원 안 함</span>';
  else if (ui.push.permission === 'denied') dev = '<span class="st-bad">차단됨</span>';
  else if (!can()) dev = `<span class="muted">${on ? '켜짐' : '꺼짐'}</span>`;
  const group = (g) => (can() ? sw(p.groups[g], `data-act="push-group" data-v="${g}"`) : `<span class="muted">${p.groups[g] ? '켜짐' : '꺼짐'}</span>`);
  // 로컬 모드 (SPEC 15.1): 받는 곳은 이 PC 트레이 (알림 창) — 폰 · 브라우저 구독 없음
  const tray = p.channel === 'tray';
  const trayTest = can() ? `<button type="button" class="btn ghost sm" data-act="push-test">${I('bell')}시험</button>` : '';
  const rows = [
    tray ? ['받는 곳', `<span class="push-ops"><span class="muted">PC 트레이</span>${trayTest}</span>`] : ['이 기기', dev, usable],
    ...appRows(on),
    ['답 대기', group('ask'), can()],
    ['모드 전환', group('mode'), can()],
    ['사용량', group('usage'), can()],
    ['경고', group('warn'), can()],
  ];
  // 조용한 시간 (SPEC 14.8): 스위치 · 켜져 있으면 시각(몇 시 ~ 몇 시)과 그동안 보낼 것 (답 대기만 · 모두 끔)
  const q = p.quiet;
  if (q) {
    const quietLabel = `조용한 시간${q.enabled && q.now ? ' <span class="tg">지금</span>' : ''}`;
    rows.push([quietLabel, can() ? sw(q.enabled, 'data-act="push-quiet"') : `<span class="muted">${q.enabled ? '켜짐' : '꺼짐'}</span>`, can()]);
    if (q.enabled) {
      const hours = (name, cur) => `<select class="sel qt-sel" data-quiet="${name}" aria-label="조용한 시간 ${name === 'from' ? '시작' : '끝'}"${can() ? '' : ' disabled'}>${Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === cur ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select>`;
      rows.push(['시간', `<span class="qt">${hours('from', q.from)}<span class="muted">~</span>${hours('to', q.to)}</span>`]);
      const keep = can()
        ? `<span class="seg">${[['ask', '답 대기만'], ['none', '모두 끔']].map(([k, n]) => `<button type="button" data-act="push-keep" data-v="${k}" class="${q.keep === k ? 'on' : ''}">${n}</button>`).join('')}</span>`
        : `<span class="muted">${q.keep === 'ask' ? '답 대기만' : '모두 끔'}</span>`;
      rows.push(['그동안', keep]);
    }
  }
  for (const d of p.devices || []) {
    const mine = d.id === ui.push.id;
    const ops = can() ? `${mine ? `<button type="button" class="btn ghost sm" data-act="push-test">${I('bell')}시험</button>` : ''}<button type="button" class="btn ghost sm" data-act="push-remove" data-id="${esc(d.id)}">빼기</button>` : '';
    // 앱 기기: 지금 붙어 있나 · 앱이 있을 때 그 폰의 브라우저 구독은 예비 (SPEC 14.14)
    const tag = d.kind === 'app' ? (d.live ? '<span class="dev-st st-run">연결됨</span>' : '<span class="dev-st st-idle">끊김</span>') : d.backup ? '<span class="tg">예비</span>' : '';
    rows.push([`${esc(d.name)}${mine ? '<span class="tg">이 기기</span>' : ''}${tag}`, `<span class="push-ops">${ops}</span>`]);
  }
  return ['bell', '알림', rows];
}

/** 안드로이드 앱 안에서만 (SPEC 14.14): 알림을 켰는데 아직 안 된 것 — 알림 권한 · 배터리 제한 (된 것은 줄을 숨긴다) */
function appRows(on) {
  const a = ui.push.app && on ? appState() : null;
  if (!a || !can()) return [];
  const ask = (v, label) => `<button type="button" class="btn ghost sm" data-act="app-ask" data-v="${v}">${label}</button>`;
  return [a.notify ? null : ['알림 권한', ask('permit', '허용')], a.battery ? null : ['배터리 제한', ask('battery', '풀기')]].filter(Boolean);
}

/** 앱 버전 글자: v1.M.m (번호 체계가 아닌 값은 그대로 — 개발 빌드 dev · 번호 없던 옛 빌드) */
const appVer = (v) => (/^\d+\.\d+\.\d+$/.test(v) ? `v${v}` : v);

/** 앱 묶음 (SPEC 14.14): 받을 수 있는 안드로이드 앱이 있을 때만 — 브라우저에서는 받기 · 앱 안에서는 이 앱 버전과 새 버전 받기
 *  새 버전 = 서버의 번호가 이 앱보다 클 때 (이 앱이 더 높으면 최신으로 본다 · 번호 없던 옛 빌드는 늘 새 버전)
 *  받기: 앱이 직접 받아 설치한다 (v1.2.0 부터 · 받는 동안 그 자리에 「받는 중 45%」 · 「설치 중」) — 그 전 앱은 브라우저로 내려받는다 */
function appGroup(s) {
  if (!s.app) return null;
  const a = appState();
  const get = `<a class="btn ghost sm" href="apk">${I('download')}받기</a>`;
  if (!a) return ['download', '앱', [['안드로이드', `<span class="push-ops"><span class="muted num">${esc(appVer(s.app.version))}</span>${get}</span>`]]];
  const up = ui.push.update;
  const btn = up
    ? `<span class="muted">${up.state === 'install' ? '설치 중' : `받는 중 <span class="num">${up.pct}%</span>`}</span>`
    : a.canUpdate
      ? `<button type="button" class="btn ghost sm" data-act="app-update">${I('download')}받기</button>`
      : get;
  return ['download', '앱', [['버전', `<span class="push-ops"><span class="muted num">${esc(appVer(a.version))}</span>${appNewer(a, s.app) ? `<span class="st-pend">새 버전 <span class="num">${esc(appVer(s.app.version))}</span></span>${btn}` : '<span class="ver-dim">최신</span>'}</span>`]]];
}

export function settingsScreen(phone) {
  const s = data.status;
  const pref = window.csmTheme ? window.csmTheme.pref() : 'system';
  const theme = `<span class="seg">${[
    ['system', '시스템'],
    ['light', '라이트'],
    ['dark', '다크'],
  ]
    .map(([k, n]) => `<button type="button" data-theme="${k}" class="${pref === k ? 'on' : ''}">${n}</button>`)
    .join('')}</span>`;
  const onOff = (b) => (b ? '켜짐' : '꺼짐');
  const fr = s.settings.fableReset;
  // 스위치 (못 바꾸는 화면에서는 글자) — 줄이 <label> 이라 글자를 눌러도 바뀐다
  const toggle = (act, on) => (can() ? sw(on, `data-act="${act}"`) : `<span class="muted">${onOff(on)}</span>`);
  // 이어서 진행 (SPEC 9): 데몬이 세션을 다시 띄울 때(모드가 Opus 로 · 슬롯 설정 변경 · 세션 재시작) 이어서 진행 메시지를 누구에게 보낼지
  const rsr = RESUME_RS.some(([k]) => k === s.settings.resumeOnRestart) ? s.settings.resumeOnRestart : 'all';
  const rsrCell = can()
    ? `<span class="seg">${RESUME_RS.map(([k, n]) => `<button type="button" data-rsr="${k}" class="${rsr === k ? 'on' : ''}">${n}</button>`).join('')}</span>`
    : `<span class="muted">${RESUME_RS.find(([k]) => k === rsr)[1]}</span>`;
  // 한도 때 모델 (SPEC 7.3): Fable 한도에 걸리면 갈 모델
  const fbs = s.mode.fallbacks || [];
  const fbCell = can()
    ? `<span class="seg">${fbs.map((k) => `<button type="button" data-act="fallback" data-v="${k}" class="${s.mode.fallback === k ? 'on' : ''}">${esc(modelName(k))}</button>`).join('')}</span>`
    : `<span class="muted">${esc(modelName(s.mode.fallback))}</span>`;
  const groups = [
    ['sun', '화면', [['테마', theme]]],
    [
      'sync',
      '자동',
      [
        ['자동 전환', toggle('auto-switch', s.mode.autoSwitch), true],
        fbs.length ? ['한도 때 모델', fbCell] : null,
        ['이어서 진행', rsrCell],
        ['재부팅 후 이어서 진행', toggle('boot', s.settings.resumePromptOnBoot), true],
        ['Fable 초기화', `<span class="muted num">${WD[fr.weekday]} ${esc(fr.time)}</span>`],
        ['Fable 확인', `<span class="muted num">${s.settings.probeRetryMinutes}분</span>`],
        ['대기 판정', `<span class="muted num">${s.settings.idleDebounceSec}초</span>`],
      ].filter(Boolean),
    ],
    pushGroup(s),
    appGroup(s),
    [
      'info',
      '데몬',
      [
        ['상태', s.daemon.procCheck === 'ok' ? '<span class="st-run">정상</span>' : '<span class="st-bad">확인 필요</span>'],
        ['가동', `<span class="muted num">${span(s.now - s.daemon.startedAt)}</span>`],
        s.daemon.workspace ? ['워크스페이스', `<span class="muted path">${esc(s.daemon.workspace)}</span>`] : null,
        ['Claude&nbsp;Code', verCell(s)],
        s.login ? ['로그인', loginCell(s)] : null,
        ['접속', `<span class="muted">${s.access === 'tailscale' ? 'Tailscale' : '로컬'}</span>`],
        s.daemon.dryRun ? ['실행', '<span class="muted">dry-run</span>'] : null,
      ].filter(Boolean),
    ],
  ].filter(Boolean);
  if (phone) {
    const rows = (r) => r.map(([k, v, label]) => (label && can() ? `<label class="row">${k}${v}</label>` : `<div class="row">${k}${v}</div>`)).join('');
    return groups.map(([ic, n, r]) => `<div class="ph-group-h">${I(ic)}${n}</div><div class="ph-list">${rows(r)}</div>`).join('');
  }
  const card = ([ic, n, r]) =>
    `<section class="card">${cardHead(ic, n)}${r.map(([k, v, label]) => (label && can() ? `<label class="set-row"><span>${k}</span>${v}</label>` : `<div class="set-row"><span>${k}</span>${v}</div>`)).join('')}</section>`;
  return `${pageHead('settings', '설정')}<div class="set-grid">${groups.map(card).join('')}</div>`;
}
