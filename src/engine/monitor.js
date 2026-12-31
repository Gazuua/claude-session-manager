'use strict';
/* 감시 (SPEC 5 · 7.5 · 14.2): 데몬의 중심 — 점검 한 번(tick)을 차례대로 돌리고 기능 모듈을 묶는다
 * 점검 한 번 = 세션 목록 → 생존 확인 → 슬롯 짝짓기 (탭의 세션 · 백그라운드로 넘어간 대화) → 셸 · 답 대기 → 기록 새 줄 → 모드 · 사용량 → 화면용 묶음 · 알림
 *            → 기존 탭 교체 → 탭 다시 만들기 → 재시작기 → 셸 탭 깨우기
 * 기능 모듈은 이 객체(m)의 cfg · slots · state · events 를 같이 쓴다 (데몬 하나 · 점검은 한 번에 하나 — 겹쳐 돌지 않는다)
 *   records.js       기록 따라가기 · 한도 감지       mode.js       자동 · 수동 전환
 *   wrappers.js      래퍼(bin/tab.js)와 주고받기     restarter.js  재시작 대기열
 *   slot-actions.js  설정 · 재시작 · 빼기 · 추가     slot-power.js 켜기 · 끄기
 *   cutover.js       기존 탭 교체                    recreate.js   탭 다시 만들기
 *   nudge.js         셸 탭 깨우기
 *   shells.js        백그라운드 셸                   asks.js       답 대기
 *   commands.js      작업 명령                       updates.js    Claude Code 업데이트
 *   snapshot.js      화면용 묶음 (views.js 를 씀)    login.js      로그인 만료
 *   notify.js        폰 알림 (Web Push)              usage.js      5시간 · 주간 한도
 *   stall.js         멈춘 세션                       git.js        세션 폴더의 git 상태
 *   outage.js        API 장애 묶기                   pace.js       점검 당기기 (지금 · 조금 뒤)
 *   hooks.js         압축 중 알기 (Claude Code 훅)
 * 밖(server/api.js · daemon.js)에서 부르는 메서드는 monitor-api.js (Monitor 가 이어받는다) — 모드 · 알림은 API 가 monitor.mode · monitor.notify 를 바로 부른다 */
const { readSessionFiles, readSessionFile, lastingErrors, liveKey, matchSlots } = require('../claude/registry.js');
const { launchTabs } = require('../win/launcher.js');
const { queryProcesses, processTable } = require('../win/proc.js');
const { killTree, exitZero } = require('../win/kill.js');
const { stopJob } = require('../claude/jobs.js');
const { chainOf } = require('../claude/projects.js');
const { sendInput, sendCommand, resetConsole } = require('../win/console-input.js');
const { Live } = require('./live.js');
const { focusTab } = require('../win/focus.js');
const { TabOrder } = require('./tab-order.js');
const { saveState, StateSaver, resumeOnRestart } = require('./state.js');
const { MonitorApi } = require('./monitor-api.js');
const { viewOf, buildSnapshot } = require('./snapshot.js');
const { Restarter } = require('./restarter.js');
const { StuckWatch } = require('./stuck.js');
const { ModeEngine } = require('./mode.js');
const { Records } = require('./records.js');
const { Wrappers } = require('./wrappers.js');
const { SlotActions } = require('./slot-actions.js');
const { SlotPower } = require('./slot-power.js');
const { Cutover } = require('./cutover.js');
const { Recreate } = require('./recreate.js');
const { ShellWatch } = require('./shells.js');
const { AskWatch } = require('./asks.js');
const { Commands } = require('./commands.js');
const { UpdateManager } = require('./updates.js');
const { LoginWatch } = require('./login.js');
const { Notifier } = require('./notify.js');
const { Pacer } = require('./pace.js');
const { UsageWatch } = require('./usage.js');
const { StallWatch } = require('./stall.js');
const { GitWatch } = require('./git.js');
const { OutageWatch } = require('./outage.js');
const { Nudger } = require('./nudge.js');
const { HookWatch } = require('./hooks.js');

