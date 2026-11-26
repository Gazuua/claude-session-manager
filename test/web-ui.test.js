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
  assert.match(read('screens/sessions.js'), /data-act="power"/);
  assert.match(read('screens/sessions.js'), /data-act="auto-switch"/);
  assert.match(read('screens/settings.js'), /toggle\('boot'/);
  assert.match(read('dialogs.js'), /switchRow\('launchNow'/);
});

test('화면에 놓인 동작마다 누름 처리가 있다 (글자로 박힌 data-act · 메뉴 줄의 동작)', () => {
  const ev = read('events.js');
  const handled = new Set([...ev.matchAll(/case '([a-z-]+)'/g)].map((m) => m[1]).concat([...ev.matchAll(/a === '([a-z-]+)'/g)].map((m) => m[1])));
  const used = new Map();
  for (const p of ['screens/sessions.js', 'screens/settings.js', 'screens/folders.js', 'screens/log.js', 'dialogs.js']) {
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
  const s = read('screens/sessions.js');
  const one = /function slotMenuGroups[\s\S]*?return \[\s*\['작업', work\],\s*\['세션', ses\],/.test(s);
  const all = /function bulkMenuGroups[\s\S]*?return \[\s*\['작업', work\],\s*\['세션', ses\],\s*\['탭', tabs\],/.test(s);
  assert.ok(one && all);
  // 「전체」로 옮긴 것이 다른 화면에 남아 있지 않다 (설정 화면의 작업 묶음 · 모델 카드의 전체 모델 · 세션 카드의 전체 켜기 · 끄기)
  assert.ok(!/launch-missing|cutover|recreate/.test(read('screens/settings.js')));
  assert.ok(!/model-all|power-all/.test(s));
});

test('설정 줄이 <label>(스위치 줄)이어도 줄 전체 폭 · dry-run 이면 새 폴더 단추를 숨긴다 (코드 리뷰 2026-11-26)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'web', 'app.css'), 'utf8');
  assert.match(css, /label\.set-row \{\s*display: flex;/);
  assert.match(read('screens/folders.js'), /daemon\.dryRun[\s\S]{0,40}new-folder|!\(data\.status && data\.status\.daemon\.dryRun\)/);
});
