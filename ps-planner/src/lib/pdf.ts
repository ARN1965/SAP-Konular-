import { CARLITO_BOLD, CARLITO_REGULAR, type PdfFontData } from './pdfFontData';

/** Bağımlılıksız küçük PDF yazıcı: vektör çizim + gömülü (alt kümeli) TrueType metin. Koordinatlar pt, orijin sol-üst (y aşağı). */

export type FontStyle = 'regular' | 'bold';

const enc = new TextEncoder();
const FALLBACK: Record<string, string> = { '\u20ba': 'TL', '\u25c6': '\u2022', '\u22ee': '\u2022', '\u21ba': '\u2022', '\t': ' ', '\u200b': '' };

class PdfFont {
  readonly map = new Map<number, number>();
  readonly widths = new Map<number, number>();
  used = false;
  constructor(readonly data: PdfFontData, readonly name: string) {
    data.cps.forEach((cp, i) => {
      this.map.set(cp, data.gids[i]);
      this.widths.set(data.gids[i], data.adv[i]);
    });
  }
  gid(ch: string): number | undefined {
    const g = this.map.get(ch.codePointAt(0)!);
    if (g !== undefined) return g;
    const fb = FALLBACK[ch];
    if (fb !== undefined) return fb === '' ? undefined : this.gid(fb[0]);
    return this.map.get(0x3f);
  }
  /** Metni (yedek karakter eşlemesiyle) glyph numaralarına çevirir. */
  glyphs(text: string): number[] {
    const out: number[] = [];
    for (const ch of text) {
      const fb = FALLBACK[ch];
      if (fb !== undefined && fb.length > 1) {
        for (const c of fb) out.push(this.map.get(c.codePointAt(0)!) ?? 0);
        continue;
      }
      const g = this.gid(ch);
      if (g !== undefined) out.push(g);
    }
    return out;
  }
  width(text: string, size: number): number {
    let w = 0;
    for (const g of this.glyphs(text)) w += this.widths.get(g) ?? this.data.notdefAdv;
    return (w * size) / this.data.upm;
  }
}

export interface Paint {
  fill?: string;
  stroke?: string;
  lw?: number;
  dash?: number[];
}

const num = (n: number) => {
  const s = (Math.round(n * 1000) / 1000).toString();
  return s === '-0' ? '0' : s;
};
const rgb = (c: string): string => {
  const h = c.replace('#', '');
  const f = (i: number) => num(parseInt(h.slice(i, i + 2), 16) / 255);
  return `${f(0)} ${f(2)} ${f(4)}`;
};

