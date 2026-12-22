#!/usr/bin/env node
'use strict';
/* 관리 세션 탭 띄우기 (SPEC 17 · 워크스페이스의 claude-all.bat 이 부른다): 안 떠 있는 슬롯을 슬롯 순서대로 탭으로
 * - 폴더 · 순서 · 슬롯 설정은 세션 매니저의 것(data/slots.json)을 쓴다 — 슬롯을 넣고 빼도 배치 파일은 고칠 일이 없다
 * - 데몬이 떠 있으면 데몬에게 맡긴다 (대시보드 「빠진 세션 띄우기」와 같다 · 로그 · 상태가 한곳에 남는다)
 * - 데몬이 꺼져 있으면 직접 띄운다 — 탭은 데몬 없이도 돈다 (탭이 실행 계획을 혼자 정한다 · SPEC 10)
 * - 이미 떠 있는 세션(관리 탭 · 기존 탭)과 claude 를 끄고 프롬프트에 있는 셸 탭은 건드리지 않는다 · 아무것도 끄지 않는다
 * - 대시보드에서 꺼 둔 세션(slots.json 의 parked · SPEC 12.4)도 탭 자리는 연다 — 탭이 스스로 claude 를 띄우지 않고 기다린다 (켜기로 뜬다)
 * - 슬롯 목록이 없으면 띄우지 않는다 (설정의 기본 목록은 처음 한 번 쓰는 씨앗이라 지금 구성과 다를 수 있다)
 *   node bin/open-tabs.js --config <설정>              띄우기
 *   node bin/open-tabs.js --config <설정> --dry-run    띄울 것만 보여 준다 (데몬에게 묻지 않고 이 PC 에서 본다) */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { loadConfig, resolveConfigPath } = require('../src/config.js');
const { readToken, readJson } = require('../src/lib/store.js');
const { normDir } = require('../src/lib/paths.js');
const { loadSlots, slotPath } = require('../src/slots.js');
const { readSessionFiles } = require('../src/claude/registry.js');
const { pidExists, queryProcesses } = require('../src/win/proc.js');
const { launchTabs } = require('../src/win/launcher.js');

const SHELL_NAME = /^(pwsh|powershell)(\.exe)?$/i;
const NODE_NAME = /^node(\.exe)?$/i;

