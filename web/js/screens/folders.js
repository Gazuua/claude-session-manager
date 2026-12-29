/* 폴더 화면 (SPEC 12 · 14.2 · 세션 화면의 「추가」로 들어온다 — 탭 바에는 없다 · 머리의 「‹」로 나간다): 추가할 폴더 고르기 (워크스페이스부터 눌러 들어간다 · 여러 단계 · 2026-11-26) · 새 폴더 (지금 보는 폴더 안에) · 관리 중인 폴더(순서 · 12.6)
 * 추가하러 들어온 화면이라 추가 카드가 먼저 · 관리 중은 아래 (2026-12-02 리뷰 — 전에는 관리 중이 먼저라 폰에서 추가할 폴더가 화면 밖이었다)
 * 빼기는 세션의 ⋯ 한 곳 (같은 일을 하는 단추를 두 곳에 두지 않는다 — 전에는 관리 중 줄 끝에도 있었다 · 2026-12-02 리뷰)
 * 경로는 직접 받지 않는다 — 서버가 준 목록에서만 고르고, 서버가 진짜 폴더인지 다시 본다 (SPEC 12.1 · 15) */
import { ui, data, can } from '../state.js';
import { I, esc, pageHead, cardHead } from '../fmt.js';

/** 화면에 보이는 경로 (.workspace\a\b) */
const shownDir = (dir) => `.workspace${dir ? `\\${dir.replace(/\//g, '\\')}` : ''}`;

/** 지금 보는 폴더까지의 경로 — 마디를 누르면 그 폴더로 */
function crumbs(parent) {
  const parts = parent ? parent.split('/') : [];
  const go = (dir, name, cur) => (cur ? `<span class="cur">${esc(name)}</span>` : `<button type="button" data-act="folder-go" data-dir="${esc(dir)}">${esc(name)}</button>`);
  const items = [go('', '.workspace', !parts.length), ...parts.map((p, i) => go(parts.slice(0, i + 1).join('/'), p, i === parts.length - 1))];
  return `<div class="crumbs">${items.join('<span class="sep">›</span>')}</div>`;
}

export function foldersScreen(phone) {
  const f = data.folders;
  if (!f) return phone ? '' : `${pageHead('folder', '폴더')}<div class="pn-one"></div>`;
  const full = f.managed.length >= f.max;
  // 순서 편집 (SPEC 12.6 · hyper_hq 편집 모드): 줄 끝에 손잡이 ⠿ · 저장이 끝날 때까지는 그린 순서(ui.orderIds)
  const ordering = ui.ordering && can() && f.managed.length > 1;
  let list = f.managed;
  if (ui.orderIds) {
    const byId = new Map(list.map((s) => [s.id, s]));
    const mine = ui.orderIds.map((id) => byId.get(id)).filter(Boolean);
    if (mine.length === list.length) list = mine;
  }
  const managed = list
    .map((s, i) => {
      const op = ordering ? `<button type="button" class="nv-hd" data-grip="${esc(s.id)}" aria-label="${esc(s.title)} 옮기기">${I('grip')}</button>` : '';
      return `<div class="row2${ordering ? ' nv-row' : ''}"><div class="row2-a"><div class="row2-t"><span class="ord num">${i + 1}</span><span class="nm">${esc(s.title)}</span>${s.protected ? '<span class="tag">보호</span>' : ''}</div><div class="row2-s">${esc(shownDir(s.dir))}</div></div><div></div><div class="row2-ops">${op}</div></div>`;
    })
    .join('');
  const kids = f.children || f.candidates || [];
  // 들어가는 › 가 없는 줄도 그 자리를 비워 둔다 — 「추가」 단추가 한 줄로 서게 (폰 점검 2026-12-07 · 전엔 › 없는 줄만 단추가 오른쪽 끝으로 밀렸다)
  const anySub = kids.some((c) => c.sub);
  const rows = kids.length
    ? kids
        .map((c) => {
          const add = can() && !full && !c.managed ? `<button type="button" class="btn ghost sm" data-act="add" data-dir="${esc(c.dir)}"${c.conversation ? ' data-conv="1"' : ''}>${I('plus')}추가</button>` : '';
          // 하위 폴더가 있는 줄은 누르면 들어간다 — 줄 끝 › 는 단추 (키보드로도 들어간다 · 2026-12-02 리뷰 · 전에는 줄만 눌렸다)
          const into = c.sub ? `<button type="button" class="ic go" data-act="folder-go" data-dir="${esc(c.dir)}" aria-label="${esc(c.name)} 열기">${I('right')}</button>` : anySub ? '<span class="ic go-gap" aria-hidden="true"></span>' : '';
          const go = c.sub ? ` row2-go" data-act="folder-go" data-dir="${esc(c.dir)}` : '';
          return `<div class="row2${go}"><div class="row2-a"><div class="row2-t"><span class="nm">${esc(c.name)}</span>${c.managed ? '<span class="tag">관리 중</span>' : ''}</div></div><div></div><div class="row2-ops">${add}${into}</div></div>`;
        })
        .join('')
    : '<div class="empty">없음</div>';
  const newBtn = can() && !full && !(data.status && data.status.daemon.dryRun) ? `<button type="button" class="btn sm ghost" data-act="new-folder">${I('folder')}새 폴더</button>` : '';
  // 순서 (SPEC 12.6): 둘 이상일 때 · 목록 번호 = 탭 순서 (떠 있는 탭도 따라 옮긴다 · SPEC 14.16) · 편집 중이면 ✓ 완료
  const orderBtn = !can() || f.managed.length < 2 ? '' : ordering ? `<button type="button" class="btn sm" data-act="order-done">${I('check')}완료</button>` : `<button type="button" class="btn sm ghost" data-act="order">${I('grip')}순서</button>`;
  const addCard = `<section class="card">${cardHead('plus', '추가', '', newBtn)}${crumbs(f.parent || ui.folderDir || '')}${rows}</section>`;
  const managedCard = `<section class="card">${cardHead('folder', '관리 중', `<span class="num">${f.managed.length}</span>`, orderBtn)}<div${ordering ? ' class="nv-list"' : ''}>${managed}</div></section>`;
  // 폰: 「‹ 폴더」는 위 띠에 (frame.js) · PC: 추가할 폴더 | 관리 중 두 칸 (좁은 창은 위아래)
  if (phone) return `${addCard}${managedCard}`;
  const back = `<button type="button" class="btn ghost sm" data-tab="sessions">${I('right', 'flip')}세션</button>`;
  return `${pageHead('folder', '폴더', { before: back })}<div class="pn-wrap"><div class="panes pn-h"><div class="pn-list">${addCard}</div><div class="pn-list pn-b">${managedCard}</div></div></div>`;
}
