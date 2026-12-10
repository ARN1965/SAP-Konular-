import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { exportToXlsx, importFromXlsx } from '../src/lib/excel';
import { computeCosts, nodeTotals } from '../src/lib/calc';
import { addExpenseLine, addLaborLine, addTaskExpenseLine, canMoveLine, deleteLine, mergedExpenseLines, moveLine, moveLineTo, setLineMonth, updateExpenseLine, updateLaborLine } from '../src/lib/lines';
import { planRows } from '../src/lib/planRows';
import { importMsdpi } from '../src/lib/msproject';
import { rootNode, updateNode } from '../src/lib/tree';
import type { Project, TaskNode } from '../src/types';

const SAMPLE = readFileSync(new URL('../src/sample/PS-Tasarim.xlsx', import.meta.url));
const base = () => importFromXlsx(SAMPLE).project;

const firstTask = (p: Project) => p.nodes.find((n): n is TaskNode => n.kind === 'task')!;

describe('Plan tablosunda manuel alt satırlar', () => {
  it('personel ve masraf satırı ekler; roll-up ve aylık toplam artar', () => {
    const p0 = base();
    const t = firstTask(p0);
    const root = rootNode(p0)!;
    const before = nodeTotals(p0, computeCosts(p0), root.id);

    const a = addLaborLine(p0, t.id, p0.resources[0].id)!;
    const b = addExpenseLine(a.project, t.id);
    const p1 = updateExpenseLine(b.project, b.id, { name: 'Test masrafı', quantity: 4, unitPrice: 250, currency: 'TRY' });
    const p2 = updateLaborLine(p1, a.id, { workHours: 10 });
    const c = computeCosts(p2);
    const after = nodeTotals(p2, c, root.id);
    const lc = c.lines.get(a.id)!;
    expect(c.lines.get(b.id)!.planned).toBe(1000);
    expect(lc.planned).toBeCloseTo(10 * lc.rate!, 6);
    expect(after.planned).toBeGreaterThan(before.planned);
    const monthlySum = (id: string) => Object.values(c.lines.get(id)!.monthly).reduce((x, y) => x + y, 0);
    expect(monthlySum(b.id)).toBeCloseTo(1000, 6);
  });

  it('masraf task\u0027ına doğrudan giriş ilk masraf satırını oluşturur ve aylara dağıtır', () => {
    const p0 = base();
    const t = { ...firstTask(p0), taskType: 'expense' as const };
    const p1 = { ...p0, nodes: p0.nodes.map((n) => (n.id === t.id ? t : n)), expenseLines: p0.expenseLines.filter((l) => l.ownerId !== t.id) };
    const a = addTaskExpenseLine(p1, t.id, { quantity: 3, unitPrice: 500, currency: 'TRY' });
    const b = addTaskExpenseLine(a.project, t.id, { unit: 'ADT' });
    expect(b.id).toBe(a.id);
    expect(b.project.expenseLines.filter((l) => l.ownerId === t.id)).toHaveLength(1);
    const c = computeCosts(b.project);
    expect(c.lines.get(a.id)!.planned).toBe(1500);
    expect(Object.values(c.lines.get(a.id)!.monthly).reduce((x, y) => x + y, 0)).toBeCloseTo(1500, 6);
  });

  it('masraf task\u0027ının tek ve aynı adlı satırı birleşik görünür, ikinci kalem ya da ad farkı ayırır; yeniden adlandırma senkron', () => {
    const p0 = base();
    const t = { ...firstTask(p0), taskType: 'expense' as const, name: 'CRM Lisans' };
    const p1 = { ...p0, nodes: p0.nodes.map((n) => (n.id === t.id ? t : n)), laborLines: p0.laborLines.filter((l) => l.ownerId !== t.id), expenseLines: p0.expenseLines.filter((l) => l.ownerId !== t.id) };
    const a = addTaskExpenseLine(p1, t.id, { quantity: 30, unitPrice: 100, currency: 'USD' });
    expect(mergedExpenseLines(a.project).get(t.id)?.id).toBe(a.id);
    expect(planRows(a.project, true).some((r) => r.type === 'expense' && r.line.id === a.id)).toBe(false);
    expect(planRows(a.project, true, false, false).some((r) => r.type === 'expense' && r.line.id === a.id)).toBe(true);
    const renamed = updateNode(a.project, t.id, { name: 'CRM Lisans Faturası' });
    expect(renamed.expenseLines.find((l) => l.id === a.id)!.name).toBe('CRM Lisans Faturası');
    expect(mergedExpenseLines(renamed).has(t.id)).toBe(true);
    const b = addExpenseLine(renamed, t.id);
    expect(mergedExpenseLines(b.project).has(t.id)).toBe(false);
    expect(planRows(b.project, true).filter((r) => r.type === 'expense' && r.ownerId === t.id)).toHaveLength(2);
  });

  it('kaynak yoksa personel satırı eklenmez', () => {
    expect(addLaborLine({ ...base(), resources: [] }, firstTask(base()).id)).toBeNull();
  });

  it('satır ücreti kaynak ücretini geçersiz kılar ve Excel çıktısına yansır', () => {
    const p0 = base();
    const t = firstTask(p0);
    const a = addLaborLine(p0, t.id, p0.resources[0].id)!;
    const p1 = updateLaborLine(a.project, a.id, { workHours: 8, rateOverride: 1234 });
    const lc = computeCosts(p1).lines.get(a.id)!;
    expect(lc.rate).toBe(1234);
    expect(lc.planned).toBe(8 * 1234);
    const back = importFromXlsx(exportToXlsx(p1)).project;
    const t2 = back.nodes.find((n) => n.kind === 'task' && n.name === t.name)!;
    const l2 = back.laborLines.find((l) => l.ownerId === t2.id && l.workHours === 8)!;
    expect(computeCosts(back).lines.get(l2.id)!.planned).toBe(8 * 1234);
  });

  it('satırı taşır, başka task\'a aktarır ve siler', () => {
    const p0 = base();
    const tasks = p0.nodes.filter((n): n is TaskNode => n.kind === 'task');
    const a = addExpenseLine(p0, tasks[0].id);
    const b = addExpenseLine(a.project, tasks[0].id);
    expect(canMoveLine(b.project, 'expense', b.id, 1)).toBe(false);
    const moved = moveLine(b.project, 'expense', b.id, -1);
    const own = moved.expenseLines.filter((l) => l.ownerId === tasks[0].id);
    expect(own.at(-2)!.id).toBe(b.id);
    const other = moveLineTo(moved, 'expense', a.id, tasks[1].id);
    expect(other.expenseLines.find((l) => l.id === a.id)!.ownerId).toBe(tasks[1].id);
    expect(deleteLine(other, 'expense', a.id).expenseLines.some((l) => l.id === a.id)).toBe(false);
  });

  it('aylık hücreyi elle girmek dağıtımı "elle"ye çevirir ve aylık toplamı değiştirir', () => {
    const p0 = base();
    const a = addExpenseLine(p0, firstTask(p0).id);
    const p1 = updateExpenseLine(a.project, a.id, { quantity: 2, unitPrice: 100 });
    const c1 = computeCosts(p1);
    const ym = c1.months[0];
    const p2 = setLineMonth(p1, 'expense', a.id, ym, 50, c1.lines.get(a.id)!.monthly);
    expect(p2.expenseLines.find((l) => l.id === a.id)!.distribution.mode).toBe('manual');
    const c2 = computeCosts(p2);
    expect(c2.lines.get(a.id)!.monthly[ym]).toBe(50);
  });

  it('kapalı task altındaki satırlar gizlenir', () => {
    const p0 = base();
    const t = firstTask(p0);
    const a = addLaborLine(p0, t.id, p0.resources[0].id)!;
    expect(planRows(a.project, true).some((r) => r.type === 'labor' && r.line.id === a.id)).toBe(true);
    const closed = updateNode(a.project, t.id, { collapsed: true });
    expect(planRows(closed, true).some((r) => r.type !== 'node' && r.ownerId === t.id)).toBe(false);
    expect(planRows(a.project, false).some((r) => r.type !== 'node')).toBe(false);
  });

  it('Excel dışa/içe aktarımda manuel satırlarla toplam korunur', () => {
    const p0 = base();
    const t = firstTask(p0);
    const a = addExpenseLine(p0, t.id);
    const p1 = updateExpenseLine(a.project, a.id, { name: 'Gidiş dönüş', expenseCode: '7400402002', quantity: 3, unitPrice: 700, currency: 'USD' });
    const back = importFromXlsx(exportToXlsx(p1)).project;
    const c0 = computeCosts(p1);
    const c1 = computeCosts(back);
    const r0 = nodeTotals(p1, c0, rootNode(p1)!.id);
    const r1 = nodeTotals(back, c1, rootNode(back)!.id);
    expect(r1.planned).toBeCloseTo(r0.planned, 2);
    expect(r1.monthly).toBeCloseTo(r0.monthly, 2);
  });
});

describe("MPP'den gelen İşçilik task'ına masraf satırı", () => {
  it('Autodesk Docs Lisansı altına satır eklenir, task tarihlerini miras alır ve Plan satırlarında görünür', () => {
    const { project: tbs } = importMsdpi(readFileSync(new URL('../src/sample/tbs.xml', import.meta.url), 'utf8'), 'tbs.xml');
    const t = tbs.nodes.find((n): n is TaskNode => n.kind === 'task' && n.name === 'Autodesk Docs Lisansı')!;
    expect(t.taskType).toBe('labor');
    const r = addExpenseLine(tbs, t.id);
    const p1 = updateExpenseLine(r.project, r.id, { quantity: 2, unitPrice: 500, currency: tbs.baseCurrency });
    const c = computeCosts(p1);
    expect(c.lines.get(r.id)!.planned).toBe(1000);
    expect(mergedExpenseLines(p1).has(t.id)).toBe(false);
    expect(planRows(p1, true).some((x) => x.type === 'expense' && x.line.id === r.id)).toBe(true);
    expect(nodeTotals(p1, c, t.id).plannedExpense).toBe(1000);
  });
});