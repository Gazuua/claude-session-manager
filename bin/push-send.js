'use strict';
/* 데몬 멈춤 · 다시 뜸 폰 알림 (SPEC 14.7 · 14.8 · 사용자 승인 2026-11-28) — PC 트레이(bin/tray.ps1)가 부른다
 *   node bin/push-send.js --config <설정> --event down|up [--dry-run]
 * 로컬 모드(access: local · SPEC 15.1)는 폰으로 보내지 않는다 — 같은 규칙으로 판단만 해서 SHOW<탭>제목<탭>내용 / SKIP<탭>이유 를 찍고 트레이가 Windows 알림으로 띄운다
 * 데몬이 멈추면 데몬은 알림을 보낼 수 없다 → 따로 도는 트레이가 데몬 대신 보낸다
 * - data/push.json 의 기기 · VAPID 열쇠로 (읽기만 — 없어진 구독은 데몬이 다음에 정리한다)
 * - 「경고」 묶음이 꺼져 있거나 조용한 시간이면 보내지 않는다 (데몬의 알림과 같은 규칙 · engine/notify.js)
 * 끝 코드: 0 = 보냄 · 보낼 것 없음 / 1 = 실패 / 2 = 사용법 */
const path = require('node:path');
const { loadConfig, resolveConfigPath } = require('../src/config.js');
const { readJson } = require('../src/lib/store.js');
const { sendPush, endpointOk, keysOk, vapidOk } = require('../src/lib/webpush.js');
const { tzParts } = require('../src/lib/schedule.js');
const { inQuiet } = require('../src/engine/notify.js');

const pad = (n) => String(n).padStart(2, '0');

/** 보낼지 · 무엇을 → { skip } 또는 { payload, devices, opts } (보내기 없이 판단만 · 시험) — local = 트레이가 띄움 (기기 · 열쇠는 안 본다) */
function plan(cfg, data, event, now = Date.now(), { local = false } = {}) {
  data = data || {};
  const devices = local ? [] : (Array.isArray(data.devices) ? data.devices : []).filter((d) => d && endpointOk(d.endpoint) && keysOk(d.keys));
  if (!local && !vapidOk(data.vapid)) return { skip: '알림 설정 없음' };
  if (!local && !devices.length) return { skip: '기기 없음' };
  if (data.groups && data.groups.warn === false) return { skip: '경고 묶음 꺼짐' };
  const p = tzParts(now, cfg.fableReset.tz);
  const q = data.quiet || {};
  if (q.enabled === true && Number.isInteger(q.from) && Number.isInteger(q.to) && inQuiet(q, p.h)) return { skip: '조용한 시간' };
  const at = `${pad(p.h)}:${pad(p.mi)}`;
  const down = event === 'down';
  return {
    devices,
    payload: { title: down ? '데몬 멈춤' : '데몬 다시 뜸', body: down ? `${at} · 세션은 그대로` : at, tag: 'daemon', url: './#sessions', t: now },
    opts: local ? null : { vapid: data.vapid, subject: cfg.push.subject, ttl: 6 * 3600, urgency: down ? 'high' : 'normal', tag: 'daemon', now },
  };
}

async function main(argv = process.argv) {
  const i = argv.indexOf('--event');
  const event = i >= 0 ? argv[i + 1] : '';
  if (event !== 'down' && event !== 'up') {
    console.error('사용: node bin/push-send.js --config <설정> --event down|up [--dry-run]');
    return 2;
  }
  const cfg = loadConfig(resolveConfigPath(argv));
  const local = cfg.access === 'local';
  const p = plan(cfg, readJson(path.join(cfg.dataDir, 'push.json'), null), event, Date.now(), { local });
  if (local) {
    console.log(p.skip ? `SKIP\t${p.skip}` : `SHOW\t${p.payload.title}\t${p.payload.body}`);
    return 0;
  }
  if (p.skip) {
    console.log(`안 보냄 · ${p.skip}`);
    return 0;
  }
  if (argv.includes('--dry-run')) {
    console.log(`보낼 것 · ${p.payload.title} · 기기 ${p.devices.length}`);
    return 0;
  }
  const r = await Promise.allSettled(p.devices.map((d) => sendPush(d, p.payload, p.opts)));
  const ok = r.filter((x) => x.status === 'fulfilled' && x.value.status >= 200 && x.value.status < 300).length;
  console.log(`보냄 · ${p.payload.title} · ${ok}/${p.devices.length}`);
  return ok ? 0 : 1;
}

if (require.main === module) {
  main()
    .then((code) => (process.exitCode = code))
    .catch((e) => {
      console.error(String((e && e.message) || e));
      process.exitCode = 1;
    });
}

module.exports = { plan, main };
