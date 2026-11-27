'use strict';
/* WOFF2 → TrueType(sfnt) — PC 트레이 알림 창이 화면과 같은 Pretendard 를 쓰게 (Windows 의 GDI 는 WOFF2 를 못 읽는다 · SPEC 15.1)
 * W3C WOFF2 (2018) 5절: 표 목록 → Brotli 한 덩어리(node:zlib) → glyf · loca 변환 되돌리기 (hmtx 변환도) → 표를 다시 묶고 검사합
 * 글꼴 모음(ttcf)은 다루지 않는다 */
const zlib = require('node:zlib');

const KNOWN = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT',
  'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH',
  'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar',
  'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];

class Reader {
  constructor(buf, off = 0, end = buf.length) {
    this.b = buf;
    this.o = off;
    this.end = end;
  }
  need(n) {
    if (this.o + n > this.end) throw new Error('woff2: 데이터가 짧다');
  }
  u8() {
    this.need(1);
    return this.b[this.o++];
  }
  u16() {
    this.need(2);
    const v = this.b.readUInt16BE(this.o);
    this.o += 2;
    return v;
  }
  i16() {
    this.need(2);
    const v = this.b.readInt16BE(this.o);
    this.o += 2;
    return v;
  }
  u32() {
    this.need(4);
    const v = this.b.readUInt32BE(this.o);
    this.o += 4;
    return v;
  }
  take(n) {
    this.need(n);
    const s = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return s;
  }
  /** UIntBase128 (5.1) */
  base128() {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const c = this.u8();
      if (i === 0 && c === 0x80) throw new Error('woff2: base128 앞이 0');
      if (v & 0xfe000000) throw new Error('woff2: base128 넘침');
      v = (v << 7) | (c & 0x7f);
      if (!(c & 0x80)) return v >>> 0;
    }
    throw new Error('woff2: base128 이 길다');
  }
  /** 255UInt16 (5.2) */
  u255() {
    const c = this.u8();
    if (c === 253) return this.u16();
    if (c === 255) return this.u8() + 253;
    if (c === 254) return this.u8() + 506;
    return c;
  }
}

/** 점 좌표 세 쌍 (5.2 · 표 대신 식) → [dx, dy] · 읽은 바이트 수 */
function triplet(flag, r) {
  const sign = (f, v) => (f & 1 ? v : -v);
  if (flag < 10) return [0, sign(flag, ((flag & 14) << 7) + r.u8())];
  if (flag < 20) return [sign(flag, (((flag - 10) & 14) << 7) + r.u8()), 0];
  if (flag < 84) {
    const b0 = flag - 20;
    const b1 = r.u8();
    return [sign(flag, 1 + (b0 & 0x30) + (b1 >> 4)), sign(flag >> 1, 1 + ((b0 & 0x0c) << 2) + (b1 & 0x0f))];
  }
  if (flag < 120) {
    const b0 = flag - 84;
    const d0 = r.u8();
    const d1 = r.u8();
    return [sign(flag, 1 + (Math.floor(b0 / 12) << 8) + d0), sign(flag >> 1, 1 + (((b0 % 12) >> 2) << 8) + d1)];
  }
  if (flag < 124) {
    const d0 = r.u8();
    const d1 = r.u8();
    const d2 = r.u8();
    return [sign(flag, (d0 << 4) + (d1 >> 4)), sign(flag >> 1, ((d1 & 0x0f) << 8) + d2)];
  }
  const d0 = r.u8();
  const d1 = r.u8();
  const d2 = r.u8();
  const d3 = r.u8();
  return [sign(flag, (d0 << 8) + d1), sign(flag >> 1, (d2 << 8) + d3)];
}

