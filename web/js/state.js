/* 화면 상태 · 상수 — 모든 모듈이 같이 쓴다
 * ui = 화면에서 고른 것(탭 · 로그 종류 · 열린 창 · 메뉴) · data = 서버에서 읽은 것 · net = 연결 상태
 * 서버에도 있는 이름 · 값 목록(상태 · 한도 · 모델 · effort · 이어서 진행 · 알림 묶음 · 작업 명령 · 로그 종류 · 자원 주기)은 화면에서는 여기 한 곳 — 서버 상수와 같은지는 test/web-names.test.js */

export const POLL_MS = 5000; // 가장 긴 읽기 주기 — 끊김 판단 · 다시 보인 뒤 기다림의 기준 (주기를 줄여도 그대로)
export const POLL_TICK = 250; // 상태를 읽을 때가 됐는지 보는 간격 (주기는 ui.pollEvery)
export const POLL_EVERY = [1, 2, 3, 5]; // 화면을 새로 읽는 주기 (초 · 설정 › 화면 › 화면 갱신 · 이 기기에만 · SPEC 14.5 · 사용자 요청 2026-12-04) — 기본 2초
const POLL_DEFAULT = 2;
export const RES_TICK = 250; // 자원 화면을 읽을 때가 됐는지 보는 간격 (주기는 ui.resEvery)
export const RES_EVERY = [1, 2, 5]; // 자원 화면을 새로 읽는 주기 (초 · 설정 › 화면 · 이 기기에만 · SPEC 14.15 · 서버 server/api.js 와 같다)
export const TABS = [
  ['sessions', 'term', '세션'],
  ['res', 'gauge', '자원'],
  ['log', 'clock', '로그'],
  ['settings', 'settings', '설정'],
];
/** 로그 종류 (서버 server/api.js 의 kind · warn 은 경고 줄만) */
export const LOG_KINDS = [
  ['all', '전체'],
  ['switch', '전환'],
  ['restart', '재시작'],
  ['settings', '설정'],
  ['warn', '경고'],
];
/** 상태 이름 → [글자, 색] (서버 engine/views.js statusOf 가 내는 이름 · 트레이 bin/tray.ps1 ST_TEXT 와 같은 글자) */
export const ST = {
  ask: ['답 대기', 'st-ask'],
  busy: ['작업 중', 'st-run'],
  shell: ['셸', 'st-run'],
  idle: ['대기', 'st-idle'],
  pending: ['적용 대기', 'st-pend'],
  limit: ['멈춤', 'st-pend'], // 한도로 멈춘 세션 (Fable 한도) — 한도 자체는 계정의 일이라 이상 구역에 한 줄로 (SPEC 7.7)
  glimit: ['멈춤', 'st-pend'], // (세션 · 주간 한도)
  off: ['꺼짐', 'st-idle'],
  check: ['확인 필요', 'st-bad'],
};
/** 확인 필요의 까닭 (서버 views.js check) — 그 탭에서 답해야 뜬다 */
export const CHECK = { trust: '폴더 신뢰', prompt: '탭에서 답 대기' };
/** 계정 한도의 이름 (서버 lib/limits.js 의 LIMIT_NAME 과 같다) */
export const LIMIT = { fiveHour: '세션 한도', sevenDay: '주간 한도', fable: 'Fable 한도', other: '한도' };
/** 모델 계열 이름 (서버 claude/models.js FAMILY_LABEL) · 슬롯의 모델 선택지 (서버 slots.js MODEL_POLICIES · 자동 = 계기판의 모델을 따른다) */
export const FAMILY = { fable: 'Fable', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };
export const MODELS = ['auto', 'fable', 'opus', 'sonnet'];
/** 모델 이름 — 버전까지 (SPEC 6.1 · 사용자 요청 2026-11-28): 서버가 그 계열에서 최근에 본 이름 「Fable 5.2」 · 「Opus 5.5」 · 본 적이 없으면 계열 이름만
 *  화면에서 모델을 가리킬 때는 이것만 쓴다 (FAMILY 를 직접 쓰지 않는다 — 「Fable」과 「Fable 5.2」가 섞이지 않게 · test/web-ui.test.js)
 *  한도의 이름(「Fable 한도」 · 「Fable 복귀」 · 「Fable 초기화」)은 버전과 상관없어 그대로 둔다 */
