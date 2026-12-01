import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { exportToXlsx, importFromXlsx } from '../src/lib/excel';
import { computeCosts, curveWeights, weightedSplit } from '../src/lib/calc';
import { addExpenseLine, updateExpenseLine } from '../src/lib/lines';
import { METHODS, findOwner, methodOf, parseMethod, pasteExpenseGrid, setDistributionMethod, setExpenseAmount, type DistMethod } from '../src/lib/expenses';
import type { Project, TaskNode } from '../src/types';

const SAMPLE = readFileSync(new URL('../src/sample/PS-Tasarim.xlsx', import.meta.url));
const base = () => importFromXlsx(SAMPLE).project;
const firstTask = (p: Project) => p.nodes.find((n): n is TaskNode => n.kind === 'task')!;
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const cents = (n: number) => Math.round(n * 100);

function withLine(amount: number) {
  const p0 = base();
  const t = firstTask(p0);
  const a = addExpenseLine(p0, t.id);
  const p = updateExpenseLine(a.project, a.id, { name: 'Deneme', quantity: 1, unitPrice: amount, currency: 'TRY', expenseCode: 'HM0001' });
  return { p, id: a.id, t };
}

describe('Dağıtım yöntemleri', () => {
  it('weightedSplit toplamı kuruşu kuruşuna tutturur, farkı son (ağırlıklı) aya ekler', () => {
    for (const total of [1000, 1000 / 3, 0.01, 12345.67, 99999.99]) {
      for (const n of [1, 2, 3, 7, 12]) {
        for (const k of ['front', 'back', 'bell', 's'] as const) {
          const parts = weightedSplit(total, curveWeights(k, n));
          expect(cents(parts.reduce((a, b) => a + b, 0))).toBe(cents(total));
        }
      }
    }
    const parts = weightedSplit(100, [1, 1, 1]);
    expect(parts.slice(0, 2)).toEqual([33.33, 33.33]);
    expect(parts[2]).toBeCloseTo(33.34, 6);
  });

  it('eğri şekilleri beklenen yönde', () => {
    const f = curveWeights('front', 6);
    const b = curveWeights('back', 6);
    const c = curveWeights('bell', 9);
    expect(f[0]).toBeGreaterThan(f[5]);
    expect(b[5]).toBeGreaterThan(b[0]);
    expect(c[4]).toBeGreaterThan(c[0]);
    expect(c[4]).toBeGreaterThan(c[8]);
    const s = curveWeights('s', 10);
    expect(s[5]).toBeGreaterThan(s[0]);
    expect(s[5]).toBeGreaterThan(s[9]);
  });

  it('her yöntem planlanan tutara tam eşit toplam üretir ve aylar task aralığına düşer', () => {
    const { p, id } = withLine(1234567.89);
    const months = computeCosts(p).schedule.get(firstTask(p).id)!;
    expect(months).toBeTruthy();
    for (const m of METHODS) {
      const q = setDistributionMethod(p, [id], m as DistMethod, computeCosts(p));
      const lc = computeCosts(q).lines.get(id)!;
      expect(cents(sum(lc.monthly))).toBe(cents(1234567.89));
      expect(cents(lc.distributed)).toBe(cents(1234567.89));
    }
  });

  it('tutar değişince eğri yeniden dağıtılır; elle satır sabit kalır', () => {
    const { p, id } = withLine(1000);
    const q = setDistributionMethod(p, [id], 'back', computeCosts(p));
    expect(methodOf(q.expenseLines.find((l) => l.id === id)!.distribution)).toBe('back');
    const q2 = setExpenseAmount(q, id, 2500.55);
    expect(cents(sum(computeCosts(q2).lines.get(id)!.monthly))).toBe(cents(2500.55));

    const man = setDistributionMethod(q, [id], 'manual', computeCosts(q));
    const before = computeCosts(man).lines.get(id)!.monthly;
    const man2 = setExpenseAmount(man, id, 9999);
    expect(computeCosts(man2).lines.get(id)!.monthly).toEqual(before);
    expect(cents(computeCosts(man2).lines.get(id)!.distributed)).toBe(cents(1000));
  });

  it('task tarihi değişince eğri izler (yeniden dağıtır)', () => {
    const { p, id, t } = withLine(5000);
    const q = setDistributionMethod(p, [id], 's', computeCosts(p));
    const n0 = Object.keys(computeCosts(q).lines.get(id)!.monthly).length;
    const moved = { ...q, nodes: q.nodes.map((n) => (n.id === t.id && n.kind === 'task' ? { ...n, durationDays: n.durationDays + 90 } : n)) } as Project;
    const lc = computeCosts(moved).lines.get(id)!;
    expect(Object.keys(lc.monthly).length).toBeGreaterThanOrEqual(n0);
    expect(cents(sum(lc.monthly))).toBe(cents(5000));
  });

  it('özel yüzdeler: oranlanır, toplam ≠ %100 ise weightSum bildirir', () => {
    const { p, id } = withLine(1000);
    const q = setDistributionMethod(p, [id], 'custom', computeCosts(p));
    const l = q.expenseLines.find((x) => x.id === id)!;
    if (l.distribution.mode !== 'curve') throw new Error('curve bekleniyordu');
    const ms = Object.keys(l.distribution.weights!);
    const w = Object.fromEntries(ms.map((m, i) => [m, i === 0 ? 30 : 10]));
    const q2 = updateExpenseLine(q, id, { distribution: { ...l.distribution, weights: w } });
    const lc = computeCosts(q2).lines.get(id)!;
    expect(cents(sum(lc.monthly))).toBe(100000);
    expect(lc.weightSum).toBeCloseTo(30 + 10 * (ms.length - 1), 6);
  });

  it('manuel → özel geçişinde görünen aylık oranlar korunur', () => {
    const { p, id } = withLine(900);
    const man = setDistributionMethod(p, [id], 'manual', computeCosts(p));
    const cust = setDistributionMethod(man, [id], 'custom', computeCosts(man));
    const a = computeCosts(man).lines.get(id)!.monthly;
    const b = computeCosts(cust).lines.get(id)!.monthly;
    for (const m of Object.keys(a)) expect(b[m]).toBeCloseTo(a[m], 0);
  });
});

