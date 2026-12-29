/* 슬롯을 넣고 · 빼고 · 켜고 · 끄는 동작 (SPEC 12 · 14.4) — actions.js 에서 나눴다 (파일 하나 500줄까지)
 * 켜기 · 끄기 · 전체 켜기 · 끄기 (12.4) · 빼기 (12.3) · 순서 (12.6) · 묶음 (12.7) · 폴더 추가 (12.2) · 새 폴더 (12.5) · 탭 (기존 탭 교체 · 다시 만들기 · 11)
 * 보내고 알리는 일(act)은 actions.js 것을 쓴다 */
import { ui, data, slotOf, viewSlots, scopeName, scopeLabel, scopeBody, pickedSlots, isPhone } from './state.js';
import { esc } from './fmt.js';
import { postJson, loadFolders, poll } from './api.js';
import { moveAt } from './reorder.js';
import { render, openLayer, renderLayer, toast } from './frame.js';
import { powerTargets } from './screens/menus.js';
import { act, failText, idleRun, CUT } from './actions.js';
import { acOf, firstCompactText } from './plan.js';

/* ───── 켜기 · 끄기 (SPEC 12.4) — 켜기는 바로 · 새 대화로 켜기와 끄기는 확인 창 ───── */

const onFail = failText('켜기 안 함');

/** 켜기: 누르는 즉시 「켜는 중」으로 그리고 보낸다 (실패하면 다음 새로 읽기가 되돌린다) */
export function slotOn(id) {
  const v = slotOf(id);
  if (!v || (v.running && !v.offing) || v.starting) return;
  if (v.running) v.offing = false; // 끄는 중(먼저 압축)에 다시 켬 → 끄기를 거둔다 (서버 slot-power.js on)
  else v.starting = true;
  render(true);
  act(postJson(`api/slots/${encodeURIComponent(id)}/on`, {}), `켜기 · ${v.title}`, onFail);
}

/** 새 대화로 켜기: 지난 대화를 잇지 않는다 (기록은 남는다) */
export function confirmOnNew(id) {
  const v = slotOf(id);
  if (!v) return;
  openLayer({
    kind: 'confirm',
    title: `${v.title} 새 대화로 켜기`,
    detail: '기록은 남음',
    ok: '켜기',
    run: () => act(postJson(`api/slots/${encodeURIComponent(id)}/on`, { newConversation: true, confirm: true }), `켜기 · ${v.title} · 새 대화`, onFail),
  });
}

/** 끄기: 세션을 끄고 탭을 닫는다 · 목록에는 남는다 (켜기 전까지 재부팅 · 배치로도 뜨지 않는다)
 *  쉬는 줄 알고 열었는데 그새 일을 시작했으면 경고를 붙여 한 번 더 묻는다 (idleRun · webcode#0) */
export function confirmOff(id) {
  const v = slotOf(id);
  if (!v) return;
  const L = {
    kind: 'confirm',
    title: `${v.title} ${v.running ? '세션 끄기' : '꺼 두기'}`, // 이미 꺼진 세션은 꺼 두기 (재부팅 · 배치로도 안 뜨게)
    detail: (x) => `${v.running ? (v.bg ? '백그라운드 세션 멈춤' : '띄운 프로그램도 종료') : '재부팅해도 안 켜짐'}${v.busy || x.warned ? `<br>${CUT}` : v.running ? firstCompactText(v) : ''}`,
    ok: v.running ? '끄기' : '꺼 두기',
    danger: !!v.busy,
    run: () => (v.running ? idleRun(L, v, (x) => (x.danger = true), send) : send({})),
  };
  const send = (seen) => act(postJson(`api/slots/${encodeURIComponent(id)}/off`, { confirm: true, ...seen }), `끄기 · ${v.title}`, failText('끄기 안 함'));
  openLayer(L);
}

/** 전원 스위치 (세션 줄 · SPEC 12.4): 켜져 있으면 끄기(확인 창) · 꺼져 있으면 바로 켜기 */
export function togglePower(id) {
  const v = slotOf(id);
  if (!v || v.starting) return;
  if (v.running && !v.offing) confirmOff(id);
  else slotOn(id);
}

