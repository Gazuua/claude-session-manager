'use strict';
/* 설정 읽기 (SPEC 16): 코드 기본값 ← 설정 파일 하나.
 * 파일: --config <경로> → 환경 변수 CSM_CONFIG → 프로젝트의 config.json
 * 값이 하나라도 틀리면 던진다 — 데몬은 틀린 설정으로 뜨지 않는다 (추측해서 동작하지 않음) */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MAX_DEPTH, dirParts, normRel } = require('./lib/paths.js');

const ROOT = path.resolve(__dirname, '..');

const RESUME_PROMPT =
  '세션 매니저가 {reason} 때문에 이 세션을 재시작했어. 먼저 하던 일이 있었는지 확인하고, 중간에 끊긴 작업이 있으면 이어서 진행해줘. ' +
  '이미 끝났거나 사용자 확인을 기다리던 중이었다면 아무것도 하지 말고 대기해줘.';

const DEFAULTS = {
  port: 8765,
  host: '127.0.0.1',
  claudePath: path.join(os.homedir(), '.local', 'bin', 'claude.exe'),
  claudeHome: null, // null = ~/.claude
  usageFile: null, // 사용량 파일 (statusline 이 남김 · SPEC 14.9) · null = <claudeHome>/csm-rate-limits.json
  workspace: path.join(os.homedir(), '.workspace'),
  dataDir: 'data',
  windowName: 'csm-workers',
  wtPath: 'wt.exe',
  // 탭의 첫 프로세스 (SPEC 10 · 사용자 요청 2026-11-18): shell = 보통 PowerShell 7 — claude 는 그 안에서 도는 명령 (끝내면 평소 프롬프트)
  //   · wrapper = 래퍼(node bin/tab.js)가 첫 프로세스 (끝내면 「세션 종료됨 — Enter / q」)
  tabHost: 'shell',
  tabShell: null, // 셸 탭의 PowerShell 7 (pwsh.exe) 절대경로 · null = 설치된 것을 찾는다 (없으면 래퍼 탭으로 띄운다)
  // 탭 제목 (SPEC 14.7 · 2026-11-30): claude = Claude Code 가 정한다 — 상태 표시(쉼 ✳ · 작업 중 ◐◑) + 세션 이름 (보통 터미널 그대로)
  //   · slot = 슬롯 이름으로 둔다 (claude 가 제목을 못 바꾼다 — 상태 표시도 없다)
  tabTitle: 'claude',
  defaultSlots: [],
  maxSlots: 12,
  models: { fable: 'fable', opus: 'opus', sonnet: 'sonnet' },
  effortDefaults: { opus: 'max', fable: null, sonnet: null },
  autocompactWindows: ['auto', '200k', '500k', '1m'],
  fableReset: { weekday: 6, time: '13:00', tz: 'Asia/Seoul', bufferMinutes: 2 },
  probe: { retryMinutes: 15, timeoutSec: 60 },
  idleDebounceSec: 45,
  restartGapSec: 0, // 0 = 실행할 수 있는 재시작을 한꺼번에 · n = n초 간격으로 하나씩
  restartLimits: { minIntervalMin: 10, maxPerHour: 3 },
  tickSec: 5,
  // 접속 (SPEC 15.1 · 사용자 승인 2026-11-28): tailscale = tailnet 신원(tailscale serve)으로만 · local = 이 PC 브라우저(127.0.0.1)만 — Tailscale · 폰을 쓰면 안 되는 PC (회사)
  //   local 이면 폰 알림(Web Push)을 끄고 알림은 PC 트레이로 · allowedHosts 는 127.0.0.1 · localhost 만
  access: 'tailscale',
  allowedLogins: [],
  allowedHosts: [],
  updateCheck: true, // Claude Code 최신 버전 확인 (downloads.claude.ai · Claude Code 가 쓰는 주소) — 끄면 설치 버전만 본다
  extraClaudeArgs: [], // 개발용 (샌드박스 세션을 plan 모드로 띄우는 것 등) — 운영은 비워 둔다
  claudePrefixArgs: [], // 테스트용: claudePath 바로 뒤에 넣는 인자 (claudePath = node.exe · 가짜 claude 스크립트) — 운영은 비워 둔다
  compactEnabled: false, // 지금 압축: 첫 입력 /compact 가 명령으로 실행되는지 확인한 뒤에만 켠다 (SPEC 8.1 · FINDINGS 8-17)
  // 전환 전 압축 (SPEC 8.2 · 사용자 요청 2026-11-14): 「자동」 슬롯이 Fable 로 바뀌기 전에 지금 모델로 먼저 압축한다
  // — 큰 문맥을 Fable 이 처음부터 다시 읽지 않게. compactEnabled 가 켜져 있어야 한다 · minTokens 보다 작은 문맥은 그냥 바꾼다
  //   (압축 뒤에도 문맥은 75k ~ 80k 다 — 시스템 글 · 도구 · 다시 붙는 파일 · FINDINGS 10.27 — 그래서 그보다 넉넉히 클 때만)
  preSwitchCompact: { enabled: true, minTokens: 200_000, timeoutSec: 600 },
  // 떠 있는 세션에 명령 넣기 (SPEC 8.3 · 사용자 요청 2026-12-03): 압축 · 모델 · effort · Ultracode · 자동 압축을 다시 띄우지 않고 그 탭에 친다 (캐시가 식지 않게)
  //   재시작 · 끄기 전에는 문맥이 크면 먼저 압축한다 (preSwitchCompact 의 켜짐 · minTokens) — 끄면 전처럼 다시 띄워서 바꾼다
  liveInput: true,
  // 압축 중 알기 (SPEC 8.4 · 사용자 요청 2026-12-06): 관리 폴더의 설정(.claude/settings.local.json)에 PreCompact 훅 하나를 넣어 둔다 — 탭에서 친 /compact · 자동 압축도 「압축 중」으로
  //   끄면 넣어 둔 훅을 지운다 (그 압축들은 전처럼 「작업 중」)
  compactHook: true,
  // 폰 알림 (SPEC 14.8 · 사용자 승인 2026-11-28): askDelaySec = 답 대기가 이만큼 이어지면 알린다 (PC 에서 바로 답하는 것까지 울리지 않게)
  //   subject = VAPID 의 연락처 (푸시 서버가 보는 값 · mailto: 또는 https:) — 메일을 적고 싶지 않으면 그대로
  push: { askDelaySec: 30, subject: 'mailto:push@localhost' },
  // 멈춘 세션 (SPEC 14.10): 작업 중인데 기록이 이만큼(분) 안 늘면 표시 · 경고 — 응답 없음 · 도구 실행(오래 도는 것이 있다) · 0 = 끔
  stall: { replyMinutes: 15, toolMinutes: 60 },
  gitStatus: true, // 세션 폴더의 git 상태 (SPEC 14.11 · 1분마다 · 읽기만) — 끄면 안 본다
  allowLocalUi: false, // 개발용: 신원 헤더 없는 127.0.0.1 요청도 받는다 (dry-run 이거나 plan 모드 샌드박스일 때만 켤 수 있음)
  dryRun: true,
  resumePrompt: RESUME_PROMPT,
  // 대시보드 「작업 재개」 · 「마치고 중단」이 그 탭에 치는 글 (한 줄 · SPEC 18.1) — 「즉시 중단」은 Esc
  commandPrompts: {
    resume: '하던 작업을 이어서 진행해줘. 이미 끝났거나 사용자 확인을 기다리던 중이었다면 아무것도 하지 말고 대기해줘.',
    finish: '지금 하던 작업까지만 마무리하고 멈춰줘. 새 작업은 시작하지 말고, 무엇을 했고 무엇이 남았는지 짧게 남긴 뒤 대기해줘.',
  },
  // 번호 카드 시작 (SPEC 18.2 · /internal/command): 이 PC 의 다른 프로그램이 번호만 주면 정해 둔 세션 하나의 탭에 정해 둔 한 문장을 친다 — null(기본) = 받지 않는다
  //   { slot: 슬롯 id, text: '카드 {n}번 진행해줘' } · {n} 자리에 번호
  cardCommand: null,
};

