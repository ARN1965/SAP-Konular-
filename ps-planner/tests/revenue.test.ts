import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { exportToXlsx, importFromXlsx } from '../src/lib/excel';
import { computeCosts, nodeTotalsByCurrency } from '../src/lib/calc';
import { shiftProject } from '../src/lib/shift';
import { addTask, deleteNode, rootNode } from '../src/lib/tree';
import { addMilestone, amountFromPercent, computeRevenue, deleteMilestone, moveMilestone, percentOfContract, updateMilestone } from '../src/lib/revenue';
import { applyPsCell } from '../src/lib/psTable';

const SAMPLE = readFileSync(new URL('../src/sample/PS-Tasarim.xlsx', import.meta.url));

describe('Gelir / milestone içe aktarımı', () => {
  const { project, warnings } = importFromXlsx(SAMPLE);
  const cost = computeCosts(project);
  const rev = computeRevenue(project, cost);

  it("Finansman WBS'indeki 3 milestone ay sütunlarından tarih türeterek gelir", () => {
    const fin = project.nodes.find((n) => n.kind === 'wbs' && n.code === '19501000.9')!;
    expect(fin.name).toBe('Finansman');
    const ms = project.milestones ?? [];
    expect(ms).toHaveLength(3);
    expect(ms.every((m) => m.ownerId === fin.id && m.currency === 'TRY' && m.status === 'planned')).toBe(true);
    expect(ms.map((m) => m.amount)).toEqual([1050000, 1400000, 1050000]);
    expect(ms.map((m) => rev.monthOf.get(m.id))).toEqual(['2026-02', '2026-11', '2027-01']);
    expect(ms[0].name).toBe('1. Ödeme %30 Peşin');
    expect(rev.total.TRY).toBe(3500000);
    expect(warnings.some((w) => /milestone/i.test(w))).toBe(false);
  });

  it('milestone satırları maliyete karışmaz, gelir-maliyet serisi tutarlıdır', () => {
    const root = rootNode(project)!;
    const t = nodeTotalsByCurrency(cost, root.id);
    expect(t.monthly.TRY).toBeCloseTo(rev.series.reduce((a, s) => a + s.cost, 0) - (t.monthly.USD ?? 0) * project.fx.USD, 2);
    const last = rev.series[rev.series.length - 1];
    expect(last.cumRevenue).toBeCloseTo(3500000, 4);
    const baseCost = rev.series.reduce((a, s) => a + s.cost, 0);
    expect(last.cumCost).toBeCloseTo(baseCost, 4);
    expect(last.cumProfit).toBeCloseTo(last.cumRevenue - last.cumCost, 4);
    expect(rev.series.find((s) => s.month === '2026-11')!.revenue).toBe(1400000);
    expect(rev.contractBase).toBe(3500000);
    expect(percentOfContract(project, rev, project.milestones![0])).toBeCloseTo(30, 6);
    expect(amountFromPercent(project, rev, 'TRY', 40)).toBe(1400000);
  });

  it("WBS tarihleri milestone'lardan da yukarı doğru hesaplanır", () => {
    const fin = project.nodes.find((n) => n.kind === 'wbs' && n.code === '19501000.9')!;
    const sp = cost.schedule.get(fin.id)!;
    expect(sp.start).toBe(project.milestones![0].date);
    expect(sp.end).toBe(project.milestones![2].date);
    const rn = rev.nodes.get(rootNode(project)!.id)!;
    expect(rn.total.TRY).toBe(3500000);
  });
});

