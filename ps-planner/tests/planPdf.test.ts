import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { importMsdpi } from '../src/lib/msproject';
import { computeCosts, nodeTotals, nodeTotalsByCurrency } from '../src/lib/calc';
import { importFromXlsx } from '../src/lib/excel';
import { planRows } from '../src/lib/planRows';
import { PdfDoc } from '../src/lib/pdf';
import { DEFAULT_PDF_OPTIONS, buildPlanPdf, layoutPlan, planFilename, prepareRows, summarizePlan, type PdfPlanInput, type PdfPlanOptions } from '../src/lib/planPdf';

const xml = readFileSync(new URL('../src/sample/tbs.xml', import.meta.url), 'utf8');
const { project: tbs } = importMsdpi(xml, 'tbs.xml');
const cost = computeCosts(tbs);
const mk = (o: Partial<PdfPlanOptions> = {}, lines = true): PdfPlanInput => ({
  project: tbs,
  rows: planRows(tbs, lines, true),
  cost,
  options: { ...DEFAULT_PDF_OPTIONS, title: tbs.name, ...o },
  today: '2026-06-15',
});
const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1');

describe('PDF yazıcı', () => {
  it('Türkçe harfler gömülü yazı tipinde gerçek glyph\'e eşlenir (soru işaretine düşmez)', () => {
    const f = new PdfDoc().font('regular');
    const q = f.glyphs('?')[0];
    for (const ch of 'şŞğĞıİöÖüÜçÇ') {
      const g = f.glyphs(ch);
      expect(g).toHaveLength(1);
      expect(g[0]).not.toBe(0);
      expect(g[0]).not.toBe(q);
    }
    expect(f.glyphs('₺')).toHaveLength(2); // TL
    expect(f.width('Ağustos', 10)).toBeGreaterThan(20);
  });

  it('geçerli PDF üretir: başlık, xref, EOF, Type0 font, sayfa sayısı, ToUnicode içinde Türkçe harf', async () => {
    const doc = new PdfDoc();
    const pg = doc.addPage(300, 200);
    pg.text('Şğıİ öçü', 10, 20, 12, { style: 'bold' });
    pg.rect(10, 30, 50, 20, { fill: '#ff0000', stroke: '#000000' });
    const b = await doc.save();
    const s = latin1(b);
    expect(s.startsWith('%PDF-1.5')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toContain('/Subtype/Type0');
    expect(s).toContain('/FontFile2');
    expect(s).toMatch(/\/Count 1\//);
    // xref ofsetleri nesnelerin başladığı yeri göstermeli
    const start = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(start, start + 4)).toBe('xref');
    const n = Number(/xref\n0 (\d+)/.exec(s)![1]);
    const offs = [...s.slice(start).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    expect(offs).toHaveLength(n - 1);
    offs.forEach((o, i) => expect(s.slice(o, o + 12)).toMatch(new RegExp(`^${i + 1} 0 obj`)));
  });
});

describe('Plan PDF yerleşimi', () => {
  it('varsayılan: tüm satırlar ve tüm proje aralığı TEK sayfada, otomatik sayfa boyutu, okunur yazı', () => {
    const l = layoutPlan(mk());
    expect(l.blocks).toHaveLength(1);
    expect(l.blocks[0].rowEnd).toBe(l.rr.length);
    expect(l.blocks[0].dayCount).toBe(l.days);
    expect(l.fontPt).toBeGreaterThanOrEqual(DEFAULT_PDF_OPTIONS.minFont - 0.01);
    expect(l.pageW).toBeLessThanOrEqual(2384);
    // tüm task'lar aralığın içinde
    const t0 = l.t0;
    for (const r of l.rr) if (r.span) expect(Date.parse(r.span.start) / 86400000).toBeGreaterThanOrEqual(t0);
  });

  it('çok satır → daha büyük sayfa seçilir; A4\'e sabitlenince okunabilirlik uyarısı verir', () => {
    const auto = summarizePlan(mk());
    const a4 = summarizePlan(mk({ pageSize: 'A4', orientation: 'landscape' }));
    expect(a4.fontPt).toBeLessThan(auto.fontPt + 0.001);
    expect(a4.sizeLabel).toBe('A4 yatay');
    expect(a4.warnings.some((w) => w.includes('pt'))).toBe(true);
    expect(auto.sizeLabel).not.toBe('A4 yatay');
  });

  it('çok büyük içerik: A1\'e sığmazsa özel boyut ve uyarı', () => {
    const big = mk({ minFont: 30 });
    const s = summarizePlan(big);
    expect(s.sizeLabel).toMatch(/^Özel/);
    expect(s.warnings.length).toBeGreaterThan(0);
  });

  it('çok sayfaya böl: satır blokları satır kesmeden, zaman blokları boşluksuz ve tüm aralığı kapsar', () => {
    const inp = mk({ mode: 'multi', pageSize: 'A4', zoom: 'week' });
    const l = layoutPlan(inp);
    expect(l.blocks.length).toBeGreaterThan(1);
    const rowsCovered = new Set<number>();
    const rowBlocks = new Map<number, typeof l.blocks>();
    for (const b of l.blocks) {
      for (let i = b.rowStart; i < b.rowEnd; i++) rowsCovered.add(i);
      (rowBlocks.get(b.rowStart) ?? rowBlocks.set(b.rowStart, []).get(b.rowStart)!).push(b);
    }
    expect(rowsCovered.size).toBe(l.rr.length);
    for (const bl of rowBlocks.values()) {
      let d = 0;
      for (const b of bl) {
        expect(b.dayStart).toBe(d);
        d += b.dayCount;
      }
      expect(d).toBe(l.days);
    }
  });

  it('sütun seçimi tablo genişliğini değiştirir; WBS/Task sütunu her zaman var', () => {
    const wide = layoutPlan(mk({ cols: ['no', 'name', 'type', 'start', 'dur', 'end', 'pct', 'pred', 'bud', 'faz'] }));
    const narrow = layoutPlan(mk({ cols: ['start'] }));
    expect(narrow.cols.map((c) => c.key)).toEqual(['name', 'start']);
    expect(wide.tableW).toBeGreaterThan(narrow.tableW);
  });

  it('alt satırlar kapalıyken daha az satır', () => {
    const a = layoutPlan(mk({}, true)).rr.length;
    const b = layoutPlan(mk({}, false)).rr.length;
    expect(b).toBeLessThan(a);
    expect(b).toBe(tbs.nodes.length);
  });

  it('onaysız (turuncu) satırlar işaretlenir', () => {
    const l = layoutPlan(mk({}, false));
    expect(l.rr.filter((r) => r.kind === 'task' && r.unapproved)).toHaveLength(17);
  });
});

describe('Plan PDF çıktısı', () => {
  it('TBS-V2: tek sayfalık PDF, Türkçe metin ToUnicode\'da, oklar çizilir, dosya adı proje adı + tarih', async () => {
    const r = await buildPlanPdf(mk());
    const s = latin1(r.bytes);
    expect(r.pages).toBe(1);
    expect(s).toMatch(/\/Count 1\//);
    expect(r.filename).toMatch(/-plan-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(r.filename.startsWith(tbs.name)).toBe(true);
    // içerik akışlarını aç: en az bir ok (dolgulu üçgen) ve çok sayıda çizim olmalı
    const streams = [...s.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => m[1]);
    let content = '';
    for (const st of streams) {
      try {
        content += inflateSync(Buffer.from(st, 'latin1')).toString('latin1') + '\n';
      } catch {
        /* font akışı da deflate ama TTF; sorun değil */
      }
    }
    expect(content).toContain(' Tj ET');
    expect((content.match(/ re /g) ?? []).length).toBeGreaterThan(200);
    expect((content.match(/\bf\b/g) ?? []).length).toBeGreaterThan(50);
    expect(r.bytes.length).toBeLessThan(400_000);
  });

  it('oklar kapalıyken içerik küçülür; çok sayfa modunda sayfa sayısı kadar /Page', async () => {
    const on = await buildPlanPdf(mk());
    const off = await buildPlanPdf(mk({ arrows: false }));
    expect(on.bytes.length).toBeGreaterThan(off.bytes.length);
    const m = await buildPlanPdf(mk({ mode: 'multi', pageSize: 'A4' }));
    const s = latin1(m.bytes);
    expect(m.pages).toBeGreaterThan(1);
    expect((s.match(/\/Type\/Page\//g) ?? []).length).toBe(m.pages);
    expect(s).toContain(`/Count ${m.pages}/`);
  });

  it('dosya adı geçersiz karakterleri temizler', () => {
    expect(planFilename('A/B:C*?', new Date(2026, 0, 5))).toBe('A-B-C--plan-2026-01-05.pdf');
  });
});

describe('Plan PDF: bütçe tutarı (planlanan para birimi)', () => {
  const sap = importFromXlsx(readFileSync(new URL('../src/sample/PS-Tasarim.xlsx', import.meta.url))).project;
  const sapCost = computeCosts(sap);
  const mkSap = (o: Partial<PdfPlanOptions> = {}): PdfPlanInput => ({
    project: sap,
    rows: planRows(sap, true, true),
    cost: sapCost,
    options: { ...DEFAULT_PDF_OPTIONS, title: sap.name, ...o },
    today: '2026-06-15',
  });

  it('masraf ve işçilik satırları kendi para biriminde, PB koduyla yazılır; PB\'ler toplanmaz', () => {
    const rr = prepareRows(mkSap());
    const lines = rr.filter((r) => r.kind === 'expense' || r.kind === 'labor');
    expect(lines.length).toBeGreaterThan(0);
    for (const r of lines) expect(r.cells.amt ?? '').toMatch(/^(|[\d.,]+ [A-Z]{3})$/);
    const exp = [...sapCost.lines.values()].filter((l) => l.kind === 'expense' && l.planned > 0);
    const usd = exp.find((l) => l.currency === 'USD');
    expect(usd).toBeTruthy();
    const nf = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: Math.abs(usd!.planned) >= 1000 ? 0 : 2 });
    expect(rr.some((r) => r.kind === 'expense' && r.cells.amt === `${nf.format(usd!.planned)} USD`)).toBe(true);
    const labor = rr.find((r) => r.kind === 'labor' && r.cells.amt);
    expect(labor?.cells.amt).toMatch(/ (TRY|USD|EUR)$/);
  });

  it('WBS/task satırı alt toplamları PB başına ayrı verir; karışık PB " + " ile', () => {
    const rr = prepareRows(mkSap());
    const root = rr.find((r) => r.kind === 'wbs')!;
    const t = nodeTotalsByCurrency(sapCost, root.nodeId!).planned;
    const curs = Object.keys(t).filter((c) => Math.abs(t[c]) >= 0.005);
    expect(curs.length).toBeGreaterThan(1);
    expect(root.cells.amt!.split(' + ')).toHaveLength(curs.length);
    for (const c of curs) expect(root.cells.amt).toContain(` ${c}`);
  });

  it('TRY (ana PB) seçeneği tek PB\'de kurla çevrilmiş toplam verir', () => {
    const rr = prepareRows(mkSap({ amtMode: 'base' }));
    const root = rr.find((r) => r.kind === 'wbs')!;
    expect(root.cells.amt).toMatch(new RegExp(`^[\\d.,]+ ${sap.baseCurrency}$`));
    const total = nodeTotals(sap, sapCost, root.nodeId!).planned;
    expect(root.cells.amt).toBe(`${new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 }).format(total)} ${sap.baseCurrency}`);
  });

  it('tutar sütunu seçiliyken tek sayfaya sığar ve PDF üretilir; sütun kapalıyken tutar boş', async () => {
    const l = layoutPlan(mkSap());
    expect(l.blocks).toHaveLength(1);
    expect(l.cols.map((c) => c.key)).toContain('amt');
    const r = await buildPlanPdf(mkSap());
    expect(r.pages).toBe(1);
    const off = layoutPlan(mkSap({ cols: ['no', 'name'] }));
    expect(off.cols.map((c) => c.key)).toEqual(['no', 'name']);
  });
});
