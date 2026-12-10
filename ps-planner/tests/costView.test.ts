import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { importMsdpi } from '../src/lib/msproject';
import { computeCosts } from '../src/lib/calc';
import { applyForecast } from '../src/lib/fx';
import { addExpenseLine, updateExpenseLine } from '../src/lib/lines';
import { setBudgetApproved } from '../src/lib/approval';
import { buildCostTables, costByApproval, expenseMatchesApproval, fxBreakdown, fxLineText, fxNote, hiddenByApproval, tryProject, type CostViewPref } from '../src/lib/costView';
import { setDistributionMethod, type DistMethod } from '../src/lib/expenses';
import { exportCostSummary } from '../src/lib/excel';
import { rootNode } from '../src/lib/tree';
import type { Project, TaskNode } from '../src/types';

const xml = readFileSync(new URL('../src/sample/tbs.xml', import.meta.url), 'utf8');
const { project: tbs } = importMsdpi(xml, 'tbs.xml');

/** Onaylı bir task'a 1000 USD (aylık kurlu), onaysız bir task'a 2000 EUR; ayrıca TRY masrafı. */
function setup(): { p: Project; approvedId: string; unapprovedId: string } {
  const tasks = tbs.nodes.filter((n): n is TaskNode => n.kind === 'task');
  const appr = tasks.find((t) => t.budgetApproved !== false)!;
  const unap = tasks.find((t) => t.budgetApproved === false)!;
  let p: Project = tbs;
  const a = addExpenseLine(p, appr.id);
  p = updateExpenseLine(a.project, a.id, { name: 'USD kalemi', quantity: 10, unitPrice: 100, currency: 'USD' });
  const b = addExpenseLine(p, unap.id);
  p = updateExpenseLine(b.project, b.id, { name: 'EUR kalemi', quantity: 1, unitPrice: 2000, currency: 'EUR' });
  const c = addExpenseLine(p, appr.id);
  p = updateExpenseLine(c.project, c.id, { name: 'TRY kalemi', quantity: 1, unitPrice: 5000, currency: 'TRY' });
  const months = computeCosts(p).months;
  p = applyForecast(p, 'USD', { start: months[0], rate: 40, annualPct: 24, method: 'compound' }, months);
  return { p, approvedId: appr.id, unapprovedId: unap.id };
}

const V = (cur: CostViewPref['cur'], appr: CostViewPref['appr']): CostViewPref => ({ cur, appr });

