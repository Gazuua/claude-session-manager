'use strict';
/* API (SPEC 14.6)
 * - 읽기: 상태 · 이벤트 · 폴더 후보
 * - 바꾸기: 모두 POST · CSRF 확인 (SPEC 15). 되돌리기 어려운 동작은 본문에 confirm: true 가 있어야 한다 (SPEC 14.4 · A14)
 *     confirm 필요: 모드 전환 · 재시작 · 지금 압축 · 전체 재시작 · 전체 압축 · 끄기 · 전체 켜기 · 전체 끄기 · 새 대화로 켜기 · 빼기 · 「지금」 적용(작업 중일 때) · 기존 탭 교체 · 탭 다시 만들기 · 셸 종료
 *     confirm 없이: 탭으로 가기 (이 PC 의 브라우저만) · 자동 전환 켜기/끄기 · 설정 저장(쉴 때) · 재부팅 후 이어서 진행 · 이어서 진행 · 폴더 추가 · 순서 · 탭 정렬 · 폰 알림 · 켜기 · 빠진 세션 띄우기
 * - 내부 (127.0.0.1 · 토큰): 실행 계획 묻기 · 상태 알리기 (래퍼) · 빠진 세션 띄우기 (bin/open-tabs.js · claude-all.bat) · 데몬 끄기 (PC 트레이 · bin/tray.ps1)
 * - /healthz?tray=1 요약 (health · PC 트레이) */
const { folderChildren } = require('../slots.js');
const { normRel } = require('../lib/paths.js');
const { MODEL_POLICIES, EFFORT_POLICIES, IDLE_COMPACT } = require('../config.js');
const { csrfOk, internalOk, fromHere } = require('./security.js');
const { webVersion } = require('./http.js');
const { accountLimits } = require('../lib/limits.js');

const KINDS = new Set(['switch', 'restart', 'settings', 'system']);
const RES_EVERY = [1, 2, 5]; // 자원 화면을 새로 읽는 주기 (초 · 화면의 설정 · web/js/state.js 와 같다)
const intParam = (v, lo, hi, d) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const isPid = (v) => Number.isInteger(v) && v > 0 && v < 2 ** 32;
const ID = '[A-Za-z0-9_-]{1,40}';
const isSlotId = (v) => typeof v === 'string' && new RegExp(`^${ID}$`).test(v);
const SLOT_ROUTE = new RegExp(`^/api/slots/(${ID})/(settings|restart|compact|on|off|remove|shell-kill|command|focus)$`);
const CMD_NAMES = ['resume', 'finish', 'stop'];
const bad = (error, status = 400) => ({ status, body: { error } });
/** 범위 (SPEC 12.7 · 12.8): 없으면 전체 · group = 묶음 하나 · ids = 화면에서 고른 세션들 — 모양이 틀리거나 둘 다 주면 false (400 · 있는지는 감시가)
 *  감시에는 group 자리에 그대로 넘긴다 (묶음 이름 · { ids } · slots.js scopeSlots) */
const scopeOf = (b) => {
  const g = b.group === undefined || b.group === null ? undefined : typeof b.group === 'string' && b.group.length <= 40 ? b.group : false;
  if (b.ids === undefined || b.ids === null) return g;
  if (g !== undefined || !Array.isArray(b.ids) || !b.ids.length || b.ids.length > 200 || !b.ids.every(isSlotId) || new Set(b.ids).size !== b.ids.length) return false;
  return { ids: b.ids };
};
const badScope = (b) => bad(b.ids !== undefined && b.ids !== null ? 'ids' : 'group');
const out = (r) => (r && r.ok === false ? { status: r.status || 400, body: { error: r.error, ...r } } : r);
/** 쉬는 줄 알고 연 확인 창 (화면 actions.js idleRun · webcode#0): 감시가 한 번 더 보고 그새 일을 시작했으면 하지 않는다 (409 busy) */
const seenOf = (b) => (b.idleSeen === true ? { idleSeen: true } : {});

