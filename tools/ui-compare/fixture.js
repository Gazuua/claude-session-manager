'use strict';
/* 화면 비교용 꾸민 데이터 (실제 세션 · 링크 아님) — 상태 이름 · 창 · 메뉴가 모두 한 번씩 나오게
 * 시각은 고정 (옛 화면 · 새 화면이 같은 「지금」을 본다) */
const NOW = Date.parse('2026-11-12T01:07:14Z'); // 2026-11-12 (목) 10:07 KST
const MIN = 60e3;

const AC = { enabled: true, window: 'auto' };
const OPUS = { model: 'opus', effort: 'max', autocompact: AC };
const FABLE = { model: 'fable', effort: null, autocompact: AC };
const OPUS_UC = { ...OPUS, ultracode: true };
const SONNET_UC = { model: 'sonnet', effort: 'xhigh', autocompact: AC, ultracode: true };

/** 슬롯 화면 상태 하나 (src/engine/views.js slotView 와 같은 필드) */
function slot(order, id, title, over = {}) {
  return {
    id,
    title,
    dir: `proj-${id}`,
    order,
    protected: false,
    model: 'auto',
    effort: 'auto',
    autocompact: AC,
    running: true,
    wrapper: true,
    tab: true,
    legacy: false,
    status: 'idle',
    busy: false,
    version: '2.1.322',
    shell: null,
    shells: null,
    ask: null,
    rc: `https://claude.ai/code/session_00000000MOCK${id}`,
    since: NOW - 90e3,
    startedAt: NOW - 3 * 3600e3,
    verified: true,
    actual: { model: 'Opus 5.5', family: 'opus', effort: 'max', ctx: 433000 + order * 1000, lastAt: NOW - 2 * MIN },
    ctxMax: 1_000_000, // 문맥 막대의 100% (자동 압축 기준 · auto 는 문맥 100만)
    stopped: null,
    target: OPUS,
    launched: OPUS,
    pending: false,
    queued: false,
    manual: false,
    ...over,
  };
}

