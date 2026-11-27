'use strict';
/* 앱 아이콘 만들기 (개발용 · 제품 코드 아님 · SPEC 14.8): Edge headless 로 SVG 를 그려 web/ 에 PNG 로 저장
 *   node tools/make-icons.js
 * 모양: 강조색(--pen · 라이트 값) 둥근 네모 + 흰 선 아이콘 list (세션 목록 · SPEC 20 트레이 아이콘 기본안과 같은 것)
 *   icon-192 · icon-512   둥근 네모 · 바깥은 투명 (purpose any)
 *   icon-maskable-512     꽉 찬 네모 · 아이콘은 가운데 안전 영역 안 (purpose maskable — 기기가 모양을 잘라 쓴다)
 *   badge-96              흰 선 아이콘만 · 투명 바탕 (안드로이드 알림 줄의 작은 아이콘 — 모양만 쓴다) */
const fs = require('node:fs');
const path = require('node:path');
const { launchEdge, sleep } = require('./edge.js');

const WEB = path.join(__dirname, '..', 'web');
const tokens = fs.readFileSync(path.join(WEB, 'tokens.css'), 'utf8');
const PEN = /--pen:\s*(#[0-9a-f]{6})/i.exec(tokens)[1]; // 첫 것 = 라이트
const icons = fs.readFileSync(path.join(WEB, 'icons.js'), 'utf8');
const LIST = /list: '([^']+)'/.exec(icons)[1];

/** size · 아이콘 비율 · 바탕(round · full · none) · 선 굵기(16 칸 기준) */
function svg({ size, scale, bg, stroke }) {
  const back = bg === 'round' ? `<rect width="16" height="16" rx="3.6" fill="${PEN}"/>` : bg === 'full' ? `<rect width="16" height="16" fill="${PEN}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16">${back}<g transform="translate(8 8) scale(${scale}) translate(-8.05 -8)" fill="none" stroke="#ffffff" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${LIST}</g></svg>`;
}

const OUT = [
  ['icon-192.png', { size: 192, scale: 0.66, bg: 'round', stroke: 1.5 }],
  ['icon-512.png', { size: 512, scale: 0.66, bg: 'round', stroke: 1.5 }],
  ['icon-maskable-512.png', { size: 512, scale: 0.5, bg: 'full', stroke: 1.6 }],
  ['badge-96.png', { size: 96, scale: 0.92, bg: 'none', stroke: 1.9 }],
];

async function main() {
  const edge = await launchEdge();
  try {
    for (const [name, o] of OUT) {
      const { page, close } = await edge.newPage();
      await page.send('Emulation.setDeviceMetricsOverride', { width: o.size, height: o.size, deviceScaleFactor: 1, mobile: false });
      await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
      const html = `<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block}</style></head><body>${svg(o)}</body></html>`;
      await page.send('Page.navigate', { url: `data:text/html;base64,${Buffer.from(html).toString('base64')}` });
      await sleep(400);
      const shot = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: o.size, height: o.size, scale: 1 } });
      fs.writeFileSync(path.join(WEB, name), Buffer.from(shot.data, 'base64'));
      console.log(`${name} ${o.size}px`);
      await close();
    }
  } finally {
    await edge.close();
  }
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
