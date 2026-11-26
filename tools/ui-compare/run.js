'use strict';
/* 화면 비교 (개발 도구 · 제품 코드 아님): 옛 화면과 지금 화면을 같은 꾸민 데이터 · 같은 시나리오로 다루고
 * DOM(body) · 포커스 · 주소 · 테마 · 콘솔 오류가 같은지 본다. 화면 코드를 크게 고칠 때 동작이 그대로인지 확인하려고
 *   사용: node tools/ui-compare/run.js <옛 web 폴더> [시나리오 이름 거르기]
 *   예:   git archive HEAD web | tar -x -C <임시 폴더>  →  node tools/ui-compare/run.js <임시 폴더>/web
 * 옛 화면은 단순 정적 서버로, 지금 화면은 실제 서버 코드(src/server/http.js · STATIC · CSP)로 서빙한다 (포트 18801 · 18802)
 * 다르면 처음 다른 자리 앞뒤를 보여 주고 종료 코드 1 */
const path = require('node:path');
const { spawn } = require('node:child_process');
const { launchEdge, emulate, click, sleep } = require('../edge.js');
const SCENARIOS = require('./scenarios.js');

const OLD_PORT = 18801;
const NEW_PORT = 18802;
const KEYS = { Escape: 27, Tab: 9, Enter: 13 };

// 시계(연결 · n초 전)와 스크립트 태그는 비교하지 않는다
const CAPTURE = `(() => {
  const a = document.activeElement;
  const active = a ? a.tagName + '.' + (a.className || '') + '[' + (a.dataset ? JSON.stringify(a.dataset) : '') + ']' : '-';
  const html = document.body.innerHTML.replace(/<script[^>]*><\\/script>/g, '').replace(/(<span class="sync-st[^"]*" id="sync">)[^<]*(<\\/span>)/g, '$1~$2');
  return JSON.stringify({ hash: location.hash, root: document.documentElement.className + ' theme=' + (document.documentElement.dataset.theme || ''), title: document.title, active, html });
})()`;

function startServer(args, port) {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [path.join(__dirname, 'server.js'), ...args], { stdio: ['pipe', 'pipe', 'inherit'] });
    c.stdout.on('data', (d) => (String(d).includes(`listening ${port}`) ? resolve(c) : null));
    c.on('exit', (code) => reject(new Error(`서버 ${args[0]} 끝남 (${code})`)));
  });
}

async function runScenario(edge, base, [, dev, hash, steps]) {
  const { page, errors, close } = await edge.newPage();
  await emulate(page, dev);
  await page.send('Page.navigate', { url: `${base}/${hash}` });
  await sleep(1200);
  for (const st of steps) {
    const kind = st.slice(0, 2);
    const v = st.slice(2);
    if (kind === 'w:') await sleep(Number(v));
    else if (kind === 'e:') {
      await page.send('Runtime.evaluate', { expression: v });
      await sleep(250);
    } else if (kind === 'c:') {
      if ((await click(page, v)) !== 'ok') errors.push(`누를 것 없음: ${v}`);
      await sleep(250);
    } else if (kind === 'k:') {
      for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: v, code: v, windowsVirtualKeyCode: KEYS[v] || 0 });
      await sleep(250);
    }
  }
  const r = await page.send('Runtime.evaluate', { expression: CAPTURE, returnByValue: true });
  await close();
  return { ...JSON.parse(r.result.value), errors };
}

function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

async function main() {
  const [oldWeb, only] = process.argv.slice(2);
  if (!oldWeb) {
    console.error('사용: node tools/ui-compare/run.js <옛 web 폴더> [시나리오 이름 거르기]');
    process.exit(2);
  }
  const servers = [await startServer(['old', path.resolve(oldWeb), String(OLD_PORT)], OLD_PORT), await startServer(['real', String(NEW_PORT)], NEW_PORT)];
  const edge = await launchEdge();
  let same = 0;
  let diff = 0;
  try {
    for (const sc of SCENARIOS) {
      if (only && !sc[0].includes(only)) continue;
      const a = await runScenario(edge, `http://127.0.0.1:${OLD_PORT}`, sc);
      const b = await runScenario(edge, `http://127.0.0.1:${NEW_PORT}`, sc);
      const bad = ['hash', 'root', 'title', 'active', 'html'].filter((k) => a[k] !== b[k]);
      if (!bad.length && JSON.stringify(a.errors) === JSON.stringify(b.errors)) {
        same++;
        console.log(`같음  ${sc[0]}${a.errors.length ? `  · 양쪽 같은 오류 ${JSON.stringify(a.errors.slice(0, 2))}` : ''}`);
        continue;
      }
      diff++;
      console.log(`다름  ${sc[0]}  ${bad.join(' ')}${a.errors.length || b.errors.length ? `  오류 옛 ${JSON.stringify(a.errors.slice(0, 2))} · 새 ${JSON.stringify(b.errors.slice(0, 2))}` : ''}`);
      for (const k of bad) {
        if (k !== 'html') {
          console.log(`   ${k}: ${a[k]}  →  ${b[k]}`);
          continue;
        }
        const i = firstDiff(a.html, b.html);
        console.log(`   옛 @${i}: …${a.html.slice(Math.max(0, i - 80), i + 120)}`);
        console.log(`   새 @${i}: …${b.html.slice(Math.max(0, i - 80), i + 120)}`);
      }
    }
  } finally {
    await edge.close();
    for (const s of servers) s.stdin.end(); // 서버는 stdin 이 닫히면 스스로 끝난다
  }
  console.log(`\n같음 ${same} · 다름 ${diff}`);
  process.exitCode = diff ? 1 : 0;
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(2);
});
