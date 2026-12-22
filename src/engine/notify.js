'use strict';
/* 폰 알림 (Web Push · 사용자 승인 2026-11-28 · SPEC 14.8)
 * 무엇을: 로그에 남는 일 가운데 세 묶음 (설정 화면에서 묶음마다 켜고 끈다)
 *   ask  답 대기 — askDelaySec 뒤에도 그대로 기다리면 (PC 에서 바로 답한 것까지 울리지 않게) · 누르면 그 세션의 Remote Control
 *   mode Fable 한도 · 모드 전환 (손으로 바꾼 전환은 빼고)
 *   usage 사용량 — 세션 한도(5시간) 90% · 주간 한도 80% 를 넘으면 (engine/usage.js 가 남기는 로그 · SPEC 14.9)
 *   warn 그 밖의 경고 (바로 끝남 · 한도 · 재시작 보류 · 로그인 만료 …)
 * 어디로: 알림을 켠 기기마다 — data/push.json (기기 구독 · VAPID 열쇠 · 묶음 설정) · 암호화 · 보내기는 lib/webpush.js
 * 쏟아지지 않게: 같은 일(꼬리표)마다 쉬는 시간 · 1분에 6개까지 · 알림 자신의 로그(「알림 …」)는 다시 알리지 않는다
 * 조용한 시간 (사용자 승인 2026-11-28): 정한 시간대(설정 시간대 · 시 단위)에는 답 대기만 보내거나 모두 보내지 않는다 — 그동안의 알림은 버린다 (나중에 몰아 보내지 않음)
 * 받는 곳 (SPEC 15.1): push = 알림을 켠 폰 · 브라우저 (Web Push) · tray = PC 트레이 (로컬 모드 — 바깥으로 나가지 않는다)
 *   tray 는 알릴 것을 데몬 안에 쌓아 두고(마지막 50개 · 번호) 트레이가 내부 API 로 가져가 알림 창으로 띄운다 (/internal/notices)
 *   지금 답 대기인 세션(asking)도 같이 넘긴다 — 트레이는 그새 답한 답 대기 창을 스스로 닫는다
 *   안드로이드 앱 (SPEC 14.14 · 2026-11-28): 앱이 tailnet 으로 걸어 둔 요청에 답한다 (engine/applink.js · 푸시 서버를 거치지 않는다)
 *     앱이 붙어 있으면 그 폰의 브라우저 구독(이름이 Android 로 시작)에는 보내지 않는다 — 예비 길: 앱이 끊겼거나 받았다는 답이 없을 때만
 * 이 PC 의 다른 프로그램이 부탁한 알림 (/internal/notify · external): 사용자의 답을 기다리는 일 → `답 대기` 묶음 · 1분에 3개까지 (세션의 답 대기를 밀어내지 않게)
 * 데몬이 멈추면 데몬은 보낼 수 없다 — 「데몬 멈춤」은 트레이가 직접 (bin/push-send.js · bin/tray.ps1) */
const crypto = require('node:crypto');
const path = require('node:path');
const { readJsonOrQuarantine, writeJsonAtomic } = require('../lib/store.js');
const { endpointOk, keysOk, makeVapidKeys, vapidOk } = require('../lib/webpush.js');
const { tzParts } = require('../lib/schedule.js');
const { LIMIT_NAME } = require('../lib/limits.js');
const { AppLink } = require('./applink.js');

