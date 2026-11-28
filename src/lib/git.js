'use strict';
/* git 상태 읽기 (SPEC 14.11 · 사용자 승인 2026-11-28): 브랜치 · 올리지 않은 · 받지 않은 커밋 수 · 바뀐 · 새 · 충돌 파일 수
 * 읽기만 한다:
 * - --no-optional-locks (+ GIT_OPTIONAL_LOCKS=0): status 가 인덱스를 고쳐 쓰지 않는다 — 세션이 하는 git 과 잠금(index.lock)이 엇갈리지 않게
 * - -c core.fsmonitor=false: 저장소 설정이 정한 프로그램을 띄우지 않는다
 * - 셸을 거치지 않는다 (execFile) · 정한 시간이 넘으면 버린다 · 묻는 창을 띄우지 않는다 (GIT_TERMINAL_PROMPT=0)
 * 파일 이름은 받지 않는다 (줄 첫 글자로 세기만) */
const { execFile } = require('node:child_process');

/** git status --porcelain=v2 --branch 출력 → 값 */
function parseStatus(out) {
  const r = { branch: null, detached: false, upstream: null, ahead: 0, behind: 0, changed: 0, untracked: 0, conflicts: 0 };
  for (const line of String(out).split(/\r?\n/)) {
    if (line.startsWith('# branch.head ')) {
      const h = line.slice(14).trim();
      if (h === '(detached)') r.detached = true;
      else r.branch = h.slice(0, 80);
    } else if (line.startsWith('# branch.upstream ')) r.upstream = line.slice(18).trim().slice(0, 120);
    else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) {
        r.ahead = Number(m[1]);
        r.behind = Number(m[2]);
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) r.changed++;
    else if (line.startsWith('u ')) r.conflicts++;
    else if (line.startsWith('? ')) r.untracked++;
  }
  return r;
}

const ARGS = ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v2', '--branch', '--untracked-files=normal'];

function execFileP(file, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(file, args, opts, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

/** 폴더 하나 → 값 · git 저장소가 아니면 null · 그 밖의 실패는 던진다 */
async function gitStatus(dir, { run = execFileP, gitPath = 'git', timeoutMs = 8000, env = process.env } = {}) {
  try {
    const out = await run(gitPath, ['-C', dir, ...ARGS], {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    });
    return parseStatus(out);
  } catch (e) {
    if (e && (e.code === 128 || /not a git repository/i.test(String(e.stderr || e.message || '')))) return null;
    throw e;
  }
}

module.exports = { parseStatus, gitStatus, ARGS };