const PROC_FAIL_MS = 30_000; // 프로세스 확인이 이만큼 이어서 실패하면 경고
const WARN_HOLD_MS = 60_000; // 풀린 경고: 이만큼 다시 안 나면 지운다 (한두 점검 잠깐 안 보인 것은 이어진 것으로)
const FRESH_MS = 900; // 화면이 읽을 때: 마지막 점검이 이보다 오래됐으면 지금 한 번 (화면의 읽기 주기는 1초부터 · SPEC 14.5)
const FRESH_WAIT_MS = 300; // 그 점검을 기다리는 시간 — 넘으면 가진 것으로 답한다 (프로세스 조회가 낀 점검은 0.8초쯤)

class Monitor extends MonitorApi {
  constructor({ cfg, slots, state, fresh, events, liveness, now = Date.now, persist = (st) => saveState(cfg, st), version = '0.0.0', launch = launchTabs, procQuery = queryProcesses, procTable = processTable, kill = killTree, endZero = exitZero, probe, readSession = readSessionFile, updater = null, auth = null, pushSend = null, input = sendInput, command = sendCommand, reset = resetConsole, focus = focusTab, arrange = null, bgStop = (job) => stopJob(cfg, job) }) {
    super();
    this.cfg = cfg;
    this.slots = slots;
    this.state = state;
    this.fresh = fresh; // 데몬이 뜬 뒤 첫 점검 전 — 그때는 기록만 보고 모드를 정한다
    this.events = events;
    this.liveness = liveness;
    this.now = now;
    this.warned = new Map(); // 경고 key → 마지막으로 난 때 (warnOnce · clearWarns)
    // 상태 파일 쓰기: 바뀌었을 때만 · 점검마다 바뀌는 값만 바뀌었으면 15초에 한 번 (state.js) · 써지면 저장 실패는 풀린 것
    const write = (st) => {
      persist(st);
      this.clearWarns('save:');
    };
    this.saver = new StateSaver({ write, now, onError: (e) => this.warnOnce(`save:${e.code}`, { kind: 'system', action: '상태 저장 실패', text: e.code || '' }) });
    this.version = version;
    // 바깥과 닿는 함수 (테스트는 가짜를 넘긴다)
    // 탭 띄우기 (win/launcher.js) — 띄운 때를 슬롯마다 적어 둔다 (그 탭이 데몬에 닿기 전: 켜는 중 · 또 띄우지 않게 · 그 사이에 끄면 닿자마자 닫히게)
    //   켜기 · 빠진 세션 띄우기(재부팅 · 배치) · 폴더 추가 · 기존 탭 교체 · 탭 다시 만들기 — 모두 이것을 거친다 (코드 리뷰 2026-11-26)
    this.launchedAt = new Map(); // slot → 띄운 때 (재시작기가 뜨면 · 1분 지나면 지운다)
    this.launch = async (c, list) => {
      const t = this.now();
      for (const s of list) this.launchedAt.set(s.id, t);
      try {
        const r = await launch(c, list);
        if (r && r.dryRun) for (const s of list) this.launchedAt.delete(s.id); // 실제로 띄우지 않았다
        else this.tabOrder.want(); // 새 탭은 창 맨 끝에 붙는다 → 뜨면 제자리로
        return r;
      } catch (e) {
        for (const s of list) this.launchedAt.delete(s.id);
        throw e;
      }
    };
    this.convCache = new Map(); // 폴더 → { at, conv } — 꺼진 세션의 「새 대화로 켜기」를 보일지 (기록 폴더를 훑는 일이라 1분에 한 번)
    this.procQuery = procQuery; // 프로세스 몇 개 (win/proc.js)
    this.procTable = procTable; // 프로세스 표 전체 (셸 찾기)
    this.readSession = readSession; // 세션 파일 하나 (claude/registry.js · 끌 대상 확인)
    // 끄기 (win/kill.js): 끌 대상 확인을 거친 pid 만 넘긴다 — 끄는 모듈(재시작기 · 켜고 끄기 · 다시 만들기 · 교체 · 셸 종료)이 모두 이것을 쓴다
    this.killFn = kill; // 그 프로세스와 그 아래 (taskkill /T /F)
    this.endZeroFn = endZero; // 기존 탭의 cmd 를 종료 코드 0 으로 (기존 탭 교체 · WT 가 탭을 닫는다)
    this.bgStopFn = bgStop; // 백그라운드로 넘어간 대화 멈추기 (claude/jobs.js — claude stop · 멈출 대상 확인은 win/kill.js verifyEnd)
    this.sendInputFn = input; // 세션 탭에 입력 (win/console-input.js)
    this.sendCommandFn = command; // 세션 탭에 슬래시 명령 — 화면을 보고 (같은 곳 · live.js)
    this.resetFn = reset; // 손으로 띄운 claude 를 끈 탭의 터미널 모드 되돌리기 (win/console-input.js · nudge.js tidy)
    this.focusFn = focus; // 세션 탭으로 가기 (win/focus.js · 입력 없음)
    this.startedAt = now();
    this.lastTickAt = null;
    this.wokeAt = 0; // PC 가 잠에서 깬 때 (점검 사이가 1분 넘게 비었다)
    this.lastBySlot = null; // 마지막 점검의 슬롯 → 세션 목록 항목
    this.regErrors = 0; // 못 읽은 세션 파일 수 (있으면 기존 탭 교체는 기다린다) · regSeen = 못 읽기 시작한 때 (이어질 때만 알린다)
    this.regSeen = new Map();
    this.procFails = 0; // 프로세스 확인이 연달아 실패한 횟수 · procFailAt = 처음 실패한 때 · procBad = 30초 넘게 이어짐 (경고함)
    this.procFailAt = 0;
    this.procBad = false;
    this.snap = null; // 화면이 읽는 묶음 (점검 때 만든다)
    this.pids = new Map(); // 슬롯 id → 그 세션 claude 의 pid (자원 화면이 읽는다 · engine/resources.js)
    this.ticking = null;
    this.tickMs = null; // 지난 점검에 걸린 시간
    this.pacer = new Pacer({ tick: () => this.tick(), ticking: () => this.ticking, now });
    this.restarter = new Restarter({ monitor: this, kill, query: procQuery, readSession });
    this.stuck = new StuckWatch(this); // 뜨다가 묻는 창에서 멈춘 claude
    this.mode = new ModeEngine({ monitor: this, ...(probe ? { probe } : {}) });
    this.records = new Records(this);
    this.wrappers = new Wrappers(this);
    this.actions = new SlotActions(this);
    this.power = new SlotPower(this);
    this.cutover = new Cutover(this);
    this.recreate = new Recreate(this);
    this.tabOrder = new TabOrder(this, arrange); // 터미널 탭을 슬롯 순서대로 (SPEC 14.16 · arrange = 띄워 둔 도우미 · 데몬만 넘긴다)
    this.nudger = new Nudger(this);
    this.shells = new ShellWatch(this);
    this.asks = new AskWatch(this);
    this.commands = new Commands(this);
    this.live = new Live(this); // 떠 있는 세션에 명령 넣기 (SPEC 8.3 · live.js)
    this.updates = new UpdateManager(this, updater); // updater = claude/releases.js 의 함수들 (데몬만 넘긴다 — 없으면 기능 꺼짐)
    this.login = new LoginWatch(this, auth); // auth = claude/auth.js 의 authStatus (데몬만 넘긴다 — 없으면 기능 꺼짐)
    this.usage = new UsageWatch(this); // 5시간 · 주간 한도 (statusline 이 남긴 파일 · SPEC 14.9)
    this.stall = new StallWatch(this); // 작업 중인데 기록이 오래 안 늘어나는 세션 (SPEC 14.10)
    this.git = new GitWatch(this); // 세션 폴더의 git 상태 (SPEC 14.11 · 1분마다 · 기다리지 않음)
    this.outage = new OutageWatch(this); // 여러 세션이 한꺼번에 막힘 → 알림 하나 (SPEC 14.12)
    this.hooks = new HookWatch(this); // 데몬이 시키지 않은 압축도 「압축 중」으로 (Claude Code 훅 · SPEC 8.4)
    this.notify = new Notifier(this, pushSend); // pushSend = lib/webpush.js 의 sendPush (데몬만 넘긴다 — 없으면 기능 꺼짐)
    if (events && typeof events.onAppend === 'function') events.onAppend((r) => this.notify.onEvent(r)); // 로그에 남는 일이 알림의 재료
  }

