import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { exportToXlsx, importFromXlsx } from '../src/lib/excel';
import { computeCosts, bucketPlannedBase } from '../src/lib/calc';
import { currentProjectStart, shiftProject } from '../src/lib/shift';
import { addDependency } from '../src/lib/tree';
import { setHours } from '../src/lib/timesheet';
import type { Project, TaskNode } from '../src/types';

const SAMPLE = readFileSync(new URL('../src/sample/PS-Tasarim.xlsx', import.meta.url));
const base = () => importFromXlsx(SAMPLE).project;
const tasks = (p: Project) => p.nodes.filter((n): n is TaskNode => n.kind === 'task');
const sumMonthly = (p: Project) => {
  const c = computeCosts(p);
  const out: Record<string, number> = {};
  for (const lc of c.lines.values()) for (const [m, v] of Object.entries(lc.monthly)) out[`${lc.currency}|${m}`] = (out[`${lc.currency}|${m}`] ?? 0) + v;
  return out;
};

describe('Projeyi kaydır (başlangıç tarihini değiştir)', () => {
  it('örnek proje 01.01.2027 başlar; tüm task başlangıçları ve aylıklar +12 ay kayar, toplamlar aynı kalır', () => {
    const p0 = base();
    expect(currentProjectStart(p0)).toBe('2026-01-01');
    const p1 = shiftProject(p0, '2027-01-01');
    expect(p1.startDate).toBe('2027-01-01');
    expect(currentProjectStart(p1)).toBe('2027-01-01');
    for (const t of tasks(p1)) expect(t.start >= '2027-01-01').toBe(true);
    const c0 = computeCosts(p0);
    const c1 = computeCosts(p1);
    const root = p0.nodes.find((n) => n.parentId === null)!.id;
    expect(bucketPlannedBase(p1, c1.nodes.get(root)!.labor)).toBeCloseTo(bucketPlannedBase(p0, c0.nodes.get(root)!.labor), 2);
    expect(bucketPlannedBase(p1, c1.nodes.get(root)!.expense)).toBeCloseTo(bucketPlannedBase(p0, c0.nodes.get(root)!.expense), 2);
    const m0 = sumMonthly(p0);
    const m1 = sumMonthly(p1);
    expect(Object.keys(m1).length).toBe(Object.keys(m0).length);
    for (const [k, v] of Object.entries(m0)) {
      const [cur, ym] = k.split('|');
      const [y, mo] = ym.split('-');
      expect(m1[`${cur}|${Number(y) + 1}-${mo}`]).toBeCloseTo(v, 2);
    }
    expect(c1.months[0]).toBe('2027-01');
    // süreler korunur
    expect(tasks(p1).map((t) => t.durationDays)).toEqual(tasks(p0).map((t) => t.durationDays));
  });

  it('bağımlılık/gecikme, timesheet ve manuel aylıklar korunur; geri kaydırma özdeştir', () => {
    let p = base();
    const [a, b] = tasks(p);
    p = addDependency(p, a.id, b.id, 2, 'SS');
    const res = p.resources[0].id;
    p = setHours(p, res, a.id, a.start, 6);
    const shifted = shiftProject(p, '2027-03-15');
    const dep = shifted.dependencies.find((d) => d.from === a.id && d.to === b.id)!;
    expect(dep.type).toBe('SS');
    expect(dep.lag).toBe(2);
    const days = (Date.parse('2027-03-15') - Date.parse('2026-01-01')) / 86400000;
    expect(shifted.timesheet!.length).toBe(1);
    expect(Date.parse(shifted.timesheet![0].date) - Date.parse(a.start)).toBe(days * 86400000);
    expect(shifted.timesheet![0].hours).toBe(6);
    expect(sumMonthly(shifted)).not.toEqual({});
    const total = (x: Project) => Object.values(sumMonthly(x)).reduce((s, v) => s + v, 0);
    expect(total(shifted)).toBeCloseTo(total(p), 2);
  });

  it('kaydırılmış proje Excel gidiş-dönüşte aynı kalır', () => {
    const p1 = shiftProject(base(), '2027-01-01');
    const back = importFromXlsx(exportToXlsx(p1)).project;
    expect(currentProjectStart(back)).toBe('2027-01-01');
    expect(sumMonthly(back)).toEqual(sumMonthly(p1));
  });
});