export const modelName = (k) => (data.status && data.status.modelNames && data.status.modelNames[k]) || FAMILY[k] || k || '';
/** 슬롯의 모델 정책 이름: 자동 · Fable 5.2 · Opus 5.5 · Sonnet */
export const policyName = (k) => (k === 'auto' ? '자동' : modelName(k));
/** effort 선택지 (서버 slots.js EFFORT_POLICIES) · 자동 압축 기준 (서버 config 의 autocompactWindows 기본값) */
export const EFFORTS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
export const WINDOWS = ['auto', '200k', '500k', '1m'];
export const WIN = { auto: 'auto', '200k': '200k', '500k': '500k', '1m': '1M' };
/** 이어서 진행 (SPEC 9 · 서버 src/engine/state.js 의 RESUME_ON_RESTART 와 같은 값) */
export const RESUME_RS = [
  ['all', '모두'],
  ['cut', '끊긴 세션'],
  ['none', '없음'],
];
/** 알림 묶음 (SPEC 14.8 · 서버 engine/notify.js GROUPS · GROUP_LABEL) — 설정의 줄 · 토스트가 같이 쓴다 */
export const PUSH_GROUP = { ask: '답 대기', mode: '모델 전환', usage: '사용량', warn: '경고' };
/** 작업 명령 (SPEC 18.1 · 서버 engine/commands.js CMDS 의 label) */
export const CMD_LABEL = { resume: '작업 재개', finish: '작업 마치고 중단', stop: '작업 즉시 중단' };
export const WD = ['일', '월', '화', '수', '목', '금', '토'];
export const WD_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** 자원 화면을 새로 읽는 주기 (기기마다 · localStorage csm.resEvery · 없거나 막혀 있으면 1초) */
function savedResEvery() {
  try {
    const n = Number(localStorage.getItem('csm.resEvery'));
    return RES_EVERY.includes(n) ? n : RES_EVERY[0];
  } catch {
    return RES_EVERY[0];
  }
}
export function setResEvery(n) {
  if (!RES_EVERY.includes(n)) return;
  ui.resEvery = n;
  try {
    localStorage.setItem('csm.resEvery', String(n));
  } catch {
    // 막혀 있으면 이번만
  }
}

/** 화면을 새로 읽는 주기 (기기마다 · localStorage csm.pollEvery · 없거나 이상하면 2초) */
function savedPollEvery() {
  try {
    const n = Number(localStorage.getItem('csm.pollEvery'));
    return POLL_EVERY.includes(n) ? n : POLL_DEFAULT;
  } catch {
    return POLL_DEFAULT;
  }
}
export function setPollEvery(n) {
  if (!POLL_EVERY.includes(n)) return;
  ui.pollEvery = n;
  try {
    localStorage.setItem('csm.pollEvery', String(n));
  } catch {
    // 막혀 있으면 이번만
  }
}

/** 세션 화면에서 보던 묶음 (기기마다 · localStorage csm.group · 막혀 있으면 이번만) */
function savedGroup() {
  try {
    return localStorage.getItem('csm.group') || null;
  } catch {
    return null;
  }
}

/** 탭 밑의 화면 → 그 탭: 폴더 화면은 세션 화면의 「추가」로 들어간다 (탭 바에는 없다 · 주소는 #folders 그대로 · SPEC 14.2) */
export const SUB = { folders: 'sessions' };
export const navTab = (t) => SUB[t] || t;
export const isScreen = (t) => TABS.some((x) => x[0] === t) || !!SUB[t];

/** 설정의 항목 (SPEC 14.2 · 첫 화면의 줄 차례 · 주소 #settings/<항목>): 모델 전환 · 이어서 진행 · 알림 · 화면 · 앱 · 시스템 */
export const SET_PAGES = ['model', 'resume', 'push', 'screen', 'app', 'sys'];

/** 주소 → [탭, 설정 항목 | null] (#settings/push → ['settings', 'push'] · 모르는 것은 세션 화면 · 항목 없음) */
export function routeFromHash() {
  const [h, p] = location.hash.replace('#', '').split('/');
  const tab = isScreen(h) ? h : 'sessions';
  return [tab, tab === 'settings' && SET_PAGES.includes(p) ? p : null];
}
const tabFromHash = () => routeFromHash()[0];

