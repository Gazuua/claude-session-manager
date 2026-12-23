/* 서버와 주고받기 (SPEC 14.5 · 14.6 · 15): GET · POST (X-CSM-Request 머리) · 고른 주기로 새로 읽기 (기본 2초 · 설정 › 화면) · 자원 화면은 그 주기로 (기본 1초) · 로그 더 보기 */
import { ui, data, net, isPhone, webStale, paneSlot, logSlot, POLL_MS } from './state.js';
import { render } from './frame.js';

/** 읽기는 10초까지만 기다린다 — 멎은 연결에 걸린 요청이 다음 읽기를 막지 않게 (전에는 끝없이 기다렸다 · FINDINGS 10.61) */
export const GET_TIMEOUT_MS = 10_000;
const timeLimit = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(GET_TIMEOUT_MS) } : {});
/** 다시 보인 뒤 첫 읽기에서 화면 파일이 바뀐 것을 알면 스스로 새로 받는다 (앱 · 브라우저 탭) — 그 읽기가 이 시간 안에 왔을 때만 (그 뒤에는 다음에 열 때)
 *  읽기 제한 시간보다 길다: 뒤에 가 있던 사이 멎은 읽기가 끝나기를 기다린 다음 읽기도 들어온다 (리뷰 2026-12-02) */
const RESUME_RELOAD_MS = GET_TIMEOUT_MS + POLL_MS;

/** 보내는 중인 것 → 보내기 시작한 때 (그 뒤에 출발한 읽기까지 끊기면 그만 기다린다) · 마지막으로 보내기 시작하거나 끝난 때 (그 앞에 출발한 상태 읽기는 버린다) */
const posts = new Map();
let postAt = 0;
/** 다시 보인 뒤 아직 화면 파일 버전을 안 봤다 */
let resumeCheck = false;
let moreBusy = false;

export async function getJson(url) {
  const r = await fetch(url, { headers: { 'X-CSM-Request': '1' }, cache: 'no-store', credentials: 'same-origin', ...timeLimit() });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

/** 보내기는 끝까지 기다린다 (Fable 복귀는 확인 질의를 기다린다 · 1분 넘게) — 다만 보낸 뒤에 출발한 상태 읽기가 끊기면 그만 기다리고 「응답 없음」
 *  (창이 「보내는 중」으로 굳어 닫히지 않던 것 · 리뷰 2026-12-02) — 서버는 했을 수 있어 보낸 쪽이 바로 다시 읽는다 (pollSoon)
 *  보내기 전에 출발해 멎어 있던 읽기의 실패로는 끊지 않는다 (그 뒤의 연결은 모른다 · 2차 리뷰 — 재시작이 「실패」로 보이고 다시 누르면 두 번 돌았다)
 *  연결이 끊겨 바로 실패한 것(fetch 의 TypeError)도 같다 — 보낸 것이 서버에 닿았을 수 있다 (2026-12-02 · 전에는 「… 안 함」)
 *  → 답이 없으면 늘 { ok: false, status: 0, body: { error: '응답 없음' } } (act 가 「… · 응답 없음」으로 알린다) */
export async function postJson(url, body) {
  const payload = JSON.stringify(body || {});
  const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
  postAt = Date.now();
  if (ac) posts.set(ac, postAt);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSM-Request': '1' }, body: payload, cache: 'no-store', credentials: 'same-origin', ...(ac ? { signal: ac.signal } : {}) });
    let j = null;
    try {
      j = await r.json();
    } catch {
      // 본문 없음
    }
    return { ok: r.ok, status: r.status, body: j || {} };
  } catch (e) {
    if ((ac && ac.signal.aborted) || e instanceof TypeError) return { ok: false, status: 0, body: { error: '응답 없음' } };
    throw e;
  } finally {
    if (ac) posts.delete(ac);
    postAt = Date.now();
  }
}

/** 연결이 끊긴 실패인가 (응답 코드가 온 실패는 아니다 — getJson 은 코드를 글자로 던진다) */
const netError = (e) => !/^\d+$/.test(String(e && e.message));