/** 전체 켜기 · 끄기 (SPEC 12.4 · 14.4): 「전체」 메뉴의 줄마다 — 대상 세션 이름 · 끄기는 탭을 닫고 꺼 둔다 (작업 중인 것이 있으면 경고 · 빨강)
 *  끄기: 누를 때 마지막 읽기로 작업 중을 다시 센다 — 연 뒤에 늘었으면 보내지 않고 경고를 붙여 한 번 더 묻는다 (idleRun 과 같은 모양 · webcode#0 · 2차 리뷰)
 *  켜기 · 끄기 모두 confirm 을 보낸다 (서버가 둘 다 요구 · SPEC 14.4 · 2026-12-02 — 켜기에 빠져 「전체 켜기 안 함」이던 것) · 쉬는 줄 알고 연 창이면 idleSeen 을 보내 서버가 그사이 바뀐 것을 409 busy 로 알려 주면 그때도 다시 묻는다 */
export function confirmPowerAll(k) {
  const list = powerTargets()[k];
  if (!list.length) {
    toast('대상 없음');
    return;
  }
  const name = k === 'on' ? '켜기' : '끄기';
  const head = scopeLabel(); // 묶음을 보고 있으면 그 묶음만 (SPEC 12.7) · 여러 개 골랐으면 그 세션들만 (12.8)
  const scope = scopeBody();
  const names = list.map((v) => esc(v.title)).join(' · ');
  const working = () => (k === 'off' ? powerTargets().off.filter((v) => v.busy).length : 0);
  const warn = (x) => (x.working ? `<br><span class="st-bad">작업 중 <span class="num">${x.working}</span>개 · 지금 끊김</span>` : x.warned ? `<br>${CUT}` : '');
  const ask = () => {
    L.warned = true;
    L.danger = true;
    renderLayer();
  };
  const L = {
    kind: 'confirm',
    title: `${head} ${name}`,
    working: working(), // 창에 보인 작업 중 수 (L.busy 는 보내는 중이라는 뜻 — act)
    detail: (x) => (k === 'on' ? names : `${names}<br>띄운 프로그램도 종료${warn(x)}`),
    ok: name,
    run: () => {
      const n = working();
      if (n > L.working) {
        L.working = n;
        return ask();
      }
      const seen = k === 'off' && !L.working && !L.warned ? { idleSeen: true } : {};
      return act(postJson(`api/slots/${k}`, { confirm: true, ...seen, ...scope }), `${head} ${name}`, failText(`${head} ${name} 안 함`)).then((r) => {
        if (!r.ok) return seen.idleSeen && r.body && r.body.error === 'busy' && ui.layer === L && ask();
        const b = r.body || {};
        const bad = (b.failed || []).length;
        toast(`${head} ${name} · ${(b.done || []).length}${bad ? ` · 안 됨 ${bad}` : ''}`);
      });
    },
  };
  L.danger = !!L.working;
  openLayer(L);
}

/** 빼기 — 폴더와 대화 기록은 남는다 · 세션도 종료는 쉬는 래퍼 탭일 때만 고를 수 있다 (SPEC 12.3) */
export function confirmRemove(id) {
  const v = slotOf(id) || (data.folders && data.folders.managed.find((s) => s.id === id));
  if (!v) return;
  const sv = slotOf(id);
  const canStop = !!(sv && sv.tab && !sv.busy && !(sv.running && !sv.wrapper));
  const L = {
    kind: 'confirm',
    title: `${v.title} 빼기`,
    seg: canStop
      ? {
          options: [
            ['list', '목록에서만'],
            ['stop', '세션도 종료'],
          ],
          value: 'list',
        }
      : null,
    detail: '폴더 · 대화 기록은 남음',
    ok: '빼기',
    danger: true,
    run: () => act(postJson(`api/slots/${encodeURIComponent(id)}/remove`, { confirm: true, stopSession: !!(L.seg && L.seg.value === 'stop') }), `빼기 · ${v.title}`, failText('빼기 안 함')),
  };
  openLayer(L);
}

/* ───── 여러 개 고르기 (SPEC 12.8 · 사용자 요청 2026-12-04 「선택 세션들만 조작」) — PC 는 머리의 「선택」 · 폰은 줄을 길게 누른다 · 줄을 눌러 고른다 · 「전체」 메뉴가 고른 세션만 다룬다 ───── */

