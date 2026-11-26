'use strict';
/* Edge headless (개발 도구 공용 · 제품 코드 아님): 임시 프로필로 띄우고 DevTools 프로토콜로 다룬다
 * 사용자의 브라우저 · 프로필 · 확장과 떨어져 있다. 다 쓰면 Browser.close 로 닫고 임시 프로필을 지운다 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFile(f, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Edge 가 아직 쓰는 중이면 EBUSY · 다 쓰기 전이면 빈 글 — 둘 다 다시 기다린다
    try {
      const s = fs.readFileSync(f, 'utf8');
      if (s.includes('\n')) return s;
    } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'EBUSY') throw e;
    }
    await sleep(100);
  }
  throw new Error(`${f} 없음`);
}

/** DevTools 웹소켓 하나: send(method, params) · on(listener) */
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message));
      else resolve(m.result);
    } else if (m.method) for (const l of listeners) l(m);
  });
  const ready = new Promise((r, j) => {
    ws.addEventListener('open', r);
    ws.addEventListener('error', j);
  });
  return {
    ready,
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const n = ++id;
        pending.set(n, { resolve, reject });
        ws.send(JSON.stringify({ id: n, method, params }));
      }),
    on: (fn) => listeners.push(fn),
    close: () => ws.close(),
  };
}

/** Edge 를 띄운다 → { newPage, close } */
async function launchEdge() {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-edge-'));
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${prof}`, 'about:blank'], {
    stdio: 'ignore',
    windowsHide: true,
  });
  let browser = null;
  const close = async () => {
    if (browser) {
      await browser.send('Browser.close').catch(() => {});
      browser.close();
    }
    await sleep(500);
    try {
      fs.rmSync(prof, { recursive: true, force: true });
    } catch {
      // Edge 가 아직 잡고 있으면 남겨 둔다 (임시 폴더)
    }
    if (edge.exitCode === null) edge.unref();
  };
  try {
    const port = (await waitFile(path.join(prof, 'DevToolsActivePort'), 20000)).split(/\r?\n/)[0];
    const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    browser = cdp(ver.webSocketDebuggerUrl);
    await browser.ready;
    /** 새 탭 → { page, errors(콘솔 오류 · 예외), close } */
    const newPage = async () => {
      const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = cdp(list.find((t) => t.id === targetId).webSocketDebuggerUrl);
      await page.ready;
      const errors = [];
      page.on((m) => {
        if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception ? m.params.exceptionDetails.exception.description : m.params.exceptionDetails.text);
        if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
      });
      await page.send('Runtime.enable');
      await page.send('Log.enable');
      await page.send('Page.enable');
      return {
        page,
        errors,
        close: async () => {
          page.close();
          await browser.send('Target.closeTarget', { targetId });
        },
      };
    };
    return { newPage, close };
  } catch (e) {
    await close();
    throw e;
  }
}

/** 기기 크기 흉내 (일반 headless 는 창 폭을 500px 아래로 줄이지 못한다) · 밝기 */
async function emulate(page, { w, h, scale = 1, dark = false }) {
  await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: w <= 700 });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
}

/** 선택자로 찾은 첫 요소를 누른다 → 'ok' | 'none' */
async function click(page, selector) {
  const r = await page.send('Runtime.evaluate', { expression: `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return 'none'; el.click(); return 'ok'; })()`, returnByValue: true });
  return r.result.value;
}

module.exports = { launchEdge, emulate, click, sleep };