/** 모델 (SPEC 7 · models 의 키 · 모드로 고를 수 있는 모델 — 「자동」 슬롯이 쓸 모델 · 평소는 fable) */
const MODEL_KEYS = ['fable', 'opus', 'sonnet'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
// 슬롯의 선택 칸 — defaultSlots · slots.json(slots.js) · 대시보드(server/api.js)가 이것 하나를 쓴다
const MODEL_POLICIES = ['auto', ...MODEL_KEYS];
const EFFORT_POLICIES = ['auto', ...EFFORTS];
// 쉴 때 압축 (Claude Code 의 idleCompaction · SPEC 6.6 · 사용자 요청 2026-11-28): on = 켬 (Claude Code 기본 · 문맥 20만 토큰부터) · 100k = 10만부터 · off = 끔
const IDLE_COMPACT = ['on', '100k', 'off'];
// claudePath 가 스크립트면 셸 없이 못 띄운다 (Node 는 .cmd · .bat 에 EINVAL · .ps1 은 실행 파일이 아님 · 2026-12-02 리뷰)
//   확장자 없는 값은 받는다 (Windows 가 .com · .exe 를 붙여 찾는다) · 끝의 빈칸 · 점은 Windows 가 버리므로 같이 본다 · 탭(bin/tab.js)도 이것으로 본다
const SCRIPT_EXT_RE = /\.(cmd|bat|ps1)[\s.]*$/i;
const isScriptPath = (p) => typeof p === 'string' && SCRIPT_EXT_RE.test(p);
const slotAcOk = (ac, wins) =>
  isObj(ac) && (ac.enabled === undefined || typeof ac.enabled === 'boolean') && (ac.window === undefined || (Array.isArray(wins) && wins.includes(ac.window))) && (ac.idle === undefined || IDLE_COMPACT.includes(ac.idle));

/** extraClaudeArgs 가 plan 모드로만 띄우는가 — 마지막 --permission-mode 가 plan · 권한 건너뛰기 없음 · 한 칸에 띄어쓰기 없음
 *  (2026-12-02 · 전에는 이어 붙인 글자에 「--permission-mode plan」이 있는지만 봐서 planx · 뒤에 다른 모드 · 건너뛰기를 놓쳤다) */
function planOnly(args) {
  if (!Array.isArray(args)) return false;
  let mode = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (typeof a !== 'string' || /\s/.test(a) || /^--(allow-)?dangerously/i.test(a)) return false;
    if (a === '--permission-mode') mode = args[++i];
    else if (a.startsWith('--permission-mode=')) mode = a.slice('--permission-mode='.length);
  }
  return mode === 'plan';
}

