'use strict';
/* 폴더 신뢰 창이 뜨는가 (src/claude/trust.js · FINDINGS 10.78) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { asksTrust } = require('../src/claude/trust.js');

function world(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-trust-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, '.claude');
  const ws = path.join(root, 'ws');
  for (const d of [home, ws]) fs.mkdirSync(d);
  const dir = (...p) => {
    const d = path.join(ws, ...p);
    fs.mkdirSync(d, { recursive: true });
    return d;
  };
  const trust = (o) => fs.writeFileSync(path.join(root, '.claude.json'), JSON.stringify({ projects: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { hasTrustDialogAccepted: v }])) }));
  return { root, home, ws, dir, trust };
}

test('위 폴더의 신뢰를 물려받는다 · git 저장소면 그 저장소 안에서만 본다', (t) => {
  const x = world(t);
  const plain = x.dir('plain');
  const repo = x.dir('repo', 'sub');
  x.dir('repo', '.git');
  x.trust({ [x.ws.replace(/\\/g, '/')]: true, [plain]: false }); // 실제 파일은 / 로 적는다 · 자기 값이 false 여도 물려받는다
  assert.equal(asksTrust(x.home, plain), false);
  assert.equal(asksTrust(x.home, path.dirname(repo)), true, '신뢰한 폴더 아래여도 git 저장소면 묻는다');
  assert.equal(asksTrust(x.home, repo), true);
  x.trust({ [x.ws]: true, [path.dirname(repo)]: true });
  assert.equal(asksTrust(x.home, repo), false, '저장소를 신뢰했으면 그 아래도');
  x.trust({ [plain]: true });
  assert.equal(asksTrust(x.home, x.dir('other')), true, '아무 데도 신뢰가 없다');
});

test('모르면 묻는다고 하지 않는다: 파일 없음 · 깨짐 · .git 이 파일 (워크트리)', (t) => {
  const x = world(t);
  const wt = x.dir('wt');
  assert.equal(asksTrust(x.home, wt), false);
  fs.writeFileSync(path.join(x.root, '.claude.json'), '{');
  assert.equal(asksTrust(x.home, wt), false);
  x.trust({ [x.ws]: true });
  fs.writeFileSync(path.join(wt, '.git'), 'gitdir: C:/x/.git/worktrees/wt\n');
  assert.equal(asksTrust(x.home, wt), false);
});