export class PdfPage {
  readonly ops: string[] = [];
  constructor(readonly doc: PdfDoc, readonly width: number, readonly height: number) {}
  private y(v: number) {
    return this.height - v;
  }
  private paintOp(p: Paint, closePath = false): string {
    const f = p.fill !== undefined;
    const s = p.stroke !== undefined;
    return f && s ? (closePath ? 'b' : 'B') : f ? 'f' : s ? 'S' : 'n';
  }
  private setPaint(p: Paint) {
    if (p.fill) this.ops.push(`${rgb(p.fill)} rg`);
    if (p.stroke) {
      this.ops.push(`${rgb(p.stroke)} RG`);
      this.ops.push(`${num(p.lw ?? 0.5)} w`);
      this.ops.push(p.dash ? `[${p.dash.map(num).join(' ')}] 0 d` : '[] 0 d');
    }
  }
  rect(x: number, y: number, w: number, h: number, p: Paint) {
    if (w <= 0 || h <= 0) return;
    this.ops.push('q');
    this.setPaint(p);
    this.ops.push(`${num(x)} ${num(this.y(y + h))} ${num(w)} ${num(h)} re ${this.paintOp(p)}`);
    this.ops.push('Q');
  }
  polygon(pts: [number, number][], p: Paint) {
    if (pts.length < 2) return;
    this.ops.push('q');
    this.setPaint(p);
    this.ops.push(pts.map(([x, y], i) => `${num(x)} ${num(this.y(y))} ${i ? 'l' : 'm'}`).join(' ') + ` h ${this.paintOp(p, true)}`);
    this.ops.push('Q');
  }
  polyline(pts: [number, number][], p: Paint) {
    if (pts.length < 2) return;
    this.ops.push('q');
    this.setPaint({ ...p, fill: undefined });
    this.ops.push(pts.map(([x, y], i) => `${num(x)} ${num(this.y(y))} ${i ? 'l' : 'm'}`).join(' ') + ' S');
    this.ops.push('Q');
  }
  line(x1: number, y1: number, x2: number, y2: number, p: Paint) {
    this.polyline(
      [
        [x1, y1],
        [x2, y2],
      ],
      p,
    );
  }
  clipBegin(x: number, y: number, w: number, h: number) {
    this.ops.push('q');
    this.ops.push(`${num(x)} ${num(this.y(y + h))} ${num(w)} ${num(h)} re W n`);
  }
  clipEnd() {
    this.ops.push('Q');
  }
  measure(text: string, size: number, style: FontStyle = 'regular'): number {
    return this.doc.font(style).width(text, size);
  }
  /** (x, y) metnin taban çizgisi; align: sol/orta/sağ. */
  text(text: string, x: number, y: number, size: number, o: { color?: string; style?: FontStyle; align?: 'left' | 'center' | 'right' } = {}) {
    if (!text) return;
    const f = this.doc.font(o.style ?? 'regular');
    const g = f.glyphs(text);
    if (!g.length) return;
    f.used = true;
    const w = f.width(text, size);
    const px = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    const hex = g.map((v) => v.toString(16).padStart(4, '0')).join('');
    this.ops.push(`q ${rgb(o.color ?? '#000000')} rg BT /${f.name} ${num(size)} Tf ${num(px)} ${num(this.y(y))} Td <${hex}> Tj ET Q`);
  }
  /** Metni verilen genişliğe sığacak şekilde "…" ile kısaltır. */
  fit(text: string, maxW: number, size: number, style: FontStyle = 'regular'): string {
    if (this.measure(text, size, style) <= maxW) return text;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (this.measure(text.slice(0, mid) + '\u2026', size, style) <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return lo > 0 ? text.slice(0, lo) + '\u2026' : '';
  }
}

async function deflate(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate');
    const w = cs.writable.getWriter();
    void w.write(data as unknown as BufferSource);
    void w.close();
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
  } catch {
    return null;
  }
}

