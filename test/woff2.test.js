'use strict';
/* WOFF2 → TrueType (src/lib/woff2.js) · 알림 창 글꼴 (bin/tray-font.js) — SPEC 15.1
 * 화면 글꼴(web/fonts/PretendardVariable.woff2)을 실제로 풀어 sfnt 구조를 검사한다 (GDI 로 그리는 것은 FINDINGS 10.43) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decodeWoff2, checksum } = require('../src/lib/woff2.js');
const { ensureFont, SRC } = require('../bin/tray-font.js');

const font = decodeWoff2(fs.readFileSync(SRC));
const tables = (() => {
  const t = {};
  const n = font.readUInt16BE(4);
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    t[font.toString('latin1', o, o + 4)] = { sum: font.readUInt32BE(o + 4), off: font.readUInt32BE(o + 8), len: font.readUInt32BE(o + 12) };
  }
  return t;
})();
const tab = (tag) => font.subarray(tables[tag].off, tables[tag].off + tables[tag].len);

test('sfnt 머리 · 표 목록 (이름 차례 · 4 바이트 맞춤 · 표마다 검사합 · 글꼴 전체 검사합)', () => {
  assert.equal(font.readUInt32BE(0), 0x00010000, 'TrueType');
  const tags = Object.keys(tables);
  assert.deepEqual(tags, [...tags].sort());
  for (const t of ['cmap', 'glyf', 'loca', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'fvar', 'gvar']) assert.ok(tables[t], t);
  for (const [tag, t] of Object.entries(tables)) {
    assert.equal(t.off % 4, 0, tag);
    if (tag !== 'head') assert.equal(checksum(tab(tag)), t.sum, `${tag} 검사합`);
  }
  assert.equal(checksum(font), 0xb1b0afba, 'head.checkSumAdjustment');
  assert.equal(tab('head').readUInt32BE(12), 0x5f0f3cf5, 'head magic');
});

test('glyf · loca 되돌리기: 글리프 수 · loca 는 늘기만 · 끝 = glyf 길이 · 글리프 머리의 상자', () => {
  const numGlyphs = tab('maxp').readUInt16BE(4);
  const long = tab('head').readInt16BE(50) === 1;
  const loca = tab('loca');
  assert.equal(loca.length, (numGlyphs + 1) * (long ? 4 : 2));
  const at = (i) => (long ? loca.readUInt32BE(i * 4) : loca.readUInt16BE(i * 2) * 2);
  let prev = 0;
  let simple = 0;
  let composite = 0;
  const glyf = tab('glyf');
  for (let i = 0; i <= numGlyphs; i++) {
    const o = at(i);
    assert.ok(o >= prev, `loca ${i}`);
    if (i < numGlyphs && at(i + 1) > o) {
      const nc = glyf.readInt16BE(o);
      const [x0, y0, x1, y1] = [2, 4, 6, 8].map((k) => glyf.readInt16BE(o + k));
      assert.ok(x0 <= x1 && y0 <= y1, `상자 ${i}`);
      if (nc >= 0) simple++;
      else composite++;
    }
    prev = o;
  }
  assert.equal(at(numGlyphs), glyf.length);
  assert.ok(simple > 1000, `단순 글리프 ${simple}`);
  assert.ok(composite >= 0);
});

test('한글 · 영문 글자가 cmap 으로 글리프에 닿는다 (가 · 힣 · A)', () => {
  const cmap = tab('cmap');
  const n = cmap.readUInt16BE(2);
  let sub = null;
  for (let i = 0; i < n; i++) {
    const pid = cmap.readUInt16BE(4 + i * 8);
    const eid = cmap.readUInt16BE(6 + i * 8);
    const off = cmap.readUInt32BE(8 + i * 8);
    const fmt = cmap.readUInt16BE(off);
    if (pid === 3 && (eid === 10 || eid === 1) && (fmt === 12 || fmt === 4) && (!sub || fmt === 12)) sub = { off, fmt };
  }
  assert.ok(sub, 'Windows 유니코드 표');
  const lookup = (cp) => {
    if (sub.fmt === 12) {
      const groups = cmap.readUInt32BE(sub.off + 12);
      for (let g = 0; g < groups; g++) {
        const o = sub.off + 16 + g * 12;
        const s = cmap.readUInt32BE(o);
        const e = cmap.readUInt32BE(o + 4);
        if (cp >= s && cp <= e) return cmap.readUInt32BE(o + 8) + cp - s;
      }
      return 0;
    }
    return -1;
  };
  for (const ch of ['가', '힣', 'A', '·']) assert.ok(lookup(ch.codePointAt(0)) > 0, ch);
});

test('굵기 축 · 이름 붙은 굵기 (GDI 는 「Pretendard Variable SemiBold」로 본다)', () => {
  const fvar = tab('fvar');
  const axOff = fvar.readUInt16BE(4);
  assert.equal(fvar.toString('latin1', axOff, axOff + 4), 'wght');
  assert.equal(fvar.readInt32BE(axOff + 8) / 65536, 400, '기본 = Regular');
  assert.equal(fvar.readUInt16BE(12), 9, 'Thin ~ Black');
});

test('bin/tray-font.js: 처음만 풀고 그다음은 그대로 · .ttf 만', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-font-'));
  try {
    const out = path.join(dir, 'fonts', 'PretendardVariable.ttf');
    assert.equal(ensureFont(out).made, true);
    assert.equal(fs.statSync(out).size, font.length);
    assert.equal(ensureFont(out).made, false, '원본보다 새것이면 그대로');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.throws(() => decodeWoff2(Buffer.from('wOFFxxxx')), /woff2/);
});
