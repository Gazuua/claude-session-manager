'use strict';
/* 시험용 감시(Monitor) — 바깥과 닿는 함수는 모두 가짜다
 * 끄기 · 종료 코드 0 · 콘솔 입력 · 탭 띄우기 · 프로세스 조회 · Fable 확인(probe) · 업데이트 — 시험이 실제 프로세스를 끄거나
 * 실제 탭에 입력하거나 wt.exe · claude 를 부르는 일이 구조적으로 없게 한다 (시험이 실제 세션을 건드리지 않게)
 * 시험 파일은 new Monitor( 를 직접 쓰지 않고 이것으로만 만든다 (test/safety.test.js 가 지킨다)
 * 부른 것은 calls 에 남는다: kills · zeros · inputs · launches · probes · stops(멈춘 백그라운드 작업) · saves */
const path = require('node:path');
const { buildConfig } = require('../src/config.js');
const { initSlots } = require('../src/slots.js');
const { initialState } = require('../src/engine/state.js');
const { EventLog } = require('../src/lib/store.js');
const { Monitor } = require('../src/engine/monitor.js');
const { liveKey } = require('../src/claude/registry.js');
const { fakeHome, tmp } = require('./helpers.js');

const T_DEFAULT = Date.parse('2026-11-12T00:00:00Z');
// 바깥과 닿는 Monitor 인자 — 여기서 모두 가짜로 채운다 (safety.test.js 가 이 목록을 확인한다)
const OUTWARD = ['kill', 'endZero', 'input', 'command', 'reset', 'launch', 'procQuery', 'procTable', 'probe', 'updater', 'auth', 'pushSend', 'focus', 'arrange', 'bgStop'];

/**
 * @param t          node:test 의 t (임시 폴더 정리)
 * @param o.slots    defaultSlots (기본: a · b)
 * @param o.config   buildConfig 에 더 넣을 것 (dryRun · workspace 등 · 기본 workspace 는 시험마다 새 임시 폴더 — 전에는 C:\w 하나라 동시에 도는 시험 파일들이 같은 폴더 설정 파일을 써서 가끔 깨졌다)
 * @param o.cfg      이미 만든 설정 (config 대신 · 래퍼 시험처럼 설정 파일이 필요할 때)
 * @param o.slotList 이미 만든 슬롯 목록 (없으면 initSlots(cfg))
 * @param o.home     가짜 ~/.claude (없으면 새로)
 * @param o.now      시작 시각 (realClock 이면 쓰지 않음)
 * @param o.realClock 실제 시계 (래퍼 · 가짜 claude 같은 실제 프로세스와 같이 도는 시험)
 * @param o.state    처음 상태 (initialState 위에 덮음)
 * @param o.ppid     (pid) => 부모 pid (생존 확인 결과 · 기본 1)
 * @param o.fresh    데몬이 처음 뜬 것처럼 (기록만 보고 모드를 정함)
 * 그 밖의 키는 Monitor 인자로 그대로 (procQuery · kill · persist … 를 시험에 맞게 바꿀 때)
 */
function makeMonitor(
  t,
  { slots = [{ id: 'a', title: 'a', dir: 'a' }, { id: 'b', title: 'b', dir: 'b' }], config = {}, cfg: given = null, slotList = null, home = null, now: t0 = T_DEFAULT, realClock = false, state: st = {}, ppid = () => 1, fresh = false, ...over } = {},
) {
  const h = home || (given ? given.claudeHome : fakeHome(t));
  const cfg = given || buildConfig({ workspace: tmp(t, 'csm-ws-'),claudeHome: h, dataDir: tmp(t, 'csm-kit-'), defaultSlots: slots, liveInput: false, compactHook: false, ...config }); // 명령 넣기(SPEC 8.3)는 그 시험만 켠다 (test/live.test.js) — 나머지는 다시 띄우는 길을 본다
  let now = t0;
  const clock = realClock ? Date.now : () => now;
  const events = new EventLog(path.join(cfg.dataDir, 'events.jsonl'), { now: clock });
  const state = Object.assign(initialState(clock()), st);
  const calls = { kills: [], zeros: [], inputs: [], resets: [], launches: [], probes: [], focuses: [], stops: [], saves: 0 };
  const mon = new Monitor({
    cfg,
    slots: slotList || initSlots(cfg),
    state,
    fresh,
    events,
    liveness: { lastError: null, check: async (es) => new Map(es.map((e) => [liveKey(e), { alive: true, verified: true, ppid: ppid(e.pid) }])) },
    now: clock,
    persist: () => {
      calls.saves++;
    },
    kill: async (pid) => {
      calls.kills.push(pid);
    },
    endZero: async (pid, start) => {
      calls.zeros.push([pid, start]);
    },
    input: async (pid, opts) => {
      calls.inputs.push([pid, opts]);
    },
    command: async (pid, opts) => {
      calls.inputs.push([pid, opts]);
      return 'sent'; // 결과를 화면에서 못 봤다 → 기록의 결과 줄을 기다린다 (done 은 그 시험이 바꿔 넣는다)
    },
    reset: async (pid) => {
      calls.resets.push(pid);
    },
    launch: async (c, list) => {
      calls.launches.push(list.map((s) => s.id));
      return { dryRun: c.dryRun, args: [] };
    },
    procQuery: async () => new Map(),
    procTable: async () => new Map(),
    probe: async () => {
      calls.probes.push(clock());
      return { result: 'unknown', detail: 'test', ms: 0, at: clock() };
    },
    updater: null,
    auth: null,
    pushSend: null,
    focus: async (title) => (calls.focuses.push(title), 'ok'),
    arrange: null,
    bgStop: async (job) => {
      calls.stops.push(job);
    },
    ...over,
  });
  mon.kick = () => {}; // 시험에서는 점검을 직접 부른다
  mon.wake = () => {}; // 조금 뒤 점검(재시작기의 깨우기)도 — 진짜 타이머를 걸지 않는다
  return { mon, cfg, home: h, events, state, calls, ws: cfg.workspace, setNow: (v) => (now = v), getNow: clock };
}

module.exports = { makeMonitor, OUTWARD, T_DEFAULT };