function status() {
  const slots = [
    slot(1, 'sm', 'session_manager', { protected: true, status: 'busy', busy: true, since: NOW - 40 * MIN, stall: { at: NOW - 18 * MIN, kind: 'reply' }, git: { branch: 'main', detached: false, upstream: 'origin/main', ahead: 2, behind: 0, changed: 3, untracked: 1, conflicts: 0, today: 4 }, today: { work: 211 * MIN, commits: 4, compacts: 2 } }),
    slot(2, 'ask1', 'proj-ask', { group: 'hq', status: 'ask', busy: true, since: NOW - 4 * MIN, ask: { reason: '선택 창' }, git: { branch: 'feat/tray-toast', detached: false, upstream: null, ahead: 0, behind: 0, changed: 0, untracked: 0, conflicts: 0 } }),
    slot(3, 'lim', 'proj-limit', { group: 'hq', status: 'limit', model: 'fable', target: FABLE, launched: FABLE, stopped: { fable: true, t: NOW - 30 * MIN, kind: 'fable', resetsAt: null }, actual: { model: 'Fable 5.2', family: 'fable', effort: null, ctx: 229000, lastAt: NOW - 31 * MIN } }),
    slot(4, 'pend', 'proj-pending', { group: 'hq', status: 'pending', busy: true, pending: true, launched: FABLE, since: NOW - 2 * MIN, ctxMax: 500_000 }),
    slot(5, 'sh', 'proj-shell', {
      status: 'shell',
      busy: true,
      since: NOW - 3 * MIN,
      shell: 'bash · npm run dev -- --port 5173 / powershell · node …/watch.js',
      shells: [
        { pid: 23456, start: '134389200000000001', shell: 'bash', what: 'npm run dev -- --port 5173', since: NOW - 47 * MIN },
        { pid: 23999, start: '134389200000000002', shell: 'powershell', what: 'node …/watch.js --interval 10 --out "…/report.json"', since: NOW - 30e3 },
      ],
    }),
    slot(6, 'off', 'proj-off', { status: 'off', running: false, wrapper: false, tab: false, since: null, actual: null, rc: null, version: null, effort: 'high', autocompact: { enabled: false, window: 'auto' } }),
    slot(7, 'leg', 'proj-legacy', { wrapper: false, legacy: true, manual: true, model: 'sonnet', target: { model: 'sonnet', effort: null, autocompact: AC }, launched: null, idleCompactAt: NOW + 7 * MIN, today: { work: 48 * MIN, commits: 0, compacts: 0 } }),
    slot(8, 'ask2', 'sample_virtual_drums', { group: '앱', model: 'opus', status: 'ask', busy: true, since: NOW - 40e3, ask: { reason: '입력 요청' }, rc: null }),
    // 끝만 다른 20자 이름 + 태그 둘(고정 · Ultracode) + 긴 상태 — 폰 줄에서 이름이 잘리지 않는지 (shot.js clipped · 2026-12-02 리뷰)
    slot(9, 'uc1', 'sample_app_server-w1', { model: 'opus', ultracode: true, target: OPUS_UC, launched: OPUS_UC, since: NOW - 41 * MIN }),
    slot(10, 'uc2', 'sample_app_server-w2', { model: 'sonnet', effort: 'xhigh', ultracode: true, target: SONNET_UC, launched: SONNET_UC, status: 'busy', busy: true, since: NOW - 200 * MIN, stall: { at: NOW - 180 * MIN, kind: 'tool' }, actual: { model: 'Sonnet 5.5', family: 'sonnet', effort: 'xhigh', ctx: 812000, lastAt: NOW - 180 * MIN } }),
  ];
  const cmdsOf = (x) => (!x.running || !x.wrapper || ['limit', 'glimit', 'check', 'off'].includes(x.status) ? [] : x.status === 'ask' ? ['stop'] : x.busy && x.status !== 'shell' ? ['finish', 'stop'] : ['resume']);
  for (const x of slots) x.cmds = cmdsOf(x);
  const count = (s) => slots.filter((v) => v.status === s).length;
  return {
    now: NOW,
    tz: 'Asia/Seoul',
    daemon: { version: '0.0.1', startedAt: NOW - 3 * 3600e3 - 5 * MIN, pid: 1234, dryRun: false, config: 'config.json', claudeVersion: '2.1.322', procCheck: 'ok' },
    updates: { channel: 'latest', installed: '2.1.322', latest: '2.1.330', checkedAt: NOW - MIN, error: null, checking: false, updating: false, outdated: 3 },
    outage: { since: NOW - 12 * MIN, slots: 3, why: ['응답 없음', '과부하'] }, // API 장애 같음 카드 (SPEC 14.12)
    login: { loggedIn: true, expiresAt: NOW + 5 * 86400e3 + 4 * 3600e3, checkedAt: NOW - MIN, error: null, checking: false, level: 'soon' }, // 로그인 만료 카드 (7일 안)
    usage: { fiveHour: { pct: 42, resetsAt: NOW + 2 * 3600e3 + 13 * 60e3 }, sevenDay: { pct: 83, resetsAt: NOW + 2 * 86400e3 + 3 * 3600e3 }, at: NOW - 20e3 }, // 사용량 (SPEC 14.9)
    app: { version: '1.1.0', code: 1001000 }, // 받을 수 있는 안드로이드 앱 (SPEC 14.14)
    modelNames: { fable: 'Fable 5.2', opus: 'Opus 5.5', sonnet: 'Sonnet 5.5' }, // 계열 → 최근에 본 이름 (본 적 없으면 정해 둔 이름)
    pc: { cpu: 23, mem: 71, memUsed: 11.4 * 2 ** 30, memTotal: 16 * 2 ** 30, cores: 16, memHotAt: 0, disks: [{ name: 'C:', total: 931 * 2 ** 30, free: 412 * 2 ** 30 }], at: NOW - 3e3 }, // 이 PC 의 CPU · 메모리 · 디스크 (계기판 · 자원 화면)
    push: { publicKey: 'B' + 'A'.repeat(86), groups: { ask: true, mode: true, usage: true, warn: false }, quiet: { enabled: true, from: 23, to: 8, keep: 'ask', now: false }, devices: [{ id: 'a1b2c3d4e5f6', kind: 'app', live: true, name: 'Android · 앱', at: NOW - 3600e3 }, { id: '0123456789ab', name: 'Android · Chrome', backup: true, at: NOW - 86400e3 }, { id: 'ba9876543210', name: 'Windows · Edge', at: NOW - 2 * 86400e3 }], askDelaySec: 30 }, // 폰 알림 (SPEC 14.8)
    mode: {
      mode: 'opus',
      models: ['fable', 'opus', 'sonnet'],
      fallback: 'opus',
      fallbacks: ['opus', 'sonnet'],
      autoSwitch: true,
      since: NOW - 23 * 3600e3,
      reason: 'auto-limit',
      fableBlockedUntil: Date.parse('2026-11-14T04:00:00Z'),
      blocked: true,
      limited: true,
      returnDue: false,
      lastLimit: { slot: 'lim', t: NOW - 23 * 3600e3, resetsAt: Date.parse('2026-11-14T04:00:00Z'), rateLimitType: 'seven_day', rule: 'text' },
      lastProbe: null,
      nextProbeAt: null,
      probing: false,
    },
    settings: { resumePromptOnBoot: true, resumeOnRestart: 'cut', fableReset: { weekday: 6, time: '13:00' }, probeRetryMinutes: 15, idleDebounceSec: 45 },
    limits: [{ kind: 'fable', until: Date.parse('2026-11-14T04:00:00Z'), slots: 1 }], // 지금 걸려 있는 계정 한도 (이상 구역의 한 줄 · SPEC 7.7)
    slots,
    counts: { ask: count('ask'), busy: count('busy'), shell: count('shell'), idle: count('idle'), pending: slots.filter((v) => v.pending).length, off: count('off'), limit: count('limit') + count('glimit') },
    legacy: slots.filter((v) => v.legacy).length,
    cutover: { pending: false, requestedAt: null, running: false },
    missing: slots.filter((v) => !v.tab).length,
    caps: { actions: true, compact: true, cutover: true },
    access: 'tailscale',
  };
}