describe('Tutar ve yöntem ayrıştırma', () => {
  it('setExpenseAmount birim fiyatı ayarlar; miktar 0 ise miktar=1', () => {
    const { p, id } = withLine(100);
    const q = setExpenseAmount(updateExpenseLine(p, id, { quantity: 4 }), id, 1000);
    const l = q.expenseLines.find((x) => x.id === id)!;
    expect(l.unitPrice).toBe(250);
    const z = setExpenseAmount(updateExpenseLine(p, id, { quantity: 0 }), id, 777);
    const lz = z.expenseLines.find((x) => x.id === id)!;
    expect(lz.quantity * lz.unitPrice).toBe(777);
  });

  it('parseMethod Türkçe adları tanır', () => {
    expect(parseMethod('Ön yüklü')).toBe('front');
    expect(parseMethod('ARKA yüklü')).toBe('back');
    expect(parseMethod('Çan eğrisi')).toBe('bell');
    expect(parseMethod('S eğrisi')).toBe('s');
    expect(parseMethod('Elle')).toBe('manual');
    expect(parseMethod('Özel')).toBe('custom');
    expect(parseMethod('Eşit')).toBe('task');
    expect(parseMethod('xyz')).toBeUndefined();
  });

  it('findOwner WBS kodu, "kod ad", task adı ile eşler', () => {
    const p = base();
    const wbs = p.nodes.find((n) => n.kind === 'wbs' && n.code.includes('.'))!;
    if (wbs.kind !== 'wbs') throw new Error();
    expect(findOwner(p, wbs.code)).toBe(wbs.id);
    expect(findOwner(p, `${wbs.code} ${wbs.name}`)).toBe(wbs.id);
    const t = firstTask(p);
    expect(findOwner(p, t.name)).toBeTruthy();
    expect(findOwner(p, 'olmayan wbs 9999')).toBeUndefined();
  });
});

