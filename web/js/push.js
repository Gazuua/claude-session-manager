/* 폰 알림 (SPEC 14.8 · 사용자 승인 2026-11-28): 서비스 워커 등록 · 이 기기 구독 · 서버에 알리기 · 시험 · 묶음 켜고 끄기
 * 이 기기 = 이 브라우저의 구독 — 기기 번호는 서버와 같은 식 (구독 주소 해시 앞 12자) · 화면 상태는 ui.push (state.js)
 * 알림은 https(tailnet 주소)나 127.0.0.1 에서만 된다 · 아이폰은 홈 화면에 추가한 앱에서만
 * 안드로이드 앱 안 (SPEC 14.14): 이 기기 = 앱의 상시 연결 (브라우저 구독이 아니다) — 앱이 window.csmApp 을 준다
 *   id() · version() · state() = JSON { enabled, notify, battery } · enable() · disable() · permit() · battery() · 바뀌면 앱이 window.csmAppChanged() 를 부른다
 *   update() = 새 버전을 앱이 직접 받아 설치 (v1.2.0 부터) · 진행은 앱이 window.csmAppUpdate({ state: down | install | fail, pct, why }) 로 */
import { ui, data, PUSH_GROUP, pushOn, appBridge as bridge, appState, appNewer } from './state.js';
import { postJson, poll } from './api.js';
import { render, toast } from './frame.js';
import { act, failText } from './actions.js';

/** 알림에서만 다른 뜻의 서버 오류 코드 (engine/notify.js) — 실패 글자는 actions.js failText 한 길 (2차 리뷰) */
const FAIL = { endpoint: '지원 안 하는 푸시 서버', keys: '구독 열쇠', max: '기기 가득 참', push: '꺼져 있음', gone: '구독 없어짐', device: '기기 없음', offline: '앱 끊김', id: '기기 번호', file: '알림 파일 못 읽음' };
const pushFail = (head) => failText(head, FAIL);

let reg = null;

/** 앱 상태 → 화면 상태 (이 기기 번호 = 앱이 켜져 있을 때만) */
function syncApp() {
  const a = appState();
  if (!a) return false;
  ui.push.app = true;
  ui.push.supported = true;
  ui.push.permission = 'granted'; // 알림 권한은 따로 줄로 (settings.js) — 스위치는 늘 보인다
  ui.push.id = a.enabled ? a.id : null;
  return true;
}

async function enableApp() {
  const a = bridge();
  ui.push.busy = true;
  render(true);
  try {
    const r = await postJson('api/push', { action: 'app', id: a.id(), name: 'Android · 앱' });
    if (!r.ok) {
      toast(pushFail('알림 안 켬')(r));
      return;
    }
    a.enable(); // 앱이: 알림 권한을 묻고 · 연결을 걸고 · 배터리 제한을 풀지 묻는다
    syncApp();
    toast('알림 · 켬');
  } catch {
    toast('알림 안 켬 · 앱');
  } finally {
    ui.push.busy = false;
    poll();
  }
}

/** 끄기 전에 서버의 기기 목록에서 이 기기를 뺀다 — 답이 없으면(status 0 · 서버에 닿았는지 모른다) 이 기기는 그대로 두고 false (다음 읽기가 스위치를 맞춘다) */
async function leave() {
  if (!ui.push.id) return true;
  const r = await postJson('api/push', { action: 'unsubscribe', id: ui.push.id });
  if (r.status !== 0) return true;
  toast('알림 끄기 · 응답 없음');
  return false;
}

async function disableApp() {
  const a = bridge();
  ui.push.busy = true;
  render(true);
  try {
    if (!(await leave())) return;
    a.disable();
    syncApp();
    toast('알림 · 끔');
  } catch {
    toast('알림 끄기 실패');
  } finally {
    ui.push.busy = false;
    poll();
  }
}

/** 앱 안 업데이트: 받기를 누르면 앱이 직접 받아 설치한다 (설정 → 앱) */
export function appUpdate() {
  const a = bridge();
  if (!a || typeof a.update !== 'function' || ui.push.update) return;
  ui.push.update = { state: 'down', pct: 0 };
  render(true);
  a.update();
}

/** 앱이 알려 오는 진행 — 실패하면 단추로 돌아간다 */
function onAppUpdate(j) {
  if (!j || j.state === 'fail') {
    ui.push.update = null;
    toast(j && j.why === '취소' ? '설치 취소' : `설치 안 됨 · ${(j && j.why) || '실패'}`);
  } else {
    ui.push.update = { state: j.state === 'install' ? 'install' : 'down', pct: Math.max(0, Math.min(100, Number(j.pct) || 0)) };
  }
  render(true);
}

let noted = false;
/** 앱 안: 받을 새 버전이 있으면 켤 때 한 번 알린다 (받기는 설정 → 앱) */
export function noteAppVersion() {
  if (noted || !data.status) return;
  noted = true;
  const a = appState();
  const s = data.status.app;
  if (appNewer(a, s)) toast(`앱 새 버전 v${s.version}`);
}

/** 앱의 권한 줄 (알림 권한 · 배터리 제한) — 앱이 시스템 창을 띄운다 */
export function appAsk(what) {
  const a = bridge();
  if (!a) return;
  if (what === 'permit') a.permit();
  else if (what === 'battery') a.battery();
}

const supported = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** 기기 번호 (서버 engine/notify.js deviceId 와 같다) */
async function idOf(endpoint) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 12);
}

