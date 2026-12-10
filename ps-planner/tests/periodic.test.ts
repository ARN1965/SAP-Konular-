import { describe, expect, it } from 'vitest';
import { computeCosts, nodeTotals } from '../src/lib/calc';
import { addExpenseLine, updateExpenseLine } from '../src/lib/lines';
import { addTask, rootNode } from '../src/lib/tree';
import { emptyProject, exportToXlsx, importFromXlsx } from '../src/lib/excel';
import { paymentCount, paymentSummary, parseMethod, setDistributionMethod, setExpenseAmount, expenseTotal } from '../src/lib/expenses';
import { shiftProject } from '../src/lib/shift';
import { applyForecast } from '../src/lib/fx';
import { buildCostTables } from '../src/lib/costView';
import type { Distribution, Project } from '../src/types';

/** 2026-01-05'ten başlayan ~36 aylık bir task'lı proje; task'a her ödemesi 10.000 USD olan bir masraf satırı. */
function setup(dist?: Distribution, currency: 'USD' | 'TRY' = 'USD'): { p: Project; line: string; task: string } {
  let p = emptyProject('Abonelik', '1');
  p = { ...p, startDate: '2026-01-05', fx: { TRY: 1, USD: 40, EUR: 45 } };
  const root = rootNode(p)!;
  const t = addTask(p, root.id, { name: 'Lisans', durationDays: 780, start: '2026-01-05' });
  const a = addExpenseLine(t.project, t.id);
  p = updateExpenseLine(a.project, a.id, { name: 'Yıllık lisans', quantity: 1, unitPrice: 10000, currency });
  if (dist) p = { ...p, expenseLines: p.expenseLines.map((l) => (l.id === a.id ? { ...l, distribution: dist } : l)) };
  return { p, line: a.id, task: t.id };
}