describe('Excel yapıştırma', () => {
  it('çok satırlı bloğu yazar, yeni satır açar, aylık toplamdan tutarı alır, eşleşmeyen WBS uyarır', () => {
    const p = base();
    const cost = computeCosts(p);
    const wbs = p.nodes.find((n) => n.kind === 'wbs' && n.code.includes('.'))!;
    if (wbs.kind !== 'wbs') throw new Error();
    const m0 = cost.months[0];
    const m1 = cost.months[1];
    const grid = [
      ['WBS / Task', 'Masraf adı'],
      [wbs.code, '', '', 'Seyahat', '', 'HM0001', '10', 'ADT', '1.500,50', 'USD', '', 'S eğrisi'],
      ['yok-9999', '', '', 'Bilinmeyen', '', '', '2', 'ADT', '100', 'TRY'],
    ];
    const r = pasteExpenseGrid(p, grid, 0, 0, [], cost.months, cost, wbs.id);
    expect(r.created).toBe(2);
    expect(r.warnings.some((w) => w.includes('yok-9999'))).toBe(true);
    const l = r.project.expenseLines.find((x) => x.name === 'Seyahat')!;
    expect(l.ownerId).toBe(wbs.id);
    expect(l.expenseCode).toBe('HM0001');
    expect(l.quantity).toBe(10);
    expect(l.unitPrice).toBe(1500.5);
    expect(l.currency).toBe('USD');
    expect(methodOf(l.distribution)).toBe('s');
    expect(cents(sum(computeCosts(r.project).lines.get(l.id)!.monthly))).toBe(cents(15005));

    // aylık tutarlar yapıştırılınca plan tutarı 0 ise toplamdan alınır
    const a = addExpenseLine(r.project, wbs.id);
    const row = Array(15).fill('');
    row[0] = wbs.code;
    row[15] = '100';
    const full = [Array(15).fill('').concat(['100', '250'])];
    const c2 = computeCosts(a.project);
    const r2 = pasteExpenseGrid(a.project, full, 0, 0, [a.id], c2.months, c2, wbs.id);
    const nl = r2.project.expenseLines.find((x) => x.id === a.id)!;
    expect(nl.distribution.mode).toBe('manual');
    expect(cents(nl.quantity * nl.unitPrice)).toBe(35000);
    expect(m0).toBeTruthy();
    expect(m1).toBeTruthy();
  });
});

describe('Excel/JSON gidiş-dönüş', () => {
  it('eğri yöntemi ve özel ağırlıklar Excel ve JSON ile korunur', () => {
    const { p, id } = withLine(8000);
    const q = setDistributionMethod(p, [id], 'custom', computeCosts(p));
    const l = q.expenseLines.find((x) => x.id === id)!;
    if (l.distribution.mode !== 'curve') throw new Error();
    const ms = Object.keys(l.distribution.weights!);
    const w = Object.fromEntries(ms.map((m, i) => [m, i === 0 ? 40 : 60 / (ms.length - 1)]));
    const q2 = updateExpenseLine(q, id, { distribution: { ...l.distribution, weights: w } });
    const q3 = setDistributionMethod(updateExpenseLine(q2, id, {}), [], 'task', computeCosts(q2));
    const expected = computeCosts(q3).lines.get(id)!.monthly;

    const back = importFromXlsx(exportToXlsx(q3)).project;
    const bl = back.expenseLines.find((x) => x.name === 'Deneme')!;
    expect(bl.distribution.mode).toBe('curve');
    if (bl.distribution.mode === 'curve') {
      expect(bl.distribution.curve).toBe('custom');
      for (const m of ms) expect(bl.distribution.weights![m]).toBeCloseTo(w[m], 2);
    }
    const bm = computeCosts(back).lines.get(bl.id)!.monthly;
    for (const m of Object.keys(expected)) expect(bm[m]).toBeCloseTo(expected[m], 1);

    const js = JSON.parse(JSON.stringify(q3)) as Project;
    expect(js.expenseLines.find((x) => x.id === id)!.distribution).toEqual(q3.expenseLines.find((x) => x.id === id)!.distribution);
  });

  it('ön/arka/çan/S eğrileri Excel gidiş-dönüşte yöntemi korur', () => {
    for (const m of ['front', 'back', 'bell', 's'] as const) {
      const { p, id } = withLine(3333.33);
      const q = setDistributionMethod(p, [id], m, computeCosts(p));
      const back = importFromXlsx(exportToXlsx(q)).project;
      const bl = back.expenseLines.find((x) => x.name === 'Deneme')!;
      expect(methodOf(bl.distribution)).toBe(m);
      expect(cents(sum(computeCosts(back).lines.get(bl.id)!.monthly))).toBe(333333);
    }
  });
});
