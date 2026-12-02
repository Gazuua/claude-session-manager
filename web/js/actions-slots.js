/* 슬롯을 넣고 · 빼고 · 켜고 · 끄는 동작 (SPEC 12 · 14.4) — actions.js 에서 나눴다 (파일 하나 500줄까지)
 * 켜기 · 끄기 · 전체 켜기 · 끄기 (12.4) · 빼기 (12.3) · 순서 (12.6) · 묶음 (12.7) · 폴더 추가 (12.2) · 새 폴더 (12.5)
 * 보내고 알리는 일(act)은 actions.js 것을 쓴다 */
import { ui, data, slotOf, scopeName } from './state.js';
import { esc } from './fmt.js';
import { postJson, loadFolders, poll } from './api.js';
import { moveAt } from './reorder.js';
import { render, openLayer, toast } from './frame.js';
import { powerTargets } from './screens/menus.js';
import { act, acOf } from './actions.js';

/* ───── 켜기 · 끄기 (SPEC 12.4) — 켜기는 바로 · 새 대화로 켜기와 끄기는 확인 창 ───── */

const ON_FAIL = { running: '이미 떠 있음', closing: '탭 닫는 중', starting: '켜는 중' };
const onFail = (r) => `켜기 안 함 · ${ON_FAIL[r.body && r.body.error] || (r.body && r.body.error) || '실패'}`;

/** 켜기: 누르는 즉시 「켜는 중」으로 그리고 보낸다 (실패하면 다음 새로 읽기가 되돌린다) */
export function slotOn(id) {
  const v = slotOf(id);
  if (!v || v.running || v.starting) return;
  v.starting = true;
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

/** 끄기: 세션을 끄고 탭을 닫는다 · 목록에는 남는다 (켜기 전까지 재부팅 · 배치로도 뜨지 않는다) */
export function confirmOff(id) {
  const v = slotOf(id);
  if (!v) return;
  const detail = `${v.running ? '띄운 프로그램도 종료' : '재부팅해도 안 켜짐'}${v.busy ? '<br><span class="st-bad">작업 중 · 지금 끊김</span>' : ''}`;
  openLayer({
    kind: 'confirm',
    title: `${v.title} ${v.running ? '세션 끄기' : '꺼 두기'}`, // 이미 꺼진 세션은 꺼 두기 (재부팅 · 배치로도 안 뜨게)
    detail,
    ok: v.running ? '끄기' : '꺼 두기',
    danger: !!v.busy,
    run: () => act(postJson(`api/slots/${encodeURIComponent(id)}/off`, { confirm: true }), `끄기 · ${v.title}`, (r) => `끄기 안 함 · ${(r.body && r.body.error) || '실패'}`),
  });
}

/** 전원 스위치 (세션 줄 · SPEC 12.4): 켜져 있으면 끄기(확인 창) · 꺼져 있으면 바로 켜기 */
export function togglePower(id) {
  const v = slotOf(id);
  if (!v || v.starting) return;
  if (v.running) confirmOff(id);
  else slotOn(id);
}

/** 전체 켜기 · 끄기 (SPEC 12.4 · 14.4): 「전체」 메뉴의 줄마다 — 대상 세션 이름 · 끄기는 탭을 닫고 꺼 둔다 (작업 중인 것이 있으면 경고 · 빨강) */
export function confirmPowerAll(k) {
  const list = powerTargets()[k];
  if (!list.length) {
    toast('대상 없음');
    return;
  }
  const name = k === 'on' ? '켜기' : '끄기';
  const g = scopeName(); // 묶음을 보고 있으면 그 묶음만 (SPEC 12.7)
  const head = g || '전체';
  const names = list.map((v) => esc(v.title)).join(' · ');
  const busy = k === 'off' ? list.filter((v) => v.busy).length : 0;
  openLayer({
    kind: 'confirm',
    title: `${head} ${name}`,
    detail: k === 'on' ? names : `${names}<br>띄운 프로그램도 종료${busy ? `<br><span class="st-bad">작업 중 <span class="num">${busy}</span>개 · 지금 끊김</span>` : ''}`,
    ok: name,
    danger: !!busy,
    run: () =>
      act(postJson(`api/slots/${k}`, { ...(k === 'off' ? { confirm: true } : {}), ...(g ? { group: g } : {}) }), null, `${head} ${name} 실패`).then((r) => {
        if (!r.ok) return;
        const b = r.body || {};
        const bad = (b.failed || []).length;
        toast(`${head} ${name} · ${(b.done || []).length}${bad ? ` · 안 됨 ${bad}` : ''}`);
      }),
  });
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
    run: () => act(postJson(`api/slots/${encodeURIComponent(id)}/remove`, { confirm: true, stopSession: !!(L.seg && L.seg.value === 'stop') }), `빼기 · ${v.title}`, `빼기 실패 · ${v.title}`),
  };
  openLayer(L);
}