/** 폴더 화면: 보고 있는 폴더의 하위 폴더 — 그 폴더가 없어졌으면 워크스페이스로 돌아가 그 목록을 넣는다
 *  읽는 사이 다른 폴더로 옮겼으면 버린다 (늦게 온 옛 폴더가 새 폴더를 덮지 않게) */
export async function loadFolders() {
  let dir = ui.folderDir;
  let r;
  try {
    r = await getJson(`api/folders${dir ? `?parent=${encodeURIComponent(dir)}` : ''}`);
  } catch (e) {
    if (!dir || netError(e)) throw e;
    if (ui.folderDir !== dir) return;
    ui.folderDir = dir = '';
    r = await getJson('api/folders');
  }
  if (ui.folderDir === dir) data.folders = r;
}

/** 상태와 함께 읽는 것 (지금 화면에 필요한 것) — 실패해도 끊김이 아니다 (상태는 읽혔다 · 다음 읽기에 다시) */
async function loadSide() {
  try {
    if (ui.tab === 'log') await loadEvents(false);
    if (ui.tab === 'folders') await loadFolders();
    if (ui.tab === 'sessions' && !isPhone()) {
      // PC: 목록 아래의 최근 로그 · 상세 칸에 보이는 세션의 로그 (고른 것 · 안 골랐으면 맨 앞 — state.js paneSlot)
      const v = paneSlot();
      const [recent, own] = await Promise.all([getJson('api/events?limit=8'), v ? getJson(`api/events?limit=5&slot=${encodeURIComponent(v.id)}`) : null]);
      data.recent = recent.events;
      const now = paneSlot();
      if (own && now && now.id === v.id) data.slotLog = { id: v.id, events: own.events }; // 읽는 사이 다른 세션을 골랐으면 버린다
    }
  } catch {
    // 다음 읽기에
  }
}

/** 상태(와 지금 화면에 필요한 것)를 다시 읽고 그린다
 *  - 숨은 화면은 읽지 않는다 (다시 보이면 pollFresh 가 바로 읽는다 · 첫 읽기만은 한다)
 *  - 읽는 중에 또 부르면 끝나는 대로 한 번 더 (탭 · 세션 · 로그 종류를 바꾼 뒤의 읽기 · 보낸 뒤의 읽기가 묻히지 않게)
 *  - 보내기 전에 출발한 읽기는 버리고 다시 읽는다 (누르는 즉시 그린 모양을 옛 값이 덮지 않게) */
export async function poll() {
  if (document.hidden && data.status) return;
  if (net.inflight) {
    net.again = true;
    return;
  }
  net.inflight = true;
  const t0 = Date.now();
  net.pollAt = t0;
  let fresh = false;
  try {
    const st = await getJson('api/status');
    net.ok = Date.now();
    if (t0 < postAt) net.again = true;
    else {
      data.status = st;
      if (ui.sel && !st.slots.some((v) => v.id === ui.sel)) {
        ui.sel = null; // 고른 세션이 목록에서 빠졌다 — 오른쪽 로그가 옛것에 머물지 않게
        data.slotLog = null;
      }
      fresh = true;
      if (net.web === null) net.web = data.status.web || '';
      await loadSide();
    }
  } catch (e) {
    if (t0 >= net.shownAt) {
      net.fail = Date.now(); // 뒤에 가 있던 사이 멎은 옛 요청의 실패는 끊김으로 세지 않는다
      if (netError(e)) for (const [ac, at] of posts) if (at <= t0) ac.abort(); // 끊겼다 — 이 읽기보다 먼저 보낸 것도 그만 기다린다
    }
  } finally {
    net.inflight = false;
  }
  // 다시 보인 뒤 첫 읽기: 화면 파일이 바뀌었으면 새로 받는다 (열린 창 · 메뉴 · 순서 편집이 없을 때만 · 그 밖에는 다음에 열 때 · SPEC 14.14)
  if (fresh && resumeCheck && t0 >= net.shownAt) {
    resumeCheck = false;
    if (webStale() && Date.now() - net.shownAt < RESUME_RELOAD_MS && !ui.layer && !ui.menu && !ui.ordering) {
      location.reload();
      return;
    }
  }
  render();
  if (net.again) {
    net.again = false;
    poll();
  }
}