// touchAt · scrollAt = 손가락이 닿아 있는 마지막 때 · 무엇이든 구른 마지막 때 (frame.js — 구르는 시트를 갈아 끼우지 않게) · downBg = 누르기 시작한 곳이 창의 바탕인가 (events.js)
// folderDir = 폴더 화면에서 보고 있는 폴더 (워크스페이스 기준 · '' = 워크스페이스)
// push = 이 브라우저의 알림 (SPEC 14.8 · push.js 가 채운다): 되는지 · 권한 · 이 기기 번호 · 바꾸는 중
// ordering = 순서 편집 중 (SPEC 12.6) · dragging = 줄을 끄는 중 · orderIds = 저장이 끝날 때까지 그릴 순서 · orderChanged = 이번 편집에서 바꿈 · focusGrip = 키로 옮기던 손잡이
export const ui = { tab: tabFromHash(), logKind: 'all', logSlot: null, alertsAll: false, layer: null, menu: null, lastFocus: null, folderDir: '', push: { supported: false, permission: 'default', id: null, busy: false, app: false, update: null }, ordering: false, dragging: false, pulling: false, orderIds: null, orderChanged: false, focusGrip: null, group: savedGroup(), sel: null, setPage: routeFromHash()[1], setPushed: false, subPushed: false, resSort: 'mem', resHover: null, resEvery: savedResEvery(), pollEvery: savedPollEvery(), pressAt: 0, picking: false, picks: [], held: false }; // picking = 세션을 여러 개 고르는 중 · picks = 고른 세션 id (SPEC 12.8) · held = 방금 길게 눌러 고르기에 들어갔다 (그 손가락을 뗄 때까지 · hold.js) // group = 세션 화면에서 보는 묶음 (SPEC 12.7 · null = 전체) · sel = PC 세션 화면에서 고른 세션 (상세 칸 · null = 맨 앞 세션 · paneSlot) · logSlot = 로그 화면에서 보는 세션 (null = 모두) · alertsAll = 이상을 다 펼쳤나 · setPage = 설정에서 보고 있는 항목 (null = 폰 첫 화면 · PC 는 첫 항목) · setPushed = 폰에서 눌러 들어왔다 (주소 기록에 첫 화면이 있다 → 나갈 때 뒤로)
export const data = { status: null, events: null, eventsMore: [], eventsEnd: false, recent: null, folders: null, slotLog: null, res: null }; // slotLog = { id, events } 고른 세션의 로그 (PC 상세)
// web = 이 화면이 받은 화면 파일의 버전 (첫 상태의 web) · shownAt = 다시 보인 때 (앱을 다시 열었다 · 뒤에 있던 탭) · again = 진행 중인 읽기가 끝나면 한 번 더
export const net = { ok: 0, fail: 0, inflight: false, pollAt: 0, resBusy: false, resAt: 0, web: null, shownAt: 0, again: false }; // pollAt = 마지막으로 상태 읽기를 시작한 때
/** 화면 파일이 바뀌었나 (서버의 버전 ≠ 이 화면이 받은 버전) — 앱은 다시 열 때 이것을 보고 새로 받는다 (SPEC 14.14) */
export const webStale = () => !!(data.status && data.status.web && net.web && data.status.web !== net.web);