class ConfigError extends Error {
  constructor(file, problems) {
    super(`설정 오류 (${file}):\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 객체는 키마다 합치고, 배열 · 값은 덮어쓴다 */
function merge(base, over) {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObj(base[k]) && isObj(v) ? merge(base[k], v) : v;
  return out;
}

function resolveConfigPath(argv = process.argv, env = process.env) {
  const i = argv.indexOf('--config');
  if (i >= 0 && argv[i + 1]) return path.resolve(argv[i + 1]);
  if (env.CSM_CONFIG) return path.resolve(env.CSM_CONFIG);
  return path.join(ROOT, 'config.json');
}

const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

function validate(c) {
  const p = [];
  const need = (ok, msg) => {
    if (!ok) p.push(msg);
  };
  need(intIn(c.port, 1024, 65535), 'port: 1024 ~ 65535 정수');
  need(c.host === '127.0.0.1', 'host: 127.0.0.1 만 (SPEC 15 · 0.0.0.0 금지)');
  need(typeof c.claudePath === 'string' && path.isAbsolute(c.claudePath), 'claudePath: 절대경로');
  need(!isScriptPath(c.claudePath), 'claudePath: claude.exe 경로 (.cmd · .bat · .ps1 안 됨)');
  need(c.claudeHome === null || (typeof c.claudeHome === 'string' && path.isAbsolute(c.claudeHome)), 'claudeHome: null 또는 절대경로');
  need(c.usageFile === null || (typeof c.usageFile === 'string' && path.isAbsolute(c.usageFile)), 'usageFile: null 또는 절대경로');
  need(typeof c.workspace === 'string' && path.isAbsolute(c.workspace), 'workspace: 절대경로 (~ · %환경변수% 가능)');
  need(typeof c.dataDir === 'string' && c.dataDir.length > 0, 'dataDir: 비어 있지 않은 문자열');
  need(typeof c.windowName === 'string' && ID_RE.test(c.windowName), 'windowName: 영문 · 숫자 · _ · - (40자까지)');
  need(typeof c.wtPath === 'string' && c.wtPath.length > 0, 'wtPath: 비어 있지 않은 문자열');
  need(c.tabHost === 'shell' || c.tabHost === 'wrapper', 'tabHost: shell 또는 wrapper');
  need(c.tabTitle === 'claude' || c.tabTitle === 'slot', 'tabTitle: claude 또는 slot');
  need(c.tabShell === null || (typeof c.tabShell === 'string' && path.isAbsolute(c.tabShell) && !c.tabShell.includes(';')), 'tabShell: null 또는 pwsh.exe 절대경로 (; 없음)');
  need(intIn(c.maxSlots, 1, 50), 'maxSlots: 1 ~ 50');

  if (!Array.isArray(c.defaultSlots)) p.push('defaultSlots: 배열');
  else {
    const seen = { id: new Set(), title: new Set(), dir: new Set() };
    c.defaultSlots.forEach((s, i) => {
      const at = `defaultSlots[${i}]`;
      if (!isObj(s)) return p.push(`${at}: 객체`);
      need(typeof s.id === 'string' && ID_RE.test(s.id), `${at}.id: 영문 · 숫자 · _ · -`);
      need(typeof s.title === 'string' && ID_RE.test(s.title), `${at}.title: 영문 · 숫자 · _ · -`);
      // 폴더: 워크스페이스 기준 상대 경로 — 대시보드에서 넣는 것과 같은 규칙 (하위 폴더 a/b/c · lib/paths.js · 2026-11-30 전에는 바로 아래만 받아 하위 폴더를 적을 수 없었다)
      need(!!dirParts(s.dir), `${at}.dir: 워크스페이스 기준 폴더 (a · a/b/c · ${MAX_DEPTH}단계까지 · 드라이브 · . · .. 없이)`);
      need(s.protected === undefined || typeof s.protected === 'boolean', `${at}.protected: true/false`);
      // 선택 칸은 처음 만드는 슬롯 목록에 그대로 들어간다 — 틀리면 첫 기동은 되고 다음 기동이 data/slots.json 오류로 멈췄다 (2026-12-02)
      need(s.model === undefined || MODEL_POLICIES.includes(s.model), `${at}.model: ${MODEL_POLICIES.join(' · ')}`);
      need(s.effort === undefined || EFFORT_POLICIES.includes(s.effort), `${at}.effort: ${EFFORT_POLICIES.join(' · ')}`);
      need(s.autocompact === undefined || slotAcOk(s.autocompact, c.autocompactWindows), `${at}.autocompact: { enabled: true/false, window: autocompactWindows 가운데 하나, idle: ${IDLE_COMPACT.join(' · ')} }`);
      for (const k of ['ultracode', 'parked']) need(s[k] === undefined || typeof s[k] === 'boolean', `${at}.${k}: true/false`);
      for (const k of ['id', 'title', 'dir']) {
        const v = typeof s[k] === 'string' ? ((k === 'dir' && normRel(s[k])) || s[k]).toLowerCase() : s[k]; // a\b 와 a/b 는 같은 폴더
        if (seen[k].has(v)) p.push(`${at}.${k}: 겹침 (${s[k]})`);
        seen[k].add(v);
      }
    });
    need(c.defaultSlots.length <= c.maxSlots, 'defaultSlots: maxSlots 보다 많음');
  }

  if (!isObj(c.models)) p.push('models: 객체');
  else
    for (const k of MODEL_KEYS)
      need(typeof c.models[k] === 'string' && /^[A-Za-z0-9._[\]-]{1,60}$/.test(c.models[k]), `models.${k}: 별칭 또는 모델 이름`);
  if (!isObj(c.effortDefaults)) p.push('effortDefaults: 객체');
  else for (const k of MODEL_KEYS) need(c.effortDefaults[k] === null || EFFORTS.includes(c.effortDefaults[k]), `effortDefaults.${k}: null 또는 ${EFFORTS.join('|')}`);

  need(
    Array.isArray(c.autocompactWindows) && c.autocompactWindows.includes('auto') && c.autocompactWindows.every((w) => typeof w === 'string' && /^(auto|[1-9]\d{2}k|1m)$/i.test(w)),
    'autocompactWindows: auto 를 넣은 배열 (100k ~ 999k · 1m)',
  );

  const fr = c.fableReset;
  if (!isObj(fr)) p.push('fableReset: 객체');
  else {
    need(intIn(fr.weekday, 0, 6), 'fableReset.weekday: 0(일) ~ 6(토)');
    need(typeof fr.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(fr.time), 'fableReset.time: HH:MM');
    need(validTz(fr.tz), 'fableReset.tz: IANA 시간대 (예: Asia/Seoul)');
    need(intIn(fr.bufferMinutes, 0, 120), 'fableReset.bufferMinutes: 0 ~ 120');
  }
  need(isObj(c.probe) && intIn(c.probe.retryMinutes, 1, 1440) && intIn(c.probe.timeoutSec, 5, 600), 'probe: retryMinutes 1 ~ 1440 · timeoutSec 5 ~ 600');
  need(intIn(c.idleDebounceSec, 0, 3600), 'idleDebounceSec: 0 ~ 3600');
  need(intIn(c.restartGapSec, 0, 600), 'restartGapSec: 0 ~ 600');
  need(
    isObj(c.restartLimits) && intIn(c.restartLimits.minIntervalMin, 0, 1440) && intIn(c.restartLimits.maxPerHour, 1, 100),
    'restartLimits: minIntervalMin 0 ~ 1440 · maxPerHour 1 ~ 100',
  );
  need(intIn(c.tickSec, 1, 600), 'tickSec: 1 ~ 600');
  need(isObj(c.stall) && intIn(c.stall.replyMinutes, 0, 1440) && intIn(c.stall.toolMinutes, 0, 1440), 'stall: replyMinutes · toolMinutes 0 ~ 1440 (0 = 끔)');
  need(c.access === 'tailscale' || c.access === 'local', 'access: tailscale · local');
  need(c.access !== 'local' || (Array.isArray(c.allowedHosts) && c.allowedHosts.every((x) => /^(127\.0\.0\.1|localhost)(:\d{1,5})?$/i.test(x))), 'access local: allowedHosts 는 127.0.0.1 · localhost 만 (tailnet 주소 안 됨)');
  need(typeof c.updateCheck === 'boolean', 'updateCheck: true/false');
  need(typeof c.gitStatus === 'boolean', 'gitStatus: true/false');
  need(Array.isArray(c.allowedLogins) && c.allowedLogins.every((x) => typeof x === 'string' && x.length > 0), 'allowedLogins: 문자열 배열');
  need(
    Array.isArray(c.allowedHosts) && c.allowedHosts.every((x) => typeof x === 'string' && /^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(x)),
    'allowedHosts: 호스트[:포트] 배열',
  );
  // 래퍼 · 탭 띄우기 · 트레이는 Host 127.0.0.1:<port> 로 온다 (bin/tab.js · open-tabs.js · tray.ps1) — 빠지면 내부 API 만 조용히 421 이었다 (2026-12-02)
  //   빈 목록(아무 주소도 안 받음 · 시험의 기본값)은 그대로
  need(
    !Array.isArray(c.allowedHosts) || !c.allowedHosts.length || c.allowedHosts.some((x) => typeof x === 'string' && x.toLowerCase() === `127.0.0.1:${c.port}`),
    `allowedHosts: 127.0.0.1:${c.port} 를 넣는다 (래퍼 · 트레이가 이 주소로 온다)`,
  );
  need(Array.isArray(c.extraClaudeArgs) && c.extraClaudeArgs.length <= 20 && c.extraClaudeArgs.every((x) => typeof x === 'string'), 'extraClaudeArgs: 문자열 배열 (20개까지)');
  need(Array.isArray(c.claudePrefixArgs) && c.claudePrefixArgs.length <= 4 && c.claudePrefixArgs.every((x) => typeof x === 'string'), 'claudePrefixArgs: 문자열 배열 (4개까지)');
  need(typeof c.dryRun === 'boolean', 'dryRun: true/false');
  need(typeof c.allowLocalUi === 'boolean', 'allowLocalUi: true/false');
  need(typeof c.compactEnabled === 'boolean', 'compactEnabled: true/false');
  need(typeof c.liveInput === 'boolean', 'liveInput: true/false');
  need(typeof c.compactHook === 'boolean', 'compactHook: true/false');
  const pc = c.preSwitchCompact;
  need(isObj(pc) && typeof pc.enabled === 'boolean' && intIn(pc.minTokens, 0, 2_000_000) && intIn(pc.timeoutSec, 60, 3600), 'preSwitchCompact: enabled true/false · minTokens 0 ~ 2000000 · timeoutSec 60 ~ 3600');
  const pu = c.push;
  need(isObj(pu) && intIn(pu.askDelaySec, 0, 600) && typeof pu.subject === 'string' && /^(mailto:|https:\/\/)\S{3,200}$/.test(pu.subject), 'push: askDelaySec 0 ~ 600 · subject mailto: 또는 https: 주소');
  // 로컬 요청을 받으면서 실제로 세션을 다루는 것은 plan 모드 샌드박스뿐 (SPEC 15: 운영은 tailnet 신원만)
  need(!c.allowLocalUi || c.dryRun === true || planOnly(c.extraClaudeArgs), 'allowLocalUi: dryRun 이거나 extraClaudeArgs 가 plan 모드로만 띄울 때만 (마지막 --permission-mode 가 plan · 권한 건너뛰기 없음)');
  need(typeof c.resumePrompt === 'string' && c.resumePrompt.length > 0 && c.resumePrompt.length <= 2000, 'resumePrompt: 1 ~ 2000자');
  const cp = c.commandPrompts || {};
  for (const k of ['resume', 'finish']) need(typeof cp[k] === 'string' && cp[k].length > 0 && cp[k].length <= 400 && !/[\r\n]/.test(cp[k]), `commandPrompts.${k}: 한 줄 · 1 ~ 400자`);
  const cc = c.cardCommand;
  need(cc === null || (isObj(cc) && typeof cc.slot === 'string' && ID_RE.test(cc.slot) && typeof cc.text === 'string' && cc.text.length <= 400 && !/[\r\n]/.test(cc.text) && cc.text.split('{n}').length === 2), 'cardCommand: null 또는 { slot: 슬롯 id, text: 한 줄 · 400자까지 · {n} 하나 }');
  return p;
}

function validTz(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function readRaw(file, depth = 0, seen = new Set()) {
  const key = path.resolve(file).toLowerCase();
  if (seen.has(key)) throw new ConfigError(file, ['extends 가 돌고 있음']);
  if (depth > 3) throw new ConfigError(file, ['extends 가 너무 깊음']);
  seen.add(key);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (e) {
    throw new ConfigError(file, [e.code === 'ENOENT' ? '파일 없음' : `읽기 실패: ${e.message}`]);
  }
  if (!isObj(raw)) throw new ConfigError(file, ['최상위가 객체가 아님']);
  // extends: 다른 설정 파일을 바탕으로 몇 개만 바꾼다 (경로는 이 파일 기준)
  if (raw.extends !== undefined) {
    if (typeof raw.extends !== 'string' || !raw.extends) throw new ConfigError(file, ['extends: 파일 이름']);
    const base = readRaw(path.resolve(path.dirname(file), raw.extends), depth + 1, seen);
    const { extends: _ext, ...rest } = raw;
    raw = merge(base, rest);
  }
  return raw;
}

/** 경로 값의 ~ (홈 폴더) · %이름% (환경 변수) 를 푼다 — 집 · 회사 PC 에서 같은 설정 파일을 쓰게 (2026-11-26)
 *  모르는 환경 변수는 그대로 둔다 → 절대경로가 아니라서 검사에서 걸린다 */
const PATH_KEYS = ['claudePath', 'claudeHome', 'usageFile', 'workspace', 'dataDir', 'tabShell', 'wtPath'];
function expandPath(v, env = process.env) {
  if (typeof v !== 'string') return v;
  const s = v.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (m, n) => (env[n] !== undefined ? env[n] : m));
  return s === '~' || s.startsWith('~/') || s.startsWith('~\\') ? path.join(os.homedir(), s.slice(1)) : s;
}

/** 파일을 읽어 기본값과 합치고 검사한다. 경로 값은 절대경로로 바꿔 돌려준다 */
function loadConfig(file = resolveConfigPath()) {
  const abs = path.resolve(file); // 래퍼는 다른 폴더(슬롯 폴더)에서 뜨므로 늘 절대경로로 넘긴다
  return buildConfig(readRaw(abs), abs);
}

function buildConfig(raw, file = '(memory)') {
  const c = merge(DEFAULTS, raw);
  for (const k of PATH_KEYS) c[k] = expandPath(c[k]);
  const problems = validate(c);
  if (problems.length) throw new ConfigError(file, problems);
  return Object.freeze({
    ...c,
    root: ROOT,
    configFile: file,
    workspace: path.resolve(c.workspace),
    dataDir: path.resolve(ROOT, c.dataDir),
    claudeHome: c.claudeHome ? path.resolve(c.claudeHome) : path.join(os.homedir(), '.claude'),
  });
}

module.exports = { ROOT, MODEL_KEYS, EFFORTS, MODEL_POLICIES, EFFORT_POLICIES, IDLE_COMPACT, ID_RE, ConfigError, loadConfig, buildConfig, resolveConfigPath, merge, expandPath, isScriptPath };
