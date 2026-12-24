'use strict';
/* 폴더 신뢰 — 그 폴더에서 claude 를 띄우면 「Trust this folder?」 창이 뜨는가 (FINDINGS 10.78)
 * 신뢰는 위 폴더에서 물려받는다. 다만 git 저장소 안이면 그 저장소의 맨 위까지만 본다
 *   → 신뢰한 워크스페이스 아래 폴더도 git 저장소가 되면(git init) 다음에 뜰 때 따로 묻는다
 * 멈춘 까닭을 적을 때만 쓴다 (engine/stuck.js) — 신뢰 값은 읽기만 한다. 답은 사용자가 그 탭에서 한다 (데몬이 대신 신뢰하지 않는다) */
const fs = require('node:fs');
const path = require('node:path');
const { normDir } = require('../lib/paths.js');

/** 신뢰한 폴더들 (~/.claude.json 의 projects — 신뢰 값만 본다) · 못 읽으면 null */
function trustedDirs(claudeHome) {
  for (const f of [path.join(claudeHome, '.claude.json'), path.join(path.dirname(claudeHome), '.claude.json')]) {
    let j;
    try {
      j = JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {
      continue;
    }
    if (!j || !j.projects || typeof j.projects !== 'object') return null;
    return new Set(Object.keys(j.projects).filter((k) => j.projects[k] && j.projects[k].hasTrustDialogAccepted === true).map(normDir));
  }
  return null;
}

/** 이 폴더에서 신뢰 창이 뜨는가 — 모르면 false (파일을 못 읽음 · .git 이 파일인 워크트리 · 서브모듈은 규칙을 보지 못했다) */
function asksTrust(claudeHome, dir) {
  const trusted = trustedDirs(claudeHome);
  if (!trusted) return false;
  for (let d = path.resolve(dir); ; ) {
    if (trusted.has(normDir(d))) return false;
    const git = fs.statSync(path.join(d, '.git'), { throwIfNoEntry: false });
    if (git) return git.isDirectory();
    const up = path.dirname(d);
    if (up === d) return true;
    d = up;
  }
}

module.exports = { asksTrust };
