'use strict';
/* 화면 점검 도구 (개발용 · 제품 코드 아님): Edge headless 로 기기 크기 · 테마별 캡처와 간단한 검사
 * - 사용: node tools/shot.js <출력 폴더> <기준 주소> [이름=경로@폭x높이[@배율][@dark] ...]
 *   예: node tools/shot.js out http://127.0.0.1:8767 phone=#sessions@390x844@2 pc=#sessions@1440x900@1.2@dark
 *   폰 글자 크기: …@fs=1.15 (글자 토큰 × 배율 — 안드로이드 앱이 폰 설정을 알려 줄 때와 같은 길 · web/theme.js --fs-k · 사용자 폰 384 × 115%)
 *   누르기: …@click=<CSS 선택자> (여러 번 · 차례대로 · 0.4초 간격) · 기다리기: …@sleep=<ms> · 그 요소까지 내리기: …@scroll=<CSS 선택자> — 예: p-sheet=#sessions@390x844@2@click=[data-act=sheet]
 * - 검사: 가로 넘침(문서 폭 > 화면 폭) · 화면 밖으로 나간 요소 · 12px 보다 작은 글자 · 잘린 글자(… 로 줄인 칸 — clipped) · 콘솔 오류 */
const fs = require('node:fs');
const path = require('node:path');
const { launchEdge, emulate, click, sleep } = require('./edge.js');

function parseShot(spec) {
  const eq = spec.indexOf('=');
  const name = spec.slice(0, eq);
  const rest = spec.slice(eq + 1);
  const [hash, size, ...flags] = rest.split('@');
  const [w, h] = size.split('x').map(Number);
  let scale = 1;
  let dark = false;
  let wait = 1500;
  const clicks = [];
  for (const f of flags) {
    if (f.startsWith('click=') || f.startsWith('sleep=') || f.startsWith('scroll=') || f.startsWith('fs=')) clicks.push(f);
    else if (f === 'dark') dark = true;
    else if (f.startsWith('wait')) wait = Number(f.slice(4));
    else scale = Number(f);
  }
  return { name, hash, w, h, scale, dark, wait, clicks };
}

const CHECK = `(() => {
  const out = { overflowX: document.documentElement.scrollWidth - innerWidth, offscreen: [], tiny: [], clipped: [] };
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    if (r.right > innerWidth + 1 && !el.closest('table') ) out.offscreen.push((el.className && String(el.className)) || el.tagName);
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText && parseFloat(cs.fontSize) < 12) out.tiny.push(el.tagName + '.' + el.className + ' ' + cs.fontSize);
    // 잘린 글자: … 로 줄이는 칸인데 글자가 칸보다 길다 (넘치지는 않아도 값이 안 보인다)
    if (cs.textOverflow === 'ellipsis' && cs.overflowX !== 'visible' && !el.querySelector('.mm-open')) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); // 배율 전 px — 글자 폭(보이는 px)은 배율로 나눠 맞춘다 (PC 배율 · web/js/zoom.js)
      if (el.scrollWidth > el.clientWidth + 1 || range.getBoundingClientRect().width / (el.currentCSSZoom || 1) > room + 1) out.clipped.push((String(el.className) || el.tagName) + ': ' + el.textContent.trim().slice(0, 24));
    }
  }
  out.offscreen = [...new Set(out.offscreen)].slice(0, 10);
  out.tiny = [...new Set(out.tiny)].slice(0, 10);
  out.clipped = [...new Set(out.clipped)].slice(0, 10);
  return JSON.stringify(out);
})()`;

async function main() {
  const [outDir, base, ...specs] = process.argv.slice(2);
  if (!outDir || !base || !specs.length) {
    console.error('사용: node tools/shot.js <출력 폴더> <기준 주소> 이름=#화면@폭x높이[@배율][@dark] ...');
    process.exit(2);
  }
  fs.mkdirSync(outDir, { recursive: true });
  const edge = await launchEdge();
  try {
    for (const spec of specs) {
      const s = parseShot(spec);
      const { page, errors, close } = await edge.newPage();
      await emulate(page, s);
      await page.send('Page.navigate', { url: `${base}/${s.hash}` });
      await sleep(s.wait);
      for (const step of s.clicks) {
        if (step.startsWith('sleep=')) {
          await sleep(Number(step.slice(6)));
          continue;
        }
        if (step.startsWith('fs=')) {
          const k = Number(step.slice(3));
          await page.send('Runtime.evaluate', { expression: `document.documentElement.style.setProperty('--fs-k', '${k}'); window.dispatchEvent(new Event('resize'));` });
          await sleep(2500); // 다음 새로 읽기에 위 띠 맞춤(fitTop)도 다시 잰다
          continue;
        }
        if (step.startsWith('scroll=')) {
          const q = JSON.stringify(step.slice(7));
          const r = await page.send('Runtime.evaluate', { expression: `(() => { const el = document.querySelector(${q}); if (!el) return 'none'; el.scrollIntoView({ block: 'start' }); return 'ok'; })()`, returnByValue: true });
          if (r.result.value !== 'ok') errors.push(`내릴 것 없음: ${step.slice(7)}`);
          await sleep(300);
          continue;
        }
        const sel = step.slice(6);
        if ((await click(page, sel)) !== 'ok') errors.push(`누를 것 없음: ${sel}`);
        await sleep(400);
      }
      const r = await page.send('Runtime.evaluate', { expression: CHECK, returnByValue: true });
      const shot = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(outDir, `${s.name}.png`), Buffer.from(shot.data, 'base64'));
      console.log(`${s.name}: ${r.result.value}${errors.length ? ` · 오류 ${JSON.stringify(errors.slice(0, 3))}` : ''}`);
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