/** 단순 글리프를 glyf 형식으로 */
function simpleGlyph(endPts, pts, instr, bbox, overlap) {
  const flags = [];
  const xs = [];
  const ys = [];
  let px = 0;
  let py = 0;
  pts.forEach((p, i) => {
    let f = p.on ? 0x01 : 0;
    if (i === 0 && overlap) f |= 0x40;
    const dx = p.x - px;
    const dy = p.y - py;
    px = p.x;
    py = p.y;
    if (dx === 0) f |= 0x10;
    else if (dx >= -255 && dx <= 255) {
      f |= 0x02 | (dx > 0 ? 0x10 : 0);
      xs.push(Math.abs(dx));
    } else xs.push(-1, dx); // -1 = 두 바이트 표시
    if (dy === 0) f |= 0x20;
    else if (dy >= -255 && dy <= 255) {
      f |= 0x04 | (dy > 0 ? 0x20 : 0);
      ys.push(Math.abs(dy));
    } else ys.push(-1, dy);
    flags.push(f);
  });
  // 깃발 되풀이(0x08)로 줄인다
  const fbytes = [];
  for (let i = 0; i < flags.length; ) {
    let n = 1;
    while (i + n < flags.length && flags[i + n] === flags[i] && n < 256) n++;
    if (n > 1) {
      fbytes.push(flags[i] | 0x08, n - 1);
      i += n;
    } else {
      fbytes.push(flags[i]);
      i++;
    }
  }
  const coord = (list) => {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i] === -1) {
        const v = list[++i] & 0xffff;
        out.push(v >> 8, v & 0xff);
      } else out.push(list[i]);
    }
    return out;
  };
  const xb = coord(xs);
  const yb = coord(ys);
  const out = Buffer.alloc(10 + endPts.length * 2 + 2 + instr.length + fbytes.length + xb.length + yb.length);
  let o = out.writeInt16BE(endPts.length, 0);
  for (const v of bbox) o = out.writeInt16BE(v, o);
  for (const e of endPts) o = out.writeUInt16BE(e, o);
  o = out.writeUInt16BE(instr.length, o);
  o += instr.copy(out, o);
  for (const arr of [fbytes, xb, yb]) for (const v of arr) out[o++] = v;
  return out;
}

