'use strict';
/* README 화면 사진용 꾸민 데이터 (실제 세션 · 폴더 아님) — node tools/ui-compare/server.js demo <포트>
 * 흔한 쓰임새처럼: Fable 한도에 걸려 Opus 로 넘어간 뒤 · 답 대기 · 백그라운드 셸 · 설정 바꿈 대기 · 꺼 둔 세션 · 여러 단계 폴더 */
const fx = require('./fixture.js');

const { NOW, slot } = fx;
const MIN = 60e3;
const AC = { enabled: true, window: 'auto' };
const OPUS = { model: 'opus', effort: 'max', autocompact: AC };
const FABLE = { model: 'fable', effort: null, autocompact: AC };
const SONNET = { model: 'sonnet', effort: null, autocompact: AC };
const opus = (ctx, ago) => ({ model: 'Opus 5.5', family: 'opus', effort: 'max', ctx, lastAt: NOW - ago });

function slots() {
  const list = [
    slot(1, 'sm', 'session_manager', { dir: 'claude-session-manager', protected: true, status: 'busy', busy: true, since: NOW - 6 * MIN, actual: opus(182000, 20e3), git: { branch: 'main', detached: false, upstream: 'origin/main', ahead: 1, behind: 0, changed: 3, untracked: 0, conflicts: 0, today: 4 }, today: { work: 151 * MIN, commits: 4, compacts: 1 } }),
    slot(2, 'web', 'web', { dir: 'shop/web', status: 'busy', busy: true, since: NOW - 14 * MIN, actual: opus(512000, 40e3), git: { branch: 'feat/cart', detached: false, upstream: 'origin/feat/cart', ahead: 0, behind: 0, changed: 6, untracked: 0, conflicts: 0, today: 2 }, today: { work: 96 * MIN, commits: 2, compacts: 0 } }),
    slot(3, 'api', 'api', { dir: 'shop/api', status: 'ask', busy: true, since: NOW - 3 * MIN, ask: { reason: '선택 창' }, actual: opus(305000, 3 * MIN), git: { branch: 'main', detached: false, upstream: 'origin/main', ahead: 0, behind: 0, changed: 1, untracked: 0, conflicts: 0, today: 1 }, today: { work: 42 * MIN, commits: 1, compacts: 0 } }),
    slot(4, 'mobile', 'mobile', {
      dir: 'shop/mobile',
      status: 'shell',
      busy: true,
      since: NOW - 25 * MIN,
      shell: 'bash · npm run dev -- --port 5173',
      shells: [{ pid: 23456, start: '134389200000000001', shell: 'bash', what: 'npm run dev -- --port 5173', since: NOW - 25 * MIN }],
      actual: opus(241000, 25 * MIN),
    }),
    slot(5, 'docs', 'docs-site', { dir: 'docs-site', since: NOW - 40 * MIN, actual: opus(98000, 40 * MIN) }),
    slot(6, 'infra', 'infra', { dir: 'infra', status: 'pending', busy: true, pending: true, launched: FABLE, since: NOW - 2 * MIN, actual: { model: 'Fable 5.2', family: 'fable', effort: null, ctx: 377000, lastAt: NOW - 2 * MIN } }),
    slot(7, 'data', 'data-pipeline', { dir: 'data-pipeline', model: 'sonnet', target: SONNET, launched: SONNET, since: NOW - 52 * MIN, actual: { model: 'Sonnet 5.5', family: 'sonnet', effort: null, ctx: 64000, lastAt: NOW - 52 * MIN } }),
    slot(8, 'blog', 'blog', { dir: 'blog', status: 'off', running: false, wrapper: false, parked: true, since: null, actual: null, rc: null, version: null, target: OPUS, launched: null }),
  ];
  const cmdsOf = (x) => (!x.running || !x.wrapper || x.status === 'off' ? [] : x.status === 'ask' ? ['stop'] : x.busy && x.status !== 'shell' ? ['finish', 'stop'] : ['resume']);
  for (const x of list) x.cmds = cmdsOf(x);
  return list;
}