describe('Periyodik (abonelik) dağıtım', () => {
  it('36 ay, 12 ayda bir → 3 ödeme; plan = ödeme sayısı × her ödeme', () => {
    const { p, line } = setup({ mode: 'periodic', every: 12 });
    const lc = computeCosts(p).lines.get(line)!;
    const ms = Object.keys(lc.monthly).sort();
    expect(ms).toEqual(['2026-01', '2027-01', '2028-01']);
    expect(ms.every((m) => lc.monthly[m] === 10000)).toBe(true);
    expect(lc.planned).toBe(30000);
    expect(lc.distributed).toBe(30000);
    expect(paymentCount(p.expenseLines[0], computeCosts(p))).toBe(3);
    expect(expenseTotal(p.expenseLines[0], computeCosts(p))).toBe(30000);
  });

  it('ilk ödeme ayı kaydırılabilir; bitişi aşan ödeme yazılmaz', () => {
    const { p, line } = setup({ mode: 'periodic', every: 12, start: '2026-07' });
    expect(Object.keys(computeCosts(p).lines.get(line)!.monthly).sort()).toEqual(['2026-07', '2027-07', '2028-07'].filter((m) => m <= '2028-12'));
  });

  it('tek seferlik (count=1) ve sabit ödeme sayısı', () => {
    const one = setup({ mode: 'periodic', every: 12, start: '2026-04', count: 1 });
    const lc1 = computeCosts(one.p).lines.get(one.line)!;
    expect(Object.keys(lc1.monthly)).toEqual(['2026-04']);
    expect(lc1.planned).toBe(10000);
    const five = setup({ mode: 'periodic', every: 3, count: 5 });
    const lc5 = computeCosts(five.p).lines.get(five.line)!;
    expect(Object.keys(lc5.monthly).sort()).toEqual(['2026-01', '2026-04', '2026-07', '2026-10', '2027-01']);
    expect(lc5.planned).toBe(50000);
  });

  it('periyot task aralığına tam bölünmese de en az bir ödeme olur', () => {
    const { p, line } = setup({ mode: 'periodic', every: 60 });
    expect(Object.keys(computeCosts(p).lines.get(line)!.monthly)).toEqual(['2026-01']);
  });

  it('task tarihleri değişince ödeme ayları takip eder (kaydırma)', () => {
    const { p, line } = setup({ mode: 'periodic', every: 12 });
    const q = shiftProject(p, '2026-07-06');
    expect(Object.keys(computeCosts(q).lines.get(line)!.monthly).sort()).toEqual(['2026-07', '2027-07', '2028-07']);
    const fixed = setup({ mode: 'periodic', every: 12, start: '2026-03', end: '2028-03' });
    const q2 = shiftProject(fixed.p, '2026-07-06');
    expect(Object.keys(computeCosts(q2).lines.get(fixed.line)!.monthly).sort()).toEqual(['2026-09', '2027-09', '2028-09']);
  });

  it('kur çevrimi ödemenin yapıldığı ayın kuruyla yapılır', () => {
    let { p } = setup({ mode: 'periodic', every: 12 });
    p = applyForecast(p, 'USD', { start: '2026-01', rate: 40, annualPct: 10, method: 'compound' }, ['2026-01', '2027-01', '2028-01']);
    const cost = computeCosts(p);
    const tables = buildCostTables(p, cost, { cur: 'try', appr: 'all' });
    const total = tables.reduce((s, t) => s + t.total.months.reduce((a, b) => a + b, 0), 0);
    const expected = ['2026-01', '2027-01', '2028-01'].reduce((s, m) => s + 10000 * (p.fxMonthly!.USD[m] ?? 40), 0);
    expect(total).toBeCloseTo(expected, 2);
    const flat = nodeTotals(p, cost, rootNode(p)!.id);
    expect(flat.monthlyExpense).toBeCloseTo(expected, 2);
  });

  it('toplam tutar girilince ödeme sayısına bölünür', () => {
    const { p, line } = setup({ mode: 'periodic', every: 12 });
    const q = setExpenseAmount(p, line, 60000, 3);
    expect(q.expenseLines[0].unitPrice).toBe(20000);
    expect(computeCosts(q).lines.get(line)!.planned).toBe(60000);
  });

  it('yöntem uygulama: yalnız masraf satırı periyodik olur, işçilik değişmez; metinden tanınır', () => {
    const { p, line } = setup();
    const cost = computeCosts(p);
    const q = setDistributionMethod(p, [line], 'periodic', cost);
    expect(q.expenseLines[0].distribution).toEqual({ mode: 'periodic', every: 12 });
    expect(parseMethod('Periyodik (abonelik)')).toBe('periodic');
    expect(parseMethod('abonelik')).toBe('periodic');
    expect(paymentSummary(10000, 3, 'USD', (v) => String(v))).toBe('Her ödeme: 10000 USD · Ödeme sayısı: 3 · Toplam: 30000 USD');
  });

  it('Excel gidiş-dönüş: periyodik yöntem, periyot, ilk ay ve sayı korunur; aylık değerler aynı', () => {
    for (const d of [{ mode: 'periodic', every: 12 }, { mode: 'periodic', every: 6, start: '2026-04', count: 4 }, { mode: 'periodic', every: 12, start: '2026-06', count: 1 }] as Distribution[]) {
      const { p, line } = setup(d);
      const before = computeCosts(p).lines.get(line)!;
      const r = importFromXlsx(exportToXlsx(p), 'x');
      const l2 = r.project.expenseLines[0];
      expect(l2.distribution.mode).toBe('periodic');
      const after = computeCosts(r.project).lines.get(l2.id)!;
      expect(Object.keys(after.monthly).sort()).toEqual(Object.keys(before.monthly).sort());
      expect(after.planned).toBeCloseTo(before.planned, 2);
      expect(l2.unitPrice * l2.quantity).toBeCloseTo(10000, 2);
      if (l2.distribution.mode === 'periodic') expect(l2.distribution.every).toBe(d.mode === 'periodic' ? d.every : 12);
    }
  });
});
