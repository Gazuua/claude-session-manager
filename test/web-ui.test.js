'use strict';
/* 화면 규칙 (2026-11-26 사용성 정리 · DESIGN 6.4.1): 코드를 읽거나 · 그리는 모듈을 Node 에서 불러 HTML 을 본다 (브라우저 없음)
 * - 켜고 끄는 것은 스위치(.tgl · role="switch") — 체크 칸(.cb)은 쓰지 않는다 (hyper_hq switch.test.ts 와 같은 생각 · 이 화면에는 「끝냄」 · 「고름」이 없다)
 * - 화면에 놓인 동작(data-act)마다 누름 처리(events.js)가 있다 — 단추를 옮기거나 합치다 이름이 어긋나지 않게
 * - 세션 하나 · 전체 메뉴는 같은 이름을 쓴다 (전체는 all- 를 붙인 이름) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fx = require('../tools/ui-compare/fixture.js');

const WEB = path.join(__dirname, '..', 'web', 'js');
const read = (p) => fs.readFileSync(path.join(WEB, p), 'utf8');
const files = (dir = WEB) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith('.js') ? [path.join(dir, d.name)] : []));
const css = (f) => fs.readFileSync(path.join(WEB, '..', f), 'utf8');

/** 그리는 모듈(screens · dialogs · fmt · state — 서버 · 이벤트를 모른다)을 Node 에서 불러온다: 임시 폴더에 복사(type: module) · 브라우저 것은 쓰는 만큼만 흉내
 *  상태는 꾸민 데이터(tools/ui-compare/fixture.js · shot.js 가 찍는 것과 같은 것) */
let webDir = null;
async function web(rel) {
  if (!webDir) {
    webDir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-webui-'));
    fs.cpSync(WEB, webDir, { recursive: true });
    fs.writeFileSync(path.join(webDir, 'package.json'), '{"type":"module"}');
    globalThis.location = { hash: '' };
    globalThis.window = { hqIcon: (n) => `<i data-i="${n}"></i>`, matchMedia: () => ({ matches: true }) };
    Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null, setItem() {} }, configurable: true });
    const st = await import(pathToFileURL(path.join(webDir, 'state.js')).href);
    st.data.status = fx.status();
  }
  return import(pathToFileURL(path.join(webDir, rel)).href);
}
test.after(() => webDir && fs.rmSync(webDir, { recursive: true, force: true }));

