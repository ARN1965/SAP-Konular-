// Carlito (SIL OFL 1.1) yazı tipini PDF için Latin + Latin-Ext-A + yaygın noktalama ile sınırlar.
// Kullanım: node scripts/subset-font.mjs <Carlito-Regular.ttf> <Carlito-Bold.ttf>  →  src/lib/pdfFontData.ts
// Glyph numaraları korunur (kullanılmayan glyph'ler boşaltılır); PDF CIDToGIDMap=Identity ile kullanır.
import fs from 'node:fs';
import zlib from 'node:zlib';

const RANGES = [
  [0x20, 0x7e],
  [0xa0, 0x17f],
  [0x2013, 0x2014],
  [0x2018, 0x201a],
  [0x201c, 0x201e],
  [0x2020, 0x2022],
  [0x2026, 0x2026],
  [0x2030, 0x2030],
  [0x2039, 0x203a],
  [0x20ac, 0x20ac],
  [0x20ba, 0x20ba],
  [0x2190, 0x2193],
  [0x2212, 0x2212],
  [0x25b8, 0x25b8],
  [0x25be, 0x25be],
  [0x2264, 0x2265],
];

function parse(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = dv.getUint16(4);
  const tables = {};
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    const tag = String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3]);
    tables[tag] = buf.subarray(dv.getUint32(o + 8), dv.getUint32(o + 8) + dv.getUint32(o + 12));
  }
  return tables;
}

function cmapLookup(cmap) {
  const dv = new DataView(cmap.buffer, cmap.byteOffset, cmap.byteLength);
  const n = dv.getUint16(2);
  let off = -1;
  for (let i = 0; i < n; i++) {
    const pid = dv.getUint16(4 + i * 8);
    const eid = dv.getUint16(6 + i * 8);
    const o = dv.getUint32(8 + i * 8);
    if ((pid === 3 && eid === 1) || (pid === 0 && off < 0)) off = o;
  }
  if (off < 0) throw new Error('cmap (3,1) yok');
  if (dv.getUint16(off) !== 4) throw new Error('cmap biçimi 4 değil');
  const segX2 = dv.getUint16(off + 6);
  const seg = segX2 / 2;
  const endO = off + 14;
  const startO = endO + segX2 + 2;
  const deltaO = startO + segX2;
  const rangeO = deltaO + segX2;
  return (cp) => {
    for (let i = 0; i < seg; i++) {
      if (cp > dv.getUint16(endO + i * 2)) continue;
      const st = dv.getUint16(startO + i * 2);
      if (cp < st) return 0;
      const ro = dv.getUint16(rangeO + i * 2);
      const delta = dv.getInt16(deltaO + i * 2);
      if (ro === 0) return (cp + delta) & 0xffff;
      const g = dv.getUint16(rangeO + i * 2 + ro + (cp - st) * 2);
      return g === 0 ? 0 : (g + delta) & 0xffff;
    }
    return 0;
  };
}