// 알림 묶음 → 화면 · 로그의 이름 (2026-11-28 「모드 전환」 → 「모델 전환」 — 화면의 다른 곳이 모두 모델) · 차례가 곧 묶음 목록
const GROUP_LABEL = { ask: '답 대기', mode: '모델 전환', usage: '사용량', warn: '경고' };
const GROUPS = Object.keys(GROUP_LABEL);
const MAX_DEVICES = 10;
const RATE = { windowMs: 60_000, max: 6 };
const EXT_MAX = 3; // 다른 프로그램이 부탁한 알림 (1분에)
const COOLDOWN = { ask: 60_000, mode: 0, usage: 0, 'fable-limit': 30 * 60_000, warn: 30 * 60_000 }; // 한도는 계정 단위라 여러 세션이 몇 분 사이에 잇달아 걸린다
const SEND = { ask: { ttl: 6 * 3600, urgency: 'high' }, mode: { ttl: 24 * 3600, urgency: 'high' }, usage: { ttl: 6 * 3600, urgency: 'high' }, warn: { ttl: 24 * 3600, urgency: 'normal' }, test: { ttl: 600, urgency: 'high' } };
const holdMs = (g) => (SEND[g] || SEND.warn).ttl * 1000; // 앱이 끊긴 동안 줄에 두는 시간 — 웹 푸시가 폰을 기다려 주는 시간과 같게
const RC_RE = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+$/;
const SELF_RE = /^알림/;
const QUIET_KEEP = ['ask', 'none']; // 조용한 시간에 보낼 것: 답 대기만 · 아무것도
const QUIET_DEFAULT = { enabled: false, from: 23, to: 8, keep: 'ask' };
const EXT_ID = /^[a-z0-9][a-z0-9:_-]{0,39}$/;
const APP_ID = /^[0-9a-f]{12}$/; // 앱 기기 번호 (앱이 만든다 · 브라우저 기기 번호와 같은 모양)
const isApp = (d) => d.kind === 'app';
const UNREAD = () => ({ ok: false, status: 503, error: 'file' }); // push.json 을 못 읽은 동안 (고치지 않는다 · 앱에 404 를 주지 않는다 — 앱이 스스로 끈다)
/** 앱이 있을 때 예비 길이 되는 구독: 그 폰의 브라우저 (기기 이름은 화면이 「운영체제 · 브라우저」로 정한다) */
const isAndroidWeb = (d) => !isApp(d) && /^Android\b/.test(d.name);
const hourOk = (h) => Number.isInteger(h) && h >= 0 && h <= 23;

/** 조용한 시간 값 다듬기 (모르는 값은 기본값) */
function quietOf(q) {
  const o = q && typeof q === 'object' ? q : {};
  return { enabled: o.enabled === true, from: hourOk(o.from) ? o.from : QUIET_DEFAULT.from, to: hourOk(o.to) ? o.to : QUIET_DEFAULT.to, keep: QUIET_KEEP.includes(o.keep) ? o.keep : QUIET_DEFAULT.keep };
}

/** 그 시(0 ~ 23)가 조용한 시간 안인가 — 밤을 넘기면(23 ~ 8) 둘로 나뉜다 · from = to 면 하루 종일 */
const inQuiet = (q, h) => (q.from === q.to ? true : q.from < q.to ? h >= q.from && h < q.to : h >= q.from || h < q.to);

/** 기기 번호 = 구독 주소의 해시 앞 12자 (화면도 같은 식으로 「이 기기」를 찾는다 · 주소 자체는 화면에 주지 않는다) */
const deviceId = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 12);
const cleanName = (s) => (typeof s === 'string' ? s.replace(/[^\p{L}\p{N} ._·-]/gu, '').trim().slice(0, 40) : '') || '기기';

/** 로그 한 줄 → 알림 묶음 (알리지 않을 것은 null) */
function groupOf(rec) {
  const a = rec && typeof rec.action === 'string' ? rec.action : '';
  if (!a || SELF_RE.test(a)) return null;
  if (a === '답 대기') return 'ask';
  if (a.startsWith('사용량 · ')) return 'usage';
  if (rec.kind === 'switch') {
    if (a === LIMIT_NAME.fable) return 'mode';
    if (a.startsWith('전환') && !/^수동/.test(rec.text || '')) return 'mode';
  }
  return rec.level === 'warn' ? 'warn' : null;
}