test('켜고 끄는 칸은 스위치: 체크 칸이 없다 · 스위치는 fmt.js 의 sw 하나로 그린다', () => {
  for (const f of files()) {
    const s = fs.readFileSync(f, 'utf8');
    assert.ok(!/type="checkbox"|class="cb"/.test(s), `${path.relative(WEB, f)}: 체크 칸 — 켜고 끄는 것이면 스위치(sw)로`);
    if (!f.endsWith('fmt.js')) assert.ok(!/role="switch"/.test(s), `${path.relative(WEB, f)}: 스위치를 직접 그림 — fmt.js 의 sw 로`);
  }
  assert.match(read('fmt.js'), /role="switch" aria-checked=/);
  // 스위치를 쓰는 곳 (2026-11-26): 세션 줄 전원 · 자동 전환(모델 카드 · 설정) · 재부팅 후 이어서 진행 · 폴더 추가의 새 대화 · 바로 켜기
  assert.match(read('screens/slot.js'), /data-act="power"/);
  assert.match(read('screens/dash.js'), /data-act="auto-switch"/);
  assert.match(read('screens/settings.js'), /toggle\('boot'/);
  assert.match(read('dialogs.js'), /switchRow\('launchNow'/);
});

test('화면에 놓인 동작마다 누름 처리가 있다 (글자로 박힌 data-act · 메뉴 줄의 동작) — 본문은 events.js 의 표 ACTS · ⋯ 와 창 안은 a === …', async () => {
  const ev = read('events.js');
  const { ACTS } = await web('events.js');
  assert.ok(Object.keys(ACTS).length >= 50, '동작 표');
  const handled = new Set([...Object.keys(ACTS), ...[...ev.matchAll(/a === '([a-z-]+)'/g)].map((m) => m[1])]);
  const used = new Map();
  for (const p of ['screens/sessions.js', 'screens/slot.js', 'screens/menus.js', 'screens/dash.js', 'screens/detail.js', 'screens/settings.js', 'screens/folders.js', 'screens/log.js', 'screens/res.js', 'dialogs.js']) {
    const s = read(p);
    for (const m of s.matchAll(/data-act="([a-z-]+)"/g)) used.set(m[1], p);
    // 메뉴 줄: ['아이콘', '이름', '동작', …] — 이름은 영문이어도 된다 (Ultracode) · 영문 낱말 목록은 배열 글자로 쓰지 않는다 (sessions.js COUNT_ORDER)
    for (const m of s.matchAll(/\['[a-z]+', '[^']+', '([a-z-]+)'/g)) used.set(m[1], p);
    for (const m of s.matchAll(/`all-cmd-\$\{k\}`/g)) for (const k of ['resume', 'finish', 'stop']) used.set(`all-cmd-${k}`, p + m[0].slice(0, 0));
  }
  assert.ok(used.size >= 30, `찾은 동작 ${used.size}개`);
  const missing = [...used].filter(([a]) => !handled.has(a));
  assert.deepEqual(missing, [], '누름 처리가 없는 동작');
});

test('위험한 확인 창은 첫 포커스가 취소 (2026-12-02 리뷰 — Enter 한 번에 끄기 · 빼기 · 즉시 중단이 넘어갔다) · 아니면 확인 단추', async () => {
  const { layerHtml } = await web('dialogs.js');
  const focusOf = (html) => /<button[^>]*data-act="([a-z]+)"[^>]*data-autofocus/.exec(html)[1];
  assert.equal(focusOf(layerHtml({ kind: 'confirm', title: 'proj-shell 끄기', ok: '끄기', danger: true, detail: '작업 중 · 지금 끊김' })), 'close');
  assert.equal(focusOf(layerHtml({ kind: 'confirm', title: 'proj-shell 재시작', ok: '재시작', detail: '이어서 진행' })), 'ok');
  // 고른 것에 따라 위험해지는 창 (쉴 때 → 지금): 다시 그릴 때 따라간다
  const L = { kind: 'confirm', title: '압축', ok: '압축', seg: { options: [['idle', '쉴 때'], ['now', '지금']], value: 'idle' }, get danger() { return this.seg.value === 'now'; } };
  assert.equal(focusOf(layerHtml(L)), 'ok');
  L.seg.value = 'now';
  assert.equal(focusOf(layerHtml(L)), 'close');
  assert.equal((layerHtml(L).match(/data-autofocus/g) || []).length, 1, '첫 포커스는 하나');
});

/** CSS 에서 그 선택자(쉼표로 묶인 것도)의 z-index 값들 — 차례대로 (뒤의 것이 이긴다) */
const zOf = (text, sel) => [...text.matchAll(new RegExp(`(?:^|\\n)[^{}\\n]*${sel.replace('.', '\\.')}\\s*\\{[^}]*?z-index:\\s*(\\d+)`, 'g'))].map((m) => Number(m[1]));

test('토스트는 모든 막(창 · 시트 · 팝업 · 편집 창) 위 (2026-12-02 리뷰 — 실패 토스트가 열린 창의 막 밑에 깔렸다) · 덮어쓰기는 app.css 에 (base.css 는 원본 그대로 · 2차 리뷰)', () => {
  const all = css('base.css') + css('app.css');
  const toast = zOf(all, '.toast');
  const layers = ['.modal-bg', '.sheet-bg', '.pop-bg', '.edm-bg'].flatMap((s) => zOf(all, s));
  assert.ok(layers.length >= 4, `막의 z-index ${layers}`);
  assert.ok(toast.at(-1) > Math.max(...layers), `토스트 ${toast.at(-1)} ≤ 막 ${Math.max(...layers)}`);
  // base.css 는 hyper_hq 원본을 그대로 옮긴 것 (머리 주석 · DESIGN 1) — 이 프로젝트만의 값은 app.css 가 덮는다 (같은 무게 · 뒤에 읽힌다)
  assert.deepEqual(zOf(css('base.css'), '.toast'), [68], 'base.css 의 토스트는 원본 값 그대로 (v3 · 작은 팝업 위 · 확인 창 아래)');
  assert.deepEqual(zOf(css('app.css'), '.toast'), [toast.at(-1)]);
  assert.match(css('app.css'), /\n\.sheet:focus \{\s*outline: none;/, '시트의 포커스 테두리는 app.css 에서');
  // v3 원본에는 .sheet:focus 가 있다 · 원본 주석에도 날짜가 있어 날짜로는 못 가린다 — 이 프로젝트의 리뷰 메모가 base.css 에 들어가지 않았는지만 (2026-12-07)
  assert.ok(!/리뷰/.test(css('base.css')), 'base.css 를 이 프로젝트에서 고쳤다 — app.css 에 덮어쓰기로');
});

test('끊기면 본문을 흐리게 (frame.js #scr.stale · 2차 리뷰 — 클래스만 붙고 화면에 안 보였다): 오래된 값과 같은 정도 · 단추는 그대로', () => {
  const app = css('app.css');
  const rules = [...app.matchAll(/(?:^|\n)([^{}]*#scr\.stale[^{}]*)\{([^}]*)\}/g)];
  assert.ok(rules.length, '#scr.stale 규칙이 없다');
  const old = /\.gc\.old \.gg,\s*\.pg\.old \.gg \{\s*opacity: ([\d.]+);/.exec(app)[1];
  const shapes = rules.find(([, sel]) => /\.gg\b/.test(sel) && /\.lamp\b/.test(sel));
  assert.ok(shapes, '등 · 게이지');
  assert.ok(shapes[2].includes(`opacity: ${old};`), '오래된 값과 같은 흐림');
  const words = rules.find(([, sel]) => /\.st-bad\b/.test(sel) && /\.w-ask\b/.test(sel));
  assert.ok(words && /color: var\(--ink\d\);/.test(words[2]), '상태 글자는 토큰 색으로');
  for (const [, sel, body] of rules) {
    assert.ok(!/display:\s*none|visibility|pointer-events/.test(body), `${sel.trim()}: 끊겨도 단추는 그대로 (frame.js — 다시 붙는 순간 깜빡이지 않게)`);
    assert.ok(!/(^|[\s,])(\.btn|button|\.ic|\.tgl)\b/.test(sel), `${sel.trim()}: 단추를 흐리게 — 단추는 그대로`);
  }
  assert.match(read('frame.js'), /scr\.classList\.toggle\('stale', off && !!data\.status\)/);
});

test('창에는 이름 · 시트도 열면 포커스 · 고른 값은 aria-pressed (2026-12-02 리뷰 — 낭독기가 「대화 상자」라고만 읽고 · 시트에서 Tab 이 뒤 화면을 돌았다)', async () => {
  const { layerHtml } = await web('dialogs.js');
  const { ALL } = await web('screens/menus.js');
  const { sessionsScreen } = await web('screens/sessions.js');
  const { dashSheetBody } = await web('screens/dash.js');
  const { logScreen } = await web('screens/log.js');
  const { resScreen } = await web('screens/res.js');
  const { settingsScreen } = await web('screens/settings.js');
  const { ui } = await web('state.js');
  const setPages = ['model', 'screen'].map((p) => {
    ui.setPage = p;
    return settingsScreen(false);
  });
  ui.setPage = null;
  const form = { model: 'auto', effort: 'auto', ac: 'auto', idle: 'on', uc: 'off', apply: 'idle' };
  const layers = {
    confirm: { kind: 'confirm', title: 'proj-shell 빼기', ok: '빼기', danger: true, detail: '폴더 · 대화 기록은 남음', seg: { options: [['list', '목록에서만'], ['stop', '세션도 종료']], value: 'list' } },
    all: { kind: 'sheet', id: ALL },
    one: { kind: 'sheet', id: 'sh' },
    dash: { kind: 'dash' },
    slot: { kind: 'slot', id: 'sm', form },
    allSet: { kind: 'all', form: { ...form, model: 'keep', effort: 'keep', ac: 'keep', idle: 'keep', uc: 'keep' } },
    shells: { kind: 'shells', id: 'sh' },
    add: { kind: 'add', dir: 'new-proj', form: { ...form, title: 'new-proj', position: 11, launchNow: true, newConv: false } },
    group: { kind: 'group', form: { name: '', members: [] } },
    pop: { kind: 'pop', title: '설정 · proj-legacy', apply: 'idle' },
  };
  const htmls = [];
  for (const [k, L] of Object.entries(layers)) {
    const h = layerHtml(L);
    htmls.push(h);
    const box = /<div class="(?:modal|sheet[^"]*|edm|pop)" role="(?:alert)?dialog" aria-modal="true"([^>]*)>/.exec(h);
    assert.ok(box, `${k}: role=dialog 인 창`);
    const named = /aria-label="[^"]+"/.test(box[1]) || (/aria-labelledby="ly-t"/.test(box[1]) && /id="ly-t">[^<]+</.test(h));
    assert.ok(named, `${k}: 창에 이름 (aria-labelledby · aria-label)`);
    if (/class="sheet/.test(h)) assert.match(box[1], /tabindex="-1" data-autofocus/, `${k}: 시트에 포커스`);
  }
  assert.match(layerHtml(layers.confirm), /aria-describedby="ly-d"[\s\S]*<p id="ly-d">/, '확인 창의 영향 줄');
  assert.ok(!/role="menu"/.test(htmls.join('')), '전체 시트는 메뉴가 아니라 창 (menuitem 이 없다)');
  // 세그먼트 · 고르기 칸: 모든 단추에 aria-pressed · 세그먼트마다 눌린 것은 하나
  const screens = [sessionsScreen(true), sessionsScreen(false), dashSheetBody(), logScreen(true), resScreen(true), ...setPages, ...htmls].join('');
  // 세그먼트는 단추로 끝난다 — 단추 안의 <span>(숫자)에서 끊기지 않게 마지막 단추까지 (전에는 첫 단추만 봤다 · 2026-12-05)
  const segs = [...screens.matchAll(/<span class="seg[^"]*"[^>]*>([\s\S]*?<\/button>)<\/span>/g)].map((m) => m[1]);
  assert.ok(segs.length >= 10, `세그먼트 ${segs.length}개`);
  for (const s of segs) {
    const btns = s.match(/<button[^>]*>/g) || [];
    assert.ok(btns.every((b) => /aria-pressed="(true|false)"/.test(b)), `aria-pressed 없음: ${btns.find((b) => !/aria-pressed/.test(b))}`);
    assert.equal(btns.filter((b) => /aria-pressed="true"/.test(b)).length, 1, s.slice(0, 120));
  }
  const choices = screens.match(/<button[^>]*class="choice[^>]*>/g) || [];
  assert.ok(choices.length >= 10);
  assert.ok(choices.every((b) => /aria-pressed="(true|false)"/.test(b) && /aria-pressed="true"/.test(b) === /class="choice on"/.test(b)));
  // PC 표에서 바로 고르는 메뉴 (모델 · effort · Ultracode · 자동 압축 · 쉴 때 압축): 고른 값이 ✓ 만이 아니다 (2차 리뷰 — webcode#12 나머지)
  const { modelMenuBody, acMenuBody } = await web('screens/menus.js');
  const st = (await web('state.js')).data.status;
  for (const v of st.slots.filter((x) => x.autocompact && x.autocompact.enabled).slice(0, 3)) {
    const opts = `${modelMenuBody(v)}${acMenuBody(v)}`.match(/<button[^>]*data-act="set"[^>]*>/g);
    assert.ok(opts.length >= 15);
    assert.ok(opts.every((b) => /aria-pressed="(true|false)"/.test(b) && /aria-pressed="true"/.test(b) === /class="mm-i on"/.test(b)), v.id);
    for (const f of ['model', 'effort', 'uc', 'ac', 'idle']) assert.equal(opts.filter((b) => b.includes(`data-field="${f}"`) && b.includes('aria-pressed="true"')).length, 1, `${v.id} ${f}: 고른 값은 하나`);
  }
});

test('토큰 수: 먼저 반올림하고 단위를 고른다 — 999,600 은 「1M」 (2차 리뷰 — 「1000k」가 나왔다) · 서버 kTok 과 같은 규칙', async () => {
  const { tokens } = await web('fmt.js');
  const { kTok } = require('../src/lib/format.js');
  assert.deepEqual([500, 1000, 233_400, 999_499, 999_500, 999_600, 1_000_000, 1_234_567].map(tokens), ['500', '1k', '233k', '999k', '1M', '1M', '1M', '1.2M']);
  assert.deepEqual([0, -5, NaN, undefined].map(tokens), ['', '', '', '']);
  for (let n = 1000; n < 3e6; n += 1733) assert.equal(tokens(n), kTok(n), String(n));
});

test('쉴 때 압축의 이름은 한 표 (screens/menus.js IDLE_NAME — 설정 창 · 표의 문맥 칸 · PC 상세 · 2차 리뷰)', () => {
  for (const f of files()) {
    if (f.endsWith(path.join('screens', 'menus.js'))) continue;
    assert.ok(!/(const|let) IDLE_NAME\b/.test(fs.readFileSync(f, 'utf8')), `${path.relative(WEB, f)}: 쉴 때 압축 이름표를 따로 둠 — menus.js 것을 쓴다`);
  }
  assert.match(read('dialogs.js'), /import \{[^}]*\bIDLE_NAME\b[^}]*\} from '\.\/screens\/menus\.js'/);
});

test('누르는 줄은 키보드로도 (2026-12-02 리뷰): 이상 줄은 이름 · 무엇이 단추 · 하위 폴더 줄은 끝의 › 가 단추 — div 에 data-act 만 두지 않는다', async () => {
  (await web('state.js')).ui.alertsAll = true; // 접힌 줄까지
  const { alertsCard } = await web('screens/dash.js');
  for (const pc of [false, true]) {
    const rows = alertsCard(pc).match(/<div class="arow"[^>]*>[\s\S]*?<\/div>/g);
    assert.ok(rows.length >= 4);
    for (const r of rows) {
      const open = /^<div class="arow"( data-[^>]*)>/.exec(r);
      if (open) assert.ok(r.includes(`<button type="button" class="arow-a"${open[1]}>`), `키보드로 못 여는 이상 줄: ${r.slice(0, 160)}`);
    }
  }
  const st = await web('state.js');
  st.ui.alertsAll = false;
  const { foldersScreen } = await web('screens/folders.js');
  st.data.folders = { managed: fx.folders().managed, parent: '', children: [{ name: 'shop', dir: 'shop', sub: true, managed: false, conversation: true }, { name: 'blog', dir: 'blog', sub: false, managed: false, conversation: false }], max: 12 };
  const h = foldersScreen(true);
  assert.match(h, /<div class="row2 row2-go" data-act="folder-go" data-dir="shop">[\s\S]*?<button type="button" class="ic go" data-act="folder-go" data-dir="shop" aria-label="shop 열기">/);
  assert.ok(!/aria-hidden="true"><i data-i="right"/.test(h), '들어가는 › 를 숨긴 글자로 두지 않는다');
});

test('세션 하나 · 전체 메뉴는 같은 묶음 이름을 쓴다 (작업 · 세션) · 전체 메뉴에만 탭', () => {
  const s = read('screens/menus.js');
  const one = /function slotMenuGroups[\s\S]*?return \[\s*\['작업', work\],\s*\['세션', ses\],/.test(s);
  const all = /function bulkMenuGroups[\s\S]*?return \[\s*\['작업', work\],\s*\['세션', ses\],\s*\['탭', tabs\],/.test(s);
  assert.ok(one && all);
  // 「전체」로 옮긴 것이 다른 화면에 남아 있지 않다 (설정 화면의 작업 묶음 · 모델 카드의 전체 모델 · 세션 카드의 전체 켜기 · 끄기)
  assert.ok(!/launch-missing|cutover|recreate/.test(read('screens/settings.js')));
  assert.ok(!/model-all|power-all/.test(s + read('screens/sessions.js')));
});

test('설정 줄이 <label>(스위치 줄)이어도 줄 전체 폭 · dry-run 이면 새 폴더 단추를 숨긴다 (코드 리뷰 2026-11-26)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'web', 'app.css'), 'utf8');
  assert.match(css, /label\.set-row \{\s*display: flex;/);
  assert.match(read('screens/folders.js'), /daemon\.dryRun[\s\S]{0,40}new-folder|!\(data\.status && data\.status\.daemon\.dryRun\)/);
});

test('세션 화면의 구역은 셋으로 고정 (DESIGN 7): 계기판 · 이상 · 세션 — 새 기능은 카드를 더하지 않고 이상의 한 줄(watch.js) · 세션 줄 · 상세에 넣는다', () => {
  const s = read('screens/sessions.js');
  // 폰: 계기판 → 이상 → 세션 카드 하나
  assert.match(s, /if \(phone\) return `\$\{phoneDash\(\)\}\$\{alertsCard\(false\)\}<section class="card scard">[^`]*<\/section>`;/, '폰 세션 화면에 구역을 더했다 — DESIGN 7 을 먼저 본다');
  // PC (디자인 v4): 옆 칸 = 계기판 | 목록 = 이상 → 세션 표 → 최근 로그 | 상세 칸 (늘 하나가 보인다)
  assert.match(s, /<div class="panes pn3"><div class="pn-side">\$\{pcDash\(\)\}<\/div><div class="pn-list">\$\{alertsCard\(true\)\}\$\{sessionsTable\(\)\}\$\{recentLog\(\)\}<\/div><aside class="pn-detail\$\{ui\.sel \? '' : ' auto'\}">\$\{cur \? detailPane\(cur\) : ''\}<\/aside>/, 'PC 세션 화면에 구역을 더했다 — DESIGN 7 을 먼저 본다');
  // 볼 일은 한 곳에서 정한다 (화면 · 위 줄의 종합 등이 같은 목록)
  assert.match(read('screens/dash.js'), /alertsOf\(data\.status\)/);
  assert.match(read('frame.js'), /masterOf\(alertsOf\(data\.status\)\)/);
});

test('PC 상세는 옆에 (DESIGN 7 「자세한 것은 옆」 · 디자인 v4 「두 칸」): 종이 860px 부터 목록 옆 칸 · 1,240px 부터 계기판도 옆 칸 — 떠 있는 패널은 옆에 둘 폭이 없을 때만 · 고르지 않은 상세는 띄우지 않는다', () => {
  const app = css('app.css');
  const blocks = (head) => app.split(head).slice(1).map((x) => x.slice(0, x.indexOf('\n}\n'))).join('\n');
  const two = blocks('@container panes (min-width: 860px) {');
  assert.match(two, /\.panes\.pn3 \{\s*grid-template-columns: minmax\(0, 1fr\) 340px;/);
  assert.match(two, /\.panes\.pn3 > \.pn-detail \{\s*grid-column: 2;\s*grid-row: 1 \/ span 2;/);
  assert.match(two, /\.pn-detail \.ds-x \{\s*display: none;/, '옆 칸이면 닫기 단추가 없다');
  assert.match(blocks('@container panes (min-width: 1240px) {'), /grid-template-columns: 272px minmax\(0, 1fr\) 380px;/);
  const over = blocks('@container panes (max-width: 859px) {');
  assert.match(over, /\.pn-detail \{\s*position: fixed;/);
  assert.match(over, /\.pn-detail\.auto \{\s*display: none;/, '고르지 않았는데 떠서 가리지 않게');
  // 계기판은 자신의 폭으로 모양을 고른다 (옆 칸 · 목록 위 어느 쪽이든)
  assert.match(app, /\.pc \.dash \{[^}]*container: pd \/ inline-size;/);
  assert.match(app, /@container pd \(min-width: 660px\) \{\s*\.pd \{/);
  // 가장 좁은 표: 이름 · 상태만 (전원 · ⋯ 는 상세에)
  assert.match(app, /@container ses \(max-width: 407px\) \{\s*\.con-t \.c-op \{\s*display: none;/);
});

test('상세 칸은 비어 있지 않다 (디자인 v4): 고르지 않았으면 보이는 것의 맨 앞 — 상태가 바뀌어도 그 자리 · 묶음을 보면 그 묶음의 맨 앞', async () => {
  const st = await web('state.js');
  const { sessionsScreen } = await web('screens/sessions.js');
  const was = st.data.status;
  st.data.status = fx.status();
  Object.assign(st.ui, { sel: null, group: null });
  const first = st.data.status.slots[0];
  const pane = () => /<aside class="pn-detail( auto)?">[\s\S]*?<b class="ds-n">([^<]+)</.exec(sessionsScreen(false)).slice(1);
  assert.deepEqual(pane(), [' auto', first.title]);
  st.data.status.slots[1].status = 'check'; // 다른 세션에 볼 일이 생겨도 (누르려는 사이 상세가 바뀌지 않게)
  assert.equal(pane()[1], first.title);
  const third = st.data.status.slots[2];
  st.ui.sel = third.id;
  assert.deepEqual(pane(), [undefined, third.title]);
  st.ui.sel = null;
  const g = st.data.status.slots.find((v) => v.group && v.id !== first.id && v.group !== first.group);
  st.ui.group = g.group;
  assert.equal(pane()[1], st.viewSlots()[0].title);
  st.ui.group = null;
  st.data.status = was;
});

test('PC 화면 머리: 좁으면 요약 → 묶음 이름 차례로 줄고 단추는 그대로 (800px · 묶음 셋에서 「추가」가 창 밖으로 나갔다 · 2026-12-23 리뷰)', async () => {
  const app = css('app.css');
  assert.match(app, /\.pc \.ph > \.sub \{\s*flex: 0 1000 auto;/);
  assert.match(app, /\.pc \.ph \.acts \{\s*flex: 0 1 auto;\s*min-width: 0;/);
  assert.match(app, /\.pc \.ph \.acts > \* \{\s*flex: none;/);
  assert.match(app, /\.pc \.ph \.acts > \.grp-seg \{\s*flex: 0 1 auto;\s*min-width: 0;\s*overflow-x: auto;/);
  assert.match(app, /\.pc \.ph \.grp-seg button \{[^}]*min-width: 48px;[^}]*text-overflow: ellipsis;/);
  assert.match(read('screens/sessions.js'), /title="\$\{esc\(n\)\}">\$\{esc\(n\)\}<\/button>/, '줄인 이름의 전체는 title 에');
});

test('이상이 많으면 앞의 셋 · 나머지 세션 일은 「n건 더」 (디자인 v4 — 폰에서 볼 일 일곱이 세션 줄을 화면 밖으로 밀었다) · 세션이 없는 일(로그인 · 디스크 …)은 접지 않는다 (2026-12-23 리뷰)', async () => {
  const st = await web('state.js');
  const { alertsCard } = await web('screens/dash.js');
  const { alertsOf } = await web('watch.js');
  const was = st.data.status;
  const s = (st.data.status = fx.status());
  const n = (h) => (h.match(/class="arow"/g) || []).length;
  const total = n(((st.ui.alertsAll = true), alertsCard(false)));
  assert.ok(total > 4, `꾸민 데이터의 볼 일 ${total}`);
  assert.match(alertsCard(false), /aria-expanded="true"><span>접기<\/span>/);
  st.ui.alertsAll = false;
  const h = alertsCard(true);
  const all = alertsOf(s);
  const folded = all.slice(3).filter((a) => a.slot).length;
  assert.ok(folded > 1 && all.slice(3).some((a) => !a.slot), '꾸민 데이터에 둘 다 있다');
  assert.equal(n(h), total - folded);
  assert.match(h, new RegExp(`data-act="alerts-more" aria-expanded="false"><span><span class="num">${folded}</span>건 더`));
  assert.ok(!/답 대기/.test(h), '접힌 것은 내 차례 쪽 — 이상이 앞이다');
  // 로그인이 끝났는데 앞에 셋이 있다: 세션 줄이 없는 일이라 접으면 화면 어디에도 없다
  s.login = { level: 'expired', loggedIn: true, expiresAt: s.now - 1000 };
  s.pc = { ...s.pc, disks: [{ name: 'C:', total: 100, free: 1 }] };
  const h2 = alertsCard(false);
  assert.match(h2, /건 더/);
  for (const w of ['로그인', '디스크', 'API 장애']) assert.ok(h2.includes(w), w);
  s.pc = { ...s.pc, disks: [] };
  // 접을 것이 하나면 접지 않는다 (「1건 더」 한 줄이 그 줄을 보이는 것과 같은 자리다)
  s.limits = [];
  s.outage = null;
  s.login = null;
  s.slots = s.slots.filter((v) => v.stall || v.status === 'ask');
  assert.equal(s.slots.length, 4);
  assert.equal(n(alertsCard(true)), 4);
  assert.ok(!/alerts-more/.test(alertsCard(true)));
  st.data.status = was;
});

test('지난 복귀 시각은 보이지 않는다 (2026-12-23 — 자동 전환을 꺼 두니 열흘 전 시각이 계기판에 남아 있었다)', async () => {
  const st = await web('state.js');
  const { pcDash, dashSheetBody } = await web('screens/dash.js');
  const was = st.data.status;
  const s = (st.data.status = fx.status());
  assert.match(pcDash() + dashSheetBody(), /class="pd-m2">복귀[\s\S]*class="kv">복귀/);
  Object.assign(s.mode, { limited: false, blocked: false, returnDue: false, autoSwitch: false, mode: 'opus', fableBlockedUntil: s.now - 10 * 86400e3 });
  assert.ok(!/복귀 </.test(pcDash() + dashSheetBody()));
  st.data.status = was;
});

test('로그 (디자인 v4): 날짜는 묶음 머리에 한 번 · 줄에는 시각 — 오늘 것뿐인 짧은 목록은 머리를 뺀다 · 한 세션만 보면 이름을 뺀다 · 종류와 세션을 같이 거른다', async () => {
  const st = await web('state.js');
  const { evList, logScreen } = await web('screens/log.js');
  const was = st.data.status;
  const s = (st.data.status = fx.status());
  const [a, b] = s.slots;
  const list = [
    { t: s.now - 60e3, action: '재시작', slot: a.id, text: 'Opus' },
    { t: s.now - 26 * 3600e3, action: '압축', slot: b.id, level: 'warn' },
    { t: s.now - 27 * 3600e3, action: '시작' },
  ];
  const h = evList(list);
  assert.equal((h.match(/class="grp-h"/g) || []).length, 2);
  assert.match(h, /^<div class="grp-h"><span class="grp-now">오늘<\/span><span class="num">\d{4}-\d{2}-\d{2} \([일월화수목금토]\)<\/span><\/div><div class="ev"><span class="ev-h num">\d{2}:\d{2}<\/span>/);
  assert.equal((evList(list, { brief: true }).match(/class="grp-h"/g) || []).length, 1, '오늘 머리는 빼고 어제부터');
  assert.ok(!evList(list, { named: false }).includes(a.title));
  // PC 옆 칸 · 폰의 고르기 칸 — 고른 것 하나씩
  st.data.events = list;
  st.ui.logSlot = b.id;
  const pc = logScreen(false);
  assert.match(pc, new RegExp(`class="sd-i on" data-act="log-slot" data-v="${b.id}" aria-pressed="true"`));
  assert.equal((pc.match(/class="sd-i on"/g) || []).length, 2, '종류 하나 · 세션 하나');
  assert.match(logScreen(true), new RegExp(`<select class="sel" data-logslot="1" aria-label="세션">[\\s\\S]*<option value="${b.id}" selected>`));
  st.ui.logSlot = 'gone'; // 뺀 세션 → 모두
  assert.match(logScreen(true), /<option value="" selected>모든 세션</);
  Object.assign(st.ui, { logSlot: null });
  st.data.events = null;
  st.data.status = was;
});

test('보기만 해도 무엇인지 안다 (DESIGN 7 · 사용자 지적 2026-11-28): 스위치에는 이름 · 막대에는 이름이나 값 · 눈금에는 범례', () => {
  // 전원 스위치: 상세의 머리에 「전원」 글자와 함께 (폰 시트 · PC 칸이 같은 머리) · PC 표 = 칸 머리 「전원」
  const d = read('screens/detail.js');
  assert.match(d, /<label class="sw-l">전원\$\{power\}<\/label>/);
  assert.equal((d.match(/powerSwitch\(v\)/g) || []).length, 1, '머리 한 곳');
  assert.match(read('screens/sessions.js'), /<th class="c-op">전원<\/th>/);
  // 문맥 막대 (폰 줄 · PC 표): 막대와 같은 %가 같이 나온다 (탭의 상태 줄과 같은 수 · 2026-12-31)
  assert.match(read('screens/slot.js'), /export function ctxPct[\s\S]*?Math\.round\(c\.pct\)\}%[\s\S]*?export function ctxMeter[\s\S]*?ctxGauge\(v, 112\)\}\$\{pct\}/);
  assert.match(read('screens/sessions.js'), /ctxGauge\(v, 56, 6\)\}\$\{pct\}/);
  // 계기판: 이름을 풀어 쓴다 · 사용량 눈금의 범례 — 모델 상세(폰)에도 · PC 계기판에도 늘 보인다 (올려야 보이는 글만으로는 모른다 · 사용자 질문 2026-11-29)
  const dash = read('screens/dash.js');
  assert.match(dash, /for \(const k of \['fiveHour', 'sevenDay'\]\) \{\s*const name = LIMIT\[k\];/, '게이지 이름 = 한도 이름 (세션 한도 · 주간 한도 — state.js LIMIT)');
  assert.match(read('state.js'), /fiveHour: '세션 한도', sevenDay: '주간 한도'/);
  assert.match(dash, /const tickMark = '<svg class="gg"[^']*<rect class="gg-t"[^']*<\/svg>지난 시간';/);
  assert.match(dash, /class="use-lg">\$\{tickMark\}/);
  assert.match(dash, /const lg = c\.tick != null \? `<span class="pg-lg">\$\{tickMark\}<\/span>` : '';/);
  assert.ok(!/title="[^"]*눈금/.test(dash), '눈금의 뜻을 올려야 보이는 글에만 두지 않는다');
  // 볼 일 수: 「세션」 메뉴의 배지 (어느 화면에서든 보이고 누르면 이상 목록이 있는 세션 화면)
  assert.match(read('frame.js'), /k === 'sessions' \? `<b class="\$\{phone \? 'ph-badge' : 'nv-n'\} num" id="alerts-n" role="img" hidden>/);
});

test('한 메뉴 · 한 상세에 같은 아이콘이 둘 없다 (uiux#14 2026-12-02 — 「전원」과 「꺼 두기」가 같은 그림이라 무엇이 다른지 몰랐다)', async () => {
  const { menuBody, actionTiles, slotMenuGroups } = await web('screens/menus.js');
  const off = fx.status().slots.find((v) => !v.running && !v.parked);
  assert.ok(off, '꾸민 데이터에 꺼진 세션');
  const html = actionTiles(off, true);
  assert.match(html, /<span>꺼 두기<\/span>/);
  const iconsOf = (h) => [...h.matchAll(/<i data-i="([a-z]+)"><\/i>/g)].map((m) => m[1]);
  const icons = iconsOf(html);
  assert.equal(new Set(icons).size, icons.length, `같은 아이콘 두 줄: ${icons.join(' ')}`);
  // 모든 꾸민 세션: PC 의 ⋯ 메뉴 · 상세의 동작 (폰 · PC)
  for (const v of fx.status().slots)
    for (const h of [menuBody(v), actionTiles(v, true), actionTiles(v, false)]) {
      const got = iconsOf(h);
      assert.equal(new Set(got).size, got.length, `${v.id}: ${got.join(' ')}`);
    }
  // 꺼 두기의 pause 는 「마치고 중단」과 같은 그림 — 꺼 두기가 보일 때(떠 있지 않음)는 작업 명령이 없다
  for (const v of fx.status().slots) {
    const rows = slotMenuGroups(v).flatMap(([, list]) => list);
    if (rows.some((r) => r[2] === 'off')) assert.ok(!rows.some((r) => r[2] === 'cmd-finish'), v.id);
  }
});

test('폰 세션 줄은 한 줄 (DESIGN 7): 등 · 이름 · 상태 / 문맥 막대 · 태그 — 스위치 · ⋯ · 다른 태그 · git 은 상세에 (줄의 태그는 「백그라운드」 · 「고정」 · 「Ultracode」 · 사용자 요청 2026-11-30 · 12-02 · 12-04)', () => {
  const s = read('screens/sessions.js');
  const row = /function sessionRow\(v\) \{[\s\S]*?\n\}/.exec(s)[0];
  assert.match(row, /slotLamp\(v\)[\s\S]*srow-t[\s\S]*stateWord\(v\)[\s\S]*ctxMeter\(v, rowTags\(v\)\)/);
  assert.match(s, /function rowTags\(v\) \{\s*const tags = `\$\{bgTag\(v\)\}\$\{fixedTag\(v\)\}\$\{ucOn\(v\) \? '<span class="tag">Ultracode<\/span>' : ''\}`;/);
  assert.ok(!/powerSwitch|tagsOf|gitLine|todayParts|rowMenu|I\('more'\)/.test(row), '줄에 무엇을 더했다 — 상세(screens/detail.js)에 넣는다');
  const d = read('screens/detail.js');
  for (const k of ['powerSwitch(v)', 'tagsOf(v)', 'gitLine(v)', 'todayParts(v)', 'actionTiles(v, true)', 'removeRow(v)']) assert.ok(d.includes(k), `상세에 ${k}`);
});

test('폰 세션 줄: 태그가 이름을 자르지 않는다 (2026-12-02 리뷰 — 고정 · Ultracode 가 이름 옆이면 폭 360 에서 「app_alph…」 · 끝만 다른 세션을 못 갈랐다)', async () => {
  const { sessionsScreen } = await web('screens/sessions.js');
  const rows = sessionsScreen(true).match(/<button type="button" class="srow[^>]*>[\s\S]*?<\/button>/g);
  assert.equal(rows.length, fx.status().slots.length);
  for (const r of rows) {
    // 이름 단: 등 · 이름 · 상태뿐 — 태그는 둘째 단(문맥 막대 줄)의 끝
    assert.match(r, /^<button[^>]*><span class="lamp[^"]*"><\/span><span class="srow-t">[^<]*<\/span><span class="srow-st">/, r.slice(0, 200));
    const tags = r.match(/<span class="tag">/g) || [];
    if (tags.length) assert.match(r, /<span class="srow-c">[\s\S]*<span class="srow-g">(<span class="tag">[^<]+<\/span>)+<\/span><\/span><\/button>$/);
  }
  // 꾸민 데이터에 「끝만 다른 20자 이름 + 태그 둘 + 긴 상태」 줄이 있다 — tools/shot.js 의 clipped 가 폭 360 에서 이름이 잘리는지 본다
  const long = fx.status().slots.filter((v) => v.title.length === 20 && v.model !== 'auto' && v.launched && v.launched.ultracode);
  assert.ok(long.length >= 2 && long.some((v) => v.stall) && new Set(long.map((v) => v.title.slice(0, -1))).size < long.length, '끝만 다른 이름 둘 · 하나는 긴 상태(도구 실행)');
  // 둘째 단은 상태 칸 밑까지 쓴다 · 등은 두 단에 걸친다 · 줄 사이 선 없이 여백으로 (v4 · 높이 54)
  const app = css('app.css');
  assert.match(app, /\.srow \{[^}]*grid-template-columns: 9px minmax\(0, 1fr\) auto;[^}]*gap: 1px 11px;[^}]*min-height: 54px;/);
  assert.match(app, /\.srow > \.lamp \{\s*grid-row: span 2;/);
  assert.match(app, /\.srow-c \{\s*grid-column: 2 \/ 4;[^}]*height: 18px;/);
  assert.match(app, /\.srow-st \{[^}]*line-height: 1\.3;/);
});

test('화면은 style= 을 쓰지 않는다 (CSP) — 게이지의 폭 · 눈금은 SVG 속성으로', () => {
  for (const f of files()) assert.ok(!/style="/.test(fs.readFileSync(f, 'utf8')), `${path.relative(WEB, f)}: style= (CSP 가 막는다)`);
  const g = /export function gauge[\s\S]*?\n\}/.exec(read('fmt.js'))[0];
  assert.match(g, /<svg class="gg/);
  assert.match(g, /width="\$\{Math\.max\(3, [^}]*\}%"/);
});

test('화면 모듈은 처음부터 한꺼번에 받는다 (2026-12-02 리뷰 — import 를 따라 HTML 뒤로 네 번 오갔다): index.html 의 modulepreload = main.js 에서 닿는 모듈 전부', () => {
  const deps = (f) => [...fs.readFileSync(f, 'utf8').matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]/gm)].map((m) => path.resolve(path.dirname(f), m[1]));
  const seen = new Set();
  const walk = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    deps(f).forEach(walk);
  };
  const main = path.join(WEB, 'main.js');
  walk(main);
  // web/js 의 모듈은 모두 main.js 에서 닿는다 — 닿지 않는 새 파일은 미리 받기 목록에서도 빠진다 (2026-12-02)
  assert.deepEqual(files().filter((f) => !seen.has(path.resolve(f))).map((f) => path.relative(WEB, f)), [], 'main.js 에서 import 로 닿지 않는 화면 모듈');
  seen.delete(main); // 시작점은 <script type="module"> 이 받는다
  const want = [...seen].map((f) => `js/${path.relative(WEB, f).split(path.sep).join('/')}`).sort();
  const html = fs.readFileSync(path.join(WEB, '..', 'index.html'), 'utf8');
  const got = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]).sort();
  assert.ok(want.length >= 20);
  assert.deepEqual(got, want, 'index.html 의 modulepreload 목록을 맞춘다 (모듈을 더하거나 뺐다)');
  // 받는 곳은 정해 둔 목록(STATIC)뿐이다 — 서버가 모르는 파일을 미리 받지 않는다 (CSP script-src 'self')
  const { STATIC } = require('../src/server/http.js');
  for (const h of got) assert.ok(STATIC.has(`/${h}`), `/${h} 가 STATIC 에 없다`);
});

test('모든 세션의 모델은 하나다 (SPEC 7.2 · 사용자 요청 2026-11-28 · 11-30): 계기판의 모델 고르기 — 전체 설정의 모델 칸도 같은 것 (세션 일부만 든 묶음일 때만 따로)', () => {
  const dash = read('screens/dash.js');
  // 고를 수 있는 모델은 서버가 준다 (mode.models) · 지금 것이 켜짐 · 누르면 mode 동작 (확인 창)
  assert.match(dash, /function modeSeg\(\)[\s\S]*?m\.models[\s\S]*?data-act="mode" data-target="\$\{k\}" class="\$\{m\.mode === k \? 'on' : ''\}"/);
  assert.match(dash, /\$\{modeSeg\(\)\}\$\{autoSwitchCtl\(\)\}/, 'PC 계기판: 모델 고르기 + 자동 전환');
  assert.match(dash, /<div class="ds-row ds-col">모델\$\{modeSeg\(\)\}<\/div>/, '폰 모델 상세: 이름표 「모델」 + 고르기');
  assert.ok(!/Opus 전환<\/button>/.test(dash), '옛 단추 (Opus 전환 · Fable 복귀를 번갈아 보이던 것)');
  // 전체 설정의 모델 칸: 모든 세션이 대상이면 계기판과 같은 모델들 (서버가 준 mode.models · 「자동」 없음) · 세션 일부만 든 묶음이면 세션 하나의 창과 같은 것
  assert.match(read('dialogs.js'), /settingRows\(f, true, scopeWhole\(\) \? data\.status\.mode\.models \|\| \['fable', 'opus'\] : MODELS\)/);
  assert.match(read('state.js'), /export const scopeWhole = \(\) => !!data\.status && scopeSlots\(\)\.length === data\.status\.slots\.length;/);
  // 바뀌는 세션 셈: 모드가 바뀌면 모두 · 같은 모델이면 따로 정해 둔 세션만 (「자동」으로 돌아온다)
  assert.match(read('plan.js'), /scopeWhole\(\) && f\.model !== 'auto' \? v\.model !== 'auto' \|\| data\.status\.mode\.mode !== f\.model : v\.model !== f\.model/);
  // 확인 창: 고른 모델 이름 · 따로 정한 세션은 빠진다는 것 · 지금 모델이면 아무 일도 없다
  const act = read('actions.js');
  assert.match(act, /if \(!target \|\| target === m\.mode \|\| !\(m\.models \|\| \[\]\)\.includes\(target\)\) return;/);
  assert.match(act, /title: \`\$\{esc\(name\)\} 전환\`/);
  assert.match(read('plan.js'), /고정 세션 \$\{num\(n\)\}개 제외/, '세션 줄의 태그와 같은 말 (확인 창의 영향 줄 · plan.js modeDetail)');
  // 한도 때 모델 (설정 → 자동)
  assert.match(read('screens/settings.js'), /\['한도 때 모델', `<span class="set-v">\$\{fb\}<\/span>`\]/);
  // 계기판의 「Fable 한도」는 한도를 봤을 때만 (손으로 고른 것뿐이면 아니다)
  assert.match(dash, /if \(m\.limited\) \{\s*out\.push\('<span class="dash-s w-bad">Fable 한도<\/span>'\);/);
});

test('자동 · 고정이 보인다 (사용자 지적 2026-11-30 「뭐가 자동이고 뭐가 수동인지 구분이 안 간다」): 모델을 따로 정한 세션은 태그 「고정」 — 폰 줄의 둘째 단 끝 · PC 표의 모델 칸 · 상세의 모델 줄 (자동은 상세에만 글자로)', () => {
  const slot = read('screens/slot.js');
  assert.match(slot, /export const fixedModel = \(v\) => v\.model !== 'auto';/);
  assert.match(slot, /export const fixedTag = \(v\) => \(fixedModel\(v\) \? '<span class="tag">고정<\/span>' : ''\);/, '자동은 줄에 표시가 없다 (평소 것은 조용히)');
  assert.match(read('screens/sessions.js'), /const text = `\$\{pend \|\| modelLine\(v\)\}\$\{fixedTag\(v\)\}`;/, 'PC 표의 모델 칸');
  assert.match(read('screens/detail.js'), /\['모델', `[^\n]*\$\{fixedTag\(v\) \|\| '<span class="muted">자동<\/span>'\}`\]/, '상세의 모델 줄: 고정 · 자동 둘 다 보인다');
  // 탭에서 직접 바꾼 세션의 태그는 「수동」이 아니다 — 「고정」(따로 정한 모델)과 헷갈린다
  assert.match(slot, /v\.manual && '탭에서 바꿈'/);
  for (const f of files()) assert.ok(!/'수동'|>수동</.test(fs.readFileSync(f, 'utf8')), `${path.relative(WEB, f)}: 태그 「수동」`);
  // 모델 칸이 태그만큼 넓어졌다 — 좁아지면 값이 잘리기 전에 칸을 뺀다 (기준도 같이 옮겼다)
  const css = fs.readFileSync(path.join(WEB, '..', 'app.css'), 'utf8');
  assert.match(css, /\.con-t \.c-md \{\s*width: 252px;/); // 「Sonnet 5.5 · xhigh · Ultracode」 + 「고정」 (SPEC 6.7)
  assert.match(css, /@container ses \(max-width: 781px\) \{\s*\.con-t \.c-md \{\s*display: none;/);
  assert.match(css, /\.srow-g \{[^}]*flex: none;/, '폰 줄의 태그는 줄지 않는다');
});

test('모델 이름은 버전까지 한 가지로 (SPEC 6.1 · 사용자 요청 2026-11-28): 화면은 state.js 의 modelName · policyName 만 쓴다 — 「Fable」과 「Fable 5.2」가 섞이지 않게', () => {
  const st = read('state.js');
  assert.match(st, /export const modelName = \(k\) => \(data\.status && data\.status\.modelNames && data\.status\.modelNames\[k\]\) \|\| FAMILY\[k\]/);
  assert.match(st, /export const policyName = \(k\) => \(k === 'auto' \? '자동' : modelName\(k\)\);/);
  for (const f of files()) {
    if (f.endsWith('state.js')) continue;
    const s = fs.readFileSync(f, 'utf8');
    assert.ok(!/\bFAMILY\b/.test(s), `${path.relative(WEB, f)}: FAMILY 를 직접 씀 — modelName(계열) 으로`);
    assert.ok(!/POLICY\[/.test(s), `${path.relative(WEB, f)}: POLICY[…] 를 직접 씀 — policyName(정책) 으로`);
  }
  // 한도의 이름은 버전과 상관없다 (그대로)
  assert.match(read('screens/dash.js'), /Fable 한도/);
  assert.match(read('screens/dash.js'), /Fable 복귀/);
});

test('설정 (SPEC 14.2 · 2026-11-28 설정 뎁스): 첫 화면은 항목 목록 · 자세한 것은 한 단계 아래 (폰은 들어가고 · PC 는 옆에)', () => {
  const s = read('screens/settings.js');
  const st = read('state.js');
  // 항목과 차례는 한 곳 (주소도 이 이름)
  assert.match(st, /export const SET_PAGES = \['model', 'resume', 'push', 'screen', 'app', 'sys'\];/);
  for (const k of ['model', 'resume', 'push', 'screen', 'app', 'sys']) assert.match(s, new RegExp(`\\n  ${k}: \\['[a-z]+', '[^']+', [a-z]+Page\\],`), `항목 ${k}`);
  // 폰: 고른 항목이 없으면 항목 줄만 (설정 줄을 첫 화면에 늘어놓지 않는다)
  assert.match(s, /if \(!cur\) return `<div class="ph-list">\$\{list\.map\(\(p\) => navRow\(p, false\)\)\.join\(''\)\}<\/div>`;/, '폰 설정 첫 화면에 무엇을 더했다 — 항목의 화면에 넣는다');
  // 항목 줄: 아이콘 · 이름 · 지금 값 · › · 누르면 set-page
  assert.match(s, /class="set-nav[\s\S]{0,80}data-act="set-page" data-v="\$\{p\.key\}"[\s\S]*?\$\{I\(p\.icon\)\}<span class="set-n">\$\{p\.name\}<\/span><span class="set-sum \$\{p\.sum\[1\]\}">\$\{p\.sum\[0\]\}<\/span>/);
  // 폰의 아래 단계: 위 띠가 「‹ 알림」 (디자인 v4 — 전에는 띠의 「설정」 아래에 「‹ 설정 알림」 줄이 또 있었다)
  assert.match(read('frame.js'), /back\('data-act="set-back"', setPageName\(ui\.setPage\)\)/);
  assert.match(read('frame.js'), /class="ph-back" \$\{attr\} aria-label="뒤로"/);
  // PC: 왼쪽 목록 + 오른쪽 내용 · 고른 것이 없으면 첫 항목
  assert.match(s, /const sel = cur \|\| list\[0\];/);
  assert.match(s, /<div class="panes pn-s"><div class="pn-side"><div class="pn-stick set-menu">[\s\S]*?<section class="card set-page">/);
  // 주소: 폰은 들어갈 때 기록에 남긴다 (뒤로 키로 나온다) · PC 는 쌓지 않는다 · 주소가 바뀌면 그대로 따른다
  const ev = read('nav.js') + read('events.js'); // 화면 이동은 nav.js · 듣는 함수를 다는 곳은 events.js
  assert.match(ev, /if \(phone && !ui\.setPage\) \{\s*history\.pushState\(null, '', `#settings\/\$\{key\}`\);\s*ui\.setPushed = true;\s*\} else history\.replaceState/);
  assert.match(ev, /if \(ui\.setPushed\) \{\s*ui\.setPushed = false;\s*history\.back\(\);/);
  assert.match(ev, /window\.addEventListener\('hashchange', route\);/);
});

test('설정의 조작에는 이름이 붙는다 (DESIGN 7): 아이콘만 있는 단추가 없다 · 줄마다 할 일은 하나 · 뜻이 안 읽히는 묶음 이름을 쓰지 않는다', () => {
  const s = read('screens/settings.js');
  assert.ok(!/class="ic"/.test(s), '아이콘만 있는 단추 (Claude Code 확인은 「확인」 글자와 함께)');
  assert.match(s, /btn\('upd-check', 'sync', '확인'/);
  // Claude Code: 설치된 버전 [확인] · 새 버전 [업데이트] · 옛 버전 세션 [재시작] — 한 줄에 몰아 두지 않는다
  assert.match(s, /\['설치된 버전',[\s\S]*?\['새 버전',[\s\S]*?btn\('upd-install', 'download', '업데이트'\)[\s\S]*?\['옛 버전 세션',[\s\S]*?btn\('upd-restart', 'refresh', '재시작'\)/);
  // 기기 줄: 이름 아래에 상태 (태그를 이름 옆에 늘어놓지 않는다) · 「예비」는 뜻과 함께
  assert.match(s, /<span class="dev"><span class="dev-n">\$\{esc\(d\.name\)\}<\/span>/);
  assert.match(s, /'예비 · 앱이 끊겼을 때'/);
  // 묶음 이름: 「자동」 · 「데몬」 대신 「모델 전환」 · 「이어서 진행」 · 「시스템」 · 알림 종류는 「모델 전환」 (모드가 아니라)
  assert.ok(!/'자동',|'데몬',\s*\[/.test(s));
  assert.ok(!/모드 전환/.test(s + read('push.js') + read('state.js')), '「모드 전환」 — 화면의 다른 곳은 모두 「모델」');
  assert.match(read('state.js'), /export const PUSH_GROUP = \{ ask: '답 대기', mode: '모델 전환', usage: '사용량', warn: '경고' \};/);
  assert.match(s, /\['받을 알림', Object\.entries\(PUSH_GROUP\)\.map\(\(\[g, name\]\) => \[name, group\(g\), can\(\)\]\)\]/, '알림 묶음의 줄은 state.js PUSH_GROUP 그대로 (이름 · 차례)');
});

test('문구 · 표기 (DESIGN 2.1 · 2026-12-02 리뷰): placeholder 는 칸 이름만 · 값 칸의 숫자와 낱말을 떼어 두지 않는다 (「15분  마다」)', () => {
  // 칸 이름표 = placeholder (이름 규칙은 저장할 때 토스트로 — 「폴더 이름 · 영문 숫자 _ -」)
  const d = read('dialogs.js');
  const fields = [...d.matchAll(/<span>([^<]+)<\/span><input [^>]*placeholder="([^"]*)"/g)];
  assert.ok(fields.length >= 2);
  for (const [, label, ph] of fields) assert.ok(ph.endsWith(label), `placeholder 「${ph}」 — 칸 이름만 (「${label}」 · 「묶음 이름」처럼)`);
  for (const f of files()) for (const m of fs.readFileSync(f, 'utf8').matchAll(/placeholder="([^"]*)"/g)) assert.ok(!/[_-]\s|영문|숫자/.test(m[1]), `${path.relative(WEB, f)}: placeholder 「${m[1]}」`);
  // 설정의 값 칸(.set-v)은 조각 사이를 띄운다 — 「n분」 뒤에 붙는 낱말은 같은 조각에
  assert.ok(!/val\(`[^`]*<\/span>[^<`$]+`\)/.test(read('screens/settings.js')), '값 칸에서 </span> 뒤에 글자가 따로 있다');
  assert.match(read('screens/settings.js'), /<span class="num">\$\{s\.settings\.probeRetryMinutes\}분마다<\/span>/);
});

test('폴더 화면 (2026-12-02 리뷰): 추가하러 들어온 화면 — 추가 카드가 먼저 · 관리 중(순서)은 아래 · 빼기는 세션의 ⋯ 한 곳', async () => {
  const st = await web('state.js');
  const { foldersScreen } = await web('screens/folders.js');
  st.data.folders = fx.folders();
  for (const phone of [true, false]) {
    const h = foldersScreen(phone);
    const add = h.indexOf('<h3>추가</h3>');
    const managed = h.indexOf('<h3>관리 중</h3>');
    assert.ok(add > 0 && managed > add, '추가 카드 → 관리 중 카드');
    assert.match(h, /data-act="add" data-dir="new-proj"/);
    assert.ok(!/data-act="remove"/.test(h), '빼기는 세션의 ⋯ (같은 일을 하는 단추를 두 곳에 두지 않는다)');
    assert.match(h, /<span class="tag">보호<\/span>/, '보호 슬롯 표시는 그대로');
  }
  // 빼기는 세션 상세 · ⋯ 에 (보호 슬롯 말고)
  assert.match(read('screens/menus.js'), /const danger = v\.protected \? \[\] : \[\['x', '빼기', 'remove', true\]\];/);
  // 순서 편집: 줄 끝에 손잡이
  st.ui.ordering = true;
  assert.match(foldersScreen(true), /<button type="button" class="nv-hd" data-grip="sm" aria-label="session_manager 옮기기">/);
  st.ui.ordering = false;
});

test('탭은 넷 (SPEC 14.2 · 2026-11-29): 세션 · 자원 · 로그 · 설정 — 폴더는 세션 화면의 「추가」로 들어가고 「‹ 세션」으로 나온다', () => {
  const st = read('state.js');
  assert.deepEqual([...st.match(/export const TABS = \[([\s\S]*?)\n\];/)[1].matchAll(/\['([a-z]+)', '[a-z]+', '([^']+)'\]/g)].map((m) => m[1] + ' ' + m[2]), ['sessions 세션', 'res 자원', 'log 로그', 'settings 설정']);
  assert.match(st, /export const SUB = \{ folders: 'sessions' \};/, '폴더 화면은 세션 탭 밑');
  // 들어가는 길 · 나오는 길 (둘 다 이름이 있는 단추)
  // 세션 화면의 주 추가 (hyper_hq v3 · 2026-12-07): PC 화면 머리 끝 · 폰 위 띠 끝 — 한 함수 (sessions.js topAdd · frame.js 가 위 띠에)
  assert.match(read('screens/sessions.js'), /data-tab="folders">\$\{I\('plus'\)\}추가</);
  assert.match(read('screens/sessions.js'), /pageHead\('term', '세션', \{[^\n]*add: topAdd\(false\) \}\)/);
  assert.equal((read('screens/folders.js').match(/data-tab="sessions">\$\{I\('right', 'flip'\)\}세션</g) || []).length, 1);
  assert.match(read('frame.js'), /if \(SUB\[ui\.tab\]\) return back\(`data-tab="\$\{SUB\[ui\.tab\]\}"`, '폴더'\);/, '폰은 위 띠의 「‹ 폴더」');
  // 탭 바 · 위 띠의 제목은 그 탭(세션)으로
  const fr = read('frame.js');
  assert.match(fr, /const on = navTab\(ui\.tab\) === k;/);
  assert.match(fr, /TABS\.find\(\(x\) => x\[0\] === navTab\(ui\.tab\)\)/);
  // 눌러 들어간 화면은 주소 기록에 남는다 (폰의 뒤로 키로 나온다)
  assert.match(read('nav.js'), /if \(SUB\[t\] === from\) \{\s+history\.pushState/);
});

test('자원 화면 (SPEC 14.15 · DESIGN 8): 구역은 셋 (PC · 세션 · 프로세스) · 막대와 숫자에는 이름 · 보기만 한다', () => {
  const s = read('screens/res.js');
  // 폰: 카드 셋 · PC: PC 한 줄 + 세션 | 프로세스
  assert.match(s, /if \(phone\) return `\$\{pcCard\}\$\{sessionsCard\(r\)\}\$\{procsCard\(r, true\)\}`;/, '자원 화면에 구역을 더했다 — DESIGN 8 을 먼저 본다');
  assert.match(s, /<div class="res pn-one">\$\{pcCard\}<div class="res-2">\$\{sessionsCard\(r\)\}\$\{procsCard\(r, false\)\}<\/div><\/div>/);
  // 막대는 이름 · 값과 같이 (모양만 두지 않는다): PC 값 칸 · 표의 칸 머리
  assert.match(s, /<span class="rs-k">\$\{name\}<\/span><span class="rs-s num">\$\{sub\}<\/span><span class="rs-p num/);
  assert.match(s, /<div class="rt-h">\$\{first\}<\/div><div class="rt-h n">CPU<\/div><div class="rt-h n">메모리<\/div>/);
  assert.match(s, /<span class="num">\$\{mem\}<\/span>\$\{bar === null \? '' : gauge\(bar/, '막대는 메모리 값 바로 아래');
  // 선에는 범례 · 축
  assert.match(s, /<i class="l1"><\/i>CPU/);
  assert.match(s, /<i class="l2"><\/i>메모리/);
  assert.match(s, /<span>1시간 전<\/span><span>지금<\/span>/);
  // 줄 세우기는 이름이 있는 고르기 단추
  assert.match(s, /\['mem', '메모리'\],\s+\['cpu', 'CPU'\]/);
  // 보기만 한다: 끄는 단추 · 동작이 없다 (줄 세우기뿐)
  assert.deepEqual([...new Set([...s.matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]))], ['res-sort']);
  assert.ok(!/끄기|종료|kill/i.test(s.replace(/\/\*[\s\S]*?\*\//, '')), '프로세스를 끄는 길을 두지 않는다');
  // 세션 상세에는 한 줄로
  assert.match(read('screens/detail.js'), /use \? \['자원', /);
  // 볼 일은 이상 줄로 (카드를 더하지 않는다) — 누르면 자원 화면
  const d = read('screens/dash.js');
  assert.match(d, /case 'mem':\s+return \['메모리', [^\n]+' data-tab="res"'\];/);
  assert.match(d, /case 'disk':\s+return \['디스크', [^\n]+' data-tab="res"'\];/);
});

test('자원 갱신 주기 (SPEC 14.15 · 사용자 요청 2026-11-29): 기본 1초 · 설정 › 화면에서 고른다 (1 · 2 · 5초 · 이 기기에만) · 서버에 같이 알린다', () => {
  const st = read('state.js');
  assert.match(st, /export const RES_EVERY = \[1, 2, 5\];/);
  assert.match(st, /return RES_EVERY\.includes\(n\) \? n : RES_EVERY\[0\];/, '저장된 값이 없거나 이상하면 1초');
  assert.match(st, /localStorage\.setItem\('csm\.resEvery'/);
  // 설정 줄: 이름이 있는 고르기 단추 (화면 항목 — 테마 아래)
  const s = read('screens/settings.js');
  assert.match(s, /\['자원 갱신', `<span class="set-v">\$\{seg\(every, ui\.resEvery, \(k\) => `data-act="res-every" data-v="\$\{k\}"`\)\}<\/span>`\]/);
  assert.match(read('events.js'), /'res-every': \(el\) => \{\s+setResEvery\(Number\(el\.dataset\.v\)\);/);
  // 읽기: 고른 주기로 · 서버에 주기를 알린다 · 지난 1시간은 가진 칸을 알려 준다
  const api = read('api.js');
  assert.match(api, /if \(!now && t - net\.resAt < ui\.resEvery \* 1000 - 80\) return;/);
  assert.match(api, /getJson\(`api\/pc\?every=\$\{ui\.resEvery\}\$\{have \? `&h=\$\{have\.end\}` : ''\}`\)/);
  assert.match(api, /if \(r\.hist === undefined && have\) r\.hist = have;/);
  // 자주 다시 그려도 누름이 먹힌다: 누르고 있는 동안은 본문을 두고 둔다 (뗀 것을 놓쳐도 1.5초 뒤에는 그린다)
  assert.match(read('frame.js'), /const pressing = \(\) => !!ui\.pressAt && Date\.now\(\) - ui\.pressAt < 1500;/);
  assert.match(read('frame.js'), /if \(ui\.layer \|\| ui\.dragging \|\| ui\.pulling \|\| pressing\(\)\) return true;/); // pulling = 당겨서 새로 읽는 중 (pull.js)
  assert.match(read('events.js'), /document\.addEventListener\('pointerup', released\);\s+document\.addEventListener\('pointercancel', released\);/);
});