function events() {
  const rows = [
    ['system', 'info', '시작', null, 'v0.0.1 · 실제 · 슬롯 8'],
    ['restart', 'info', '띄우기 안 함', null, '같은 로그인'],
    ['system', 'warn', '프로세스 확인 실패', null, 'powershell busy'],
    ['switch', 'warn', 'Fable 한도', 'lim', '복귀 2026-11-14 (토) 13:00 · text'],
    ['switch', 'info', '전환 · Fable → Opus', null, '자동 · 세션 5개'],
    ['restart', 'info', '재시작', 'pend', 'Opus · max · 이어서 진행'],
    ['settings', 'info', '설정', 'leg', '모델 Sonnet · 쉴 때'],
    ['system', 'info', '백그라운드 셸', 'sh', 'bash · npm run dev -- --port 5173'],
    ['system', 'info', '답 대기', 'ask1', '선택 창'],
    ['restart', 'info', '작업 재개', 'sh', ''],
  ];
  const out = [];
  for (let i = 0; i < 30; i++) {
    const [kind, level, action, slotId, text] = rows[i % rows.length];
    out.push({ t: NOW - i * 7 * MIN, id: (0xa00000000 + i).toString(16).padStart(10, '0'), level, kind, action, ...(slotId ? { slot: slotId } : {}), ...(text ? { text } : {}) });
  }
  return { events: out };
}

function folders() {
  const s = status().slots;
  return {
    managed: s.map((v) => ({ id: v.id, title: v.title, dir: v.dir, order: v.order, protected: v.protected })),
    candidates: [
      { dir: 'new-proj', name: 'new-proj' },
      { dir: 'tools', name: 'tools' },
    ],
    max: 12,
  };
}

/** POST 응답: 셸 종료 = 409 · Fable 복귀(강제 아님) = probe 막힘 · 나머지 = ok */
function postReply(p, body) {
  if (p.endsWith('/shell-kill')) return [409, { error: '이미 끝남' }];
  if (p === '/api/mode' && body && body.target === 'fable' && !body.force) return [409, { error: 'probe', probe: 'blocked' }];
  return [200, { ok: true }];
}

/** 자원 화면 값 (/api/pc · SPEC 14.15) — 상태에서 꾸민다: 떠 있는 세션마다 쓰는 양 · 이름으로 묶은 프로세스 · 지난 1시간 */
const USE = [
  [3.1, 1.8],
  [0.6, 1.3],
  [1.4, 1.1],
  [0, 0.9],
  [0, 0.7],
  [0.2, 0.6],
  [0, 0.6],
];
function usageOf(st) {
  const out = {};
  st.slots.filter((v) => v.running).forEach((v, i) => {
    const [cpu, gb] = USE[i % USE.length];
    out[v.id] = { cpu, mem: gb * 2 ** 30 };
  });
  return out;
}
function resOf(st) {
  const pc = st.pc || { cpu: 23, mem: 43, memUsed: 6.9 * 2 ** 30, memTotal: 16 * 2 ** 30, cores: 16, memHotAt: 0, disks: [{ name: 'C:', total: 931 * 2 ** 30, free: 412 * 2 ** 30 }], at: st.now };
  const usage = usageOf(st);
  const list = Object.values(usage);
  const wave = (i, base, amp, k) => Math.max(0, Math.min(100, Math.round(base + amp * Math.sin(i / k) + (amp / 2) * Math.sin(i / 2.3))));
  const procs = [
    ['chrome', 24, 4.2, 2.9],
    ['node', 31, 3.8, 2.6],
    ['claude', 7, 1.9, 2.2],
    ['Code', 12, 0.8, 1.7],
    ['MsMpEng', 1, 0.3, 0.6],
    ['explorer', 1, 0.1, 0.4],
    ['pwsh', 9, 0, 0.4],
    ['WindowsTerminal', 1, 0.2, 0.3],
    ['dwm', 1, 0.6, 0.2],
    ['SearchIndexer', 1, 5.4, 0.1],
    ['tailscaled', 1, 0, 0.1],
  ].map(([name, n, cpu, gb]) => ({ name, n, cpu, mem: gb * 2 ** 30 }));
  return {
    pc: { ...pc, gpu: { pct: 12, mem: 1.5 * 2 ** 30 }, net: { rx: 1.2 * 2 ** 20, tx: 80 * 1024 } },
    hist: { step: 30, end: Math.floor(st.now / 30000) * 30000, cpu: Array.from({ length: 120 }, (_, i) => (i < 6 ? null : wave(i, pc.cpu || 20, 12, 7))), mem: Array.from({ length: 120 }, (_, i) => (i < 6 ? null : wave(i, pc.mem - 2, 2, 19))) },
    slotUse: usage,
    rest: { cpu: Math.max(0, Math.round((pc.cpu - list.reduce((a, u) => a + u.cpu, 0)) * 10) / 10), mem: Math.max(0, pc.memUsed - list.reduce((a, u) => a + u.mem, 0)) },
    procs,
    at: st.now,
  };
}

module.exports = { status, events, folders, postReply, NOW, slot, resOf, usageOf };
