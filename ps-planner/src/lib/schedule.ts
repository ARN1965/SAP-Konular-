import type { Calendar, Dependency, DependencyType, Distribution, Project, TaskNode } from '../types';
import { addWorkdays, endDate, normalizeStart, startFromEnd, workdaysBetween } from './dates';
import { childIndex } from './tree';

export function taskEnd(p: Project, t: TaskNode): string {
  return endDate(t.start, t.durationDays, p.calendar);
}

export interface Span {
  start: string;
  end: string;
  progress: number;
}

interface Acc {
  start: string;
  end: string;
  w: number;
  wp: number;
}

/** Her düğüm için tarih aralığı ve ilerleme. WBS düğümleri alt task'lardan otomatik hesaplanır. */
export function computeSchedule(p: Project): Map<string, Span> {
  const idx = childIndex(p);
  const out = new Map<string, Span>();
  const msByOwner = new Map<string, { date: string }[]>();
  for (const m of p.milestones ?? []) {
    const owner = p.nodes.find((n) => n.id === m.ownerId);
    if (owner?.kind !== 'wbs') continue;
    const l = msByOwner.get(m.ownerId) ?? [];
    l.push(m);
    msByOwner.set(m.ownerId, l);
  }
  const merge = (acc: Acc | null, part: Acc): Acc =>
    acc ? { start: part.start < acc.start ? part.start : acc.start, end: part.end > acc.end ? part.end : acc.end, w: acc.w + part.w, wp: acc.wp + part.wp } : part;
  const walk = (id: string | null): Acc | null => {
    let acc: Acc | null = null as Acc | null;
    for (const n of idx.get(id) ?? []) {
      let part: Acc | null = null;
      if (n.kind === 'task') {
        const end = taskEnd(p, n);
        const w = Math.max(1, n.durationDays);
        part = { start: n.start, end, w, wp: w * n.progress };
        out.set(n.id, { start: n.start, end, progress: n.progress });
      } else {
        part = walk(n.id);
        if (part) out.set(n.id, { start: part.start, end: part.end, progress: part.w ? part.wp / part.w : 0 });
      }
      if (part) acc = merge(acc, part);
    }
    // WBS'e bağlı milestone'lar (gelir) WBS tarih aralığına nokta olarak katılır (ağırlıksız).
    if (id) for (const m of msByOwner.get(id) ?? []) acc = merge(acc, { start: m.date, end: m.date, w: 0, wp: 0 });
    return acc;
  };
  walk(null);
  // Doğrudan WBS altındaki masraf satırlarının kendi tarih aralığı (satır id'si ile anahtarlanır)
  for (const l of p.expenseLines) {
    if (!l.start || !(l.durationDays && l.durationDays > 0)) continue;
    if (p.nodes.find((n) => n.id === l.ownerId)?.kind !== 'wbs') continue;
    out.set(l.id, { start: l.start, end: endDate(l.start, l.durationDays, p.calendar), progress: 0 });
  }
  return out;
}

/** Satırın tarih aralığının `schedule` içindeki anahtarı: kendi tarihi varsa satır id'si, yoksa bağlı olduğu düğüm. */
export function lineSpanKey(schedule: Map<string, Span>, l: { id: string; ownerId: string }): string {
  return schedule.has(l.id) ? l.id : l.ownerId;
}

export const DEP_TYPES: DependencyType[] = ['FS', 'SS', 'FF', 'SF'];
export const DEP_LABEL: Record<DependencyType, string> = {
  FS: 'Bitişte Başla (FS)',
  SS: 'Başlangıçta Başla (SS)',
  FF: 'Bitişte Bitir (FF)',
  SF: 'Başlangıçta Bitir (SF)',
};

/** Öncülün konumuna göre ardıl task'ın en erken başlayabileceği gün (tüm bağımlılık türleri + gecikme/öne alma). */
export function earliestStart(d: Pick<Dependency, 'type' | 'lag'>, predStart: string, predDuration: number, succDuration: number, cal: Calendar, predMilestone = false): string {
  const lag = d.lag || 0;
  const predEnd = endDate(predStart, predDuration, cal);
  switch (d.type ?? 'FS') {
    case 'SS':
      return addWorkdays(predStart, lag, cal);
    case 'FF':
      return startFromEnd(addWorkdays(predEnd, lag, cal), succDuration, cal);
    case 'SF':
      return startFromEnd(addWorkdays(predStart, lag, cal), succDuration, cal);
    default:
      // MS Project'te milestone süresizdir: bitişi kendi günüdür
      return predMilestone ? addWorkdays(predStart, lag, cal) : addWorkdays(predEnd, 1 + lag, cal);
  }
}

