'use strict';
/* 터미널 탭 (도우미 안에서): 탭으로 가기 (SPEC 14.7) · 탭을 슬롯 순서대로 옮기기 (SPEC 14.16)
 * - 입력(키 · 마우스)은 보내지 않는다: 탭 고르기 · 창 되살리기 · 앞으로 · 탭 메뉴의 정해진 두 항목 누르기뿐
 * - 탭 찾기 (앞의 것이 이긴다 · 창마다): ① 제목이 슬롯 이름과 같거나 「상태 표시 + 빈칸 + 슬롯 이름」 ② 제목이 세션 이름과 같거나 「상태 표시 + 빈칸 + 세션 이름」 (표시 = 빈칸 없는 글자 셋까지)
 * - 옮기기: 탭 메뉴 「탭 이동 › 왼쪽으로 이동」 — 이름이 꼭 같은 것만 누른다 (같은 메뉴에 「탭 닫기」가 있다 · 자리로 짐작하지 않는다)
 *     메뉴가 열리면 터미널이 앞으로 나온다 → 손이 멎었을 때만 · 전체 화면 · 잠금 중에는 안 한다 · 끝나면 고른 탭과 앞 창을 되돌린다 · 하다가 입력이 들어오면 그 칸까지만 */
const { dll, mem, ptr, wide } = require('./ffi.js');
const U = require('./uia.js');

const user = dll('user32.dll', {
  FindWindowExW: ['pointer', 'pointer', 'pointer', 'pointer', 'pointer'],
  GetForegroundWindow: ['pointer'],
  SetForegroundWindow: ['i32', 'pointer'],
  BringWindowToTop: ['i32', 'pointer'],
  ShowWindow: ['i32', 'pointer', 'i32'],
  IsIconic: ['i32', 'pointer'],
  IsHungAppWindow: ['i32', 'pointer'],
  IsGUIThread: ['i32', 'i32'],
  GetWindowThreadProcessId: ['u32', 'pointer', 'pointer'],
  AttachThreadInput: ['i32', 'u32', 'u32', 'i32'],
  GetLastInputInfo: ['i32', 'pointer'],
});
const k32 = dll('kernel32.dll', { GetCurrentThreadId: ['u32'], GetTickCount: ['u32'] });
const shell = dll('shell32.dll', { SHQueryUserNotificationState: ['i32', 'pointer'] });

const CLASS = wide('CASCADIA_HOSTING_WINDOW_CLASS');
const MOVE = ['탭 이동', 'Move tab'];
const LEFT = ['왼쪽으로 이동', 'Move left'];
const WAIT_MS = 800; // 메뉴가 뜨고 · 닫히기를 기다리는 시간
const BUDGET_MS = 1500; // 한 번에 이만큼만 (그동안 다른 물음이 기다린다)
const SW_RESTORE = 9;

const cell = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms) => Atomics.wait(cell, 0, 0, ms);
const bare = (name) => name.replace(/^\S{1,3}\s+/, ''); // 상태 표시를 뗀 제목
const same = (name, want) => !!want && (name === want || bare(name) === want);

/** 터미널 창마다 { hwnd, el, tabs: [{ el, id, name }] } */
function windows(scope) {
  const out = [];
  for (let h = 0n; (h = user.FindWindowExW(null, h || null, ptr(CLASS), null)); ) {
    try {
      const el = scope.window(h);
      out.push({ hwnd: h, el, tabs: tabsOf(scope, el) });
    } catch {
      // 그새 닫힌 창 · 멎은 창
    }
  }
  return out;
}
const tabsOf = (scope, win) => scope.tabs(win).map((el) => ({ el, id: U.idOf(el), name: U.nameOf(el) }));

const withScope = (fn) => {
  const s = new U.Scope();
  try {
    return fn(s);
  } finally {
    s.close();
  }
};

/** 그 슬롯의 탭을 골라 그 창을 앞으로 → ok · notfound */
const focus = ({ title, name }) =>
  withScope((s) => {
    const all = windows(s).flatMap((w) => w.tabs.map((t) => ({ w, t })));
    const hit = all.find((x) => same(x.t.name, title)) || all.find((x) => same(x.t.name, name));
    if (!hit) return 'notfound';
    U.select(s, hit.t.el);
    if (user.IsIconic(hit.w.hwnd)) user.ShowWindow(hit.w.hwnd, SW_RESTORE);
    user.SetForegroundWindow(hit.w.hwnd);
    return 'ok';
  });

/* ── 옮기기 ── */

const info = mem(8);
function lastInput() {
  info.writeUInt32LE(8, 0);
  user.GetLastInputInfo(ptr(info));
  return info.readUInt32LE(4);
}
const pid4 = mem(4);
const pidOf = (h) => (h && user.GetWindowThreadProcessId(h, ptr(pid4)) ? pid4.readUInt32LE(0) : 0);

/** 지금 해도 되나: 입력이 멎은 지 idleMs · 전체 화면 · 발표 · 게임(2 ~ 4)이나 잠금(1)이 아님 */
function quiet(idleMs) {
  if ((k32.GetTickCount() - lastInput()) >>> 0 < idleMs) return false;
  const st = mem(4);
  return shell.SHQueryUserNotificationState(ptr(st)) !== 0 || st.readInt32LE(0) < 1 || st.readInt32LE(0) > 4;
}