/* ───── 순서 (SPEC 12.6 · hyper_hq 편집 모드) — 관리 중 카드에서 끌어 옮김 · 놓을 때마다 바로 저장 · 떠 있는 탭은 다음 탭 다시 만들기 때 ───── */

export function startOrdering() {
  ui.ordering = true;
  ui.orderChanged = false;
  render(true);
}

/** ✓ 완료 — 바꾼 것이 있었으면 탭은 다시 만들 때 옮겨진다고 한 번 알린다 */
export function finishOrdering() {
  ui.ordering = false;
  ui.focusGrip = null;
  render(true);
  if (ui.orderChanged) toast('순서 · 탭은 다시 만들 때');
  ui.orderChanged = false;
}

const ORDER_FAIL = { order: '목록이 바뀜' };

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
      if (!r.ok) toast(`순서 안 바꿈 · ${ORDER_FAIL[r.body && r.body.error] || (r.body && r.body.error) || '실패'}`);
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
  const members = old ? data.status.slots.filter((v) => v.group === old).map((v) => v.id) : [];
  openLayer({ kind: 'group', old, form: { name: old || '', members } });
}

/** 스위치: 묶음에 넣고 빼기 */
export function toggleMember(L, id) {
  const m = L.form.members;
  L.form.members = m.includes(id) ? m.filter((x) => x !== id) : [...m, id];
}

const GROUP_RE = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,19}$/u; // 서버 slots.js validGroupName 과 같다
const GROUP_FAIL = { name: '이름 · 20자까지', exists: '이미 있는 이름', slots: '세션 없음', group: '묶음 없음' };
const groupFail = (head) => (r) => `${head} · ${GROUP_FAIL[r.body && r.body.error] || (r.body && r.body.error) || '실패'}`;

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
    if (r.ok) setGroupFilter(name);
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

const NEW_FOLDER_FAIL = { name: '이름 · 영문 숫자 _ -', exists: '이미 있는 이름', parent: '상위 폴더 없음', 'title-taken': '탭 이름 겹침', max: '가득 참', mkdir: '만들기 실패', 'dry-run': 'dry-run' };

function saveNewFolder(L) {
  const f = L.form;
  const name = (f.dir || '').trim();
  const ac = acOf(f.ac, f.ac === 'off' ? undefined : f.idle);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(name)) {
    toast('폴더 이름 · 영문 숫자 _ -');
    return;
  }
  const dir = L.parent ? `${L.parent}/${name}` : name;
  act(postJson('api/slots', { create: true, dir, title: titleFor(dir), position: Number(f.position), model: f.model, effort: f.effort, autocompact: ac, ultracode: f.uc === 'on', launchNow: !!f.launchNow }), `새 폴더 · ${name}`, (r) => `새 폴더 안 함 · ${NEW_FOLDER_FAIL[r.body && r.body.error] || (r.body && r.body.error) || '실패'}`).then((r) => {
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
  act(postJson('api/slots', { dir: L.dir, title: f.title, position: Number(f.position), model: f.model, effort: f.effort, autocompact: ac, ultracode: f.uc === 'on', launchNow: !!f.launchNow, newConversation: !!(L.conv && f.newConv) }), `추가 · ${f.title}`, `추가 실패 · ${f.title}`).then((r) => {
    if (r.ok) data.folders = null;
  });
}
