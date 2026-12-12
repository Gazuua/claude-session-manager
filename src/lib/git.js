'use strict';
/* git 상태 읽기 (SPEC 14.11 · 사용자 승인 2026-11-28): 브랜치 · 올리지 않은 · 받지 않은 커밋 수 · 바뀐 · 새 · 충돌 파일 수
 * 읽기만 한다:
 * - --no-optional-locks (+ GIT_OPTIONAL_LOCKS=0): status 가 인덱스를 고쳐 쓰지 않는다 — 세션이 하는 git 과 잠금(index.lock)이 엇갈리지 않게
 * - 저장소 설정이 정한 프로그램을 띄우지 않는다: -c core.fsmonitor=false · 필터(clean · smudge · process — LFS 같은 것)는 이름을 먼저 읽어
 *   -c filter.<이름>.process= 로 비운다 (status 가 stat 이 바뀐 파일을 견줄 때 clean 필터를 띄웠다 · 인덱스를 안 고쳐 써서 매분 또 · 2026-12-02 리뷰)
 *   → 필터가 바꾸는 파일은 실제보다 「바뀜」으로 셀 수 있다 (바뀐 파일 수는 대략이면 된다) · log 는 --no-show-signature (서명 확인 프로그램)
 * - 셸을 거치지 않는다 (execFile) · 정한 시간이 넘으면 버린다 · 묻는 창을 띄우지 않는다 (GIT_TERMINAL_PROMPT=0)
 * 파일 이름은 받지 않는다 (줄 첫 글자로 세기만)
 * 무시 여부 (gitIgnores · SPEC 8.4): 데몬이 훅을 넣는 설정 파일이 커밋에 섞이지 않는지 — check-ignore 로 묻기만 한다
 * 오늘 커밋 수 (SPEC 14.13): 그 폴더(작업 트리)의 HEAD reflog 에서 오늘 0시 뒤의 「commit」 줄 — 그 폴더에서 만든 커밋만 (amend 는 빼고)
 *   reflog 제목은 앞 20칸만 받는다 (커밋 메시지를 읽지 않게 · 종류 이름만 본다 · 18칸이면 「commit (initial): 」가 잘렸다) */
const { execFile } = require('node:child_process');

const TIMEOUT_MS = 8000; // 이보다 오래 걸리면 버린다

/** 실패 → 로그에 적을 짧은 글: 시간이 넘어 버린 것(execFile 은 code 없이 killed 만 준다) · 오류 이름 · 끝 코드 — 명령줄(폴더 경로)은 적지 않는다 */
function failText(e, timeoutMs = TIMEOUT_MS) {
  if (e && (e.code === 'ETIMEDOUT' || (e.killed && !e.code))) return `응답 없음 ${Math.round(timeoutMs / 1000)}초`;
  if (e && typeof e.code === 'string') return e.code.slice(0, 40);
  if (e && Number.isInteger(e.code)) return `끝 코드 ${e.code}`;
  return e && e.signal ? String(e.signal).slice(0, 40) : '오류';
}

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

const BASE = ['--no-optional-locks', '-c', 'core.fsmonitor=false'];
const STATUS = ['status', '--porcelain=v2', '--branch', '--untracked-files=normal'];
const ARGS = [...BASE, ...STATUS];
// %<(20,trunc): 넘치면 18자 + .. → 「commit (initial): 」(18자)까지 남는다
const REFLOG_ARGS = [...BASE, 'log', '-g', '--no-show-signature', '--date=unix', '--format=%gd%x09%<(20,trunc)%gs', '-n', '300', 'HEAD'];
const FILTER_ARGS = [...BASE, 'config', '--name-only', '--get-regexp', '^filter\\.'];
const COMMIT_RE = /^commit(?: \((?:initial|merge)\))?:/;

/** git config 출력(filter.<이름>.<키> 줄) → 필터 이름들 · -c 로 넘길 수 없는 이름(= · 빈칸)은 뺀다 */
function parseFilterNames(out) {
  const names = new Set();
  for (const line of String(out).split(/\r?\n/)) {
    const m = /^filter\.(.+)\.[^.]+$/.exec(line.trim());
    if (m && m[1].length <= 100 && !/[=\s]/.test(m[1])) names.add(m[1]);
  }
  return [...names];
}

