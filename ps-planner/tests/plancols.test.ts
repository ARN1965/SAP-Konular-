import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { importFromXlsx } from '../src/lib/excel';
import { computeCosts, nodeTotals } from '../src/lib/calc';
import { planRows } from '../src/lib/planRows';
import { filterRows, activeCount, type PlanFilter } from '../src/lib/planFilter';
import { colActive } from '../src/components/PlanFilterMenu';
import { methodOf, setDistributionMethod } from '../src/lib/expenses';
import { ALL_KEYS, DEFAULT_COLS, EXTRA_KEYS, MIN_COL, effectiveCols, migrateLegacyCols, tableWidth } from '../src/components/planCols';

const p = importFromXlsx(readFileSync(new URL('../src/sample/PS-Tasarim.xlsx', import.meta.url))).project;
const cost = computeCosts(p);
const rows = () => planRows(p, true, true);
const lineRows = (f: PlanFilter) => filterRows(p, cost, rows(), f).filter((r) => r.type !== 'node');

describe('Plan tablosu sütun düzeni', () => {
  it('gizli sütunlar 0 genişlik alır ve tablo genişliği buna göre küçülür', () => {
    const all = effectiveCols(DEFAULT_COLS, {});
    const hidden = effectiveCols(DEFAULT_COLS, Object.fromEntries(EXTRA_KEYS.map((k) => [k, false])));
    expect(tableWidth(all)).toBeGreaterThan(tableWidth(hidden));
    for (const k of EXTRA_KEYS) expect(hidden[k]).toBe(0);
    expect(hidden.pred).toBe(DEFAULT_COLS.pred);
    expect(ALL_KEYS.every((k) => MIN_COL[k] > 0 && DEFAULT_COLS[k] >= MIN_COL[k])).toBe(true);
  });

  it('eski plan-cols2 tercihi: genişlikler taşınır, Öncül yeni varsayılana döner', () => {
    const c = migrateLegacyCols(JSON.stringify({ name: 400, pred: 290, start: 120 }));
    expect(c.name).toBe(400);
    expect(c.start).toBe(120);
    expect(c.pred).toBe(DEFAULT_COLS.pred);
    expect(migrateLegacyCols('bozuk{').name).toBe(DEFAULT_COLS.name);
    expect(migrateLegacyCols(null)).toEqual(DEFAULT_COLS);
  });
});

describe('Yeni sütun filtreleri (PB, Kod/Tür, Work, Tutar)', () => {
  it('PB sütunu para birimine göre süzer; sütun rozeti etkinleşir', () => {
    const f: PlanFilter = { currencies: ['USD'] };
    const r = lineRows(f);
    expect(r.length).toBeGreaterThan(0);
    for (const x of r) expect(cost.lines.get((x as { line: { id: string } }).line.id)?.currency ?? (x as { line: { currency?: string } }).line.currency).toBe('USD');
    expect(colActive(f, 'cur')).toBe(true);
    expect(colActive(f, 'name')).toBe(false);
  });

  it('Tutar aralığı satır planlanan tutarına göre süzer', () => {
    const r = lineRows({ amt: { min: 400000 } });
    expect(r.length).toBeGreaterThan(0);
    for (const x of r) {
      if (x.type === 'milestone') expect(x.line.amount).toBeGreaterThanOrEqual(400000);
      else expect(cost.lines.get(x.line.id)!.planned).toBeGreaterThanOrEqual(400000);
    }
  });

  it('WBS/task satırında Tutar filtresi alt satırlar dahil toplamı kullanır', () => {
    const wbs = p.nodes.find((n) => n.kind === 'wbs' && n.parentId !== null)!;
    const tot = nodeTotals(p, cost, wbs.id).planned;
    const kept = filterRows(p, cost, rows(), { amt: { min: tot, max: tot } });
    expect(kept.some((r) => r.type === 'node' && r.node.id === wbs.id)).toBe(true);
  });

  it('Work aralığı yalnız personel satırlarını eşler', () => {
    const r = lineRows({ work: { min: 100 } });
    expect(r.length).toBeGreaterThan(0);
    for (const x of r) {
      expect(x.type).toBe('labor');
      if (x.type === 'labor') expect(x.line.workHours).toBeGreaterThanOrEqual(100);
    }
  });

  it('Kod/Tür: masraf çeşidi metni ve işçilik türü birlikte (VE) çalışır', () => {
    const code = p.expenseLines.find((l) => l.expenseCode)!.expenseCode;
    const r = lineRows({ code });
    expect(r.length).toBeGreaterThan(0);
    for (const x of r) expect(x.type === 'expense' && x.line.expenseCode.includes(code)).toBe(true);
    const lt = p.laborTypes[0].id;
    const both: PlanFilter = { code, laborTypes: [lt] };
    expect(activeCount(both)).toBe(2);
    expect(lineRows(both)).toHaveLength(0);
  });
});

describe('Dağıtım sütunu', () => {
  it('sütun sırası: ... Tutar | Dağıtım | İşlem; hepsi varsayılan görünür', () => {
    expect(ALL_KEYS.slice(-3)).toEqual(['amt', 'dist', 'act']);
    const eff = effectiveCols(DEFAULT_COLS, {});
    expect(ALL_KEYS.every((k) => eff[k] > 0)).toBe(true);
  });

  it('yöntem değişince işçilik ve masraf satırları yeniden dağıtılır, toplam tutar korunur', () => {
    const lab = p.laborLines.find((l) => cost.lines.get(l.id)!.planned > 0)!;
    const exp = p.expenseLines.find((l) => cost.lines.get(l.id)!.planned > 0)!;
    for (const method of ['front', 'back', 'bell', 's', 'even'] as const) {
      const p2 = setDistributionMethod(p, [lab.id, exp.id], method, cost);
      expect(methodOf(p2.laborLines.find((l) => l.id === lab.id)!.distribution)).toBe(method);
      expect(methodOf(p2.expenseLines.find((l) => l.id === exp.id)!.distribution)).toBe(method);
      const c2 = computeCosts(p2);
      for (const id of [lab.id, exp.id]) {
        const lc = c2.lines.get(id)!;
        expect(lc.distributed).toBeCloseTo(lc.planned, 2);
      }
    }
  });

  it('Dağıtım filtresi yönteme göre süzer', () => {
    const lab = p.laborLines.find((l) => cost.lines.get(l.id)!.planned > 0)!;
    const p2 = setDistributionMethod(p, [lab.id], 's', cost);
    const c2 = computeCosts(p2);
    const f: PlanFilter = { dist: ['s'] };
    expect(colActive(f, 'dist')).toBe(true);
    const r = filterRows(p2, c2, planRows(p2, true, true), f).filter((x) => x.type !== 'node');
    expect(r.map((x) => (x as { line: { id: string } }).line.id)).toEqual([lab.id]);
  });
});