describe('Maliyet özeti görünümleri (TRY / planlanan PB, onay süzgeci)', () => {
  const { p } = setup();
  const cost = computeCosts(p);
  const root = rootNode(p)!;

  it('onaylı + onaysız = tümü (TRY ve her para birimi)', () => {
    for (const cur of ['try', 'native'] as const) {
      const all = buildCostTables(p, cost, V(cur, 'all'));
      const a = buildCostTables(p, cost, V(cur, 'approved'));
      const u = buildCostTables(p, cost, V(cur, 'unapproved'));
      for (const t of all) {
        const ta = a.find((x) => x.currency === t.currency)?.total.planned ?? 0;
        const tu = u.find((x) => x.currency === t.currency)?.total.planned ?? 0;
        expect(ta + tu).toBeCloseTo(t.total.planned, 2);
        const ma = a.find((x) => x.currency === t.currency)?.total.months.reduce((s, v) => s + v, 0) ?? 0;
        const mu = u.find((x) => x.currency === t.currency)?.total.months.reduce((s, v) => s + v, 0) ?? 0;
        expect(ma + mu).toBeCloseTo(t.total.months.reduce((s, v) => s + v, 0), 2);
      }
    }
  });

  it('TRY görünümü her ayın kuruyla çevirir (aylık toplam = Σ ay × kur)', () => {
    const [t] = buildCostTables(p, cost, V('try', 'all'));
    expect(t.currency).toBe('TRY');
    const usdMonthly = cost.nodes.get(root.id)!.expense.monthly['USD'] ?? {};
    const eurMonthly = cost.nodes.get(root.id)!.expense.monthly['EUR'] ?? {};
    const tryMonthly = cost.nodes.get(root.id)!.expense.monthly['TRY'] ?? {};
    const labor = cost.nodes.get(root.id)!.labor.monthly;
    const expected = (m: string) =>
      (usdMonthly[m] ?? 0) * (p.fxMonthly!.USD[m] ?? p.fx.USD) + (eurMonthly[m] ?? 0) * (p.fx.EUR ?? 1) + (tryMonthly[m] ?? 0) + Object.entries(labor).reduce((s, [c, mm]) => s + (mm[m] ?? 0) * (c === 'TRY' ? 1 : (p.fx[c] ?? 1)), 0);
    cost.months.forEach((m, i) => expect(t.total.months[i]).toBeCloseTo(expected(m), 2));
    // kur tahmini artışı: farklı aylarda aynı USD tutarı farklı TRY verir
    const ms = Object.keys(usdMonthly).sort();
    if (ms.length > 1) expect(p.fxMonthly!.USD[ms[ms.length - 1]]).toBeGreaterThan(p.fxMonthly!.USD[ms[0]]);
  });

  it("planlanan PB görünümü para birimlerini karıştırmaz", () => {
    const tabs = buildCostTables(p, cost, V('native', 'all'));
    const cur = tabs.map((t) => t.currency);
    expect(cur).toContain('USD');
    expect(cur).toContain('EUR');
    expect(tabs.find((t) => t.currency === 'USD')!.total.expense).toBeCloseTo(1000, 2);
    expect(tabs.find((t) => t.currency === 'EUR')!.total.expense).toBeCloseTo(2000, 2);
    const un = buildCostTables(p, cost, V('native', 'unapproved'));
    expect(un.find((t) => t.currency === 'EUR')!.total.expense).toBeCloseTo(2000, 2);
    expect(un.find((t) => t.currency === 'USD')?.total.expense ?? 0).toBeCloseTo(0, 2);
    const ap = buildCostTables(p, cost, V('native', 'approved'));
    expect(ap.find((t) => t.currency === 'EUR')?.total.expense ?? 0).toBeCloseTo(0, 2);
  });

  it("onay süzgeci WBS kırılımına da uygulanır, 'tümü' maliyeti değiştirmez", () => {
    expect(costByApproval(p, cost, 'all')).toBe(cost);
    const [all] = buildCostTables(p, cost, V('try', 'all'));
    const [u] = buildCostTables(p, cost, V('try', 'unapproved'));
    expect(u.rows.length).toBe(all.rows.length);
    expect(u.total.planned).toBeLessThan(all.total.planned);
    const sumTop = u.rows.filter((r) => r.depth === 1).reduce((s, r) => s + r.planned, 0);
    expect(sumTop).toBeLessThanOrEqual(u.total.planned + 0.01);
  });

  it('ana para birimi TRY değilse TRY görünümü kurları yeniden ifade eder', () => {
    const usdBase = { ...p, baseCurrency: 'USD', fx: { ...p.fx, USD: 1, TRY: 1 / 51 } } as Project;
    const t = tryProject(usdBase, cost.months);
    expect(t.baseCurrency).toBe('TRY');
    expect(t.fx.USD).toBeGreaterThan(1);
  });

  it('kur notu hangi kurun kullanıldığını söyler', () => {
    expect(fxNote(p, cost, V('try', 'all'))).toMatch(/USD\/TRY/);
    expect(fxNote(p, cost, V('native', 'all'))).toMatch(/toplanmaz/);
  });

  it("Excel'e seçili görünüm aktarılır", () => {
    const wb = XLSX.read(exportCostSummary(p, V('native', 'unapproved')), { type: 'array' });
    expect(wb.SheetNames).toContain('Görünüm');
    expect(wb.SheetNames).toContain('Maliyet EUR');
    const info = XLSX.utils.sheet_to_json<string[]>(wb.Sheets['Görünüm'], { header: 1 });
    expect(String(info[2][1])).toMatch(/onaysız/i);
    const wb2 = XLSX.read(exportCostSummary(p, V('try', 'all')), { type: 'array' });
    expect(wb2.SheetNames).toEqual(['Görünüm', 'Maliyet TRY', 'Faz kırılımı']);
  });

  it('tüm task onaysız yapılınca onaylı görünüm sıfır olur', () => {
    const all = setBudgetApproved(p, [root.id], false);
    const c = computeCosts(all);
    const [a] = buildCostTables(all, c, V('try', 'approved'));
    expect(a.total.planned).toBe(0);
  });
});