function build(path) {
  const t = parse(new Uint8Array(fs.readFileSync(path)));
  const head = new DataView(t.head.buffer, t.head.byteOffset, t.head.byteLength);
  const upm = head.getUint16(18);
  const locFmt = head.getInt16(50);
  const hhea = new DataView(t.hhea.buffer, t.hhea.byteOffset, t.hhea.byteLength);
  const nHm = hhea.getUint16(34);
  const maxp = new DataView(t.maxp.buffer, t.maxp.byteOffset, t.maxp.byteLength);
  const numGlyphs = maxp.getUint16(4);
  const hmtx = new DataView(t.hmtx.buffer, t.hmtx.byteOffset, t.hmtx.byteLength);
  const adv = (g) => hmtx.getUint16(Math.min(g, nHm - 1) * 4);
  const loca = new DataView(t.loca.buffer, t.loca.byteOffset, t.loca.byteLength);
  const off = (g) => (locFmt ? loca.getUint32(g * 4) : loca.getUint16(g * 2) * 2);
  const lookup = cmapLookup(t.cmap);

  const cps = [];
  const gidOf = {};
  for (const [a, b] of RANGES) for (let c = a; c <= b; c++) {
    const g = lookup(c);
    if (g) {
      cps.push(c);
      gidOf[c] = g;
    }
  }
  const keep = new Set([0]);
  const addGlyph = (g) => {
    if (keep.has(g)) return;
    keep.add(g);
    const s = off(g);
    const e = off(g + 1);
    if (e <= s) return;
    const gd = new DataView(t.glyf.buffer, t.glyf.byteOffset + s, e - s);
    if (gd.getInt16(0) >= 0) return;
    let p = 10;
    for (;;) {
      const fl = gd.getUint16(p);
      addGlyph(gd.getUint16(p + 2));
      p += 4 + (fl & 1 ? 4 : 2);
      if (fl & 8) p += 2;
      else if (fl & 0x40) p += 4;
      else if (fl & 0x80) p += 8;
      if (!(fl & 0x20)) break;
    }
  };
  for (const c of cps) addGlyph(gidOf[c]);
  addGlyph(0);

  const parts = [];
  const newLoca = new Uint8Array(4 * (numGlyphs + 1));
  const nl = new DataView(newLoca.buffer);
  let pos = 0;
  for (let g = 0; g < numGlyphs; g++) {
    nl.setUint32(g * 4, pos);
    if (!keep.has(g)) continue;
    const s = off(g);
    const e = off(g + 1);
    if (e <= s) continue;
    const len = Math.ceil((e - s) / 4) * 4;
    const buf = new Uint8Array(len);
    buf.set(t.glyf.subarray(s, e));
    parts.push(buf);
    pos += len;
  }
  nl.setUint32(numGlyphs * 4, pos);
  const glyf = new Uint8Array(pos);
  let q = 0;
  for (const p of parts) {
    glyf.set(p, q);
    q += p.length;
  }
  const newHead = new Uint8Array(t.head);
  new DataView(newHead.buffer).setInt16(50, 1);
  new DataView(newHead.buffer).setUint32(8, 0);

  const out = { head: newHead, hhea: t.hhea, maxp: t.maxp, hmtx: t.hmtx, loca: newLoca, glyf };
  for (const k of ['cvt ', 'fpgm', 'prep']) if (t[k]) out[k] = t[k];
  const tags = Object.keys(out).sort();
  const dirLen = 12 + tags.length * 16;
  let total = dirLen;
  for (const k of tags) total += Math.ceil(out[k].length / 4) * 4;
  const file = new Uint8Array(total);
  const fv = new DataView(file.buffer);
  fv.setUint32(0, 0x00010000);
  fv.setUint16(4, tags.length);
  let log = 0;
  while (1 << (log + 1) <= tags.length) log++;
  fv.setUint16(6, (1 << log) * 16);
  fv.setUint16(8, log);
  fv.setUint16(10, tags.length * 16 - (1 << log) * 16);
  let o = dirLen;
  tags.forEach((k, i) => {
    const d = out[k];
    const r = 12 + i * 16;
    for (let j = 0; j < 4; j++) file[r + j] = k.charCodeAt(j);
    let sum = 0;
    const padded = new Uint8Array(Math.ceil(d.length / 4) * 4);
    padded.set(d);
    const pv = new DataView(padded.buffer);
    for (let j = 0; j < padded.length; j += 4) sum = (sum + pv.getUint32(j)) >>> 0;
    fv.setUint32(r + 4, sum);
    fv.setUint32(r + 8, o);
    fv.setUint32(r + 12, d.length);
    file.set(padded, o);
    o += padded.length;
  });

  const os2 = t['OS/2'] ? new DataView(t['OS/2'].buffer, t['OS/2'].byteOffset, t['OS/2'].byteLength) : null;
  const meta = {
    upm,
    ascent: hhea.getInt16(4),
    descent: hhea.getInt16(6),
    capHeight: os2 && os2.byteLength >= 90 ? os2.getInt16(88) : Math.round(upm * 0.63),
    bbox: [head.getInt16(36), head.getInt16(38), head.getInt16(40), head.getInt16(42)],
    length1: file.length,
    cps,
    gids: cps.map((c) => gidOf[c]),
    adv: cps.map((c) => adv(gidOf[c])),
    notdefAdv: adv(0),
  };
  return { meta, z: zlib.deflateSync(file, { level: 9 }) };
}

const [reg, bold] = process.argv.slice(2);
const r = build(reg);
const b = build(bold);
const entry = (x) => `{ ...${JSON.stringify(x.meta)}, data: '${x.z.toString('base64')}' }`;
const src = `// Otomatik üretildi: node scripts/subset-font.mjs (Carlito, SIL Open Font License 1.1 — Latin + Latin-Ext-A alt kümesi).
// "data": zlib/deflate sıkıştırılmış TrueType (FlateDecode ile doğrudan PDF'e gömülür).
export interface PdfFontData {
  upm: number;
  ascent: number;
  descent: number;
  capHeight: number;
  bbox: number[];
  length1: number;
  cps: number[];
  gids: number[];
  adv: number[];
  notdefAdv: number;
  data: string;
}
export const CARLITO_REGULAR: PdfFontData = ${entry(r)};
export const CARLITO_BOLD: PdfFontData = ${entry(b)};
`;
fs.writeFileSync(new URL('../src/lib/pdfFontData.ts', import.meta.url), src);
console.log('regular', r.z.length, 'bold', b.z.length, 'glyph sayısı', r.meta.cps.length, 'TL var mı', r.meta.cps.includes(0x20ba));