class Notifier {
  /** m: 감시(monitor) — cfg · slots · events · now · snap · warnOnce · clearWarns
   *  send: lib/webpush.js 의 sendPush (데몬만 넘긴다 — 없으면 기능 꺼짐 · 시험은 가짜) */
  constructor(m, send) {
    this.m = m;
    this.send = send;
    this.channel = send ? 'push' : m.cfg.access === 'local' ? 'tray' : null; // 받는 곳 (없으면 기능 꺼짐 · 시험 기본)
    this.trayQ = []; // tray: 트레이가 가져갈 알림 { seq, g, title, body, tag, url, t } (마지막 50개)
    this.asking = []; // tray: 지금 답 대기인 세션의 꼬리표 (ask:<슬롯>) — 점검마다
    this.seq = 0;
    this.file = path.join(m.cfg.dataDir, 'push.json');
    this.data = null;
    this.asks = new Map(); // slot → { due, reason } — 답 대기가 이어지면 알릴 때
    this.lastByTag = new Map(); // 꼬리표 → 마지막으로 보낸 때
    this.sent = []; // 최근 1분 동안 보낸 때
    this.failLogged = new Map(); // 기기 · 이유 → 마지막으로 남긴 때 (실패 로그는 한 시간에 한 번)
    this.app = new AppLink({ now: () => m.now(), onMiss: (payload, g, ids) => this.missed(payload, g, ids), stale: (n) => this.stale(n) }); // 안드로이드 앱 (SPEC 14.14)
  }

  get on() {
    return !!this.channel;
  }

  /** data/push.json (없으면 새로 · 깨졌으면 옆에 남기고 새로 · 열쇠를 새로 만들면 옛 구독은 쓸 수 없어 비운다)
   *  그 밖의 읽기 오류(백신 · 백업이 잠깐 잡음 — EBUSY · EPERM …)면 새로 만들지 않는다: 빈 값(unread)을 주되 들고 있지도 저장하지도 않고 다음에 다시 읽는다
   *  (전에는 그것도 없는 것으로 보고 기기 · 열쇠를 새로 만들어 덮어썼다 — 모든 기기의 알림이 말없이 끊긴다 · 2026-12-02 리뷰) */
  load() {
    if (this.data) return this.data;
    let raw = null;
    let bad = null;
    try {
      raw = readJsonOrQuarantine(this.file, null, (text) => (bad = text));
    } catch (e) {
      this.m.warnOnce(`push-read:${e.code}`, { kind: 'system', action: '알림 읽기 실패', text: e.code || '' });
      return { version: 1, vapid: null, devices: [], groups: Object.fromEntries(GROUPS.map((g) => [g, true])), quiet: quietOf(null), unread: true };
    }
    this.m.clearWarns('push-read:'); // 읽혔다 — 다시 못 읽으면 다시 남긴다 (저장도 같다 · 리뷰 2026-12-02)
    raw = raw && typeof raw === 'object' ? raw : {};
    const push = this.channel === 'push';
    const keep = vapidOk(raw.vapid);
    const all = push && Array.isArray(raw.devices) ? raw.devices.filter((d) => d && typeof d === 'object') : [];
    const list = all.filter((d) => (isApp(d) ? APP_ID.test(d.id) : keep && endpointOk(d.endpoint) && keysOk(d.keys))); // 앱 기기는 열쇠와 상관없다
    this.data = {
      version: 1,
      vapid: !push ? null : keep ? raw.vapid : makeVapidKeys(), // 트레이로만 받으면 열쇠를 만들지 않는다
      devices: list
        .slice(0, MAX_DEVICES)
        .map((d) => (isApp(d) ? { id: d.id, kind: 'app', name: cleanName(d.name), at: Number(d.at) || 0 } : { id: deviceId(d.endpoint), endpoint: d.endpoint, keys: { p256dh: d.keys.p256dh, auth: d.keys.auth }, name: cleanName(d.name), at: Number(d.at) || 0 })),
      groups: Object.fromEntries(GROUPS.map((g) => [g, !(raw.groups && raw.groups[g] === false)])),
      quiet: quietOf(raw.quiet),
    };
    if (push && !keep) this.save();
    if (bad) this.m.events.append({ kind: 'system', level: 'warn', action: '알림 설정 깨짐', text: bad }); // 다 읽은 뒤에 (로그가 알림을 다시 부른다)
    return this.data;
  }

  save() {
    if (!this.data) return; // 못 읽은 동안은 쓰지 않는다 (load)
    try {
      writeJsonAtomic(this.file, this.data);
      this.m.clearWarns('push-save:');
    } catch (e) {
      this.m.warnOnce(`push-save:${e.code}`, { kind: 'system', action: '알림 저장 실패', text: e.code || '' });
    }
    if (this.m.snap) this.m.snap.push = this.view(); // 화면에 바로 (다음 점검을 기다리지 않게)
  }