/** 변환된 glyf → { glyf, loca, xMins } (5.1 · 5.2 · 5.3) */
function readGlyf(data, locaLen) {
  const h = new Reader(data);
  h.u16(); // reserved
  const optionFlags = h.u16();
  const numGlyphs = h.u16();
  const indexFormat = h.u16();
  const sizes = [];
  for (let i = 0; i < 7; i++) sizes.push(h.u32());
  let off = h.o;
  const streams = sizes.map((n) => {
    const r = new Reader(data, off, off + n);
    off += n;
    return r;
  });
  const [nContour, nPoints, flagS, glyphS, compS, bboxS, instrS] = streams;
  let overlap = null;
  if (optionFlags & 1) overlap = data.subarray(off, off + ((numGlyphs + 7) >> 3));
  const bitmap = bboxS.take(4 * ((numGlyphs + 31) >> 5));
  const bit = (bm, i) => (bm[i >> 3] & (0x80 >> (i & 7))) !== 0;
  const glyphs = [];
  const xMins = new Array(numGlyphs).fill(0);
  for (let i = 0; i < numGlyphs; i++) {
    const nc = nContour.i16();
    if (nc === 0) {
      if (bit(bitmap, i)) throw new Error('woff2: 빈 글리프에 상자');
      glyphs.push(Buffer.alloc(0));
      continue;
    }
    if (nc === -1) {
      const start = compS.o;
      let more = true;
      let haveInstr = false;
      while (more) {
        const f = compS.u16();
        compS.u16(); // 글리프 번호
        compS.take((f & 0x1 ? 4 : 2) + (f & 0x8 ? 2 : f & 0x40 ? 4 : f & 0x80 ? 8 : 0));
        if (f & 0x100) haveInstr = true;
        more = (f & 0x20) !== 0;
      }
      const comp = data.subarray(start, compS.o);
      if (!bit(bitmap, i)) throw new Error('woff2: 합친 글리프에 상자 없음');
      const bbox = [bboxS.i16(), bboxS.i16(), bboxS.i16(), bboxS.i16()];
      const ilen = haveInstr ? glyphS.u255() : 0;
      const instr = instrS.take(ilen);
      const out = Buffer.alloc(10 + comp.length + (haveInstr ? 2 + ilen : 0));
      let o = out.writeInt16BE(-1, 0);
      for (const v of bbox) o = out.writeInt16BE(v, o);
      o += comp.copy(out, o);
      if (haveInstr) {
        o = out.writeUInt16BE(ilen, o);
        instr.copy(out, o);
      }
      xMins[i] = bbox[0];
      glyphs.push(out);
      continue;
    }
    if (nc < 0) throw new Error('woff2: 윤곽 수');
    const endPts = [];
    let total = 0;
    for (let c = 0; c < nc; c++) {
      total += nPoints.u255();
      endPts.push(total - 1);
    }
    const pts = [];
    let x = 0;
    let y = 0;
    for (let p = 0; p < total; p++) {
      const fl = flagS.u8();
      const [dx, dy] = triplet(fl & 0x7f, glyphS);
      x += dx;
      y += dy;
      pts.push({ x, y, on: !(fl & 0x80) });
    }
    const ilen = glyphS.u255();
    const instr = instrS.take(ilen);
    let bbox;
    if (bit(bitmap, i)) bbox = [bboxS.i16(), bboxS.i16(), bboxS.i16(), bboxS.i16()];
    else {
      bbox = [Infinity, Infinity, -Infinity, -Infinity];
      for (const p of pts) {
        bbox[0] = Math.min(bbox[0], p.x);
        bbox[1] = Math.min(bbox[1], p.y);
        bbox[2] = Math.max(bbox[2], p.x);
        bbox[3] = Math.max(bbox[3], p.y);
      }
    }
    xMins[i] = bbox[0];
    glyphs.push(simpleGlyph(endPts, pts, instr, bbox, overlap && bit(overlap, i)));
  }
  // glyf (글리프마다 4 바이트 맞춤) · loca
  const pad = (n) => (n + 3) & ~3;
  const glyf = Buffer.alloc(glyphs.reduce((s, g) => s + pad(g.length), 0));
  const offs = [];
  let o = 0;
  for (const g of glyphs) {
    offs.push(o);
    g.copy(glyf, o);
    o += pad(g.length);
  }
  offs.push(o);
  const loca = Buffer.alloc((numGlyphs + 1) * (indexFormat ? 4 : 2));
  offs.forEach((v, k) => (indexFormat ? loca.writeUInt32BE(v, k * 4) : loca.writeUInt16BE(v / 2, k * 2)));
  if (locaLen !== loca.length) throw new Error('woff2: loca 길이');
  return { glyf, loca, xMins, numGlyphs };
}

/** 변환된 hmtx (5.4) */
function readHmtx(data, numGlyphs, numH, xMins) {
  const r = new Reader(data);
  const flags = r.u8();
  const adv = [];
  for (let i = 0; i < numH; i++) adv.push(r.u16());
  const lsb = [];
  for (let i = 0; i < numH; i++) lsb.push(flags & 1 ? xMins[i] : r.i16());
  for (let i = numH; i < numGlyphs; i++) lsb.push(flags & 2 ? xMins[i] : r.i16());
  const out = Buffer.alloc(numH * 4 + (numGlyphs - numH) * 2);
  let o = 0;
  for (let i = 0; i < numGlyphs; i++) {
    if (i < numH) o = out.writeUInt16BE(adv[i], o);
    o = out.writeInt16BE(lsb[i], o);
  }
  return out;
}

const checksum = (buf) => {
  let s = 0;
  const n = buf.length & ~3;
  for (let i = 0; i < n; i += 4) s = (s + buf.readUInt32BE(i)) >>> 0;
  if (n < buf.length) {
    const t = Buffer.alloc(4);
    buf.copy(t, 0, n);
    s = (s + t.readUInt32BE(0)) >>> 0;
  }
  return s;
};