/** Bağımlılık şu anki tarihlerde sağlanmıyorsa true (otomatik zamanlama kapalıyken uyarı için). */
export function isViolated(p: Project, d: Dependency): boolean {
  const a = p.nodes.find((n) => n.id === d.from);
  const b = p.nodes.find((n) => n.id === d.to);
  if (!a || !b || a.kind !== 'task' || b.kind !== 'task') return false;
  const min = earliestStart(d, a.start, a.durationDays, b.durationDays, p.calendar, !!a.milestone);
  // MS Project saat bazında planlar (görev günün ortasında bitebilir); gün bazlı modelde 1 iş günü tolerans tanınır.
  return b.start < (p.source ? addWorkdays(min, -1, p.calendar) : min);
}

/** Bağımlılıkları (FS/SS/FF/SF + gecikme) uygular: ardıl task'lar gerekirse ileri kaydırılır. */
export function applyDependencies(p: Project): Project {
  if (!p.dependencies.length) return p;
  const tasks = new Map(p.nodes.filter((n): n is TaskNode => n.kind === 'task').map((n) => [n.id, n]));
  const deps = p.dependencies.filter((d) => tasks.has(d.from) && tasks.has(d.to));
  const indeg = new Map<string, number>();
  for (const t of tasks.keys()) indeg.set(t, 0);
  for (const d of deps) indeg.set(d.to, (indeg.get(d.to) ?? 0) + 1);
  const queue = [...tasks.keys()].filter((k) => indeg.get(k) === 0);
  const starts = new Map<string, string>([...tasks].map(([k, t]) => [k, t.start]));
  const order: string[] = [];
  while (queue.length) {
    const x = queue.shift()!;
    order.push(x);
    for (const d of deps) {
      if (d.from !== x) continue;
      const left = (indeg.get(d.to) ?? 0) - 1;
      indeg.set(d.to, left);
      if (left === 0) queue.push(d.to);
    }
  }
  for (const id of order) {
    const me = tasks.get(id)!;
    let start = starts.get(id)!;
    for (const d of deps) {
      if (d.to !== id) continue;
      const pred = tasks.get(d.from)!;
      const earliest = earliestStart(d, starts.get(d.from)!, pred.durationDays, me.durationDays, p.calendar, !!pred.milestone);
      if (start < earliest) start = earliest;
    }
    start = normalizeStart(start, p.calendar);
    starts.set(id, start);
  }
  let changed = false;
  const nodes = p.nodes.map((n) => {
    if (n.kind !== 'task') return n;
    const s = starts.get(n.id);
    if (s && s !== n.start) {
      changed = true;
      return { ...n, start: s };
    }
    return n;
  });
  return changed ? { ...p, nodes } : p;
}

/**
 * Satırlar (kaynak/masraf) tarihlerini bağlı oldukları task'tan (WBS ise alt task'lardan) alır.
 * Bir sahibin tarih aralığı değişince "seçili aylara eşit" dağıtım "task tarihlerine göre"ye döner;
 * elle girilmiş aylıklar korunur (Maliyet/PS tablosunda uyarı gösterilir).
 */
export function followTaskDates(prev: Project, next: Project): Project {
  if (prev === next || (!next.laborLines.length && !next.expenseLines.length)) return next;
  const a = computeSchedule(prev);
  const b = computeSchedule(next);
  const changed = new Set<string>();
  for (const [id, s] of b) {
    const o = a.get(id);
    if (o && (o.start !== s.start || o.end !== s.end)) changed.add(id);
  }
  if (!changed.size) return next;
  const fix = <T extends { ownerId: string; distribution: Distribution }>(ls: T[]): T[] =>
    ls.some((l) => changed.has(l.ownerId) && l.distribution.mode === 'even')
      ? ls.map((l) => (changed.has(l.ownerId) && l.distribution.mode === 'even' ? { ...l, distribution: { mode: 'task' } as Distribution } : l))
      : ls;
  const laborLines = fix(next.laborLines);
  const expenseLines = fix(next.expenseLines);
  return laborLines === next.laborLines && expenseLines === next.expenseLines ? next : { ...next, laborLines, expenseLines };
}
export function durationFromDates(p: Project, start: string, end: string): number {
  return workdaysBetween(start, end, p.calendar);
}