describe('MASA 6: 46.000 USD + 6.300 EUR TRY çevrimi ve kur dökümü', () => {
  const m6 = tbs.nodes.find((n) => n.kind === 'wbs' && /MASA 6/.test(n.name))!;
  const task = tbs.nodes.find((n) => n.kind === 'task' && n.parentId === m6.id)!;
  const enter = (p: Project, owner: string, cur: 'USD' | 'EUR', amount: number, method?: DistMethod) => {
    const a = addExpenseLine(p, owner);
    let q = updateExpenseLine(a.project, a.id, { name: cur, quantity: 1, unitPrice: amount, currency: cur });
    if (method) q = setDistributionMethod(q, [a.id], method, computeCosts(q));
    return q;
  };

  it('sabit kurla (51/38) TRY karşılığı 2.585.400 ve satır/özet/döküm tutarlı', () => {
    for (const method of [undefined, 'even', 'front', 'back', 'bell', 's'] as const) {
      let p = enter(tbs, task.id, 'USD', 46000, method);
      p = enter(p, m6.id, 'EUR', 6300, method); // WBS'e doğrudan bağlı satır
      const cost = computeCosts(p);
      const [t] = buildCostTables(p, cost, V('try', 'all'));
      const row = t.rows.find((r) => r.id === m6.id)!;
      expect(row.expense).toBeCloseTo(46000 * 51 + 6300 * 38, 2);
      expect(row.monthly).toBeCloseTo(row.expense, 2);
      const fb = fxBreakdown(p, cost, m6.id, cost.months);
      expect(fb.map((l) => l.currency)).toEqual(['EUR', 'USD']);
      expect(fb.reduce((s, l) => s + l.base, 0)).toBeCloseTo(row.planned, 2);
      expect(fxLineText(fb.find((l) => l.currency === 'USD')!)).toContain('46.000,00 USD × 51 = 2.346.000,00 TRY');
    }
  });

  it('aylık kur tahmini varken TRY = Σ ay × o ayın kuru; döküm ortalama kuru gösterir', () => {
    let p = enter(tbs, task.id, 'USD', 46000);
    p = enter(p, task.id, 'EUR', 6300);
    const months = computeCosts(p).months;
    p = applyForecast(p, 'USD', { start: months[0], rate: 51, annualPct: 17, method: 'compound' }, months);
    p = applyForecast(p, 'EUR', { start: months[0], rate: 38, annualPct: 17, method: 'compound' }, months);
    const cost = computeCosts(p);
    const [t] = buildCostTables(p, cost, V('try', 'all'));
    const row = t.rows.find((r) => r.id === m6.id)!;
    const manual = ['USD', 'EUR'].reduce(
      (s, c) => s + Object.entries(cost.nodes.get(m6.id)!.expense.monthly[c] ?? {}).reduce((a, [m, v]) => a + v * (p.fxMonthly![c][m] ?? 0), 0),
      0,
    );
    expect(row.expense).toBeCloseTo(manual, 1);
    expect(row.expense).toBeGreaterThan(46000 * 51 + 6300 * 38);
    const usd = fxBreakdown(p, cost, m6.id, months).find((l) => l.currency === 'USD')!;
    expect(usd.rate).toBeGreaterThan(51);
    expect(usd.base).toBeCloseTo(46000 * usd.rate, 2);
  });
});

describe('Masraflar sekmesi onay süzgeci', () => {
  const { p, approvedId, unapprovedId } = setup();
  const own = (id: string) => p.expenseLines.filter((l) => l.ownerId === id).map((l) => l.id);

  it('satırın onayı bağlı olduğu task\'tan gelir; WBS satırları onaylı sayılır', () => {
    const wbs = p.nodes.find((n) => n.kind === 'wbs')!;
    expect(expenseMatchesApproval(p, unapprovedId, 'unapproved')).toBe(true);
    expect(expenseMatchesApproval(p, unapprovedId, 'approved')).toBe(false);
    expect(expenseMatchesApproval(p, approvedId, 'approved')).toBe(true);
    expect(expenseMatchesApproval(p, approvedId, 'unapproved')).toBe(false);
    expect(expenseMatchesApproval(p, wbs.id, 'approved')).toBe(true);
    expect(expenseMatchesApproval(p, wbs.id, 'all')).toBe(true);
  });

  it('süzgeç altında görünmez kalacak yeni satırı yakalar', () => {
    const added = addExpenseLine(p, unapprovedId);
    expect(hiddenByApproval(added.project, 'approved', new Set([added.id]))).toEqual([added.id]);
    expect(hiddenByApproval(added.project, 'unapproved', new Set([added.id]))).toEqual([]);
    expect(hiddenByApproval(added.project, 'all', new Set([added.id]))).toEqual([]);
    expect(own(approvedId).length).toBe(2);
  });
});