/** 필터를 끄는 -c 들: process · clean · smudge 를 비우고 required 를 끈다 (required 면 필터가 안 돌 때 git 이 멈춘다) */
const filtersOff = (names) => names.flatMap((n) => ['-c', `filter.${n}.process=`, '-c', `filter.${n}.clean=`, '-c', `filter.${n}.smudge=`, '-c', `filter.${n}.required=false`]);

/** reflog 출력 → since(ms) 뒤에 만든 커밋 수 (새것부터 적혀 있다) */
function countCommits(out, since) {
  let n = 0;
  for (const line of String(out).split(/\r?\n/)) {
    const m = /^HEAD@\{(\d+)\}\t(.*)$/.exec(line);
    if (!m) continue;
    if (Number(m[1]) * 1000 < since) break;
    if (COMMIT_RE.test(m[2])) n++;
  }
  return n;
}

function execFileP(file, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(file, args, opts, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

/** 폴더 하나 → 값 · git 저장소가 아니면 null · 그 밖의 실패는 던진다 */
const runOpts = (timeoutMs, env) => ({ timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } });

/** 그 폴더에서 보이는 필터 이름들 (전역 · 저장소 설정 모두) · 없으면 [] (git config 끝 코드 1) */
async function filterNames(dir, { run, gitPath, timeoutMs, env }) {
  try {
    return parseFilterNames(await run(gitPath, ['-C', dir, ...FILTER_ARGS], runOpts(timeoutMs, env)));
  } catch (e) {
    if (e && e.code === 1) return [];
    throw e;
  }
}

async function gitStatus(dir, { run = execFileP, gitPath = 'git', timeoutMs = TIMEOUT_MS, env = process.env } = {}) {
  try {
    const names = await filterNames(dir, { run, gitPath, timeoutMs, env });
    const out = await run(gitPath, ['-C', dir, ...BASE, ...filtersOff(names), ...STATUS], runOpts(timeoutMs, env));
    return parseStatus(out);
  } catch (e) {
    if (e && (e.code === 128 || /not a git repository/i.test(String(e.stderr || e.message || '')))) return null;
    throw e;
  }
}

/** 폴더 하나 → 오늘(since 뒤) 만든 커밋 수 · reflog 가 없거나 저장소가 아니면 0 */
async function gitTodayCommits(dir, since, { run = execFileP, gitPath = 'git', timeoutMs = TIMEOUT_MS, env = process.env } = {}) {
  try {
    return countCommits(await run(gitPath, ['-C', dir, ...REFLOG_ARGS], runOpts(timeoutMs, env)), since);
  } catch (e) {
    if (e && (e.code === 128 || /not a git repository|does not have any commits/i.test(String(e.stderr || e.message || '')))) return 0;
    throw e;
  }
}

/** git 이 그 파일을 무시하는가 (커밋에 섞일 일이 없는가) → true = 무시한다 · 저장소가 아니다 · git 이 없다 / false = 무시하지 않는다 (추적 중인 파일도) · 그 밖의 실패는 던진다
 *  check-ignore 의 끝 코드: 0 = 무시 · 1 = 아님 · 128 = 저장소가 아님 */
async function gitIgnores(dir, rel, { run = execFileP, gitPath = 'git', timeoutMs = TIMEOUT_MS, env = process.env } = {}) {
  try {
    await run(gitPath, ['-C', dir, ...BASE, 'check-ignore', '-q', rel], runOpts(timeoutMs, env));
    return true;
  } catch (e) {
    if (e && e.code === 1) return false;
    if (e && (e.code === 128 || e.code === 'ENOENT' || /not a git repository/i.test(String(e.stderr || e.message || '')))) return true;
    throw e;
  }
}

module.exports = { failText, parseStatus, parseFilterNames, gitStatus, gitTodayCommits, gitIgnores, countCommits, ARGS };