class NoMenu extends Error {}

const item = (s, win, names) => names.reduce((hit, n) => hit || s.menuItem(win, n), null);
function waitItem(s, win, names) {
  for (const end = Date.now() + WAIT_MS; Date.now() < end; sleep(8)) {
    const e = item(s, win, names);
    if (e) return e;
  }
  throw new NoMenu();
}

function moveLeft(win, at, id) {
  withScope((s) => {
    const tab = tabsOf(s, win)[at];
    if (!tab || tab.id !== id) throw new Error('탭이 그새 바뀜');
    U.showMenu(s, tab.el);
    U.expand(s, waitItem(s, win, MOVE));
    U.invoke(s, waitItem(s, win, LEFT));
    const end = Date.now() + WAIT_MS;
    while (item(s, win, MOVE) && Date.now() < end) sleep(8); // 메뉴가 닫힌 뒤에 다음 것을
    for (; Date.now() < end; sleep(8)) if (tabsOf(s, win).findIndex((t) => t.id === id) === at - 1) return;
    throw new Error('탭이 안 옮겨짐');
  });
}

/** 보던 탭을 다시 고른다 — 이미 골라져 있으면 옆 탭을 거쳐서: 메뉴가 닫히며 키보드가 탭 머리에 남는데, 고른 탭이 바뀔 때만 WT 가 키보드를 본문으로 옮긴다
 *  (보던 탭이 옮겨진 뒤 친 글자가 아무 데도 안 들어갔다 · 2026-12-30 · FINDINGS 10.83) */
function repick(s, win, picked) {
  try {
    const other = U.isSelected(s, picked.el) && tabsOf(s, win).find((t) => t.id !== picked.id);
    if (other) U.select(s, other.el);
    U.select(s, picked.el);
  } catch {
    // 그새 닫힌 탭
  }
}

/** 앞 창 되돌리기: 그새 사용자가 다른 창으로 갔으면 두고, 터미널(pid)이 앞에 남았을 때만
 *  Windows 가 드물게 막는다 (스무 번쯤에 한 번 · FINDINGS 10.82) → 세 번 해도 안 되면 앞 창의 입력 줄에 잠깐 붙어서 (보내는 것은 없다 · 멎은 창에는 붙지 않는다) */
function restore(front, pid) {
  for (let n = 0; n < 6 && front; n++) {
    const h = user.GetForegroundWindow();
    if (h === front || pidOf(h) !== pid) return;
    const me = k32.GetCurrentThreadId();
    const to = user.GetWindowThreadProcessId(h, null);
    user.IsGUIThread(1);
    const on = n >= 3 && to && to !== me && !user.IsHungAppWindow(h) && user.AttachThreadInput(me, to, 1);
    if (on) user.BringWindowToTop(front);
    user.SetForegroundWindow(front);
    if (on) user.AttachThreadInput(me, to, 0);
    sleep(20);
  }
}

/** 창마다 갈 차례: 관리 탭이 차지한 자리들 안에서만 슬롯 순서로 (관리하지 않는 탭은 그 자리) — now = 지금 번호들 · want = 슬롯 순서의 번호들 */
function goalOf(now, want) {
  const mine = want.filter((id) => now.includes(id));
  let k = 0;
  return now.map((id) => (mine.includes(id) ? mine[k++] : id));
}

/** 탭을 이 순서로: items = [{ title, name }] (슬롯 순서대로) → { result: ok · more(하다 멈춤) · busy · nomenu, moves, missing } */
const arrange = ({ items, idleMs }) =>
  withScope((s) => {
    if (!quiet(idleMs)) return { result: 'busy', moves: 0, missing: 0 };
    const wins = windows(s);
    const all = wins.flatMap((w) => w.tabs);
    const found = items.map(() => null);
    for (const by of ['title', 'name'])
      items.forEach((x, i) => {
        const hit = !found[i] && all.find((t) => !found.includes(t.id) && same(t.name, x[by]));
        if (hit) found[i] = hit.id;
      });
    const missing = found.filter((id) => !id).length;
    const want = found.filter(Boolean);
    const front = user.GetForegroundWindow();
    const input = lastInput();
    const t0 = Date.now();
    let moves = 0;
    let more = false;
    for (const w of wins) {
      const now = w.tabs.map((t) => t.id);
      const goal = goalOf(now, want);
      if (more || goal.join() === now.join()) continue;
      const picked = w.tabs.find((t) => U.isSelected(s, t.el));
      try {
        for (let i = 0; i < goal.length && !more; i++)
          for (let at = now.indexOf(goal[i]); at > i; at--) {
            if (moves && (lastInput() !== input || Date.now() - t0 > BUDGET_MS)) {
              more = true;
              break;
            }
            moveLeft(w.el, at, goal[i]);
            moves++;
            now.splice(at - 1, 0, ...now.splice(at, 1));
          }
      } catch (e) {
        if (e instanceof NoMenu) return { result: 'nomenu', moves, missing };
        throw e;
      } finally {
        if (picked) repick(s, w.el, picked);
        restore(front, pidOf(w.hwnd));
      }
    }
    return { result: more ? 'more' : 'ok', moves, missing };
  });

module.exports = { focus, arrange, goalOf };
