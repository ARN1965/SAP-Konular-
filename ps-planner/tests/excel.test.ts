import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { exportToXlsx, importFromXlsx } from '../src/lib/excel';
import { computeCosts, evenSplit, monthTotalsByCurrency, nodeTotals, nodeTotalsByCurrency } from '../src/lib/calc';
import { excelSerialToISO, ymOf } from '../src/lib/dates';
import { rootNode } from '../src/lib/tree';

const SAMPLE = readFileSync(new URL('../src/sample/PS-Tasarim.xlsx', import.meta.url));

/** Orijinal dosyadan, uygulamadan bağımsız ham toplamlar. */
function rawTotals() {
  const ws = XLSX.read(SAMPLE, { type: 'buffer' }).Sheets[XLSX.read(SAMPLE, { type: 'buffer' }).SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(ws, { header: 1, raw: true, defval: null });
  const hdr = rows[0];
  const byMonth: Record<string, Record<string, number>> = {};
  const byCur: Record<string, number> = {};
  const plannedByCur: Record<string, number> = {};
  for (const r of rows.slice(1)) {
    const cur = String(r[10] ?? '');
    if (!cur || r[3] === 'Milestone') continue;
    for (let c = 14; c < hdr.length; c++) {
      const v = r[c];
      if (typeof v !== 'number' || typeof hdr[c] !== 'number') continue;
      const ym = ymOf(excelSerialToISO(hdr[c] as number));
      byMonth[ym] ??= {};
      byMonth[ym][cur] = (byMonth[ym][cur] ?? 0) + v;
      byCur[cur] = (byCur[cur] ?? 0) + v;
    }
    const price = Number(r[13] ?? 0);
    if (price) {
      const isLabor = typeof r[6] === 'number';
      const q = isLabor ? Number(r[6]) : Number(r[11] ?? r[4] ?? 0);
      plannedByCur[cur] = (plannedByCur[cur] ?? 0) + q * price;
    }
  }
  return { byMonth, byCur, plannedByCur };
}

describe('evenSplit', () => {
  it('kuruş hassasiyetinde böler, kalan son aya gider', () => {
    const a = evenSplit(625000, 12);
    expect(a).toHaveLength(12);
    expect(a.reduce((x, y) => x + y, 0)).toBeCloseTo(625000, 6);
    expect(a[0]).toBeCloseTo(52083.33, 2);
    expect(a[11]).toBeCloseTo(52083.37, 2);
    expect(evenSplit(450000, 12).every((x) => x === 37500)).toBe(true);
  });
});

describe('Ekteki PS-Tasarım.xlsx içe aktarımı', () => {
  const { project, warnings } = importFromXlsx(SAMPLE);
  const cost = computeCosts(project);
  const root = rootNode(project)!;
  const raw = rawTotals();

  it('hiyerarşiyi doğru kurar', () => {
    expect(root.code).toBe('19501500');
    expect(root.name).toContain('Prototip');
    const wbs = project.nodes.filter((n) => n.kind === 'wbs' && n.parentId === root.id);
    expect(wbs.map((n) => (n.kind === 'wbs' ? n.code : ''))).toEqual(['19501000.1', '19501000.2', '19501000.3', '19501000.4', '19501000.9']);
    const tasks = project.nodes.filter((n) => n.kind === 'task');
    expect(tasks.map((t) => t.name)).toEqual([
      'Sistem Müh. Faaliyetleri',
      'Proje Yönetimi Faaliyetleri',
      'Satınalma Faaliyetleri',
      'Malzeme Alımları',
      'Prot.Geliştirme Faaliyetleri',
    ]);
    expect(project.laborLines).toHaveLength(8);
    expect(project.expenseLines).toHaveLength(6);
    expect(project.resources.map((r) => r.name)).toContain('Personel 2');
    expect(project.laborTypes.map((t) => t.code).sort()).toEqual(['P1', 'P2', 'P3']);
  });

  it('aylık toplamlar orijinal dosyayla birebir uyuşur (para birimi bazında)', () => {
    expect(cost.months[0]).toBe('2026-01');
    expect(cost.months[cost.months.length - 1]).toBe('2027-05');
    for (const m of cost.months) {
      const got = monthTotalsByCurrency(cost, root.id, m);
      const exp = raw.byMonth[m] ?? {};
      for (const cur of new Set([...Object.keys(got), ...Object.keys(exp)])) expect(got[cur] ?? 0).toBeCloseTo(exp[cur] ?? 0, 4);
    }
    const t = nodeTotalsByCurrency(cost, root.id);
    for (const cur of Object.keys(raw.byCur)) expect(t.monthly[cur]).toBeCloseTo(raw.byCur[cur], 4);
  });

  it('plan tutarları (miktar × birim fiyat / work × ücret) hesaplanır', () => {
    const t = nodeTotalsByCurrency(cost, root.id);
    expect(t.planned.TRY).toBeCloseTo(raw.plannedByCur.TRY, 4);
    expect(t.planned.USD).toBeCloseTo(raw.plannedByCur.USD, 4);
    const p1 = project.laborLines.find((l) => project.resources.find((r) => r.id === l.resourceId)?.name === 'Personel1')!;
    expect(cost.lines.get(p1.id)!.planned).toBe(450000);
    expect(p1.distribution.mode).toBe('even');
  });

  it('plan ile aylık dağılım uyumlu (Personel3: 16 ay × 56.250 = 900.000) olduğundan uyarı yoktur', () => {
    expect(warnings.some((w) => w.includes('Personel3'))).toBe(false);
    const sys = project.nodes.find((n) => n.kind === 'wbs' && n.code === '19501000.1')!;
    const t = nodeTotals(project, cost, sys.id);
    expect(t.plannedLabor).toBeCloseTo(450000 + 350000, 4);
  });
});

describe('Excel gidiş-dönüş', () => {
  const a = importFromXlsx(SAMPLE).project;
  const bytes = exportToXlsx(a);
  const b = importFromXlsx(bytes).project;

  it('dışa aktarılan dosya aynı sütun düzenine sahip', () => {
    const wb = XLSX.read(bytes, { type: 'array' });
    const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null });
    expect(rows[0].slice(0, 14)).toEqual(['WBS', 'Tanımı', 'Malzeme Tanımı', 'Taks Tipi', 'Task Süre', 'ÖB', 'Work', 'ÖB', 'Masraf Çeşidi', 'İşçilik Türü', 'Para Birimi', 'Miktar', 'ÖB', 'Birim Fiyat']);
    expect(rows[0][14]).toBe('Toplam');
    expect(rows[0].length).toBe(15 + 17);
    expect(rows[1][0]).toBe('19501500');
  });

  it('tüm tutarlar, tarihler ve yapı korunur', () => {
    const ca = computeCosts(a);
    const cb = computeCosts(b);
    expect(cb.months).toEqual(ca.months);
    const ra = rootNode(a)!;
    const rb = rootNode(b)!;
    expect(nodeTotalsByCurrency(cb, rb.id)).toEqual(nodeTotalsByCurrency(ca, ra.id));
    for (const m of ca.months) expect(monthTotalsByCurrency(cb, rb.id, m)).toEqual(monthTotalsByCurrency(ca, ra.id, m));
    const tasks = (p: typeof a) => p.nodes.filter((n) => n.kind === 'task').map((n) => (n.kind === 'task' ? [n.name, n.start, n.durationDays, n.progress, n.taskType] : []));
    expect(tasks(b)).toEqual(tasks(a));
    expect(b.nodes.length).toBe(a.nodes.length);
    expect(b.resources.map((r) => [r.name, r.hoursPerDay])).toEqual(a.resources.map((r) => [r.name, r.hoursPerDay]));
  });

  it('ikinci gidiş-dönüş aynı dosyayı üretir', () => {
    const c = importFromXlsx(exportToXlsx(b)).project;
    expect(JSON.stringify(computeCosts(c).months)).toBe(JSON.stringify(computeCosts(b).months));
    expect(c.laborLines.map((l) => l.distribution)).toEqual(b.laborLines.map((l) => l.distribution));
  });
});