  /** 화면용 (기능이 꺼져 있으면 null) — 구독 주소 · 열쇠는 주지 않는다 */
  view() {
    if (!this.on) return null;
    const d = this.load();
    const common = { channel: this.channel, groups: { ...d.groups }, quiet: { ...d.quiet, now: this.quietNow() }, askDelaySec: this.m.cfg.push.askDelaySec };
    if (this.channel !== 'push') return common;
    const hasApp = d.devices.some(isApp);
    // 앱 기기: kind · 지금 붙어 있나(live) · 앱이 있을 때 그 폰의 브라우저 구독은 예비(backup)
    const devices = d.devices.map((x) => ({ id: x.id, name: x.name, at: x.at, ...(isApp(x) ? { kind: 'app', live: this.app.live(x.id) } : hasApp && isAndroidWeb(x) ? { backup: true } : {}) }));
    return { ...common, publicKey: d.vapid ? d.vapid.publicKey : null, devices };
  }

  /* ───── 기기 · 묶음 (화면에서 · 모두 바로 — 되돌리기 쉽다) ───── */

  subscribe({ endpoint, keys, name }) {
    if (this.channel !== 'push') return { ok: false, status: 503, error: 'push' };
    if (!endpointOk(endpoint)) return { ok: false, status: 400, error: 'endpoint' };
    if (!keysOk(keys)) return { ok: false, status: 400, error: 'keys' };
    const d = this.load();
    if (d.unread) return UNREAD();
    const id = deviceId(endpoint);
    const known = d.devices.some((x) => x.id === id);
    const rest = d.devices.filter((x) => x.id !== id);
    if (rest.length >= MAX_DEVICES) return { ok: false, status: 409, error: 'max' };
    const dev = { id, endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, name: cleanName(name), at: this.m.now() };
    d.devices = [...rest, dev];
    this.save();
    if (!known) this.m.events.append({ kind: 'settings', action: '알림 켬', text: dev.name });
    return { ok: true, id };
  }

  /** 안드로이드 앱 기기 넣기 (앱 화면의 「이 기기」 스위치 · SPEC 14.14) — 번호는 앱이 만든 것 */
  appRegister({ id, name }) {
    if (this.channel !== 'push') return { ok: false, status: 503, error: 'push' };
    if (typeof id !== 'string' || !APP_ID.test(id)) return { ok: false, status: 400, error: 'id' };
    const d = this.load();
    if (d.unread) return UNREAD();
    const known = d.devices.find((x) => x.id === id);
    if (known && !isApp(known)) return { ok: false, status: 409, error: 'id' };
    const rest = d.devices.filter((x) => x.id !== id);
    if (rest.length >= MAX_DEVICES) return { ok: false, status: 409, error: 'max' };
    const dev = { id, kind: 'app', name: cleanName(name || 'Android · 앱'), at: this.m.now() };
    d.devices = [...rest, dev];
    this.save();
    if (!known) this.m.events.append({ kind: 'settings', action: '알림 켬', text: dev.name });
    return { ok: true, id };
  }

  /** 앱이 걸어 두는 요청 (GET /api/app/poll) → { seq, notices, asking } · 모르는 기기는 404 (앱이 스스로 끈다) · 끊겼으면 null */
  async appPoll({ id, ack, wait, onClose }) {
    if (this.channel !== 'push') return { ok: false, status: 503, error: 'push' };
    if (this.load().unread) return UNREAD(); // 한 번 읽으면 들고 있으니 기다리는 사이에는 생기지 않는다
    const known = () => typeof id === 'string' && this.load().devices.some((x) => isApp(x) && x.id === id);
    if (!known()) return { ok: false, status: 404, error: 'device' };
    const r = await this.app.poll(id, ack, wait, onClose);
    return r && !known() ? { ok: false, status: 404, error: 'device' } : r; // 기다리는 사이에 뺀 기기
  }