  /** 경고 한 번 — 같은 key 는 풀릴 때까지 다시 남기지 않는다 (부를 때마다 「아직 그렇다」고 적어 둔다)
   *  풀린 것이 보이는 것(세션 겹침 · 세션 목록 · 기록 읽기 · 상태 저장 · 셸 확인 · git 상태 · 알림 읽기 · 저장)만 clearWarns 로 지운다 — 형식 경고 · 오류 글자는 데몬이 뜬 동안 한 번 */
  warnOnce(key, ev) {
    const fresh = !this.warned.has(key);
    this.warned.set(key, this.now());
    if (fresh) this.events.append({ level: 'warn', ...ev });
  }
  /** 풀린 경고를 지운다 → 다시 생기면 다시 남긴다 (리뷰 2026-12-02). holdMs: 그만큼 다시 안 난 것만 (점검마다 다시 부르는 것 · 잠깐 안 보인 것은 이어진 것으로) */
  clearWarns(prefix, holdMs = 0) {
    const t = this.now();
    for (const [k, at] of this.warned) if (k.startsWith(prefix) && (!holdMs || t - at > holdMs)) this.warned.delete(k);
  }

  /** 점검의 한 단계: 던지면(기다리는 것은 거절되면) 경고 한 번 · 점검은 이어 간다 — 같은 오류 글자는 데몬이 뜬 동안 한 번 */
  guard(key, kind, action, fn) {
    const fail = (e) => this.warnOnce(`${key}:${e.message}`, { kind, action, text: String(e.code || e.message).slice(0, 60) });
    try {
      const r = fn();
      return r && typeof r.then === 'function' ? r.catch(fail) : r;
    } catch (e) {
      fail(e);
    }
  }

