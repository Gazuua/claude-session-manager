'use strict';
/* 화면 규칙 (2026-11-26 사용성 정리 · DESIGN 6.4.1): 코드만 읽는다 (브라우저 없음)
 * - 켜고 끄는 것은 스위치(.tgl · role="switch") — 체크 칸(.cb)은 쓰지 않는다 (hyper_hq switch.test.ts 와 같은 생각 · 이 화면에는 「끝냄」 · 「고름」이 없다)
 * - 화면에 놓인 동작(data-act)마다 누름 처리(events.js)가 있다 — 단추를 옮기거나 합치다 이름이 어긋나지 않게
 * - 세션 하나 · 전체 메뉴는 같은 이름을 쓴다 (전체는 all- 를 붙인 이름) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WEB = path.join(__dirname, '..', 'web', 'js');
const read = (p) => fs.readFileSync(path.join(WEB, p), 'utf8');
const files = (dir = WEB) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith('.js') ? [path.join(dir, d.name)] : []));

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

test('화면에 놓인 동작마다 누름 처리가 있다 (글자로 박힌 data-act · 메뉴 줄의 동작)', () => {
  const ev = read('events.js');
  const handled = new Set([...ev.matchAll(/case '([a-z-]+)'/g)].map((m) => m[1]).concat([...ev.matchAll(/a === '([a-z-]+)'/g)].map((m) => m[1])));
  const used = new Map();
  for (const p of ['screens/sessions.js', 'screens/slot.js', 'screens/menus.js', 'screens/dash.js', 'screens/detail.js', 'screens/settings.js', 'screens/folders.js', 'screens/log.js', 'dialogs.js']) {
    const s = read(p);
    for (const m of s.matchAll(/data-act="([a-z-]+)"/g)) used.set(m[1], p);
    // 메뉴 줄: ['아이콘', '이름', '동작', …]
    for (const m of s.matchAll(/\['[a-z]+', '[^']+', '([a-z-]+)'/g)) used.set(m[1], p);
    for (const m of s.matchAll(/`all-cmd-\$\{k\}`/g)) for (const k of ['resume', 'finish', 'stop']) used.set(`all-cmd-${k}`, p + m[0].slice(0, 0));
  }
  assert.ok(used.size >= 30, `찾은 동작 ${used.size}개`);
  const missing = [...used].filter(([a]) => !handled.has(a));
  assert.deepEqual(missing, [], '누름 처리가 없는 동작');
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
  // PC: 왼쪽 (계기판 → 이상 → 세션 표) + 오른쪽 열 (고른 세션의 상세 · 아니면 로그)
  assert.match(s, /<div class="con-main">\$\{pcDash\(\)\}\$\{alertsCard\(true\)\}\$\{sessionsTable\(\)\}<\/div><aside class="con-side">\$\{sel \? detailCard\(sel\) : logCard\(\)\}<\/aside>/, 'PC 세션 화면에 구역을 더했다 — DESIGN 7 을 먼저 본다');
  // 볼 일은 한 곳에서 정한다 (화면 · 위 줄의 종합 등이 같은 목록)
  assert.match(read('screens/dash.js'), /alertsOf\(data\.status\)/);
  assert.match(read('frame.js'), /masterOf\(alertsOf\(data\.status\)\)/);
});

test('보기만 해도 무엇인지 안다 (DESIGN 7 · 사용자 지적 2026-11-28): 스위치에는 이름 · 막대에는 이름이나 값 · 눈금에는 범례', () => {
  // 전원 스위치: 폰 상세 = 「세션」 묶음의 「전원」 줄 · PC 상세 = 동작의 「전원」 · PC 표 = 칸 머리 「전원」 — 머리에 이름 없이 두지 않는다
  assert.match(read('screens/menus.js'), /groups\[1\]\[1\]\.unshift\(\['power', '전원', null, false, null, power\]\)/);
  assert.match(read('screens/menus.js'), /<label class="mm-i mm-sw">\$\{I\(ic\)\}<span>\$\{n\}<\/span>\$\{ctl\}<\/label>/);
  const d = read('screens/detail.js');
  assert.match(d, /<label class="sw-l">\$\{power\}전원<\/label>/);
  assert.ok(!/class="(ds-h|ch)"[^`]*powerSwitch/.test(d), '상세 머리에 이름 없는 스위치');
  assert.match(read('screens/sessions.js'), /<th class="c-op">전원<\/th>/);
  // 문맥 막대 (폰 줄): 지금 크기가 같이 나온다
  assert.match(read('screens/slot.js'), /export function ctxMeter[\s\S]*?ctxGauge\(v, 112\)\}<span class="num">\$\{tokens\(ctx\)\}<\/span>/);
  // 계기판: 이름을 풀어 쓴다 · 사용량 눈금의 범례 (모델 상세) · PC 는 올리면
  const dash = read('screens/dash.js');
  assert.match(dash, /\['fiveHour', '세션 한도'\],\s*\['sevenDay', '주간 한도'\]/);
  assert.match(dash, /class="use-lg">[^`]*지난 시간/);
  assert.match(dash, /눈금 = 지난 시간/);
  // 종합 등: 볼 일이 있으면 누를 수 있다 (→ 세션 화면)
  assert.match(read('frame.js'), /el\.dataset\.tab = 'sessions'/);
});

test('폰 세션 줄은 한 줄 (DESIGN 7): 등 · 이름 · 문맥 막대 · 상태 — 스위치 · ⋯ · 태그 · git 은 상세에', () => {
  const s = read('screens/sessions.js');
  const row = /function sessionRow\(v\) \{[\s\S]*?\n\}/.exec(s)[0];
  assert.match(row, /slotLamp\(v\)[\s\S]*srow-n[\s\S]*ctxMeter\(v\)[\s\S]*stateWord\(v\)/);
  assert.ok(!/powerSwitch|tagsOf|gitLine|todayParts|rowMenu|I\('more'\)/.test(row), '줄에 무엇을 더했다 — 상세(screens/detail.js)에 넣는다');
  const d = read('screens/detail.js');
  for (const k of ['powerSwitch(v)', 'tagsOf(v)', 'gitLine(v)', 'todayParts(v)', 'menuBody(v, true)']) assert.ok(d.includes(k), `상세에 ${k}`);
  assert.match(read('screens/menus.js'), /const power = powerSwitch\(v\);/, '폰 상세의 전원은 동작 줄에');
});

test('화면은 style= 을 쓰지 않는다 (CSP) — 게이지의 폭 · 눈금은 SVG 속성으로', () => {
  for (const f of files()) assert.ok(!/style="/.test(fs.readFileSync(f, 'utf8')), `${path.relative(WEB, f)}: style= (CSP 가 막는다)`);
  const g = /export function gauge[\s\S]*?\n\}/.exec(read('fmt.js'))[0];
  assert.match(g, /<svg class="gg/);
  assert.match(g, /width="\$\{Math\.max\(3, [^}]*\}%"/);
});

test('모든 세션의 모델은 한 곳에서 고른다 (SPEC 7.2 · 사용자 요청 2026-11-28): 계기판의 모델 고르기 — 전체 설정의 모델 칸은 묶음을 볼 때만', () => {
  const dash = read('screens/dash.js');
  // 고를 수 있는 모델은 서버가 준다 (mode.models) · 지금 것이 켜짐 · 누르면 mode 동작 (확인 창)
  assert.match(dash, /function modeSeg\(\)[\s\S]*?m\.models[\s\S]*?data-act="mode" data-target="\$\{k\}" class="\$\{m\.mode === k \? 'on' : ''\}"/);
  assert.match(dash, /\$\{autoSwitchCtl\(\)\}\$\{modeSeg\(\)\}/, 'PC 계기판: 자동 전환 + 모델 고르기');
  assert.match(dash, /<div class="ds-row ds-col">모델\$\{modeSeg\(\)\}<\/div>/, '폰 모델 상세: 이름표 「모델」 + 고르기');
  assert.ok(!/Opus 전환<\/button>/.test(dash), '옛 단추 (Opus 전환 · Fable 복귀를 번갈아 보이던 것)');
  // 전체 설정: 묶음일 때만 모델 칸
  assert.match(read('dialogs.js'), /settingRows\(f, true, !!scopeName\(\)\)/);
  // 확인 창: 고른 모델 이름 · 따로 정한 세션은 빠진다는 것 · 지금 모델이면 아무 일도 없다
  const act = read('actions.js');
  assert.match(act, /if \(!target \|\| target === m\.mode \|\| !\(m\.models \|\| \[\]\)\.includes\(target\)\) return;/);
  assert.match(act, /title: \`\$\{esc\(name\)\} 전환\`/);
  assert.match(act, /따로 정한 세션/);
  // 한도 때 모델 (설정 → 자동)
  assert.match(read('screens/settings.js'), /\['한도 때 모델', fbCell\]/);
  // 계기판의 「Fable 한도」는 한도를 봤을 때만 (손으로 고른 것뿐이면 아니다)
  assert.match(dash, /if \(m\.limited\) \{\s*out\.push\('<span class="dash-s w-bad">Fable 한도<\/span>'\);/);
});

test('모델 이름은 버전까지 한 가지로 (SPEC 6.1 · 사용자 요청 2026-11-28): 화면은 state.js 의 modelName · policyName 만 쓴다 — 「Fable」과 「Fable 5.2」가 섞이지 않게', () => {
  const st = read('state.js');
  assert.match(st, /export const modelName = \(k\) => \(data\.status && data\.status\.modelNames && data\.status\.modelNames\[k\]\) \|\| FAMILY\[k\]/);
  assert.match(st, /export const policyName = \(k\) => \(k === 'auto' \? POLICY\.auto : modelName\(k\)\);/);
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