  /** 앱이 받았다는 답을 안 한 알림 → 예비 길 (그 폰의 브라우저 구독) · 로그는 기기마다 한 시간에 한 번
   *  → 예비 길이 없으면 줄에 둘 시간 (앱이 다시 붙으면 준다 · applink.js check) */
  missed(payload, g, ids) {
    const d = this.load();
    for (const dev of d.devices.filter((x) => isApp(x) && ids.includes(x.id))) this.failed(dev, '답 없음');
    const backups = d.devices.filter(isAndroidWeb);
    if (!backups.length) return holdMs(g);
    this.viaBackup(backups, backups, payload, g, ids);
    return 0;
  }

  /** 웹 푸시로 보내고, 폰(backups)에 하나도 못 갔으면 앱 줄에 둔다 */
  viaBackup(to, backups, payload, g, appIds) {
    this.deliver(to, payload, g)
      .then((rs) => rs.some((r) => r.status >= 200 && r.status < 300 && backups.some((b) => b.id === r.id)) || this.hold(appIds, payload, g))
      .catch(() => {});
  }

  /** 앱이 끊겼고 예비 길도 없다: 줄에 두고 다시 붙으면 준다 (전에는 보낸 것으로 치고 버렸다 · 2026-12-22 리뷰) — 로그는 기기마다 한 시간에 한 번 */
  hold(appIds, payload, g) {
    if (!appIds.length) return;
    this.app.hold(appIds, payload, g, holdMs(g));
    const t = this.m.now();
    for (const dev of this.load().devices.filter((x) => appIds.includes(x.id))) {
      const last = this.failLogged.get(`${dev.id}:hold`);
      if (last !== undefined && t - last < 3_600_000) continue;
      this.failLogged.set(`${dev.id}:hold`, t);
      this.m.events.append({ kind: 'system', action: '알림 미룸', text: `${dev.name} 끊김 · 붙으면 보냄` });
    }
  }

  /** 줄에 둔 알림을 이제 버리나: 그새 답한 답 대기 · 조용한 시간의 것 (몰아 보내지 않는다) */
  stale(n) {
    if (n.tag.startsWith('ask:') && !this.asking.includes(n.tag)) return true;
    return this.muted(n.g);
  }

  /** 조용한 시간이라 보내지 않을 묶음인가 */
  muted(g, t = this.m.now()) {
    return this.quietNow(t) && !(g === 'ask' && this.load().quiet.keep === 'ask');
  }

  unsubscribe(id) {
    if (this.channel !== 'push') return { ok: false, status: 503, error: 'push' };
    const d = this.load();
    if (d.unread) return UNREAD();
    const dev = d.devices.find((x) => x.id === id);
    if (!dev) return { ok: true, changed: false };
    d.devices = d.devices.filter((x) => x.id !== id);
    if (isApp(dev)) this.app.forget(id);
    this.save();
    this.m.events.append({ kind: 'settings', action: '알림 끔', text: dev.name });
    return { ok: true, changed: true };
  }

  setGroup(group, enabled) {
    if (!this.on) return { ok: false, status: 503, error: 'push' };
    if (!GROUPS.includes(group) || typeof enabled !== 'boolean') return { ok: false, status: 400, error: 'group' };
    const d = this.load();
    if (d.unread) return UNREAD();
    if (d.groups[group] === enabled) return { ok: true, changed: false };
    d.groups[group] = enabled;
    if (group === 'ask' && !enabled) this.asks.clear();
    this.save();
    this.m.events.append({ kind: 'settings', action: '알림', text: `${GROUP_LABEL[group]} ${enabled ? '켬' : '끔'}` });
    return { ok: true, changed: true };
  }