  /** 점검 한 번 (겹쳐 부르면 진행 중인 것을 기다린다) */
  tick() {
    if (this.ticking) return this.ticking;
    const t0 = Date.now();
    this.ticking = this.runTick().finally(() => {
      this.tickMs = Date.now() - t0;
      this.ticking = null;
    });
    return this.ticking;
  }

  /** 지금을 본 점검: 사람이 누른 순간의 상태로 정할 때 (명령 · 끄기 · 재시작 · 지금 적용이 「그새 일을 시작했나」를 볼 때)
   *  tick() 만 부르면 돌고 있는 점검을 그대로 받는다 — 화면 묶음은 그 점검 앞쪽에서 만들고, 뒤쪽의 재시작 · 명령 넣기가 몇 초 걸려 옛 상태로 정하게 된다 (리뷰 2026-12-22) */
  async look() {
    for (let i = 0; i < 3; i++) {
      if (this.ticking) await this.ticking.catch(() => {});
      await this.tick();
      if (this.now() - this.lastTickAt < FRESH_MS) break; // 그 점검이 오래 걸렸으면 (재시작 · 명령 넣기) 한 번 더 본다
    }
    return this.snap;
  }

  async runTick() {
    const cfg = this.cfg;
    const t = this.now();
    if (this.lastTickAt && t - this.lastTickAt > Math.max(cfg.tickSec * 4000, 60_000)) {
      this.wokeAt = t; // 잔 시간을 멈춘 시간으로 세지 않게 (stall.js)
      this.events.append({ kind: 'system', action: '깨어남', text: `공백 ${Math.round((t - this.lastTickAt) / 60000)}분` });
    }
    this.lastTickAt = t;

    // 1. 세션 목록 → 생존 확인(래퍼도 같이) → 슬롯 짝짓기
    const reg = readSessionFiles(cfg.claudeHome);
    // 못 읽은 파일은 10초 넘게 이어질 때만 알린다 (써지는 순간에 읽으면 한 번은 깨져 보인다) · 기존 탭 교체는 한 번이라도 못 읽으면 기다린다 (regErrors)
    for (const e of lastingErrors(this.regSeen, reg.errors, t)) this.warnOnce(`reg:${e.file}:${e.error}`, { kind: 'system', action: '세션 목록 형식', text: `${e.file} · ${e.error}` });
    this.clearWarns('reg:', WARN_HOLD_MS);
    for (const n of reg.notices || []) this.warnOnce(`regst:${n.status}`, { kind: 'system', action: '세션 상태 값', text: `${n.status} → 작업 중으로 봄` });
    this.regErrors = reg.errors.length;
    await this.wrappers.retryAdopt();
    const live = await this.liveness.check([...reg.entries, ...this.wrappers.liveTargets()]);
    // 프로세스 확인(PowerShell)은 바쁜 순간 한 번씩 실패할 수 있다 → 세 번 넘게 · 30초 넘게 이어질 때만 경고 (그동안은 확인 안 된 것으로 둔다)
    // 횟수만 세지 않는다 — 당긴 점검은 몇 초 사이에 여러 번 돈다 (pace.js)
    if (!this.liveness.lastError) this.procFails = 0;
    else if (!this.procFails++) this.procFailAt = t;
    const procBad = this.procFails >= 3 && t - this.procFailAt >= PROC_FAIL_MS;
    const procWarn = procBad && !this.procBad;
    this.procBad = procBad;
    if (procWarn) this.events.append({ kind: 'system', level: 'warn', action: '프로세스 확인 실패', text: String(this.liveness.lastError).replace(/\s+/g, ' ').slice(0, 60) });
    // 그 슬롯의 대화에서 갈라져 나온 백그라운드 세션을 알아보려고 이어진 ID 를 넘긴다 (탭의 세션이 없고 그 폴더에 bg 세션이 있을 때만 읽는다 · registry.js)
    const { bySlot, tabs, bg, warnings } = matchSlots(this.slots, reg.entries, live, cfg.workspace, (id) => chainOf(cfg.claudeHome, (this.state.slots[id] || {}).sessionId));
    this.lastBySlot = bySlot;
    for (const w of warnings) this.warnOnce(`dup:${w.slot}`, { kind: 'system', action: '세션 겹침', slot: w.slot, text: w.text });
    this.clearWarns('dup:', WARN_HOLD_MS);

    // 2. 백그라운드 셸 · 답 대기 (로그)
    await this.shells.watch(bySlot, t);
    this.asks.watch(bySlot, t);

    // 3. 기록 새 줄 (모든 슬롯 것을 모아 시각 순으로) · 래퍼 탭 확인
    const rows = [];
    const seenSids = new Set();
    this.records.begin();
    for (const slot of this.slots) {
      const ent = bySlot.get(slot.id) || null; // 상태 · 기록을 볼 세션 (백그라운드로 넘어갔으면 그쪽)
      const tabEnt = tabs.get(slot.id) || null; // 탭에 떠 있는 claude (래퍼 · 셸과 견준다)
      const how = (ent && bg.get(slot.id)) || null;
      let rec = { cur: null, summary: null };
      if (ent) {
        seenSids.add(ent.sessionId);
        rec = this.records.read(slot, ent, t, { initial: this.fresh });
        // 백그라운드로 넘어간 대화가 아직 한 일이 없으면 제 기록이 없다 → 넘어가기 전 대화의 기록을 본다 (같은 내용 · FINDINGS 10.70)
        const was = how && !rec.cur ? (this.state.slots[slot.id] || {}).sessionId : null;
        if (was && was !== ent.sessionId) {
          seenSids.add(was);
          rec = this.records.read(slot, { ...ent, sessionId: was }, t, { initial: this.fresh });
        }
      }
      const tab = this.wrappers.observe(slot, tabEnt, live);
      rows.push({ slot, ent, tabEnt, bg: how, live: tabEnt ? live.get(liveKey(tabEnt)) : null, entLive: ent ? live.get(liveKey(ent)) : null, ...rec, wrapperAlive: tab.wrapperAlive, shellAlive: tab.shellAlive });
    }
    this.records.apply();
    this.clearWarns('tr:', WARN_HOLD_MS); // 기록 읽기 실패 (records.js · 떠 있는 세션은 점검마다 읽는다)
    this.pids = new Map(rows.filter((r) => r.ent).map((r) => [r.slot.id, r.ent.pid]));
    if (this.fresh) {
      this.records.initialMode(t);
      this.fresh = false;
    }
    this.records.watchCompact(this.slots, t, bySlot);
    this.hooks.watch(bySlot, t); // 훅이 알린 압축이 끝났나 (SPEC 8.4)
    this.live.watch(rows, t); // 떠 있는 세션에 넣은 /model · /effort 의 결과 줄 (SPEC 8.3 · live-ack.js)

    // 4. 모드: 막힘 → 한도 때 모델 · 복귀 시각이 지나면 probe (SPEC 7.2 · 7.3) · 업데이트 확인(기다리지 않음)
    this.guard('mode', 'switch', '모드 평가 오류', () => this.mode.tick(t));
    if (this.updates.due(t)) this.updates.check().catch(() => {});
    if (this.login.due(t)) this.login.check().catch(() => {});
    this.git.tick(t);
    this.hooks.tick(t); // 관리 폴더의 훅을 맞춘다 (1분마다 · 기다리지 않음)
    this.guard('us', 'system', '사용량 오류', () => this.usage.tick(t));

    // 5. 화면용 묶음 — 모드가 정해진 뒤에 (목표 실행 사양이 모드를 따른다 · snapshot.js)
    const views = rows.map((r) => viewOf(this, r));
    this.guard('st', 'system', '멈춤 판단 오류', () => {
      this.stall.tick(views, rows, t); // 멈춘 세션 표시 · 새로 멈춘 것은 경고 (→ 알림)
      this.outage.tick(views, t); // 장애가 끝났는지
      this.records.countBusy(views, t); // 오늘 한 일 (SPEC 14.13)
    });
    this.persist(seenSids, t);
    this.snap = buildSnapshot(this, views, reg.entries, t);
    this.guard('nt', 'system', '알림 오류', () => this.notify.tick(this.snap, t)); // 기다린 답 대기 알림 (보내기는 기다리지 않는다)

    // 6. 기존 탭 교체 · 탭 다시 만들기 · 재시작기 · 셸 탭 깨우기 (재시작기가 남긴 의도를 같은 점검에서 전한다)
    await this.guard('cut', 'restart', '교체 오류', () => this.cutover.tick(this.snap, t));
    await this.guard('rec', 'restart', '다시 만들기 오류', () => this.recreate.tick(this.snap, t));
    await this.guard('stuck', 'restart', '멈춤 확인 오류', () => this.stuck.check(this.snap)); // 재시작기의 다시 뜨기 확인보다 먼저
    await this.guard('rs', 'restart', '재시작기 오류', () => this.restarter.tick(this.snap));
    await this.guard('nd', 'restart', '탭 깨우기 오류', () => this.nudger.tick(t));
    this.tabOrder.tick(); // 기다리지 않는다
    return this.snap;
  }

