'use strict';
/* 아이콘 만들기 (개발용 · 제품 코드 아님 · SPEC 14.7 · 14.8): Edge headless 로 SVG 를 그려 PNG · ICO 로 저장
 *   node tools/make-icons.js
 * 앱 아이콘 = 강조색(--pen · 라이트 값) 둥근 네모 + 흰 선 아이콘 list (세션 목록 · SPEC 20 트레이 아이콘 기본안)
 *   web/icon-192 · icon-512        둥근 네모 · 바깥은 투명 (홈 화면에 추가 · purpose any)
 *   web/icon-maskable-512          꽉 찬 네모 · 아이콘은 가운데 안전 영역 안 (purpose maskable — 기기가 모양을 잘라 쓴다)
 *   web/badge-96                   흰 선 아이콘만 · 투명 바탕 (안드로이드 알림 줄의 작은 아이콘 — 모양만 쓴다)
 *   bin/tray/csm-tray.ico · csm-tray-off.ico   PC 트레이 알림 영역 (켜짐 · 멈춤 = --ink4 회색) · 배율마다 크기를 따로 (흐리지 않게)
 *   bin/tray/<이름>-<16|20|24|32>.png          트레이 메뉴 줄 아이콘 = 화면 선 아이콘 그대로 (--ink2 · 선 1.4)
 *   bin/tray/toast/<이름>-<20 … 40>.png       알림 창 카드의 아이콘 = 화면 선 아이콘 · 흰색 (트레이가 묶음 · 테마 색으로 칠한다 · SPEC 15.1)
 *     node tools/make-icons.js --toast        이것만 다시
 * 트레이 방식은 hyper_hq docs/brand/make.mjs (main 0298bbde) 와 같다 — ICO 는 PNG 를 그대로 담는다 (Vista 이후) */
const fs = require('node:fs');
const path = require('node:path');
const { launchEdge, sleep } = require('./edge.js');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const TRAY = path.join(ROOT, 'bin', 'tray');
const tokens = fs.readFileSync(path.join(WEB, 'tokens.css'), 'utf8');
const tok = (name) => new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(tokens)[1]; // 첫 것 = 라이트
const PEN = tok('pen');
const INK2 = tok('ink2');
const INK4 = tok('ink4');
const HQI = (() => {
  const box = { window: {} };
  require('node:vm').runInNewContext(fs.readFileSync(path.join(WEB, 'icons.js'), 'utf8'), box);
  return box.window.HQI;
})();

/** 앱 아이콘: size · 아이콘 비율 · 바탕(round · full · none) · 바탕색 · 선 굵기(16 칸 기준) */
function tile({ size, scale, bg, stroke, color = PEN }) {
  const back = bg === 'round' ? `<rect width="16" height="16" rx="3.6" fill="${color}"/>` : bg === 'full' ? `<rect width="16" height="16" fill="${color}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16">${back}<g transform="translate(8 8) scale(${scale}) translate(-8.05 -8)" fill="none" stroke="#ffffff" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${HQI.list}</g></svg>`;
}
/** 메뉴 줄 아이콘: 화면 선 아이콘 그대로 */
/** 알림 창 아이콘: 흰 선 (모양만 · 색은 트레이가) */
const mask = (name, size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" color="#ffffff">${HQI[name]}</svg>`;
const line = (name, size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="${INK2}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" color="${INK2}">${HQI[name]}</svg>`;

/** Windows .ico (PNG 를 그대로 담음 · hyper_hq make.mjs 와 같다) */
function ico(list) {
  const head = Buffer.alloc(6 + 16 * list.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(list.length, 4);
  let off = head.length;
  list.forEach(({ size, buf }, i) => {
    const o = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, o);
    head.writeUInt8(size >= 256 ? 0 : size, o + 1);
    head.writeUInt16LE(1, o + 4);
    head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(buf.length, o + 8);
    head.writeUInt32LE(off, o + 12);
    off += buf.length;
  });
  return Buffer.concat([head, ...list.map((l) => l.buf)]);
}

const WEB_OUT = [
  ['icon-192.png', { size: 192, scale: 0.66, bg: 'round', stroke: 1.5 }],
  ['icon-512.png', { size: 512, scale: 0.66, bg: 'round', stroke: 1.5 }],
  ['icon-maskable-512.png', { size: 512, scale: 0.5, bg: 'full', stroke: 1.6 }],
  ['badge-96.png', { size: 96, scale: 0.92, bg: 'none', stroke: 1.9 }],
];
// 알림 영역 크기 = 배율 100 · 125 · 150 · 175 · 200 · 250 · 300% — 작을수록 선을 굵게 · 아이콘을 크게 (16px 에서도 세 줄이 보이게)
const TRAY_ICO = [16, 20, 24, 28, 32, 40, 48];
const trayTile = (size, color) => tile({ size, scale: size <= 20 ? 0.8 : 0.74, bg: 'round', stroke: size <= 20 ? 2 : size <= 28 ? 1.8 : 1.6, color });
const TRAY_LINES = ['home', 'clock', 'refresh', 'play', 'power', 'sync', 'list'];
const TRAY_LINE_SIZES = [16, 20, 24, 32];
// 알림 창: 카드 아이콘 20px × 배율 100 · 125 · 150 · 175 · 200%
const TOAST_ICONS = ["bell", "info", "sync", "power", "clock", "check"];
const TOAST_SIZES = [20, 25, 30, 35, 40];

async function main() {
  fs.mkdirSync(TRAY, { recursive: true });
  const edge = await launchEdge();
  const shot = async (svgText, size) => {
    const { page, close } = await edge.newPage();
    await page.send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
    await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    const html = `<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block}</style></head><body>${svgText}</body></html>`;
    await page.send('Page.navigate', { url: `data:text/html;base64,${Buffer.from(html).toString('base64')}` });
    await sleep(300);
    const r = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size, height: size, scale: 1 } });
    await close();
    return Buffer.from(r.data, 'base64');
  };
  try {
    fs.mkdirSync(path.join(TRAY, "toast"), { recursive: true });
    for (const name of TOAST_ICONS) for (const n of TOAST_SIZES) fs.writeFileSync(path.join(TRAY, "toast", `${name}-${n}.png`), await shot(mask(name, n), n));
    console.log(`bin/tray/toast/<이름>-<크기>.png (${TOAST_ICONS.join(" · ")} × ${TOAST_SIZES.join(" · ")})`);
    if (process.argv.includes("--toast")) return;
    for (const [name, o] of WEB_OUT) {
      fs.writeFileSync(path.join(WEB, name), await shot(tile(o), o.size));
      console.log(`web/${name}`);
    }
    for (const [file, color] of [
      ['csm-tray.ico', PEN],
      ['csm-tray-off.ico', INK4],
    ]) {
      const parts = [];
      for (const n of TRAY_ICO) parts.push({ size: n, buf: await shot(trayTile(n, color), n) });
      fs.writeFileSync(path.join(TRAY, file), ico(parts));
      console.log(`bin/tray/${file} (${TRAY_ICO.join(' · ')})`);
    }
    for (const name of TRAY_LINES) for (const n of TRAY_LINE_SIZES) fs.writeFileSync(path.join(TRAY, `${name}-${n}.png`), await shot(line(name, n), n));
    console.log(`bin/tray/<이름>-<크기>.png (${TRAY_LINES.join(' · ')} × ${TRAY_LINE_SIZES.join(' · ')})`);
  } finally {
    await edge.close();
  }
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