/** 주기마다 (main.js 가 0.25초마다 부른다): 때가 됐을 때만 읽는다 (ui.pollEvery 초 · 설정 › 화면 › 화면 갱신 · 기본 2초) · 읽는 중이면 그것으로 · 숨은 화면은 건너뛴다
 *  서버는 읽을 때마다 새 값을 준다 (마지막 점검이 1초쯤 넘었으면 점검하고 답한다 · 서버 monitor.freshen) */
export function pollTick() {
  if (net.inflight || Date.now() - net.pollAt < ui.pollEvery * 1000 - 80) return;
  poll();
}

/** 다시 보였을 때 (앱을 다시 열었다 · 뒤에 있던 탭): 지금 읽는다 — 진행 중인 읽기(뒤에 가 있던 사이 멎었을 수 있다)가 있으면 그것이 끝나는 대로 한 번 더
 *  첫 답이 오기 전에는 종합 등이 「끊김」이 아니라 「연결 중」이다 (frame.js syncText) */
export function pollFresh() {
  net.shownAt = Date.now();
  resumeCheck = true;
  if (net.inflight) net.again = true;
  else poll();
}

/** 동작을 보낸 뒤: 바로 한 번 · 1초 · 3초 뒤에 한 번씩 더 읽는다 — 그 결과(다시 뜨는 중 · 떴음)가 다음 읽기를 기다리지 않게 */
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

/** 로그 줄의 열쇠 (번호 · 번호 없던 옛 줄은 시각과 글) */
const evKey = (e) => (e.id ? e.id : `${e.t}|${e.action || ''}|${e.text || ''}`);

/** 로그: 처음 30개 · 더 보기 = 마지막으로 본 것(시각 + 번호) 다음부터
 *  더 본 뒤에는 첫 쪽을 갈아 끼우지 않고 새 것만 앞에 붙인다 (갈아 끼우면 경계의 줄이 빠졌다) · 더 보기는 한 번에 하나 · 겹친 줄은 거른다
 *  읽는 사이 로그 종류 · 세션을 바꿨으면 버린다 */
export async function loadEvents(more) {
  const k = ui.logKind;
  const slot = logSlot(); // 한 세션의 로그만 (디자인 v4 · 옆 칸 · 폰의 고르기 칸)
  const q = `${k === 'all' ? '' : `&kind=${encodeURIComponent(k)}`}${slot ? `&slot=${encodeURIComponent(slot)}` : ''}`;
  const moved = () => ui.logKind !== k || logSlot() !== slot;
  if (!more) {
    const r = await getJson(`api/events?limit=30${q}`);
    if (moved()) return;
    // 첫 더 보기가 오는 중이면 갈아 끼우지 않고 합친다 (그 결과는 지금 첫 쪽의 끝 다음부터다 · 2차 리뷰)
    if ((!data.eventsMore.length && !moreBusy) || !data.events) {
      data.events = r.events;
      if (!data.eventsMore.length) data.eventsEnd = r.events.length < 30;
      return;
    }
    const seen = new Set(data.events.concat(data.eventsMore).map(evKey));
    const add = r.events.filter((e) => !seen.has(evKey(e)));
    if (add.length && add.length === r.events.length) {
      // 30개가 모두 새것 — 그 사이가 비었을 수 있다 → 처음 쪽부터 다시
      data.events = r.events;
      data.eventsMore = [];
      data.eventsEnd = r.events.length < 30;
      return;
    }
    data.events = add.concat(data.events);
    return;
  }
  if (moreBusy) return;
  const base = data.eventsMore;
  const all = (data.events || []).concat(base);
  const last = all[all.length - 1];
  if (!last) return;
  moreBusy = true;
  try {
    const r = await getJson(`api/events?limit=30${q}&before=${last.t}${last.id ? `&beforeId=${encodeURIComponent(last.id)}` : ''}`);
    if (moved() || data.eventsMore !== base) return;
    const seen = new Set(all.map(evKey));
    data.eventsMore = base.concat(r.events.filter((e) => !seen.has(evKey(e))));
    data.eventsEnd = r.events.length < 30;
  } finally {
    moreBusy = false;
  }
}