  persist(seenSids, t) {
    this.state.transcripts = this.records.saved(seenSids, t);
    const ids = new Set(this.slots.map((s) => s.id));
    for (const id of Object.keys(this.state.days || {})) if (!ids.has(id)) delete this.state.days[id]; // 뺀 슬롯
    this.saver.changed(this.state, t);
  }

  save() {
    this.saver.save(this.state);
  }

  /** 화면이 상태를 읽을 때 (server/api.js · 사용자 요청 2026-12-04 「탭에서 친 명령도 실시간으로」): 마지막 점검이 오래됐으면 지금 한 번 돌리고 잠깐 기다린다
   *  → 화면이 보는 동안은 화면의 읽기 주기(1 ~ 5초)마다 새 값이다 (점검 주기 tickSec 를 기다리지 않는다 · 점검 한 번은 보통 1ms) · 아무도 안 보면 전과 같다
   *  돌고 있는 점검(재시작 · 명령 넣기는 몇 초 걸린다)은 기다리지 않는다 — 화면이 그동안 멎지 않게 */
  async freshen(maxAgeMs = FRESH_MS, waitMs = FRESH_WAIT_MS) {
    if (this.ticking || !this.lastTickAt || this.now() - this.lastTickAt < maxAgeMs) return;
    let timer;
    await Promise.race([this.tick().catch(() => {}), new Promise((r) => (timer = setTimeout(r, waitMs)))]);
    clearTimeout(timer);
  }

  /** 다음 점검을 기다리지 않고 한 번 더 점검한다 — 사용자 동작 · 래퍼의 알림 · 세션 목록이 바뀜 (돌고 있는 점검이 있으면 끝난 뒤에 · pace.js) */
  kick() {
    this.pacer.kick();
  }
  /** ms 뒤에 한 번 더 점검 (재시작기가 기다리는 때) */
  wake(ms) {
    this.pacer.wake(ms);
  }

  viewById(id) {
    return this.snap ? this.snap.slots.find((v) => v.id === id) : null;
  }

  /** 화면이 읽는 묶음(snap)은 점검 때 만든다 → 켜고 끄는 값은 바로 고쳐 두고 한 번 더 점검 (자동 전환이 다음 점검까지 늦게 보이던 것) */
  syncSnapFlags() {
    if (this.snap) {
      this.snap.mode = this.mode.view();
      this.snap.settings = { ...this.snap.settings, resumePromptOnBoot: this.state.resumePromptOnBoot, resumeOnRestart: resumeOnRestart(this.state) };
    }
    this.kick();
  }
}

module.exports = { Monitor };