const b64uBytes = (s) => {
  const t = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(t, (c) => c.charCodeAt(0));
};

/** 이 구독이 지금 데몬의 열쇠로 만든 것인가 (데몬 열쇠가 바뀌었으면 다시 구독해야 받는다) */
function sameKey(sub, key) {
  const k = sub.options && sub.options.applicationServerKey;
  if (!k) return false;
  const a = new Uint8Array(k);
  const b = b64uBytes(key);
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** 화면에 보일 기기 이름 (운영체제 · 브라우저) */
function deviceName() {
  const u = navigator.userAgent;
  const os = /Android/.test(u) ? 'Android' : /iPhone|iPad/.test(u) ? 'iOS' : /Windows/.test(u) ? 'Windows' : /Mac OS X/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : '기기';
  const br = /SamsungBrowser/.test(u) ? '삼성 인터넷' : /Edg\//.test(u) ? 'Edge' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
}

/** 시작할 때: 서비스 워커 등록 (홈 화면에 추가할 수 있게 · 알림을 받게) · 이 기기가 구독 중인지 */
export async function initPush() {
  if (syncApp()) {
    window.csmAppChanged = () => {
      syncApp();
      render();
    };
    window.csmAppUpdate = onAppUpdate;
    render();
    return; // 앱 안: 브라우저 구독 · 서비스 워커를 쓰지 않는다
  }
  ui.push.supported = supported();
  if (!window.isSecureContext || !('serviceWorker' in navigator)) return;
  try {
    reg = await navigator.serviceWorker.register('sw.js');
    if (ui.push.supported) {
      ui.push.permission = Notification.permission;
      const sub = await reg.pushManager.getSubscription();
      ui.push.id = sub ? await idOf(sub.endpoint) : null;
    }
  } catch {
    ui.push.supported = false;
  }
  render();
}

async function enablePush() {
  const p = data.status && data.status.push;
  if (!p || !ui.push.supported) return;
  ui.push.busy = true;
  render(true);
  try {
    const perm = await Notification.requestPermission(); // 누른 그 순간에 물어야 한다 (첫 await)
    ui.push.permission = perm;
    if (perm !== 'granted') {
      toast('알림 · 차단됨');
      return;
    }
    const r0 = reg || (await navigator.serviceWorker.ready);
    let sub = await r0.pushManager.getSubscription();
    if (sub && !sameKey(sub, p.publicKey)) {
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) sub = await r0.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(p.publicKey) });
    const j = sub.toJSON();
    const r = await postJson('api/push', { action: 'subscribe', subscription: { endpoint: j.endpoint, keys: j.keys }, name: deviceName() });
    if (!r.ok) {
      toast(pushFail('알림 안 켬')(r));
      return;
    }
    ui.push.id = r.body.id;
    toast('알림 · 켬');
  } catch {
    toast('알림 안 켬 · 브라우저');
  } finally {
    ui.push.busy = false;
    poll();
  }
}

async function disablePush() {
  ui.push.busy = true;
  render(true);
  try {
    if (!(await leave())) return;
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) await sub.unsubscribe();
    ui.push.id = null;
    toast('알림 · 끔');
  } catch {
    toast('알림 끄기 실패');
  } finally {
    ui.push.busy = false;
    poll();
  }
}

/** 이 기기 스위치 */
export function togglePush() {
  if (ui.push.busy) return;
  if (ui.push.app) return void (pushOn() ? disableApp() : enableApp());
  if (pushOn()) disablePush();
  else enablePush();
}

/** 묶음 (답 대기 · 모델 전환 · 사용량 · 경고): 누르는 즉시 그 모양으로 그리고 보낸다 */
export function setPushGroup(g) {
  const p = data.status && data.status.push;
  if (!p || !Object.hasOwn(PUSH_GROUP, g)) return;
  const on = !p.groups[g];
  p.groups[g] = on;
  render(true);
  act(postJson('api/push', { action: 'group', group: g, enabled: on }), `알림 · ${PUSH_GROUP[g]} ${on ? '켬' : '끔'}`, pushFail('알림'));
}

/** 조용한 시간: 스위치 · 시각 · 그동안 보낼 것 — 누르는 즉시 그 모양으로 그리고 보낸다 */
export function setPushQuiet(change) {
  const p = data.status && data.status.push;
  if (!p || !p.quiet) return;
  Object.assign(p.quiet, change);
  render(true);
  const q = p.quiet;
  act(postJson('api/push', { action: 'quiet', ...change }), q.enabled ? `조용한 시간 · ${q.from}시 ~ ${q.to}시 · ${q.keep === 'ask' ? '답 대기만' : '모두 끔'}` : '조용한 시간 · 끔', pushFail('조용한 시간'));
}

export function testPush() {
  const p = data.status && data.status.push;
  if (p && p.channel === 'tray') return act(postJson('api/push', { action: 'test' }), '시험 알림 · PC 트레이', pushFail('시험 알림 안 감')); // 로컬 모드 (SPEC 15.1)
  if (!ui.push.id) return undefined;
  return act(postJson('api/push', { action: 'test', id: ui.push.id }), '시험 알림 · 보냄', pushFail('시험 알림 안 감'));
}

/** 기기 빼기 (다른 기기 · 잃어버린 폰) — 이 기기면 끄기와 같다 */
export function removePushDevice(id) {
  if (id === ui.push.id) return togglePush();
  act(postJson('api/push', { action: 'unsubscribe', id }), '알림 기기 뺌', pushFail('빼기 실패'));
  return undefined;
}
