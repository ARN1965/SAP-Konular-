import type { Project, TaskNode } from '../types';
import { addWorkdays, endDate, normalizeStart, workdaysBetween } from './dates';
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
      if (part)
        acc = acc
          ? { start: part.start < acc.start ? part.start : acc.start, end: part.end > acc.end ? part.end : acc.end, w: acc.w + part.w, wp: acc.wp + part.wp }
          : part;
    }
    return acc;
  };
  walk(null);
  return out;
}

/** FS (+gecikme) bağımlılıklarını uygular: ardıl task'lar gerekirse ileri kaydırılır. */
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
    let start = starts.get(id)!;
    for (const d of deps) {
      if (d.to !== id) continue;
      const pred = tasks.get(d.from)!;
      const predEnd = endDate(starts.get(d.from)!, pred.durationDays, p.calendar);
      const earliest = addWorkdays(predEnd, 1 + (d.lag || 0), p.calendar);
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

export function durationFromDates(p: Project, start: string, end: string): number {
  return workdaysBetween(start, end, p.calendar);
}