/** 고르기 시작 · 끝 (고른 것은 비운다 · 열린 메뉴는 닫는다) */
export function setPicking(on) {
  ui.picking = !!on;
  ui.picks = [];
  ui.menu = null;
  render(true);
}
/** 폰: 줄을 길게 눌러 고르기로 들어간다 (고르는 중이면 그 줄을 더 고른다) — 그 줄을 고른 채 (사용자 요청 2026-12-05 「폰은 선택 버튼 대신 길게 누르고 있으면 선택으로」 · 누름은 hold.js) → 들어갔나 */
export function holdPick(id) {
  if (!slotOf(id)) return false;
  if (!ui.picking) {
    ui.picking = true;
    ui.picks = [];
    ui.menu = null;
  }
  if (!ui.picks.includes(id)) ui.picks = [...ui.picks, id]; // 고르는 중에 다시 길게 누르면 그 줄을 더 고른다 (풀지 않는다)
  render(true);
  return true;
}
/** 폰: 길게 누른 손가락으로 끌어 더 고른다 (사용자 요청 2026-12-05 「폰은 드래그로 다중선택」) — 처음 누른 줄(anchor)부터 손가락 밑의 줄(to)까지 · 보이는 순서대로
 *  끌기 전에 골라 둔 것(base)은 그대로 · 되돌아오면 지나쳤던 줄은 도로 풀린다 (그 사이만 고른다) */
export function dragPick(anchor, to, base) {
  const ids = viewSlots().map((v) => v.id);
  const a = ids.indexOf(anchor);
  const b = ids.indexOf(to);
  if (!ui.picking || a < 0 || b < 0) return;
  const range = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
  const next = [...base.filter((id) => !range.includes(id)), ...range];
  if (next.length === ui.picks.length && next.every((id) => ui.picks.includes(id))) return;
  ui.picks = next;
  render(true);
}
/** 줄을 눌러 고르고 푼다 — 폰에서는 마지막 하나를 풀면 고르기가 끝난다 (하나를 고르며 들어왔다) */
export function togglePick(id) {
  if (!ui.picking || !slotOf(id)) return;
  ui.picks = ui.picks.includes(id) ? ui.picks.filter((x) => x !== id) : [...ui.picks, id];
  if (!ui.picks.length && isPhone()) ui.picking = false;
  render(true);
}

/* ───── 순서 (SPEC 12.6 · hyper_hq 편집 모드) — 관리 중 카드에서 끌어 옮김 · 놓을 때마다 바로 저장 · 떠 있는 탭도 따라 옮긴다 (서버 · SPEC 14.16) ───── */

export function startOrdering() {
  ui.ordering = true;
  ui.orderChanged = false;
  render(true);
}

/** ✓ 완료 — 바꾼 것이 있었으면 탭이 어떻게 되는지 한 번 알린다 */
export function finishOrdering() {
  ui.ordering = false;
  ui.focusGrip = null;
  render(true);
  if (ui.orderChanged) toast(data.status && data.status.caps.arrange ? '순서 · 탭도 옮김' : '순서 · 탭은 다시 만들 때');
  ui.orderChanged = false;
}

/** 「탭 정렬」 (전체 메뉴 · SPEC 14.16): 떠 있는 터미널 탭을 이 순서대로 — 터미널에서 끌어 옮긴 뒤 되맞출 때 */
export const arrangeTabs = () => act(postJson('api/tabs/arrange', {}), '탭 정렬', failText('탭 정렬 안 함'));

/** 놓음 (끌기 · ↑ ↓ 키): 보이는 순서를 바로 바꿔 그리고 저장한다 — 저장이 끝날 때까지는 그린 순서(ui.orderIds)를 쓴다 */
export function dropOrder(from, to) {
  const f = data.folders;
  if (!f || from === to) return;
  const next = moveAt(ui.orderIds || f.managed.map((s) => s.id), from, to);
  ui.orderIds = next;
  ui.orderChanged = true;
  render(true);
  postJson('api/slots/order', { order: next })
    .then((r) => {
      if (!r.ok) toast(r.status === 0 ? '순서 · 응답 없음' : failText('순서 안 바꿈')(r)); // 답이 없으면 바뀌었는지 모른다 (다시 읽은 목록이 맞춘다)
      return loadFolders();
    })
    .catch(() => {})
    .finally(() => {
      if (ui.orderIds === next) ui.orderIds = null;
      render(true);
      poll();
    });
}

