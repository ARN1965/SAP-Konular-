import type { Distribution, ISODate, Project, YearMonth } from '../types';
import { addDays, addMonths, normalizeStart, toDayNum, ymIndex, ymOf } from './dates';
import { applyDependencies } from './schedule';
import { shiftFx } from './fx';

/** Projenin mevcut başlangıcı: en erken task başlangıcı (task yoksa proje başlangıç tarihi). */
export function currentProjectStart(p: Project): ISODate {
  let min: ISODate | null = null;
  for (const n of p.nodes) if (n.kind === 'task' && (min === null || n.start < min)) min = n.start;
  return min ?? p.startDate;
}

const shiftKeys = <T,>(rec: Record<YearMonth, T> | undefined, months: number): Record<YearMonth, T> | undefined =>
  rec && Object.fromEntries(Object.entries(rec).map(([k, v]) => [addMonths(k, months), v]));

function shiftDistribution(d: Distribution, months: number): Distribution {
  switch (d.mode) {
    case 'task':
      return d;
    case 'even':
      return { ...d, start: addMonths(d.start, months), end: addMonths(d.end, months) };
    case 'curve': {
      const out: Distribution = { ...d };
      if (d.start) out.start = addMonths(d.start, months);
      if (d.end) out.end = addMonths(d.end, months);
      if (d.weights) out.weights = shiftKeys(d.weights, months);
      return out;
    }
    case 'manual':
      return { ...d, values: shiftKeys(d.values, months) ?? {} };
    case 'periodic':
      return { ...d, ...(d.start ? { start: addMonths(d.start, months) } : {}), ...(d.end ? { end: addMonths(d.end, months) } : {}) };
  }
}

/**
 * Projeyi yeni başlangıç tarihine kaydırır: task başlangıçları, aylık dağılımlar (ay anahtarları),
 * timesheet kayıtları/kilitleri/tatiller ve Excel ay aralığı aynı farkla ötelenir.
 * Süreler, bağımlılıklar/gecikmeler ve tüm tutarlar aynen kalır.
 */
export function shiftProject(p: Project, newStart: ISODate): Project {
  const oldStart = currentProjectStart(p);
  const days = toDayNum(newStart) - toDayNum(oldStart);
  if (days === 0 && p.startDate === newStart) return p;
  const months = ymIndex(ymOf(newStart)) - ymIndex(ymOf(oldStart));
  const moveDay = (d: ISODate) => addDays(d, days);
  const next: Project = {
    ...p,
    startDate: newStart,
    nodes: p.nodes.map((n) => (n.kind === 'task' ? { ...n, start: normalizeStart(moveDay(n.start), p.calendar), ...(n.constraint?.date ? { constraint: { ...n.constraint, date: moveDay(n.constraint.date) } } : {}) } : n)),
    laborLines: p.laborLines.map((l) => ({ ...l, distribution: shiftDistribution(l.distribution, months) })),
    expenseLines: p.expenseLines.map((l) => ({
      ...l,
      distribution: shiftDistribution(l.distribution, months),
      ...(l.start ? { start: normalizeStart(moveDay(l.start), p.calendar) } : {}),
    })),
  };
  if (p.timesheet) next.timesheet = p.timesheet.map((e) => ({ ...e, date: moveDay(e.date) }));
  if (p.milestones) next.milestones = p.milestones.map((m) => ({ ...m, date: moveDay(m.date) }));
  if (p.timesheetLocks) next.timesheetLocks = p.timesheetLocks.map((k) => {
    const [res, ym] = k.split('|');
    return `${res}|${addMonths(ym, months)}`;
  });
  Object.assign(next, shiftFx(p, months));
  if (p.holidays) next.holidays = p.holidays.map(moveDay);
  if (p.monthRange) next.monthRange = { start: addMonths(p.monthRange.start, months), end: addMonths(p.monthRange.end, months) };
  return p.autoSchedule ? applyDependencies(next) : next;
}