function status() {
  const base = fx.status();
  const list = slots();
  const count = (s) => list.filter((v) => v.status === s).length;
  return {
    ...base,
    daemon: { ...base.daemon, claudeVersion: '2.1.332', workspace: 'C:\\Users\\dev\\.workspace' },
    updates: { channel: 'latest', installed: '2.1.332', latest: '2.1.332', checkedAt: NOW - 5 * MIN, error: null, checking: false, updating: false, outdated: 0 },
    outage: null,
    login: { loggedIn: true, expiresAt: NOW + 25 * 86400e3, checkedAt: NOW - 5 * MIN, error: null, checking: false, level: null },
    usage: { fiveHour: { pct: 31, resetsAt: NOW + 3 * 3600e3 + 20 * 60e3 }, sevenDay: { pct: 64, resetsAt: NOW + 1 * 86400e3 + 9 * 3600e3 }, at: NOW - 15e3 },
    push: { publicKey: 'B' + 'A'.repeat(86), groups: { ask: true, mode: true, usage: true, warn: true }, quiet: { enabled: false, from: 23, to: 8, keep: 'ask', now: false }, devices: [{ id: '0123456789ab', name: 'Android · Chrome', at: NOW - 86400e3 }], askDelaySec: 30 },
    mode: { ...base.mode, since: NOW - 2 * 3600e3, lastLimit: { ...base.mode.lastLimit, slot: 'web', t: NOW - 2 * 3600e3 } },
    slots: list,
    counts: { ask: count('ask'), busy: count('busy'), shell: count('shell'), idle: count('idle'), pending: list.filter((v) => v.pending).length, off: count('off'), limit: 0 },
    legacy: 0,
    missing: list.filter((v) => !v.tab).length,
  };
}

function events() {
  const rows = [
    ['system', 'info', '답 대기', 'api', '선택 창'],
    ['settings', 'info', '설정', 'infra', '모델 자동 · 쉴 때'],
    ['system', 'info', '백그라운드 셸', 'mobile', 'bash · npm run dev -- --port 5173'],
    ['restart', 'info', '재시작', 'web', 'Opus · max · 이어서 진행'],
    ['restart', 'info', '재시작', 'docs', 'Opus · max'],
    ['switch', 'info', '전환 · Fable → Opus', null, '자동 · 세션 6개'],
    ['switch', 'warn', 'Fable 한도', 'web', '복귀 2026-11-14 (토) 13:00 · text'],
    ['settings', 'info', '끄기', 'blog', ''],
    ['system', 'info', '시작', null, 'v0.0.1 · 실제 · 슬롯 8'],
  ];
  return {
    events: rows.map(([kind, level, action, slotId, text], i) => ({ t: NOW - (i * 11 + 1) * MIN, id: (0xb00000000 + i).toString(16).padStart(10, '0'), level, kind, action, ...(slotId ? { slot: slotId } : {}), ...(text ? { text } : {}) })),
  };
}

/** 폴더 나무: [이름, 하위 폴더 있음, 지난 대화 있음] */
const TREE = {
  '': [['blog', 0, 1], ['claude-session-manager', 0, 1], ['data-pipeline', 0, 1], ['docs-site', 0, 1], ['infra', 1, 1], ['playground', 0, 0], ['shop', 1, 0]],
  shop: [['admin', 0, 1], ['api', 0, 1], ['mobile', 1, 1], ['web', 1, 1]],
};

function foldersAt(parent = '') {
  const list = slots();
  const managed = new Set(list.map((v) => v.dir.toLowerCase()));
  const children = (TREE[parent] || []).map(([name, sub, conv]) => {
    const dir = parent ? `${parent}/${name}` : name;
    return { name, dir, managed: managed.has(dir.toLowerCase()), sub: !!sub, conversation: !!conv };
  });
  return {
    managed: list.map((v) => ({ id: v.id, title: v.title, dir: v.dir, order: v.order, protected: v.protected })),
    parent,
    children,
    candidates: children.filter((c) => !c.managed).map((c) => ({ name: c.name, dir: c.dir })),
    max: 12,
  };
}

const folders = () => foldersAt('');

module.exports = { status, events, folders, foldersAt, postReply: fx.postReply, NOW };