/** WOFF2 바이트 → sfnt 바이트 */
function decodeWoff2(buf) {
  const r = new Reader(buf);
  if (r.u32() !== 0x774f4632) throw new Error('woff2: 머리가 다르다');
  const flavor = r.u32();
  if (flavor === 0x74746366) throw new Error('woff2: 글꼴 모음은 안 다룸');
  r.u32(); // length
  const numTables = r.u16();
  r.u16();
  r.u32(); // totalSfntSize
  const compLen = r.u32();
  r.take(4 + 20); // 판 · meta · priv
  const dir = [];
  for (let i = 0; i < numTables; i++) {
    const f = r.u8();
    const tag = (f & 0x3f) === 63 ? r.take(4).toString('latin1') : KNOWN[f & 0x3f];
    const ver = f >> 6;
    const orig = r.base128();
    const transformed = tag === 'glyf' || tag === 'loca' ? ver === 0 : ver !== 0;
    const len = transformed ? r.base128() : orig;
    dir.push({ tag, orig, len, transformed });
  }
  const raw = zlib.brotliDecompressSync(r.take(compLen));
  let off = 0;
  const tables = new Map();
  for (const t of dir) {
    t.data = raw.subarray(off, off + t.len);
    off += t.len;
  }
  const byTag = new Map(dir.map((t) => [t.tag, t]));
  let xMins = null;
  let numGlyphs = 0;
  const g = byTag.get('glyf');
  if (g && g.transformed) {
    const loca = byTag.get('loca');
    const res = readGlyf(g.data, loca ? loca.orig : 0);
    tables.set('glyf', res.glyf);
    tables.set('loca', res.loca);
    xMins = res.xMins;
    numGlyphs = res.numGlyphs;
  }
  for (const t of dir) {
    if (tables.has(t.tag)) continue;
    if (t.tag === 'hmtx' && t.transformed) {
      if (!xMins) throw new Error('woff2: hmtx 변환에 glyf 가 없다');
      const numH = byTag.get('hhea').data.readUInt16BE(34);
      tables.set('hmtx', readHmtx(t.data, numGlyphs, numH, xMins));
    } else if (t.transformed) throw new Error(`woff2: 모르는 변환 ${t.tag}`);
    else tables.set(t.tag, Buffer.from(t.data));
  }
  // sfnt 로 묶기 (표 이름 차례 · 4 바이트 맞춤 · head 검사합 다시)
  const tags = [...tables.keys()].sort();
  const n = tags.length;
  const es = Math.floor(Math.log2(n));
  const head = Buffer.alloc(12 + n * 16);
  head.writeUInt32BE(flavor, 0);
  head.writeUInt16BE(n, 4);
  head.writeUInt16BE(16 << es, 6);
  head.writeUInt16BE(es, 8);
  head.writeUInt16BE(n * 16 - (16 << es), 10);
  const hd = tables.get('head');
  if (hd) hd.writeUInt32BE(0, 8);
  let pos = head.length;
  const parts = [head];
  tags.forEach((tag, i) => {
    const data = tables.get(tag);
    const rec = 12 + i * 16;
    head.write(tag, rec, 4, 'latin1');
    head.writeUInt32BE(checksum(data), rec + 4);
    head.writeUInt32BE(pos, rec + 8);
    head.writeUInt32BE(data.length, rec + 12);
    const padded = Buffer.alloc((data.length + 3) & ~3);
    data.copy(padded);
    parts.push(padded);
    pos += padded.length;
  });
  const font = Buffer.concat(parts);
  if (hd) {
    const at = font.readUInt32BE(12 + tags.indexOf('head') * 16 + 8);
    font.writeUInt32BE((0xb1b0afba - checksum(font)) >>> 0, at + 8);
  }
  return font;
}

module.exports = { decodeWoff2, checksum };