/** 손잡이에서 ↑ · ↓ — 한 칸 옮기고 그 손잡이에 머문다 */
export function keyMoveOrder(id, d) {
  const ids = ui.orderIds || (data.folders ? data.folders.managed.map((s) => s.id) : []);
  const i = ids.indexOf(id);
  if (i < 0 || i + d < 0 || i + d >= ids.length) return;
  ui.focusGrip = id; // 다시 그릴 때 이 손잡이로 (frame.js)
  dropOrder(i, i + d);
}

/* ───── 묶음 (SPEC 12.7) — 걸러 보기는 기기마다 · 묶기 · 고치기 · 풀기는 바로 (목록 값만) ───── */

/** 걸러 보기: 전체('') · 묶음 이름 — 그 기기에 기억 */
export function setGroupFilter(name) {
  ui.group = name || null;
  try {
    if (ui.group) localStorage.setItem('csm.group', ui.group);
    else localStorage.removeItem('csm.group');
  } catch {
    // 기억이 막혀도 이번에는 바뀜
  }
  render(true);
}

/** 새 묶음 (전체를 볼 때) · 고치기 (그 묶음을 볼 때) */
export function openGroupDialog(edit) {
  const old = edit ? scopeName() : null;
  // 고르는 중에 연 새 묶음은 고른 세션들로 (SPEC 12.8)
  const members = old ? data.status.slots.filter((v) => v.group === old).map((v) => v.id) : (pickedSlots() || []).map((v) => v.id);
  openLayer({ kind: 'group', old, form: { name: old || '', members } });
}

/** 스위치: 묶음에 넣고 빼기 */
export function toggleMember(L, id) {
  const m = L.form.members;
  L.form.members = m.includes(id) ? m.filter((x) => x !== id) : [...m, id];
}

const GROUP_RE = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,19}$/u; // 서버 slots.js validGroupName 과 같다
const groupFail = (head) => failText(head, { name: '이름 · 20자까지' });

export function saveGroup(L) {
  const name = (L.form.name || '').trim();
  if (!GROUP_RE.test(name) || name === '전체') {
    toast('묶음 이름 · 20자까지');
    return;
  }
  if (!L.form.members.length) {
    toast('세션 없음');
    return;
  }
  act(postJson('api/groups', { name, slots: L.form.members, ...(L.old ? { old: L.old } : {}) }), `묶음 · ${name}`, groupFail('묶음 안 함')).then((r) => {
    if (r.ok) {
      ui.picking = false; // 고른 세션들로 묶었으면 고르기는 끝 (그 묶음을 본다)
      ui.picks = [];
      setGroupFilter(name);
    }
  });
}

/** 묶음 풀기 — 세션은 그대로 (묶음 이름만 지운다) */
export function ungroup() {
  const g = scopeName();
  if (!g) return;
  act(postJson('api/groups', { name: null, slots: [], old: g }), `묶음 풀기 · ${g}`, groupFail('묶음 풀기 안 함')).then((r) => {
    if (r.ok) setGroupFilter(null);
  });
}

/* ───── 폴더 추가 (SPEC 12.2) ───── */

/** 탭 이름 기본값 (서버 slot-actions.js defaultTitle 과 같다): 폴더의 마지막 마디 · 이미 있으면 「위 마디-마지막 마디」 · 탭 이름에 못 쓰는 글자는 _ */
function titleFor(dir) {
  const parts = dir.split('/');
  const slots = data.status ? data.status.slots : [];
  const taken = (t) => slots.some((s) => s.title.toLowerCase() === t.toLowerCase());
  let t = parts[parts.length - 1];
  if (taken(t) && parts.length > 1) t = `${parts[parts.length - 2]}-${t}`;
  return t.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40);
}

/** 폴더 추가 · 새 폴더 창의 처음 값 (두 창이 같은 칸 · 맨 끝 · 자동 · 바로 켜기 — webcode#10 새 폴더에 쉴 때 압축 · Ultracode 가 빠졌었다)
 *  ac = 한 줄 고르기 값 (acOf) · idle = 쉴 때 압축 · uc = Ultracode */
