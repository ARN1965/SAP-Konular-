import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { exportToXlsx, exportTimesheetXlsx, importFromXlsx } from '../src/lib/excel';
import { computeCosts } from '../src/lib/calc';
import {
  actualBase,
  addTimesheetTask,
  computeActuals,
  fillSuggestions,
  flatRows,
  isLocked,
  monthRows,
  outsideSpan,
  overrun,
  ownerRate,
  pasteHours,
  plannedOwners,
  suggestPlan,
  defaultMonthFor,
  setHours,
  setLocked,
  setNote,
  suggestHours,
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

describe('Timesheet: günlük 8 saat önerisi ve yeni WBS/task', () => {
  const mk = () => {
    const p0 = base();
    const rid = p0.resources[0].id;
    // yalnız tek personele tek task: Work = 20 sa, 2026-03-02 (Pzt) başlar, 10 iş günü
    let p: Project = { ...p0, laborLines: [], timesheet: [], holidays: [] };
    const r = addTimesheetTask(p, { resourceId: rid, wbsId: p.nodes.find((n) => n.kind === 'wbs' && n.parentId)!.id, taskName: 'Deneme', start: '2026-03-02', end: '2026-03-13' });
    if ('error' in r) throw new Error(r.error);
    p = { ...r.project, laborLines: r.project.laborLines.map((l) => ({ ...l, workHours: 20 })) };
    return { p, rid, owner: r.ownerId, cost: computeCosts(p) };
  };

  it('günde 8 saat önerir, hafta sonu/tatili atlar, plan saati bitince durur; toplamlara karışmaz', () => {
    const { p, rid, owner, cost } = mk();
    const q = toggleHoliday(p, '2026-03-04');
    const s = suggestHours(q, cost.schedule, rid, '2026-03');
    expect(s.get(`${owner}|2026-03-02`)).toBe(8);
    expect(s.get(`${owner}|2026-03-03`)).toBe(8);
    expect(s.has(`${owner}|2026-03-04`)).toBe(false); // tatil
    expect(s.get(`${owner}|2026-03-05`)).toBe(4); // kalan 4 sa
    expect(s.has(`${owner}|2026-03-06`)).toBe(false); // plan bitti
    expect(s.has(`${owner}|2026-03-07`)).toBe(false);
    expect(computeActuals(q).totalHours).toBe(0);
  });

  it('aynı gün birden çok task: günlük toplam 8’i aşmaz; saat/gün ayarı', () => {
    const { p, rid, owner } = mk();
    const wbs = p.nodes.find((n) => n.kind === 'wbs' && n.parentId)!.id;
    const r = addTimesheetTask(p, { resourceId: rid, wbsId: wbs, taskName: 'İkinci', start: '2026-03-02', end: '2026-03-13' });
    if ('error' in r) throw new Error(r.error);
    const q = { ...r.project, laborLines: r.project.laborLines.map((l) => ({ ...l, workHours: 20 })) };
    const s = suggestHours(q, computeCosts(q).schedule, rid, '2026-03');
    const day = (d: string) => [...s].filter(([k]) => k.endsWith(d)).reduce((a, [, v]) => a + v, 0);
    for (const d of ['2026-03-02', '2026-03-03', '2026-03-09']) expect(day(d)).toBeLessThanOrEqual(8 + 1e-9);
    expect(day('2026-03-02')).toBe(8);
    expect(s.get(`${owner}|2026-03-02`)).toBe(8); // başlangıcı erken/önce gelen task öncelikli
    expect(s.get(`${owner}|2026-03-04`)).toBe(4);
    expect(s.get(`${r.ownerId}|2026-03-04`)).toBe(4); // kalan kapasite sonrakine kayar
    const total = [...s.values()].reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(40, 5);
    const s6 = suggestHours({ ...q, timesheetDayHours: 6 }, computeCosts(q).schedule, rid, '2026-03');
    expect([...s6].filter(([k]) => k.endsWith('2026-03-02')).reduce((a, [, v]) => a + v, 0)).toBe(6);
  });

  it('150 sa Work → 18 gün×8 + 6; aylık dağılım kısıt değil; hafta sonu atlanır; gerçek giriş sonrası yeniden hesap; bitişe sığmayan saat uyarısı', () => {
    const { p, rid, owner } = mk();
    const q = { ...p, nodes: p.nodes.map((n) => (n.id === owner && n.kind === 'task' ? { ...n, durationDays: 200 } : n)), laborLines: p.laborLines.map((l) => ({ ...l, workHours: 150 })) };
    const sch = computeCosts(q).schedule;
    const s = suggestHours(q, sch, rid, '2026-03');
    expect(s.get(`${owner}|2026-03-25`)).toBe(8);
    expect(s.get(`${owner}|2026-03-26`)).toBe(6);
    expect(s.has(`${owner}|2026-03-27`)).toBe(false);
    expect(s.has(`${owner}|2026-03-07`)).toBe(false);
    expect([...s.values()].reduce((a, b) => a + b, 0)).toBe(150);
    expect(suggestHours(q, sch, rid, '2026-04').size).toBe(0);
    const q2 = setHours(q, rid, owner, '2026-03-02', 3);
    const s2 = suggestHours(q2, sch, rid, '2026-03');
    expect(s2.has(`${owner}|2026-03-02`)).toBe(false);
    expect(s2.get(`${owner}|2026-03-27`)).toBe(3);
    expect([...s2.values()].reduce((a, b) => a + b, 0)).toBe(147);
    // task çok kısa: bitişte durur, kalan saat uyarılır
    const short = { ...q, nodes: q.nodes.map((n) => (n.id === owner && n.kind === 'task' ? { ...n, durationDays: 5 } : n)) };
    const r = suggestPlan(short, computeCosts(short).schedule, rid, '2026-03');
    expect([...r.hours.values()].reduce((a, b) => a + b, 0)).toBe(40);
    expect(r.shortfall.get(owner)).toBe(110);
  });

  it('açılış ayı: bugün planlı aralıkta değilse personelin en erken planlı başlangıç ayı', () => {
    const { p, rid, owner } = mk();
    const sch = computeCosts(p).schedule;
    expect(defaultMonthFor(p, sch, rid, '2027-01-10')).toBe('2026-03');
    expect(defaultMonthFor(p, sch, rid, '2026-03-10')).toBe('2026-03');
  });

  it('plana göre doldur: gerçek girişe çevirir, mevcutları korur/ezer, kilitli ayda yapmaz', () => {
    const { p, rid, owner, cost } = mk();
    let q = setHours(p, rid, owner, '2026-03-02', 3);
    const keep = fillSuggestions(q, cost.schedule, rid, '2026-03');
    expect(keep.project.timesheet!.find((e) => e.date === '2026-03-02')!.hours).toBe(3);
    expect(computeActuals(keep.project).totalHours).toBeCloseTo(20, 5); // 3 + öneriler = plan saati
    const over = fillSuggestions(q, cost.schedule, rid, '2026-03', { overwrite: true });
    expect(over.replaced).toBe(1);
    expect(over.project.timesheet!.find((e) => e.date === '2026-03-02')!.hours).toBe(8);
    expect(computeActuals(over.project).totalHours).toBeCloseTo(20, 5);
    q = setLocked(p, rid, '2026-03', true);
    expect(fillSuggestions(q, cost.schedule, rid, '2026-03').project).toBe(q);
  });

  it('Timesheet’ten yeni WBS+task: kod otomatik, işçilik satırı atanır, rozet, Excel gidiş-dönüş', () => {
    const p0 = base();
    const rid = p0.resources[0].id;
    const parent = p0.nodes.find((n) => n.kind === 'wbs' && n.parentId)!.id;
    const r = addTimesheetTask(p0, { resourceId: rid, parentWbsId: parent, newWbsName: 'Yeni Paket', taskName: 'Yeni İş', start: '2026-03-02', end: '2026-03-06' });
    if ('error' in r) throw new Error(r.error);
    const wbs = r.project.nodes.find((n) => n.id === r.wbsId)!;
    expect(wbs.kind === 'wbs' && wbs.code).toBeTruthy();
    expect(wbs.parentId).toBe(parent);
    const t = r.project.nodes.find((n) => n.id === r.ownerId)!;
    expect(t.kind === 'task' && t.fromTimesheet).toBe(true);
    expect(r.workHours).toBe(40);
    expect(r.project.laborLines.some((l) => l.ownerId === r.ownerId && l.resourceId === rid && l.workHours === 40)).toBe(true);
    expect(plannedOwners(r.project, rid).has(r.ownerId)).toBe(true);
    expect('error' in addTimesheetTask(p0, { resourceId: rid, wbsId: parent, taskName: ' ', start: '2026-03-02', end: '2026-03-06' })).toBe(true);
    expect('error' in addTimesheetTask(p0, { resourceId: rid, wbsId: parent, taskName: 'x', start: '2026-03-06', end: '2026-03-02' })).toBe(true);
    const back = importFromXlsx(exportToXlsx({ ...r.project, timesheetDayHours: 7 })).project;
    const bt = back.nodes.find((n) => n.kind === 'task' && n.name === 'Yeni İş')!;
    expect(bt.kind === 'task' && bt.fromTimesheet).toBe(true);
    expect(back.timesheetDayHours).toBe(7);
  });
});