/** resources = 자원 (engine/resources.js) — 요청의 res(http 응답)와 이름이 겹치지 않게 */
function makeApi({ cfg, monitor, events, getSlots, token, quit = null, pc = null, resources = null }) {
  /** POST 는 모두 CSRF 확인을 거친다 */
  const post = (fn) => async (ctx) => {
    if (!csrfOk(ctx.req, cfg)) return bad('csrf', 403);
    return fn({ ...ctx, body: await ctx.readBody(ctx.req) });
  };
  const needConfirm = (b) => b.confirm === true;

  const validAc = (ac) => ac && typeof ac === 'object' && typeof ac.enabled === 'boolean' && cfg.autocompactWindows.includes(ac.window) && (ac.idle === undefined || IDLE_COMPACT.includes(ac.idle));

  const slotOps = {
    settings: async ({ id, body: b }) => {
      if (b.model !== undefined && !MODEL_POLICIES.includes(b.model)) return bad('model');
      if (b.effort !== undefined && !EFFORT_POLICIES.includes(b.effort)) return bad('effort');
      if (b.autocompact !== undefined && !validAc(b.autocompact)) return bad('autocompact');
      if (b.ultracode !== undefined && typeof b.ultracode !== 'boolean') return bad('ultracode');
      if (b.apply !== undefined && b.apply !== 'idle' && b.apply !== 'now') return bad('apply');
      if (b.apply === 'now' && !needConfirm(b) && (await monitor.wouldCut(id))) return bad('confirm', 428); // 작업 중 · 지금 끊김 (누른 순간의 상태로 — 쉬는 줄 알고 눌렀는데 그새 시작했으면 화면이 다시 묻는다)
      return out(monitor.updateSlotSettings(id, { model: b.model, effort: b.effort, autocompact: b.autocompact, ultracode: b.ultracode, apply: b.apply || 'idle' }));
    },
    restart: async ({ id, body: b }) => {
      if (!needConfirm(b)) return bad('confirm', 428);
      return out(await monitor.requestRestart(id, { now: b.now === true, ...seenOf(b) }));
    },
    // 켜기 · 끄기 (SPEC 12.4 · 14.4): 켜기는 바로 (새 대화로는 confirm 필요 — 지난 대화를 잇지 않는다) · 끄기는 confirm 필요
    on: async ({ id, body: b }) => {
      if (b.newConversation !== undefined && typeof b.newConversation !== 'boolean') return bad('newConversation');
      if (b.newConversation === true && !needConfirm(b)) return bad('confirm', 428);
      return out(monitor.slotOn(id, { newConversation: b.newConversation === true }));
    },
    off: async ({ id, body: b }) => {
      if (!needConfirm(b)) return bad('confirm', 428);
      return out(await monitor.slotOff(id, seenOf(b)));
    },
    compact: async ({ id, body: b }) => {
      if (!cfg.compactEnabled) return bad('disabled', 404);
      if (!needConfirm(b)) return bad('confirm', 428);
      if (b.when !== undefined && b.when !== 'idle' && b.when !== 'now') return bad('when');
      return out(await monitor.requestRestart(id, { now: b.when === 'now', compact: true, ...seenOf(b) }));
    },
    // 세션 명령 (SPEC 18.1): 재개 · 마치고 중단은 바로 · 즉시 중단은 confirm 필요
    command: async ({ id, body: b }) => {
      if (!CMD_NAMES.includes(b.cmd)) return bad('cmd');
      if (b.cmd === 'stop' && !needConfirm(b)) return bad('confirm', 428);
      return out(await monitor.sendCommand(id, b.cmd));
    },
    // 그 세션의 터미널 탭으로 (SPEC 14.7 · 화면의 「열기」): 이 PC 의 브라우저만 — 폰에서 누른 것이 PC 의 앞 창을 바꾸지 않게 → { ok, result: ok · notfound · notab · error }
    focus: async ({ id, req, who }) => (fromHere(req, who) ? out(await monitor.focusSlot(id)) : bad('here', 403)),
    // 백그라운드 셸 종료 (SPEC 18 · 14.4): 화면에 보인 pid · 시작 시각을 그대로 받아 끄기 직전에 다시 확인
    'shell-kill': async ({ id, body: b }) => {
      if (!isPid(b.pid)) return bad('pid');
      if (typeof b.start !== 'string' || !/^\d{10,20}$/.test(b.start)) return bad('start');
      if (!needConfirm(b)) return bad('confirm', 428);
      return out(await monitor.killShell(id, { pid: b.pid, start: b.start }));
    },
    remove: async ({ id, body: b }) => {
      if (!needConfirm(b)) return bad('confirm', 428);
      return out(await monitor.removeSlot(id, { stopSession: b.stopSession === true }));
    },
  };

  const bulkRestart = async (b, compact) => {
    if (scopeOf(b) === false) return badScope(b);
    if (b.when !== undefined && b.when !== 'idle' && b.when !== 'now') return bad('when');
    if (!needConfirm(b)) return bad('confirm', 428);
    return out(await monitor.restartAll({ when: b.when || 'idle', group: scopeOf(b), ...(compact ? { compact: true } : {}) }));
  };

  return {
    /** PC 트레이용 짧은 요약 (SPEC 14.7): 모드 · 복귀 시각 · 세션 수 · 상태별 수 · 로그인 · 사용량 단계만 — 이름 · 경로 · 세션 ID 없음 */
    health() {
      const s = monitor.snap;
      if (!s) return { ok: true, starting: true };
      const c = s.counts || {};
      return {
        ok: true,
        version: s.daemon.version,
        dryRun: !!s.daemon.dryRun,
        mode: s.mode.mode,
        modeName: (s.modelNames && s.modelNames[s.mode.mode]) || null, // 「Fable 5.2」 (트레이의 모드 글자)
        returnAt: s.mode.mode !== 'fable' && s.mode.fableBlockedUntil > s.now ? s.mode.fableBlockedUntil : null, // 지난 시각은 주지 않는다 (자동 전환을 꺼 두면 지난 날짜가 남아 있다 · 화면과 같다 · dash.js)
        slots: s.slots.length,
        ask: c.ask || 0,
        busy: c.busy || 0,
        shell: c.shell || 0,
        login: s.login ? s.login.level || null : null,
      };
    },
    get: {
      // pc = 이 PC 의 CPU · 메모리 (계기판 · lib/pcstat.js — 데몬이 넘긴다) · 점검(tickSec · 기본 5초) 사이에도 바뀌므로 읽을 때 값
      // slotUse = 세션마다 쓰는 CPU · 메모리 (세션 상세의 자원 줄 · engine/resources.js — 화면이 열려 있는 동안만 잰다)
      //   읽을 때 마지막 점검이 1초쯤 넘었으면 한 번 점검한다 (monitor.freshen) — 화면이 보는 동안은 화면의 읽기 주기마다 새 값 (SPEC 14.5 · 탭에서 친 /model · /effort 가 바로 보인다)
      //   here = 이 PC 의 브라우저인가 — 「열기」가 터미널 탭으로 간다 (SPEC 14.7)
      '/api/status': async ({ req, who }) => {
        if (!monitor.snap) return { status: 503, body: { error: 'starting' } };
        if (monitor.freshen) await monitor.freshen();
        if (resources) resources.touch(false);
        const s = monitor.snap;
        // limits = 지금 걸려 있는 계정 한도 (세션 · 주간 · Fable — 이상 구역의 한 줄 · SPEC 7.7) · slotUse 는 usage(세션 · 주간 한도)와 다른 것
        return { ...s, limits: accountLimits({ usage: s.usage, mode: s.mode, slots: s.slots || [], now: s.now }), pc: pc ? pc.view() : null, slotUse: resources ? resources.slotUsage() : null, access: who.via, here: fromHere(req, who), web: webVersion() };
      },
      // 자원 화면 (SPEC 14.15): PC 값 · 지난 1시간 · 세션마다 · 프로세스 (이름 · 숫자만) — 읽는 동안만 잰다
      //   every = 그 화면이 고른 주기 (1 · 2 · 5초 · 다른 값이면 1초) · h = 화면이 가진 지난 1시간의 마지막 칸 — 같으면 다시 보내지 않는다 (30초마다 바뀐다)
      '/api/pc': ({ url }) => {
        if (!resources) return bad('resources', 503);
        const q = url.searchParams;
        const sec = Number(q.get('every'));
        resources.touch(true, (RES_EVERY.includes(sec) ? sec : RES_EVERY[0]) * 1000);
        const v = resources.view();
        if (v.hist && q.get('h') && Number(q.get('h')) === v.hist.end) delete v.hist;
        return v;
      },
      // 안드로이드 앱이 걸어 두는 요청 (SPEC 14.14): 알릴 것이 생기면 답한다 · ack = 거기까지 받음 · wait = 기다릴 초 · 앱이 끊으면 답하지 않는다
      '/api/app/poll': async ({ url, res }) => {
        const n = monitor.notify;
        if (!n || !n.on) return bad('push', 503);
        const q = url.searchParams;
        const num = (k) => (q.get(k) ? Number(q.get(k)) : NaN);
        const onClose = (fn) => res.on('close', () => !res.writableEnded && fn());
        return out(await n.appPoll({ id: q.get('id') || '', ack: num('ack'), wait: num('wait'), onClose }));
      },
      '/api/events': ({ url }) => {
        const q = url.searchParams;
        const kind = q.get('kind');
        const opts = { limit: intParam(q.get('limit'), 1, 200, 50) };
        if (kind === 'warn') opts.level = 'warn';
        else if (KINDS.has(kind)) opts.kind = kind;
        const slot = q.get('slot'); // 세션 하나의 로그 (PC 세션 상세 · SPEC 14.2)
        if (slot && /^[A-Za-z0-9_-]{1,64}$/.test(slot)) opts.slot = slot;
        const before = Number(q.get('before'));
        if (Number.isFinite(before) && before > 0) {
          opts.before = before;
          const id = q.get('beforeId');
          if (id && /^[0-9a-f]{10}$/.test(id)) opts.beforeId = id; // 같은 밀리초 것을 건너뛰지 않게
        }
        return { events: events.read(opts) };
      },
      // 폴더 (SPEC 12.1): ?parent=a/b — 그 폴더의 하위 폴더 (워크스페이스부터 눌러 들어간다 · 경로를 직접 받지 않는다 — 진짜 폴더인지 서버가 다시 본다)
      '/api/folders': ({ url }) => {
        const slots = getSlots();
        const raw = url.searchParams.get('parent') || '';
        const parent = raw === '' ? '' : normRel(raw);
        const kids = parent === null ? null : folderChildren(cfg, slots, parent);
        if (!kids) return { status: 400, body: { error: 'parent' } };
        // 지난 대화가 있으면 추가 창에 「새 대화」 (관리 중인 것은 볼 필요 없다)
        const list = kids.map((c) => ({ ...c, conversation: !c.managed && !!(monitor.hasConversation && monitor.hasConversation(c.dir)) }));
        const children = { parent, children: list, candidates: list.filter((c) => !c.managed) };
        return {
          managed: slots.map((s) => ({ id: s.id, title: s.title, dir: s.dir, order: s.order, protected: s.protected })),
          ...children,
          max: cfg.maxSlots,
        };
      },
    },
    post: {
      '/api/launch-missing': post(async () => monitor.launchMissing('missing')),
      // 전체 세션 명령 (SPEC 18.1): 언제나 confirm 필요
      '/api/command': post(async ({ body: b }) => {
        if (!CMD_NAMES.includes(b.cmd)) return bad('cmd');
        if (scopeOf(b) === false) return badScope(b);
        if (!needConfirm(b)) return bad('confirm', 428);
        return out(await monitor.sendCommandAll(b.cmd, { group: scopeOf(b) }));
      }),
      // Claude Code 업데이트 (SPEC 14.3): 확인은 바로 · 설치 · 옛 버전 세션 재시작은 confirm 필요
      '/api/updates': post(async ({ body: b }) => {
        if (b.action === 'check') return { ok: true, updates: await monitor.checkUpdates() };
        if (b.action !== 'install' && b.action !== 'restart') return bad('action');
        if (!needConfirm(b)) return bad('confirm', 428);
        return out(b.action === 'install' ? monitor.startUpdate() : monitor.restartOutdated());
      }),
      // 기존 탭 교체 (SPEC 11 · 14.4): 예약은 confirm 필요 · 취소는 바로
      '/api/cutover': post(async ({ body: b }) => {
        if (b.cancel === true) return out(monitor.cancelCutover());
        if (!needConfirm(b)) return bad('confirm', 428);
        return out(monitor.scheduleCutover());
      }),
      // 탭 다시 만들기 (SPEC 11.1 · 14.4): 예약은 confirm 필요 · 취소는 바로
      '/api/recreate': post(async ({ body: b }) => {
        if (b.cancel === true) return out(monitor.cancelRecreate());
        if (!needConfirm(b)) return bad('confirm', 428);
        return out(monitor.scheduleRecreate());
      }),
      '/api/mode': post(async ({ body: b }) => {
        if (b.target === 'auto' || !MODEL_POLICIES.includes(b.target)) return bad('target'); // 고를 수 있는 모델: fable · opus · sonnet (SPEC 7.2)
        if (!needConfirm(b)) return bad('confirm', 428);
        return out(await monitor.mode.manual(b.target, { force: b.force === true }));
      }),
      '/api/auto-switch': post(async ({ body: b }) => {
        if (typeof b.enabled !== 'boolean') return bad('enabled');
        monitor.mode.setAutoSwitch(b.enabled);
        if (monitor.syncSnapFlags) monitor.syncSnapFlags(); // 화면에 바로 · 전환 판단은 바로 이어지는 점검에서
        return { ok: true, autoSwitch: monitor.state.autoSwitch };
      }),
      // 데몬 설정 — 한 번에 하나: 이어서 진행 (all · cut · none · SPEC 9) · 한도 때 모델 (opus · sonnet · SPEC 7.3) · 재부팅 후 이어서 진행 (켬 · 끔)
      '/api/settings': post(async ({ body: b }) => {
        if (b.fallbackModel !== undefined) {
          if (typeof b.fallbackModel !== 'string') return bad('fallbackModel');
          return out(monitor.mode.setFallback(b.fallbackModel)); // 값은 모드 엔진이 본다 (모르는 값은 400)
        }
        if (b.resumeOnRestart !== undefined) {
          if (typeof b.resumeOnRestart !== 'string') return bad('resumeOnRestart');
          return out(monitor.setResumeOnRestart(b.resumeOnRestart)); // 값은 감시가 본다 (모르는 값은 400)
        }
        if (typeof b.resumePromptOnBoot !== 'boolean') return bad('resumePromptOnBoot');
        return out(monitor.setResumeOnBoot(b.resumePromptOnBoot));
      }),
      '/api/slots': post(async ({ body: b }) => {
        if (typeof b.dir !== 'string' || !b.dir) return bad('dir');
        if (b.title !== undefined && (typeof b.title !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(b.title))) return bad('title');
        if (b.position !== undefined && !Number.isInteger(b.position)) return bad('position');
        if (b.model !== undefined && !MODEL_POLICIES.includes(b.model)) return bad('model');
        if (b.effort !== undefined && !EFFORT_POLICIES.includes(b.effort)) return bad('effort');
        if (b.autocompact !== undefined && !validAc(b.autocompact)) return bad('autocompact');
        if (b.ultracode !== undefined && typeof b.ultracode !== 'boolean') return bad('ultracode');
        if (b.newConversation !== undefined && typeof b.newConversation !== 'boolean') return bad('newConversation');
        if (b.create !== undefined && typeof b.create !== 'boolean') return bad('create');
        // create: 새 폴더 (SPEC 12.5) — dir 은 상대 경로 (마지막 마디만 새로 · 그 위는 이미 있는 진짜 폴더 · 감시가 검사한다 · slots.js createFolder)
        return out(await monitor.addSlot({ dir: b.dir, title: b.title, position: b.position, model: b.model, effort: b.effort, autocompact: b.autocompact, ultracode: b.ultracode === true, launchNow: b.launchNow !== false, newConversation: b.newConversation === true, create: b.create === true }));
      }),
      // 폰 알림 (SPEC 14.8): 이 기기 켜기 · 끄기 · 시험 · 묶음 켜기/끄기 · 조용한 시간 — 모두 바로 (되돌리기 쉽다) · 값의 자세한 검사는 감시(engine/notify.js)가
      '/api/push': post(async ({ body: b }) => {
        const n = monitor.notify;
        if (!n || !n.on) return bad('push', 503);
        if (b.action === 'subscribe') {
          const s = b.subscription;
          if (!s || typeof s !== 'object' || typeof s.endpoint !== 'string' || !s.keys || typeof s.keys !== 'object') return bad('subscription');
          if (b.name !== undefined && typeof b.name !== 'string') return bad('name');
          return out(n.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, name: b.name }));
        }
        // 안드로이드 앱 기기 (SPEC 14.14): 번호는 앱이 만든 것 (12자리 16진수)
        if (b.action === 'app') {
          if (b.name !== undefined && typeof b.name !== 'string') return bad('name');
          return out(n.appRegister({ id: b.id, name: b.name }));
        }
        if (b.action === 'test' && n.channel === 'tray') return out(await n.test()); // 로컬 모드: PC 트레이로 (SPEC 15.1)
        if (b.action === 'unsubscribe' || b.action === 'test') {
          if (typeof b.id !== 'string' || !/^[0-9a-f]{12}$/.test(b.id)) return bad('id');
          return out(b.action === 'test' ? await n.test(b.id) : n.unsubscribe(b.id));
        }
        if (b.action === 'group') return out(n.setGroup(b.group, b.enabled));
        if (b.action === 'quiet') return out(n.setQuiet({ enabled: b.enabled, from: b.from, to: b.to, keep: b.keep }));
        return bad('action');
      }),
      // 탭 정렬 (SPEC 14.16): 떠 있는 탭을 슬롯 순서대로 · 바로 (되돌리기 쉽다)
      '/api/tabs/arrange': post(async () => out(monitor.arrangeTabs())),
      // 순서 (SPEC 12.6): 모든 슬롯 id 를 새 차례대로 · 바로 (되돌리기 쉽다 · 떠 있는 탭도 따라 옮긴다 · 14.16)
      '/api/slots/order': post(async ({ body: b }) => {
        if (!Array.isArray(b.order) || b.order.length > cfg.maxSlots || !b.order.every(isSlotId)) return bad('order');
        return out(monitor.reorderSlots(b.order));
      }),
      // 전체 켜기 · 끄기 (SPEC 12.4 · 14.4): 둘 다 confirm 필요 → { ok, done: [슬롯 id], failed: [{ id, error }] }
      //   (2026-12-02 · 전에는 켜기를 confirm 없이 받아 SPEC 14.4 「API에서도 막는다」와 달랐다 — 한 번 눌림이 꺼 둔 세션을 모두 띄운다)
      '/api/slots/on': post(async ({ body: b }) => {
        if (scopeOf(b) === false) return badScope(b);
        if (!needConfirm(b)) return bad('confirm', 428);
        return out(monitor.slotsOn({ group: scopeOf(b) }));
      }),
      '/api/slots/off': post(async ({ body: b }) => {
        if (scopeOf(b) === false) return badScope(b);
        if (!needConfirm(b)) return bad('confirm', 428);
        return out(await monitor.slotsOff({ group: scopeOf(b), ...seenOf(b) }));
      }),
      // 전체 재시작 · 전체 압축 (SPEC 8 · 8.1 · 14.4 · 14.6): 언제나 confirm 필요 · when = 작업 중인 세션을 쉴 때(기본) · 지금 → { ok, queued: [슬롯 id], waiting: [쉴 때를 기다리는 슬롯 id] }
      '/api/slots/restart': post(async ({ body: b }) => bulkRestart(b, false)),
      '/api/slots/compact': post(async ({ body: b }) => (cfg.compactEnabled ? bulkRestart(b, true) : bad('disabled', 404))),
      // 묶음 (SPEC 12.7): {name, slots: [슬롯 id], old?} = 묶기 · 고치기 · {name: null, old} = 풀기 — 바로 (목록 값만 · 되돌리기 쉽다)
      '/api/groups': post(async ({ body: b }) => {
        if (b.name !== null && typeof b.name !== 'string') return bad('name');
        if (b.old !== undefined && b.old !== null && typeof b.old !== 'string') return bad('old');
        if (!Array.isArray(b.slots) || b.slots.length > cfg.maxSlots || !b.slots.every(isSlotId)) return bad('slots');
        return out(monitor.setGroup({ name: b.name, slots: b.slots, old: b.old ?? null }));
      }),
      // 전체 설정 (SPEC 14.4 · 14.6): 준 칸만 바꾼다 (모델 · effort · 자동 압축 · 쉴 때 압축 idle · Ultracode) · 언제나 confirm 필요 (모든 세션이 다시 뜰 수 있다)
      '/api/slots/settings': post(async ({ body: b }) => {
        if (b.model !== undefined && !MODEL_POLICIES.includes(b.model)) return bad('model');
        if (b.effort !== undefined && !EFFORT_POLICIES.includes(b.effort)) return bad('effort');
        if (b.autocompact !== undefined && !validAc(b.autocompact)) return bad('autocompact');
        if (b.apply !== undefined && b.apply !== 'idle' && b.apply !== 'now') return bad('apply');
        if (b.idle !== undefined && !IDLE_COMPACT.includes(b.idle)) return bad('idle');
        if (b.ultracode !== undefined && typeof b.ultracode !== 'boolean') return bad('ultracode');
        if (b.model === undefined && b.effort === undefined && b.autocompact === undefined && b.idle === undefined && b.ultracode === undefined) return bad('empty');
        if (scopeOf(b) === false) return badScope(b);
        if (!needConfirm(b)) return bad('confirm', 428);
        return out(await monitor.updateAllSettings({ model: b.model, effort: b.effort, autocompact: b.autocompact, idle: b.idle, ultracode: b.ultracode, apply: b.apply || 'idle', group: scopeOf(b), ...seenOf(b) }));
      }),
    },
    /** /api/slots/:id/(settings|restart|compact|on|off|remove|shell-kill|command|focus) */
    match(method, pathname) {
      if (method !== 'POST') return null;
      const m = SLOT_ROUTE.exec(pathname);
      if (!m) return null;
      const op = slotOps[m[2]];
      return post((ctx) => op({ ...ctx, id: m[1] }));
    },
    /** /internal/* — 래퍼 · 탭 띄우기 (이 PC 의 프로그램만: 127.0.0.1 · 토큰) */
    internal: async (req, res, url, { json, readBody }) => {
      if (!internalOk(req, token)) return json(res, 403, { error: 'forbidden' });
      if (req.method !== 'POST') return json(res, 405, { error: 'method' });
      const b = await readBody(req);
      // 빠진 세션 띄우기 (대시보드와 같다 · 이미 떠 있는 세션은 그대로) — 기존 탭 수를 같이 준다 (그것은 「기존 탭 교체」로)
      // 알림 가져가기 (PC 트레이 · 로컬 모드 · SPEC 15.1): {since} → {seq, notices, asking} — 처음(since 없음)은 지금 번호만
      if (url.pathname === '/internal/notices') {
        const n = monitor.notify;
        return json(res, 200, n ? n.notices(Number.isInteger(b.since) ? b.since : undefined) : { seq: 0, notices: [], asking: [] });
      }
      // 세션 탭으로 (PC 트레이 · SPEC 14.7): {slot} → {result} — 트레이가 먼저 앞으로 가져오기를 허락해 둔다
      if (url.pathname === '/internal/focus') {
        if (typeof b.slot !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(b.slot)) return json(res, 400, { error: 'slot' });
        const r = await monitor.focusSlot(b.slot);
        return json(res, r.status || 200, r);
      }
      // 트레이 메뉴의 세션 목록 (이름 · 상태 · 탭 · SPEC 14.7)
      if (url.pathname === '/internal/slots') return json(res, 200, { slots: monitor.traySlots ? monitor.traySlots() : [] });
      // 데몬 끄기 (PC 트레이 · SPEC 14.7): 세션 · 탭은 그대로 · 작업 스케줄러는 「끝남」으로 본다 (다시 띄우지 않음) — 응답을 보낸 뒤에 끈다
      if (url.pathname === '/internal/quit') {
        if (!quit) return json(res, 404, { error: 'not found' });
        json(res, 200, { ok: true });
        setTimeout(() => quit('트레이'), 100);
        return undefined;
      }
      // Claude Code 훅 (bin/hook.js · SPEC 8.4): 그 세션이 압축을 시작했다 — {event, sessionId, trigger}
      if (url.pathname === '/internal/hook') return json(res, 200, monitor.onHook ? monitor.onHook(b) : { ok: false });
      // 이 PC 의 다른 프로그램이 부탁한 폰 알림 (SPEC 14.8): {id, title, body?} → {ok, sent}
      if (url.pathname === '/internal/notify') {
        const r = monitor.notify ? monitor.notify.external(b) : { ok: true, sent: false };
        return json(res, r.status || 200, r);
      }
      // 이 PC 의 다른 프로그램이 부탁한 번호 카드 시작 (SPEC 18.2): {slot, cmd: 'card', n} → {ok} · 409 {ok: false, why} — 글은 받지 않는다 · 설정이 없으면 404
      if (url.pathname === '/internal/command') {
        if (b.cmd !== 'card') return json(res, 400, { error: 'cmd' });
        if (!isSlotId(b.slot)) return json(res, 400, { error: 'slot' });
        const { status = 200, ...r } = await monitor.sendCard(b.slot, b.n);
        return json(res, status, r);
      }
      if (url.pathname === '/internal/launch-missing') {
        const r = await monitor.launchMissing('missing');
        return json(res, 200, { ...r, legacy: (monitor.snap && monitor.snap.legacy) || 0 });
      }
      if (!isSlotId(b.slot)) return json(res, 400, { error: 'slot' });
      if (b.wrapperPid !== undefined && !isPid(b.wrapperPid)) return json(res, 400, { error: 'wrapperPid' });
      if (b.shellPid !== undefined && !isPid(b.shellPid)) return json(res, 400, { error: 'shellPid' });
      if (url.pathname === '/internal/launch') return json(res, 200, await monitor.plan({ slot: b.slot, phase: b.phase, wrapperPid: b.wrapperPid, shellPid: b.shellPid, step: b.step === true, gone: () => res.destroyed || !res.socket || res.socket.destroyed }));
      if (url.pathname === '/internal/report') {
        if (b.claudePid !== undefined && !isPid(b.claudePid)) return json(res, 400, { error: 'claudePid' });
        return json(res, 200, monitor.report(b));
      }
      return json(res, 404, { error: 'not found' });
    },
  };
}

module.exports = { makeApi, RES_EVERY };