const addForm = (more) => ({ position: (data.status ? data.status.slots.length : 0) + 1, model: 'auto', effort: 'auto', ac: 'auto', idle: 'on', uc: 'off', launchNow: true, newConv: false, ...more });

/** conv: 그 폴더에 지난 대화가 있음 → 「새 대화」 줄 (꺼 두면 지난 대화를 잇는다 · SPEC 6.4) */
export function openAddDialog(dir, conv = false) {
  openLayer({ kind: 'add', dir, conv, form: addForm({ title: titleFor(dir) }) });
}

/** 새 폴더 (SPEC 12.5): 이름만 받아 폴더 화면에서 보고 있는 폴더 안에 만들고 세션으로 넣는다 — 언제나 새 대화 */
export function openNewFolderDialog() {
  openLayer({ kind: 'add', create: true, parent: ui.folderDir || '', dir: '', conv: false, form: addForm({ dir: '' }) });
}

function saveNewFolder(L) {
  const f = L.form;
  const name = (f.dir || '').trim();
  const ac = acOf(f.ac, f.ac === 'off' ? undefined : f.idle);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(name)) {
    toast('폴더 이름 · 영문 숫자 _ -');
    return;
  }
  const dir = L.parent ? `${L.parent}/${name}` : name;
  act(postJson('api/slots', { create: true, dir, title: titleFor(dir), position: Number(f.position), model: f.model, effort: f.effort, autocompact: ac, ultracode: f.uc === 'on', launchNow: !!f.launchNow }), `새 폴더 · ${name}`, failText('새 폴더 안 함', { name: '이름 · 영문 숫자 _ -' })).then((r) => {
    if (r.ok) data.folders = null;
  });
}

export function saveAdd(L) {
  if (L.create) return saveNewFolder(L);
  const f = L.form;
  const ac = acOf(f.ac, f.ac === 'off' ? undefined : f.idle);
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(f.title)) {
    toast('탭 이름 · 영문 숫자 _ -');
    return;
  }
  act(postJson('api/slots', { dir: L.dir, title: f.title, position: Number(f.position), model: f.model, effort: f.effort, autocompact: ac, ultracode: f.uc === 'on', launchNow: !!f.launchNow, newConversation: !!(L.conv && f.newConv) }), `추가 · ${f.title}`, failText('추가 안 함')).then((r) => {
    if (r.ok) data.folders = null;
  });
}

/* ───── 탭 (SPEC 11 · 11.1 · 14.3) — 전체 메뉴의 「탭」: 기존 탭 교체 · 탭 다시 만들기 (예약 · 취소) ───── */

export function confirmCutover() {
  const s = data.status;
  const n = s.slots.filter((v) => v.legacy || (!v.tab && !v.parked)).length; // 꺼 둔 세션은 띄우지 않는다 (cutover.js toLaunch)
  openLayer({ kind: 'confirm', title: `기존 탭 ${s.legacy}개 교체`, detail: `모두 쉬면 시작 · 세션 ${n}개 다시 띄움`, ok: '교체', run: () => act(postJson('api/cutover', { confirm: true }), `교체 예약 · 기존 탭 ${s.legacy}개`, failText('교체 예약 안 함')) });
}

export function cancelCutover() {
  act(postJson('api/cutover', { cancel: true }), '교체 취소', '실패');
}

/** 탭 다시 만들기 (SPEC 11.1): 모두 쉴 때 탭을 닫고 같은 대화로 다시 띄운다 — 새 환경(PATH) · 고친 래퍼가 쓰이게 */
export function confirmRecreate() {
  const n = data.status.slots.filter((v) => v.tab && !v.parked).length; // 꺼 둔 세션은 닫고 다시 띄우지 않는다 (recreate.js toLaunch)
  openLayer({
    kind: 'confirm',
    title: `탭 ${n}개 다시 만들기`,
    detail: '모두 쉬면 시작 · 띄운 프로그램도 종료',
    ok: '다시 만들기',
    run: () => act(postJson('api/recreate', { confirm: true }), `다시 만들기 예약 · 탭 ${n}개`, failText('다시 만들기 안 함')),
  });
}

export function cancelRecreate() {
  act(postJson('api/recreate', { cancel: true }), '다시 만들기 취소', '실패');
}