const b64 = (s: string): Uint8Array => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export class PdfDoc {
  readonly pages: PdfPage[] = [];
  private readonly fonts: Record<FontStyle, PdfFont> = { regular: new PdfFont(CARLITO_REGULAR, 'F1'), bold: new PdfFont(CARLITO_BOLD, 'F2') };
  info: { title?: string; author?: string; subject?: string } = {};
  font(s: FontStyle) {
    return this.fonts[s];
  }
  addPage(width: number, height: number): PdfPage {
    const p = new PdfPage(this, width, height);
    this.pages.push(p);
    return p;
  }

  async save(): Promise<Uint8Array> {
    const objs: (Uint8Array | null)[] = [];
    const reserve = () => {
      objs.push(null);
      return objs.length; // 1 tabanlı nesne no
    };
    const put = (id: number, dict: string, stream?: Uint8Array, rawStream = false) => {
      const head = stream ? `${dict.replace(/>>\s*$/, '')}/Length ${stream.length}>>` : dict;
      const parts: Uint8Array[] = [enc.encode(`${id} 0 obj\n${head}\n`)];
      if (stream) parts.push(enc.encode('stream\n'), stream, enc.encode('\nendstream\n'));
      parts.push(enc.encode('endobj\n'));
      void rawStream;
      objs[id - 1] = concat(parts);
    };
    const catalog = reserve();
    const pagesId = reserve();
    const infoId = reserve();
    const fontRes: string[] = [];
    for (const style of ['regular', 'bold'] as FontStyle[]) {
      const f = this.fonts[style];
      if (!f.used) continue;
      const type0 = reserve();
      const cid = reserve();
      const desc = reserve();
      const file = reserve();
      const uni = reserve();
      fontRes.push(`/${f.name} ${type0} 0 R`);
      const d = f.data;
      const psName = style === 'bold' ? 'Carlito-Bold' : 'Carlito-Regular';
      const sc = 1000 / d.upm;
      const widths = d.gids.map((g, i) => [g, d.adv[i]] as const).sort((a, b) => a[0] - b[0]);
      const wArr = widths.map(([g, a]) => `${g} [${Math.round(a * sc)}]`).join(' ');
      put(type0, `<</Type/Font/Subtype/Type0/BaseFont/${psName}/Encoding/Identity-H/DescendantFonts[${cid} 0 R]/ToUnicode ${uni} 0 R>>`);
      put(cid, `<</Type/Font/Subtype/CIDFontType2/BaseFont/${psName}/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/FontDescriptor ${desc} 0 R/CIDToGIDMap/Identity/DW ${Math.round(d.notdefAdv * sc)}/W[${wArr}]>>`);
      put(
        desc,
        `<</Type/FontDescriptor/FontName/${psName}/Flags 32/FontBBox[${d.bbox.map((v) => Math.round(v * sc)).join(' ')}]/ItalicAngle 0/Ascent ${Math.round(d.ascent * sc)}/Descent ${Math.round(d.descent * sc)}/CapHeight ${Math.round(d.capHeight * sc)}/StemV 80/FontFile2 ${file} 0 R>>`,
      );
      put(file, `<</Filter/FlateDecode/Length1 ${d.length1}>>`, b64(d.data));
      const lines: string[] = [];
      const entries = d.gids.map((g, i) => `<${g.toString(16).padStart(4, '0')}> <${d.cps[i].toString(16).padStart(4, '0')}>`);
      for (let i = 0; i < entries.length; i += 100) lines.push(`${Math.min(100, entries.length - i)} beginbfchar\n${entries.slice(i, i + 100).join('\n')}\nendbfchar`);
      const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo <</Registry (Adobe)/Ordering (UCS)/Supplement 0>> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange\n${lines.join('\n')}\nendcmap CMapName currentdict /CMap defineresource pop end end`;
      const cz = await deflate(enc.encode(cmap));
      put(uni, cz ? '<</Filter/FlateDecode>>' : '<<>>', cz ?? enc.encode(cmap));
    }
    const pageIds: number[] = [];
    for (const pg of this.pages) {
      const pid = reserve();
      const cid = reserve();
      pageIds.push(pid);
      const raw = enc.encode(pg.ops.join('\n'));
      const z = await deflate(raw);
      put(cid, z ? '<</Filter/FlateDecode>>' : '<<>>', z ?? raw);
      put(pid, `<</Type/Page/Parent ${pagesId} 0 R/MediaBox[0 0 ${num(pg.width)} ${num(pg.height)}]/Resources<</Font<<${fontRes.join(' ')}>>>>/Contents ${cid} 0 R>>`);
    }
    put(pagesId, `<</Type/Pages/Count ${pageIds.length}/Kids[${pageIds.map((i) => `${i} 0 R`).join(' ')}]>>`);
    put(catalog, `<</Type/Catalog/Pages ${pagesId} 0 R>>`);
    const d = new Date();
    const pdfDate = `D:${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
    put(infoId, `<</Title<${utf16hex(this.info.title ?? '')}>/Author<${utf16hex(this.info.author ?? '')}>/Subject<${utf16hex(this.info.subject ?? '')}>/Producer(PS Planlayici)/CreationDate(${pdfDate})>>`);

    const out: Uint8Array[] = [enc.encode('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n')];
    let pos = out[0].length;
    const offs: number[] = [];
    for (const o of objs) {
      offs.push(pos);
      out.push(o!);
      pos += o!.length;
    }
    const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
    out.push(enc.encode(`${xref}trailer\n<</Size ${objs.length + 1}/Root ${catalog} 0 R/Info ${infoId} 0 R>>\nstartxref\n${pos}\n%%EOF\n`));
    return concat(out);
  }
}

function utf16hex(s: string): string {
  let h = 'FEFF';
  for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0');
  return h;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
