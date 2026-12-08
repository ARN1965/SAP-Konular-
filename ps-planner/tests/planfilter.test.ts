import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { exportToXlsx, importFromXlsx } from '../src/lib/excel';
import { computeCosts } from '../src/lib/calc';
import { setExpenseSpan, moveLineTo, updateExpenseLine } from '../src/lib/lines';
import { shiftProject } from '../src/lib/shift';
import { lineSpanKey } from '../src/lib/schedule';
import { planRows } from '../src/lib/planRows';
import { EMPTY_FILTER, activeCount, filterRows, rowCategory, type PlanFilter } from '../src/lib/planFilter';
import type { Project, TaskNode } from '../src/types';

const SAMPLE = readFileSync(new URL('../src/sample/PS-Tasarim.xlsx', import.meta.url));
const base = () => importFromXlsx(SAMPLE).project;
const wbsDirect = (p: Project) => p.expenseLines.filter((l) => p.nodes.find((n) => n.id === l.ownerId)?.kind === 'wbs');
const total = (p: Project) => [...computeCosts(p).lines.values()].reduce((a, l) => a + l.planned, 0);

describe('WBS altındaki doğrudan masraf satırları (masraf task\'ı gibi)', () => {
  it('içe aktarımda kendi başlangıç/süre alır, uyarı vermez ve toplam değişmez', () => {
    const p = base();
    const direct = wbsDirect(p);
    expect(direct.length).toBeGreaterThan(0);
    const c = computeCosts(p);
    for (const l of direct) {
      expect(l.start).toBeTruthy();
      expect(l.durationDays).toBeGreaterThan(0);
      expect(c.schedule.get(l.id)).toBeTruthy();
      expect(lineSpanKey(c.schedule, l)).toBe(l.id);
      expect(c.lines.get(l.id)!.outside).toBeFalsy();
    }
  });

  it('Excel gidiş-dönüşte kendi tarihleri korunur', () => {
    const p = base();
    const q = importFromXlsx(exportToXlsx(p)).project;
    const a = wbsDirect(p).map((l) => [l.name, l.start, l.durationDays]);
    const b = wbsDirect(q).map((l) => [l.name, l.start, l.durationDays]);
    expect(b).toEqual(a);
    expect(total(q)).toBeCloseTo(total(p), 4);
  });

  it('setExpenseSpan tarih/süre değiştirir, null ile WBS aralığına döner; kaydırma izler', () => {
    const p = base();
    const l = wbsDirect(p)[0];
    const sp = computeCosts(p).schedule.get(l.id)!;
    const p1 = setExpenseSpan(p, l.id, sp, { duration: 5 });
    const l1 = p1.expenseLines.find((x) => x.id === l.id)!;
    expect(l1.durationDays).toBe(5);
    const p2 = setExpenseSpan(p1, l.id, sp, null);
    expect(computeCosts(p2).schedule.get(l.id)).toBeUndefined();
    const sh = shiftProject(p, '2028-01-03');
    const ls = sh.expenseLines.find((x) => x.id === l.id)!;
    expect(ls.start! > l.start!).toBe(true);
    expect(ls.start!.startsWith('2028') || ls.start! >= '2028-01-01').toBe(true);
    expect(total(sh)).toBeCloseTo(total(p), 4);
  });

  it('task altına taşınınca kendi tarihi temizlenir', () => {
    const p = base();
    const l = wbsDirect(p)[0];
    const t = p.nodes.find((n): n is TaskNode => n.kind === 'task')!;
    const q = moveLineTo(p, 'expense', l.id, t.id);
    const l2 = q.expenseLines.find((x) => x.id === l.id)!;
    expect(l2.start).toBeUndefined();
    expect(l2.durationDays).toBeUndefined();
  });
});

describe('Plan sütun filtreleri', () => {
  const p = base();
  const cost = computeCosts(p);
  const all = planRows(p, true, true);
  const run = (f: PlanFilter) => filterRows(p, cost, all, f);

  it('filtre yokken tüm satırları döndürür; sayaç doğru', () => {
    expect(run(EMPTY_FILTER)).toBe(all);
    expect(activeCount({ name: ' ', types: [] })).toBe(0);
    expect(activeCount({ name: 'x', types: ['wbs'], dur: { min: 1 } })).toBe(3);
  });

  it('Tip filtresi yalnız o kategoriyi + üst WBS bağlamını bırakır', () => {
    const r = run({ types: ['expense-line'] });
    const lines = r.filter((x) => x.type === 'expense');
    expect(lines.length).toBe(all.filter((x) => x.type === 'expense').length);
    expect(r.every((x) => ['expense-line', 'wbs', 'labor-task', 'expense-task'].includes(rowCategory(x)))).toBe(true);
    expect(r.some((x) => x.type === 'labor' || x.type === 'milestone')).toBe(false);
    const wbs = r.filter((x) => x.type === 'node' && x.node.kind === 'wbs');
    expect(wbs.length).toBeGreaterThan(0);
    const keys = new Set(r.map((x) => x.key));
    for (const x of r) {
      const par = x.type === 'node' ? x.node.parentId : x.ownerId;
      if (par) expect(keys.has(par)).toBe(true);
    }
  });

  it('metin araması ad/kod/personel içinde (Türkçe büyük-küçük harf duyarsız)', () => {
    const r = run({ name: 'SEYAHAT' });
    expect(r.some((x) => x.type === 'expense' && /seyahat|sehayat/i.test(x.line.name))).toBe(true);
    const only = r.filter((x) => x.type === 'expense');
    expect(only.every((x) => x.type === 'expense' && /sey?hayat|seyahat/i.test(x.line.name + x.line.expenseCode))).toBe(true);
  });

  it('birden çok sütun filtresi VE ile birleşir', () => {
    const a = run({ types: ['expense-line'], currencies: ['USD'] }).filter((x) => x.type === 'expense');
    const b = run({ types: ['expense-line'] }).filter((x) => x.type === 'expense');
    expect(a.length).toBeLessThanOrEqual(b.length);
    for (const x of a) expect(x.type === 'expense' && x.line.currency).toBe('USD');
    const none = run({ types: ['milestone'], currencies: ['EUR'] }).filter((x) => x.type === 'milestone');
    expect(none.length).toBe(0);
  });

  it('tarih aralığı ve öncül var/yok', () => {
    const tasks = all.filter((x) => x.type === 'node' && x.node.kind === 'task');
    const withPred = run({ pred: 'has' }).filter((x) => x.type === 'node' && x.node.kind === 'task');
    const without = run({ pred: 'none' }).filter((x) => x.type === 'node' && x.node.kind === 'task');
    expect(withPred.length + without.length).toBe(tasks.length);
    const late = run({ start: { from: '2099-01-01' } });
    expect(late.length).toBe(0);
  });

  it('işçilik türü / personel filtresi yalnız personel satırlarını eşler', () => {
    const lt = p.laborTypes[0].id;
    const r = run({ laborTypes: [lt] }).filter((x) => x.type === 'labor');
    expect(r.length).toBeGreaterThan(0);
    for (const x of r) {
      const res = p.resources.find((q) => q.id === (x.type === 'labor' ? x.line.resourceId : ''));
      expect(res?.laborTypeId).toBe(lt);
    }
  });

  it('filtre veriyi değiştirmez (yalnız görünüm)', () => {
    const before = JSON.stringify(p);
    run({ types: ['wbs'] });
    expect(JSON.stringify(p)).toBe(before);
    expect(updateExpenseLine(p, p.expenseLines[0].id, {}).expenseLines.length).toBe(p.expenseLines.length);
  });
});
