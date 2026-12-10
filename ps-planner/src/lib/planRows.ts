import type { ExpenseLine, LaborLine, Milestone, PlanNode, Project } from '../types';
import { childIndex } from './tree';
import { mergedExpenseLines } from './lines';

export type PlanRow =
  | { type: 'node'; key: string; node: PlanNode; depth: number }
  | { type: 'labor'; key: string; line: LaborLine; ownerId: string; depth: number }
  | { type: 'expense'; key: string; line: ExpenseLine; ownerId: string; depth: number }
  | { type: 'milestone'; key: string; line: Milestone; ownerId: string; depth: number };

export type NodeRow = Extract<PlanRow, { type: 'node' }>;

/** Plan tablosu satırları: WBS/task ağacı; istenirse her düğümün altında işçilik ve masraf satırları. */
export function planRows(p: Project, showLines: boolean, expandAll = false, hideMerged = true): PlanRow[] {
  const idx = childIndex(p);
  const merged = hideMerged ? mergedExpenseLines(p) : new Map<string, ExpenseLine>();
  const labor = new Map<string, LaborLine[]>();
  const expense = new Map<string, ExpenseLine[]>();
  for (const l of p.laborLines) (labor.get(l.ownerId) ?? labor.set(l.ownerId, []).get(l.ownerId)!).push(l);
  for (const l of p.expenseLines) if (merged.get(l.ownerId)?.id !== l.id) (expense.get(l.ownerId) ?? expense.set(l.ownerId, []).get(l.ownerId)!).push(l);
  const ms = new Map<string, Milestone[]>();
  for (const m of p.milestones ?? []) (ms.get(m.ownerId) ?? ms.set(m.ownerId, []).get(m.ownerId)!).push(m);
  const out: PlanRow[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const n of idx.get(parent) ?? []) {
      out.push({ type: 'node', key: n.id, node: n, depth });
      if (n.collapsed && !expandAll) continue;
      if (showLines) {
        for (const l of labor.get(n.id) ?? []) out.push({ type: 'labor', key: l.id, line: l, ownerId: n.id, depth: depth + 1 });
        for (const l of expense.get(n.id) ?? []) out.push({ type: 'expense', key: l.id, line: l, ownerId: n.id, depth: depth + 1 });
        for (const m of ms.get(n.id) ?? []) out.push({ type: 'milestone', key: m.id, line: m, ownerId: n.id, depth: depth + 1 });
      }
      if (n.kind === 'wbs') walk(n.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export const nodeRows = (rows: PlanRow[]): NodeRow[] => rows.filter((r): r is NodeRow => r.type === 'node');