/** 데몬에게 「빠진 세션 띄우기」 — 꺼져 있으면 { down: true } */
function askDaemon(cfg, token, timeoutMs = 90_000) {
  return new Promise((resolve) => {
    const data = Buffer.from('{}');
    const req = http.request(
      { host: '127.0.0.1', port: cfg.port, path: '/internal/launch-missing', method: 'POST', timeout: timeoutMs, headers: { Host: `127.0.0.1:${cfg.port}`, 'Content-Type': 'application/json', 'Content-Length': data.length, 'X-CSM-Token': token } },
      (res) => {
        let s = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (s += d));
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve({ error: `HTTP ${res.statusCode}` });
          try {
            resolve({ ok: JSON.parse(s) });
          } catch {
            resolve({ error: '응답 형식' });
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', (e) => resolve(e.code === 'ECONNREFUSED' ? { down: true } : { error: e.code || 'error' }));
    req.end(data);
  });
}

/** 탭이 살아 있는지: 상태에 적힌 탭의 첫 프로세스(셸 · 래퍼)가 그 이름 · 그 시작 시각으로 있으면 — 모르면 있는 것으로 본다 (두 번 띄우지 않게) */
async function liveTabs(slots, state, { query, exists }) {
  const want = [];
  for (const s of slots) {
    const st = (state && state.slots && state.slots[s.id]) || {};
    if (Number.isInteger(st.shellPid)) want.push([s.id, st.shellPid, st.shellStart, SHELL_NAME]);
    if (Number.isInteger(st.wrapperPid)) want.push([s.id, st.wrapperPid, st.wrapperStart, NODE_NAME]);
  }
  const alive = want.filter(([, pid]) => exists(pid));
  if (!alive.length) return new Set();
  let got = null;
  try {
    got = await query(alive.map(([, pid]) => pid));
  } catch {
    // 못 물으면 pid 가 있는 것만으로 본다
  }
  const live = new Set();
  for (const [id, pid, start, name] of alive) {
    const r = got && got.get(pid);
    if (!got || (r && name.test(r.name) && (!start || r.start === start))) live.add(id);
  }
  return live;
}

/** 데몬 없이: 떠 있는 세션(그 폴더의 대화형 claude) · 살아 있는 탭이 없는 슬롯 — 슬롯 순서대로 (꺼 둔 세션도 탭 자리) */
async function pickMissing(cfg, slots, state, { sessions, query, exists }) {
  const liveDirs = new Set(
    sessions()
      .filter((e) => e.entrypoint === 'cli' && e.kind !== 'bg' && !e.spare && exists(e.pid)) // 백그라운드 세션 · 미리 띄워 둔 빈 세션은 탭이 아니다 (데몬과 같게 · 2026-12-22 리뷰)
      .map((e) => normDir(e.cwd)),
  );
  const tabs = await liveTabs(slots, state, { query, exists });
  const up = [];
  const missing = [];
  for (const s of slots) (liveDirs.has(normDir(slotPath(cfg, s))) || tabs.has(s.id) ? up : missing).push(s);
  return { up, missing };
}

const names = (list) => list.map((s) => s.title).join(' ');

/** @returns 종료 코드 (0 · 1 오류 · 2 사용법) */
async function run(argv, { cfg = null, out = (s) => console.log(s), ask = askDaemon, launch = launchTabs, sessions = null, query = queryProcesses, exists = pidExists } = {}) {
  const opts = argv.filter((a) => a.startsWith('--'));
  const known = new Set(['--config', '--dry-run']);
  const bad = opts.filter((a) => !known.has(a));
  if (bad.length) {
    out(`모르는 옵션 · ${bad.join(' ')}`);
    out('사용: node bin/open-tabs.js --config <설정> [--dry-run]');
    return 2;
  }
  const dry = argv.includes('--dry-run');
  let c = cfg;
  try {
    c = c || loadConfig(resolveConfigPath(argv));
  } catch (e) {
    out(`설정 오류 · ${e.message}`);
    return 1;
  }
  if (!fs.existsSync(path.join(c.dataDir, 'slots.json'))) {
    out(`슬롯 목록 없음 · ${path.join(c.dataDir, 'slots.json')}`);
    return 1;
  }
  let slots;
  try {
    slots = loadSlots(c).slots;
  } catch (e) {
    out(`슬롯 목록 오류 · ${e.message}`);
    return 1;
  }
  const readSessions = sessions || (() => readSessionFiles(c.claudeHome).entries);
  const look = () => pickMissing(c, slots, readJson(path.join(c.dataDir, 'state.json'), null), { sessions: readSessions, query, exists });

  if (dry) {
    const { up, missing } = await look();
    out(missing.length ? `띄울 것 · ${names(missing)}` : '모두 떠 있음');
    if (up.length) out(`떠 있음 · ${names(up)}`);
    return 0;
  }

  const token = readToken(c.dataDir);
  const r = token ? await ask(c, token) : { down: true };
  if (r.error) {
    out(`Session Manager 응답 오류 · ${r.error} · 띄우지 않음`);
    return 1;
  }
  if (r.ok) {
    const byId = new Map(slots.map((s) => [s.id, s]));
    const got = (r.ok.launched || []).map((id) => byId.get(id) || { title: id });
    out(r.ok.dryRun ? `dry-run · ${(r.ok.would || []).join(' ') || '띄울 것 없음'}` : got.length ? `띄움 · ${names(got)}` : '모두 떠 있음');
    if (r.ok.legacy) out(`기존 탭 ${r.ok.legacy}개 · 대시보드 세션 → 전체 → 기존 탭 교체`);
    return 0;
  }
  // 데몬이 꺼져 있다 — 직접 띄운다
  const { up, missing } = await look();
  if (!missing.length) {
    out('Session Manager 꺼짐 · 모두 떠 있음');
    return 0;
  }
  try {
    const l = await launch(c, missing);
    out(`Session Manager 꺼짐 · ${l.dryRun ? 'dry-run · ' : ''}띄움 · ${names(missing)}`);
  } catch (e) {
    out(`띄우기 실패 · ${e.code || e.message}`);
    return 1;
  }
  if (up.length) out(`떠 있음 · ${names(up)}`);
  return 0;
}

if (require.main === module) {
  run(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (e) => {
      console.log(`오류 · ${e && e.message}`);
      process.exitCode = 1;
    },
  );
}

module.exports = { run, pickMissing, liveTabs, askDaemon };