describe('Gelir: Excel gidiş-dönüş ve düzenleme', () => {
  const a = importFromXlsx(SAMPLE).project;
  const edited = (() => {
    let p = updateMilestone(a, a.milestones![1].id, { status: 'invoiced', date: '2026-11-17' });
    p = { ...p, contractAmount: 4000000 };
    return p;
  })();
  const bytes = exportToXlsx(edited);
  const b = importFromXlsx(bytes).project;

  it('Taks Tipi = Milestone satırları ve Gelirler sayfası üretilir', () => {
    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.SheetNames).toContain('Gelirler');
    const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null });
    const msRows = rows.filter((r) => r[3] === 'Milestone');
    expect(msRows).toHaveLength(3);
    expect(msRows.map((r) => r[10])).toEqual(['TRY', 'TRY', 'TRY']);
    expect(msRows.map((r) => r[14])).toEqual([1050000, 1400000, 1050000]);
  });

  it('tutar, tarih, durum ve sözleşme tutarı korunur', () => {
    const f = (p: typeof a) => (p.milestones ?? []).map((m) => [m.name, m.amount, m.currency, m.date, m.status]);
    expect(f(b)).toEqual(f(edited));
    expect(b.contractAmount).toBe(4000000);
    expect(computeRevenue(b, computeCosts(b)).total.TRY).toBe(3500000);
  });

  it('milestone ekle / taşı / sil', () => {
    const wbs = a.milestones![0].ownerId;
    const r = addMilestone(a, wbs, { name: 'Ek', amount: 10, date: '2027-03-01' });
    expect(r.project.milestones).toHaveLength(4);
    const moved = moveMilestone(r.project, r.id, -1);
    expect(moved.milestones!.map((m) => m.name).slice(-2)).toEqual(['Ek', '3.Ödeme %30 Proje Kapanışı']);
    expect(deleteMilestone(r.project, r.id).milestones).toHaveLength(3);
  });

  it('WBS silinince milestone da silinir', () => {
    const wbs = a.milestones![0].ownerId;
    expect(deleteNode(a, wbs).milestones ?? []).toHaveLength(0);
  });

  it('task altına eklenen milestone task tarihini uzatmaz', () => {
    const root = rootNode(a)!;
    const t = addTask(a, root.id, { taskType: 'labor', name: 'X' });
    const p = addMilestone(t.project, t.id, { date: '2030-01-01', amount: 5 }).project;
    const sp = computeCosts(p).schedule.get(t.id)!;
    expect(sp.end < '2030-01-01').toBe(true);
  });
});

describe('Gelir: proje kaydırma ve PS tablosu', () => {
  const a = importFromXlsx(SAMPLE).project;
  it('proje başlangıcı kaydırılınca milestone tarihleri aynı gün sayısı kadar kayar, tutarlar aynı kalır', () => {
    const q = shiftProject(a, '2027-01-01');
    const d0 = a.milestones!.map((m) => m.date);
    const d1 = q.milestones!.map((m) => m.date);
    const diff = (x: string, y: string) => Math.round((Date.parse(y) - Date.parse(x)) / 86400000);
    const k = diff(a.startDate, q.startDate);
    d0.forEach((d, i) => expect(diff(d, d1[i])).toBe(k));
    expect(q.milestones!.map((m) => m.amount)).toEqual([1050000, 1400000, 1050000]);
  });

  it("PS tablosunda başka aya tutar yazmak milestone'u o aya taşır", () => {
    const cost = computeCosts(a);
    const months = computeRevenue(a, cost).months;
    const m0 = a.milestones![0];
    const col = 16 + months.indexOf('2026-05');
    const q = applyPsCell(a, { type: 'milestone', id: m0.id }, col, '900.000', months, {});
    const m = q.milestones![0];
    expect(m.amount).toBe(900000);
    expect(m.date.slice(0, 7)).toBe('2026-05');
    const q2 = applyPsCell(q, { type: 'milestone', id: m0.id }, 14, '15.05.2026', months, {});
    expect(q2.milestones![0].date).toBe('2026-05-15');
    const q3 = applyPsCell(q2, { type: 'milestone', id: m0.id }, 1, 'Yeni ad', months, {});
    expect(q3.milestones![0].name).toBe('Yeni ad');
  });
});
