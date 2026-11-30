/* 서버와 주고받기 (SPEC 14.5 · 14.6 · 15): GET · POST (X-CSM-Request 머리) · 5초마다 새로 읽기 · 자원 화면은 고른 주기로 (기본 1초) · 로그 더 보기 */
import { ui, data, net, isPhone, webStale, appBridge } from './state.js';
import { render } from './frame.js';

/** 읽기는 10초까지만 기다린다 — 멎은 연결에 걸린 요청이 다음 읽기를 막지 않게 (전에는 끝없이 기다렸다 · FINDINGS 10.61) */
export const GET_TIMEOUT_MS = 10_000;
const timeLimit = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(GET_TIMEOUT_MS) } : {});
/** 앱 안에서 다시 보인 뒤 이 시간 안에 화면 파일이 바뀐 것을 알면 스스로 새로 받는다 (그 뒤에는 다음에 열 때) */
const RESUME_RELOAD_MS = 5000;

export async function getJson(url) {
  const r = await fetch(url, { headers: { 'X-CSM-Request': '1' }, cache: 'no-store', credentials: 'same-origin', ...timeLimit() });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

export async function postJson(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSM-Request': '1' }, body: JSON.stringify(body || {}), cache: 'no-store', credentials: 'same-origin' });
  let j = null;
  try {
    j = await r.json();
  } catch {
    // 본문 없음
  }
  return { ok: r.ok, status: r.status, body: j || {} };
}

/** 폴더 화면: 보고 있는 폴더의 하위 폴더 — 그 폴더가 없어졌으면 워크스페이스로 돌아간다 */
export async function loadFolders() {
  try {
    data.folders = await getJson(`api/folders${ui.folderDir ? `?parent=${encodeURIComponent(ui.folderDir)}` : ''}`);
  } catch (e) {
    if (!ui.folderDir) throw e;
    ui.folderDir = '';
    data.folders = await getJson('api/folders');
  }
}

/** 상태(와 지금 화면에 필요한 것)를 다시 읽고 그린다 — 겹쳐 부르면 진행 중인 것만 */
export async function poll() {
  if (net.inflight) return;
  net.inflight = true;
  const t0 = Date.now();
  try {
    data.status = await getJson('api/status');
    if (net.web === null) net.web = data.status.web || '';
    if (ui.tab === 'log') await loadEvents(false);
    if (ui.tab === 'folders') await loadFolders();
    if (ui.tab === 'sessions' && !isPhone()) {
      // PC 오른쪽 열: 고른 세션이 있으면 그 세션의 로그 · 없으면 최근 로그
      const sel = ui.sel;
      if (sel) data.slotLog = { id: sel, events: (await getJson(`api/events?limit=4&slot=${encodeURIComponent(sel)}`)).events };
      else data.recent = (await getJson('api/events?limit=8')).events;
    }
    net.ok = Date.now();
  } catch {
    if (t0 >= net.shownAt) net.fail = Date.now(); // 뒤에 가 있던 사이 멎은 옛 요청의 실패는 끊김으로 세지 않는다
  } finally {
    net.inflight = false;
  }
  // 앱 안: 다시 보인 직후에 화면 파일이 바뀐 것을 알았으면 새로 받는다 (열린 창이 없을 때만 · 그 밖에는 다음에 열 때 · SPEC 14.14)
  if (webStale() && appBridge() && Date.now() - net.shownAt < RESUME_RELOAD_MS && !ui.layer && !ui.menu) {
    location.reload();
    return;
  }
  render();
  if (net.again) {
    net.again = false;
    poll();
  }
}

/** 다시 보였을 때 (앱을 다시 열었다 · 뒤에 있던 탭): 지금 읽는다 — 진행 중인 읽기(뒤에 가 있던 사이 멎었을 수 있다)가 있으면 그것이 끝나는 대로 한 번 더
 *  첫 답이 오기 전에는 종합 등이 「끊김」이 아니라 「연결 중」이다 (frame.js syncText) */
export function pollFresh() {
  net.shownAt = Date.now();
  if (net.inflight) net.again = true;
  else poll();
}

/** 동작을 보낸 뒤: 바로 한 번 · 1초 · 3초 뒤에 한 번씩 더 읽는다 — 그 결과(다시 뜨는 중 · 떴음)가 다음 5초 읽기를 기다리지 않게 */
export function pollSoon() {
  poll();
  for (const ms of [1000, 3000]) setTimeout(poll, ms);
}

/** 자원 화면 (SPEC 14.15): 그 화면을 보는 동안만 · 고른 주기로 (ui.resEvery 초 · 기본 1초) — 서버도 누가 읽는 동안만 · 그 주기로 잰다
 *  자주 불려도 때가 됐을 때만 읽는다 (now = 기다리지 않고 지금) · 지난 1시간은 칸이 바뀔 때만 다시 받는다 */
export async function pollRes(now = false) {
  if (ui.tab !== 'res' || document.hidden || net.resBusy) return;
  const t = Date.now();
  if (!now && t - net.resAt < ui.resEvery * 1000 - 80) return;
  net.resAt = t;
  net.resBusy = true;
  try {
    const have = data.res && data.res.hist;
    const r = await getJson(`api/pc?every=${ui.resEvery}${have ? `&h=${have.end}` : ''}`);
    if (r.hist === undefined && have) r.hist = have;
    data.res = r;
  } catch {
    // 끊김은 상태 읽기(poll)가 알린다
  } finally {
    net.resBusy = false;
  }
  if (ui.tab === 'res') render();
}

/** 로그: 처음 30개 · 더 보기 = 마지막으로 본 것(시각 + 번호) 다음부터 */
export async function loadEvents(more) {
  const k = ui.logKind;
  const q = k === 'all' ? '' : `&kind=${encodeURIComponent(k)}`;
  if (!more) {
    const r = await getJson(`api/events?limit=30${q}`);
    data.events = r.events;
    if (!data.eventsMore.length) data.eventsEnd = r.events.length < 30;
    return;
  }
  const all = (data.events || []).concat(data.eventsMore);
  const last = all[all.length - 1];
  if (!last) return;
  const r = await getJson(`api/events?limit=30${q}&before=${last.t}${last.id ? `&beforeId=${encodeURIComponent(last.id)}` : ''}`);
  data.eventsMore = data.eventsMore.concat(r.events);
  data.eventsEnd = r.events.length < 30;
}