  /** 조용한 시간 바꾸기 — 준 칸만 (enabled · from · to · keep) */
  setQuiet(o) {
    if (!this.on) return { ok: false, status: 503, error: 'push' };
    if (!o || typeof o !== 'object') return { ok: false, status: 400, error: 'quiet' };
    if (o.enabled !== undefined && typeof o.enabled !== 'boolean') return { ok: false, status: 400, error: 'enabled' };
    if ((o.from !== undefined && !hourOk(o.from)) || (o.to !== undefined && !hourOk(o.to))) return { ok: false, status: 400, error: 'hour' };
    if (o.keep !== undefined && !QUIET_KEEP.includes(o.keep)) return { ok: false, status: 400, error: 'keep' };
    const d = this.load();
    if (d.unread) return UNREAD();
    const next = quietOf({ ...d.quiet, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => ['enabled', 'from', 'to', 'keep'].includes(k) && v !== undefined)) });
    if (JSON.stringify(next) === JSON.stringify(d.quiet)) return { ok: true, changed: false };
    d.quiet = next;
    this.save();
    this.m.events.append({ kind: 'settings', action: '알림 · 조용한 시간', text: next.enabled ? `${next.from}시 ~ ${next.to}시 · ${next.keep === 'ask' ? '답 대기만' : '모두 끔'}` : '끔' });
    return { ok: true, changed: true };
  }

  /** 지금 조용한 시간인가 */
  quietNow(t = this.m.now()) {
    const q = this.load().quiet;
    return q.enabled && inQuiet(q, tzParts(t, this.m.cfg.fableReset.tz).h);
  }

  /** 시험 알림 (그 기기 하나 · 트레이면 트레이로) */
  async test(id) {
    if (!this.on) return { ok: false, status: 503, error: 'push' };
    if (this.channel === 'tray') {
      this.toTray({ title: '시험 알림', body: 'Session Manager', tag: 'test', url: './#settings', t: this.m.now() }, 'test');
      return { ok: true, tray: true };
    }
    const dev = this.load().devices.find((x) => x.id === id);
    if (!dev) return { ok: false, status: 404, error: 'device' };
    if (isApp(dev)) {
      // 앱: 붙어 있을 때만 (예비 길로 넘기지 않는다 — 앱에 닿는지 보려는 것)
      const n = this.app.push([dev.id], { title: '시험 알림', body: 'Session Manager', tag: 'test', url: './#settings/push', t: this.m.now() }, 'test', { backup: false });
      return n ? { ok: true, app: true } : { ok: false, status: 409, error: 'offline' };
    }
    const [r] = await this.deliver([dev], { title: '시험 알림', body: 'Session Manager', tag: 'test', url: './#settings/push', t: this.m.now() }, 'test');
    if (r.gone) return { ok: false, status: 410, error: 'gone' };
    if (r.error) return { ok: false, status: 502, error: r.error };
    return r.status >= 200 && r.status < 300 ? { ok: true, status: r.status } : { ok: false, status: 502, error: `http${r.status}` };
  }

  /* ───── 무엇을 · 언제 ───── */

  /** 로그 한 줄마다 (EventLog.onAppend) */
  onEvent(rec) {
    if (!this.on) return;
    const g = groupOf(rec);
    if (!g) return;
    const d = this.load();
    if (!d.groups[g] || (this.channel === 'push' && !d.devices.length)) return;
    if (g === 'ask') {
      // 바로 보내지 않는다 — 점검(tick)이 기다린 뒤에도 답 대기면 보낸다
      if (rec.slot) this.asks.set(rec.slot, { due: rec.t + this.m.cfg.push.askDelaySec * 1000, reason: rec.text || '' });
      return;
    }
    const slot = rec.slot ? this.m.slots.find((s) => s.id === rec.slot) : null;
    const name = slot ? slot.title : rec.slot || '';
    const tag = g === 'mode' ? (rec.action === LIMIT_NAME.fable ? 'fable-limit' : 'mode') : g === 'usage' ? `usage:${rec.action}` : `warn:${rec.action}:${rec.slot || ''}`;
    this.notify({ title: name ? `${rec.action} · ${name}` : rec.action, body: rec.text || '', tag, url: g === 'warn' ? './#log' : './#sessions', slot: rec.slot || '' }, g);
  }

  /** 점검마다 (화면 묶음을 만든 뒤): 기다린 답 대기 — 그새 답했거나 세션이 사라졌으면 보내지 않는다 */
  tick(snap, t) {
    const hasApp = this.channel === 'push' && this.load().devices.some(isApp);
    if (this.channel === 'tray' || hasApp) this.asking = (snap && Array.isArray(snap.slots) ? snap.slots : []).filter((x) => x.ask).map((x) => `ask:${x.id}`);
    if (hasApp) {
      this.app.setAsking(this.asking); // 앱이 그새 답한 답 대기 알림을 지우게
      this.app.check(t);
    }
    if (!this.on || !this.asks.size) return;
    for (const [slot, a] of this.asks) {
      const v = snap && snap.slots.find((x) => x.id === slot);
      if (!v || !v.ask) {
        this.asks.delete(slot);
        continue;
      }
      if (t < a.due) continue;
      const msg = { title: `답 대기 · ${v.title}`, body: v.ask.reason || a.reason, tag: `ask:${slot}`, url: RC_RE.test(v.rc || '') ? v.rc : './#sessions', slot };
      if (this.tooSoon(msg.tag, 'ask', t)) continue; // 쉬는 시간 · 1분 한도 — 버리지 않고 다음 점검에 다시 (전에는 1분 안의 두 번째 질문을 끝까지 알리지 않았다 · 2026-12-22 리뷰)
      this.asks.delete(slot);
      this.notify(msg, 'ask');
    }
  }

  /** 이 PC 의 다른 프로그램이 부탁한 알림 (/internal/notify · SPEC 14.8): 같은 id 는 폰에서 새것으로 바뀐다 → { ok, sent, why? }
   *  why: off = 알림이 꺼짐 · 기기 없음 · quiet = 조용한 시간 (부탁한 쪽이 끝난 뒤 다시 부탁할 수 있게 알려 준다) */
  external({ id, title, body }) {
    if (typeof id !== 'string' || !EXT_ID.test(id)) return { ok: false, status: 400, error: 'id' };
    const line = (s, max) => (typeof s === 'string' ? [...s.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()].slice(0, max).join('') : '');
    const msg = { title: line(title, 60), body: line(body, 300), tag: `ext:${id}`, url: './#sessions' };
    if (!msg.title) return { ok: false, status: 400, error: 'title' };
    if (!this.on) return { ok: true, sent: false, why: 'off' };
    const d = this.load();
    if (!d.groups.ask || (this.channel === 'push' && !d.devices.length)) return { ok: true, sent: false, why: 'off' };
    const t = this.m.now();
    if (this.quietNow(t) && d.quiet.keep !== 'ask') return { ok: true, sent: false, why: 'quiet' };
    this.extSent = (this.extSent || []).filter((x) => t - x < RATE.windowMs);
    if (this.extSent.length >= EXT_MAX) return { ok: false, status: 429, error: 'rate' };
    const r = this.notify(msg, 'ask');
    if (!r) return { ok: false, status: 429, error: 'rate' }; // 같은 꼬리표의 쉬는 시간 · 전체 1분 한도 — 부탁한 쪽이 잠시 뒤 다시
    this.extSent.push(t);
    return { ok: true, sent: true, ...(r === 'held' ? { held: true } : {}) }; // held = 앱이 끊겨 있어 다시 붙으면 간다
  }

  /** 지금은 못 보내나: 같은 꼬리표의 쉬는 시간 · 1분 한도 */
  tooSoon(tag, g, t) {
    const cd = tag === 'fable-limit' ? COOLDOWN['fable-limit'] : COOLDOWN[g] || 0;
    const last = this.lastByTag.get(tag);
    this.sent = this.sent.filter((x) => t - x < RATE.windowMs);
    return !!(cd && last !== undefined && t - last < cd) || this.sent.length >= RATE.max;
  }

  /** 쉬는 시간 · 1분 한도를 보고 보낸다 (기다리지 않는다) → 'sent' · 'held'(앱이 끊겨 줄에 둠) · false(안 보냄) */
  notify(msg, g) {
    const t = this.m.now();
    if (this.muted(g, t)) return false; // 조용한 시간 — 버린다
    if (this.tooSoon(msg.tag, g, t)) return false;
    this.lastByTag.set(msg.tag, t);
    this.sent.push(t);
    if (this.channel === 'tray') this.toTray({ ...msg, t }, g);
    else {
      const { slot: _slot, ...rest } = msg; // 폰에는 슬롯을 안 보낸다 (누르면 Remote Control · 대시보드)
      const payload = { ...rest, t };
      const all = this.load().devices;
      const webs = all.filter((x) => !isApp(x));
      // 앱이 붙어 있으면 앱으로 — 그 폰의 브라우저 구독은 예비 (앱이 답이 없을 때 missed 가 보낸다) · 다른 기기(PC 브라우저 …)는 늘
      const apps = all.filter(isApp).map((x) => x.id);
      const viaApp = this.app.push(apps, payload, g) > 0;
      const backups = webs.filter(isAndroidWeb);
      const to = viaApp ? webs.filter((x) => !isAndroidWeb(x)) : webs;
      if (!viaApp && apps.length && backups.length) this.viaBackup(to, backups, payload, g, apps);
      else {
        if (to.length) this.deliver(to, payload, g).catch(() => {});
        if (!viaApp && apps.length) {
          this.hold(apps, payload, g);
          return 'held';
        }
      }
    }
    return 'sent';
  }

  /** 트레이로 (로컬 모드): 쌓아 두면 트레이가 가져간다 — 화면을 열어 둔 Remote Control 링크는 넣지 않는다 (폰 연결 없음) */
  toTray(msg, g = '') {
    const url = /^\.\/#[a-z]+$/.test(msg.url || '') ? msg.url : './#sessions';
    this.trayQ.push({ seq: ++this.seq, g, title: msg.title, body: msg.body || '', tag: msg.tag || '', url, slot: typeof msg.slot === 'string' ? msg.slot : '', t: msg.t }); // slot: 트레이가 누르면 그 탭으로 (SPEC 14.7)
    if (this.trayQ.length > 50) this.trayQ.splice(0, this.trayQ.length - 50);
  }

  /** 트레이가 가져갈 것 (/internal/notices): since 보다 뒤의 것 · 지금 번호 · 지금 답 대기 — 트레이가 처음 물으면(since 없음) 지난 것은 주지 않는다 */
  notices(since) {
    if (this.channel !== 'tray') return { seq: 0, notices: [], asking: [] };
    const asking = [...this.asking];
    if (!Number.isInteger(since) || since < 0) return { seq: this.seq, notices: [], asking };
    return { seq: this.seq, notices: this.trayQ.filter((n) => n.seq > since), asking };
  }

  /** 기기마다 보낸다 → [{ id, status } | { id, gone } | { id, error }] — 없어진 구독(404 · 410)은 뺀다 */
  async deliver(devices, payload, g) {
    const d = this.load();
    const opts = { vapid: d.vapid, subject: this.m.cfg.push.subject, ...SEND[g], tag: payload.tag, now: this.m.now() };
    return Promise.all(
      devices.map(async (dev) => {
        try {
          const r = await this.send(dev, payload, opts);
          if (r.status === 404 || r.status === 410) {
            this.drop(dev, r.status);
            return { id: dev.id, status: r.status, gone: true };
          }
          if (r.status < 200 || r.status >= 300) this.failed(dev, `http ${r.status}`);
          return { id: dev.id, status: r.status };
        } catch (e) {
          this.failed(dev, (e && e.code) || 'error');
          return { id: dev.id, error: (e && e.code) || 'error' };
        }
      }),
    );
  }

  drop(dev, status) {
    const d = this.load();
    const n = d.devices.length;
    d.devices = d.devices.filter((x) => x.id !== dev.id);
    if (d.devices.length === n) return;
    this.save();
    this.m.events.append({ kind: 'system', level: 'warn', action: '알림 기기 빠짐', text: `${dev.name} · ${status}` });
  }

  failed(dev, why) {
    const key = `${dev.id}:${why}`;
    const t = this.m.now();
    const last = this.failLogged.get(key);
    if (last !== undefined && t - last < 3_600_000) return;
    this.failLogged.set(key, t);
    this.m.events.append({ kind: 'system', level: 'warn', action: '알림 실패', text: `${dev.name} · ${why}` });
  }
}

module.exports = { Notifier, groupOf, deviceId, inQuiet, GROUP_LABEL };
