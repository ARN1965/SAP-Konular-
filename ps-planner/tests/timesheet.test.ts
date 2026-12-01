import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { exportToXlsx, exportTimesheetXlsx, importFromXlsx } from '../src/lib/excel';
import { computeCosts } from '../src/lib/calc';
import {
  actualBase,
  computeActuals,
  flatRows,
  isLocked,
  monthRows,
  outsideSpan,
  overrun,
  ownerRate,
  pasteHours,
  setHours,
  setLocked,
  setNote,
  toggleHoliday,
} from '../src/lib/timesheet';
import { normalizeTimesheet } from '../src/lib/timesheet';
import type { Project } from '../src/types';

const SAMPLE = readFileSync(new URL('../src/sample/PS-Tasarim.xlsx', import.meta.url));
const base = () => importFromXlsx(SAMPLE).project;

function setup() {
  const p = base();
  const line = p.laborLines.find((l) => l.workHours > 0)!;
  const other = p.nodes.find((n) => n.kind === 'task' && n.id !== line.ownerId && !p.laborLines.some((l) => l.resourceId === line.resourceId && l.ownerId === n.id))!;
  return { p, rid: line.resourceId, owner: line.ownerId, other: other.id, line };
}

describe('Timesheet', () => {
  it('saat girer, 0 kaydı siler, kilitli ayda değişmez', () => {
    const { p, rid, owner } = setup();
    let q = setHours(p, rid, owner, '2026-03-02', 8);
    q = setHours(q, rid, owner, '2026-03-03', 6.5);
    expect(q.timesheet).toHaveLength(2);
    q = setHours(q, rid, owner, '2026-03-03', 0);
    expect(q.timesheet).toHaveLength(1);
    expect(setHours(q, rid, owner, '2026-03-02', 8)).toBe(q); // aynı değer: değişiklik yok
    q = setLocked(q, rid, '2026-03', true);
    expect(isLocked(q, rid, '2026-03')).toBe(true);
    expect(setHours(q, rid, owner, '2026-03-04', 5)).toBe(q);
    expect(setHours(q, rid, owner, '2026-04-01', 5).timesheet).toHaveLength(2); // başka ay açık
    q = setLocked(q, rid, '2026-03', false);
    expect(setHours(q, rid, owner, '2026-03-04', 5).timesheet).toHaveLength(2);
  });

  it('toplamlar ve gerçekleşen maliyet = saat × saatlik ücret (WBS yukarı toplanır)', () => {
    const { p, rid, owner } = setup();
    let q = setHours(p, rid, owner, '2026-03-02', 8);
    q = setHours(q, rid, owner, '2026-03-03', 4);
    const a = computeActuals(q);
    const { rate, currency } = ownerRate(q, rid, owner);
    expect(a.totalHours).toBe(12);
    expect(a.byResDay.get(`${rid}|2026-03-02`)).toBe(8);
    expect(a.nodes.get(owner)!.cost[currency]).toBeCloseTo(12 * rate, 6);
    const root = q.nodes.find((n) => n.kind === 'wbs' && n.parentId === null)!;
    expect(a.nodes.get(root.id)!.hours).toBe(12);
    expect(actualBase(q, a.nodes.get(root.id)!.cost)).toBeCloseTo(12 * rate * (q.fx[currency] ?? 1) / (q.fx[q.baseCurrency] ?? 1), 4);
    expect(a.nodes.get(root.id)!.monthlyCost[currency]['2026-03']).toBeCloseTo(12 * rate, 6);
  });

  it('satır özel ücreti varsa o kullanılır', () => {
    const { p, rid, owner } = setup();
    const q: Project = { ...p, laborLines: p.laborLines.map((l) => (l.resourceId === rid && l.ownerId === owner ? { ...l, rateOverride: 777 } : l)) };
    expect(ownerRate(q, rid, owner).rate).toBe(777);
  });

  it('plan dışı satırlar işaretlenir; planlı satırlar planlanan saatle gelir', () => {
    const { p, rid, owner, other } = setup();
    const q = setHours(p, rid, other, '2026-03-02', 3);
    const cost = computeCosts(q);
    const rows = monthRows(q, cost, computeActuals(q), rid, '2026-03', [owner]);
    expect(rows.find((r) => r.ownerId === other)!.offPlan).toBe(true);
    const planned = rows.find((r) => r.ownerId === owner)!;
    expect(planned.offPlan).toBe(false);
    expect(planned.plannedTotal).toBeGreaterThan(0);
    expect(flatRows(q).find((r) => r.entry.ownerId === other)!.offPlan).toBe(true);
  });

  it('planlanan aylık saatler toplamı Work saatine eşit', () => {
    const { p, rid, owner, line } = setup();
    const cost = computeCosts(p);
    let total = 0;
    for (const ym of cost.months) total += monthRows(p, cost, computeActuals(p), rid, ym).find((r) => r.ownerId === owner)?.plannedMonth ?? 0;
    expect(total).toBeCloseTo(p.laborLines.filter((l) => l.resourceId === rid && l.ownerId === owner).reduce((a, l) => a + l.workHours, 0), 1);
    expect(line.workHours).toBeGreaterThan(0);
  });

  it('task tarih aralığı dışı ve sapma tespiti', () => {
    const { p, owner } = setup();
    const sp = computeCosts(p).schedule.get(owner)!;
    expect(outsideSpan(computeCosts(p).schedule, owner, sp.start)).toBe(false);
    expect(outsideSpan(computeCosts(p).schedule, owner, '2001-01-01')).toBe(true);
    expect(overrun(111, 100)).toBe(true);
    expect(overrun(105, 100)).toBe(false);
    expect(overrun(0, 0)).toBe(false);
  });

  it('Excel\'den yapıştırma: çok hücreli, geçersiz ve kilitli hücreler atlanır', () => {
    const { p, rid, owner, other } = setup();
    const days = ['2026-03-02', '2026-03-03', '2026-03-04'];
    const rows = [
      { resourceId: rid, ownerId: owner },
      { resourceId: rid, ownerId: other },
    ];
    const r = pasteHours(p, rows, days, [['8', '7,5', 'abc'], ['', '4', '2']], 0, 0);
    expect(r.applied).toBe(4);
    expect(r.invalid).toBe(1);
    const a = computeActuals(r.project);
    expect(a.byResDay.get(`${rid}|2026-03-03`)).toBe(11.5);
    const locked = pasteHours(setLocked(r.project, rid, '2026-03', true), rows, days, [['1']], 0, 0);
    expect(locked.locked).toBe(1);
    expect(locked.applied).toBe(0);
  });

  it('Excel gidiş-dönüş: kayıtlar, notlar, kilit, tatil, limit korunur; CATS listesi düz', () => {
    const { p, rid, owner, other } = setup();
    let q = setHours(p, rid, owner, '2026-03-02', 8);
    q = setHours(q, rid, other, '2026-03-05', 2.5);
    q = setNote(q, rid, owner, '2026-03-02', 'toplantı');
    q = toggleHoliday(q, '2026-03-04');
    q = setLocked(q, rid, '2026-03', true);
    q = { ...q, timesheetLimit: 10 };
    const back = importFromXlsx(exportToXlsx(q)).project;
    const name = (pp: Project, id: string) => pp.resources.find((r) => r.id === id)!.name;
    const key = (pp: Project) =>
      (pp.timesheet ?? [])
        .map((e) => `${name(pp, e.resourceId)}|${pp.nodes.find((n) => n.id === e.ownerId)!.name}|${e.date}|${e.hours}|${e.note ?? ''}`)
        .sort();
    expect(key(back)).toEqual(key(q));
    expect(back.holidays).toEqual(['2026-03-04']);
    expect(back.timesheetLimit).toBe(10);
    const br = back.resources.find((r) => r.name === name(q, rid))!;
    expect(isLocked(back, br.id, '2026-03')).toBe(true);

    const wb = XLSX.read(exportTimesheetXlsx(q, { month: '2026-03' }), { type: 'array' });
    expect(wb.SheetNames).toEqual(['Timesheet']);
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['Timesheet'], { header: 1 });
    expect(rows[0].slice(0, 5)).toEqual(['Personel', 'WBS', 'Task', 'Tarih', 'Saat']);
    expect(rows).toHaveLength(3);
  });

  it('eski dosyalar (timesheet alanı yok) bozulmadan açılır; Timesheet sayfası yoksa eklenmez', () => {
    const p = base();
    const legacy = { ...p } as Partial<Project>;
    delete legacy.timesheet;
    delete legacy.timesheetLocks;
    delete legacy.holidays;
    const v = normalizeTimesheet(legacy as Project);
    expect(v.timesheet).toEqual([]);
    expect(v.timesheetLocks).toEqual([]);
    const wb = XLSX.read(exportToXlsx(p), { type: 'array' });
    expect(wb.SheetNames).not.toContain('Timesheet');
    expect(importFromXlsx(exportToXlsx(p)).project.timesheet ?? []).toHaveLength(0);
  });
});