export const isPhone = () => window.matchMedia('(max-width: 700px)').matches;
export const slotOf = (id) => (data.status ? data.status.slots.find((v) => v.id === id) : null);
export const slotTitle = (id) => {
  const s = slotOf(id);
  return s ? s.title : id || '';
};
/** 안드로이드 앱 안인가 (SPEC 14.14): 앱이 window.csmApp 을 준다 */
export const appBridge = () => (window.csmApp && typeof window.csmApp.state === 'function' ? window.csmApp : null);
/** 앱 상태 (앱 안이 아니면 null) → { enabled, notify, battery, id, version, code } (code = 버전 번호 · 번호 없던 옛 빌드는 0) */
export function appState() {
  const a = appBridge();
  if (!a) return null;
  try {
    return { ...JSON.parse(a.state()), id: a.id(), version: a.version(), code: typeof a.code === 'function' ? a.code() : 0, canUpdate: typeof a.update === 'function' };
  } catch {
    return null;
  }
}
/** 받을 앱(s = 상태의 app)이 이 앱(a = appState)보다 새것인가 — 번호로 견준다 (번호 없던 옛 빌드는 번호가 만든 때(분)라 훨씬 크다 → 늘 새 버전) */
export const appNewer = (a, s) => !!(a && s) && (!(a.code >= 1_000_000 && a.code < 20_000_000) || s.code > a.code);
/** 이 기기 알림이 켜져 있나 (이 브라우저의 구독이 데몬의 기기 목록에 있다) */
export const pushOn = () => !!(ui.push.id && data.status && data.status.push && data.status.push.devices.some((d) => d.id === ui.push.id));
/** 묶음 이름들 (슬롯 순서대로 · SPEC 12.7) */
export const groupNames = () => [...new Set((data.status ? data.status.slots : []).map((v) => v.group).filter(Boolean))];
/** 지금 보는 묶음 — 없어진 묶음이면 전체(null) */
export const scopeName = () => (ui.group && groupNames().includes(ui.group) ? ui.group : null);
/** 지금 보는 세션들 (묶음 하나 또는 전체) — 세션 목록이 이것을 그린다 */
export const viewSlots = () => {
  const g = scopeName();
  const all = data.status ? data.status.slots : [];
  return g ? all.filter((v) => v.group === g) : all;
};
/** 로그 화면에서 보는 세션 — 목록에서 빠졌으면 모두(null) */
export const logSlot = () => (ui.logSlot && slotOf(ui.logSlot) ? ui.logSlot : null);
/** PC 상세 칸의 세션 (디자인 v4 「비어 있지 않다」): 고른 것 · 안 골랐으면 보이는 것의 맨 앞 — 상태에 따라 바뀌지 않는다 (누르려는 사이 다른 세션으로 바뀌면 안 된다) */
export const paneSlot = () => slotOf(ui.sel) || viewSlots()[0] || null;
/** 여러 개 고르기 (SPEC 12.8 · 사용자 요청 2026-12-04): 고른 세션들 (보이는 것 가운데 · 슬롯 순서대로) — 고르는 중이 아니면 null */
export const pickedSlots = () => (ui.picking ? viewSlots().filter((v) => ui.picks.includes(v.id)) : null);
/** 지금 다룰 세션들: 고르는 중이면 고른 것 · 아니면 보이는 것 — 「전체」 메뉴 · 그 확인 창 · 전체 설정이 이것을 대상으로 한다 */
export const scopeSlots = () => pickedSlots() || viewSlots();
/** 그 범위의 이름: 선택 n · 묶음 이름 · 전체 (메뉴 단추 · 창 제목 · 토스트) */
export const scopeLabel = () => (ui.picking ? `선택 ${pickedSlots().length}` : scopeName() || '전체');
/** 서버에 보낼 범위: 고른 세션들 { ids } · 묶음 { group } · 전체 {} (서버 server/api.js scopeOf) */
export const scopeBody = () => (ui.picking ? { ids: pickedSlots().map((v) => v.id) } : scopeName() ? { group: scopeName() } : {});
/** 지금 보는 범위가 모든 세션인가 (전체 · 또는 세션을 다 품은 묶음) — 이때 전체 설정의 모델은 계기판의 모델 고르기와 같은 것이다 (SPEC 7.2 · 서버 slot-actions.js updateAllSettings) */
export const scopeWhole = () => !!data.status && scopeSlots().length === data.status.slots.length;
/** 「열기」가 가는 곳 (SPEC 14.7): 이 PC 의 브라우저면 그 세션의 터미널 탭 · 아니면(폰 · 다른 PC · 탭이 없는 세션) Remote Control */
export const opensTab = (v) => !!(data.status && data.status.here && v.running && v.tab);
export const canOpen = (v) => opensTab(v) || !!v.rc;
/** 동작 단추를 보일지 (서버가 정한다 · SPEC 14 · DESIGN 2.1) */
export const can = () => !!(data.status && data.status.caps && data.status.caps.actions);
