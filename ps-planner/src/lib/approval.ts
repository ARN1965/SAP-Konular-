import type { PlanNode, Project, TaskNode } from '../types';

/** Bütçe onayı: task üzerinde `budgetApproved === false` ise "onaysız" (MS Project'te turuncu). Alan yoksa onaylıdır. */
export const isUnapprovedTask = (n: PlanNode | undefined): boolean => !!n && n.kind === 'task' && n.budgetApproved === false;

export interface ApprovalCount {
  tasks: number;
  unapproved: number;
}

/** Her WBS/task için altındaki (kendisi dahil) task sayısı ve onaysız task sayısı. */
export function approvalCounts(p: Project): Map<string, ApprovalCount> {
  const children = new Map<string | null, PlanNode[]>();
  for (const n of p.nodes) {
    const a = children.get(n.parentId) ?? [];
    a.push(n);
    children.set(n.parentId, a);
  }
  const out = new Map<string, ApprovalCount>();
  const walk = (n: PlanNode): ApprovalCount => {
    let c: ApprovalCount;
    if (n.kind === 'task') c = { tasks: 1, unapproved: n.budgetApproved === false ? 1 : 0 };
    else {
      c = { tasks: 0, unapproved: 0 };
      for (const k of children.get(n.id) ?? []) {
        const s = walk(k);
        c.tasks += s.tasks;
        c.unapproved += s.unapproved;
      }
    }
    out.set(n.id, c);
    return c;
  };
  for (const r of children.get(null) ?? []) walk(r);
  return out;
}

export type ApprovalState = 'approved' | 'unapproved' | 'partial';

export function approvalState(counts: Map<string, ApprovalCount>, id: string): ApprovalState {
  const c = counts.get(id);
  if (!c || c.unapproved === 0) return 'approved';
  return c.unapproved >= c.tasks ? 'unapproved' : 'partial';
}

/** Altındaki (kendisi dahil) tüm task kimlikleri. */
export function taskIdsUnder(p: Project, id: string): string[] {
  const out: string[] = [];
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    const n = p.nodes.find((x) => x.id === cur);
    if (!n) continue;
    if (n.kind === 'task') out.push(n.id);
    else for (const k of p.nodes) if (k.parentId === cur) stack.push(k.id);
  }
  return out;
}

/** Seçilen WBS/task'ların (WBS ise alt task'larının) bütçe onay durumunu toplu ayarlar. */
export function setBudgetApproved(p: Project, ids: string[], approved: boolean): Project {
  const set = new Set(ids.flatMap((id) => taskIdsUnder(p, id)));
  if (!set.size) return p;
  return {
    ...p,
    nodes: p.nodes.map((n) => {
      if (n.kind !== 'task' || !set.has(n.id)) return n;
      const { budgetApproved: _drop, ...rest } = n as TaskNode;
      void _drop;
      return approved ? rest : { ...rest, budgetApproved: false };
    }),
  };
}

/** Bir satırın sahibi (task ya da WBS) onaysız mı: WBS ise tamamı onaysızsa. */
export function ownerUnapproved(counts: Map<string, ApprovalCount>, ownerId: string): boolean {
  return approvalState(counts, ownerId) === 'unapproved';
}

export interface ApprovalSplit {
  workApproved: number;
  workUnapproved: number;
  /** Ana para birimine çevrilmiş plan tutarı. */
  costApproved: number;
  costUnapproved: number;
}

/** Onaylı / onaysız bütçe ayrımı: Work saati ve (ücret girilmişse) maliyet. `lineBase`: satırın ana para birimindeki tutarı. */
export function approvalSplit(p: Project, lineBase: (lineId: string) => number): ApprovalSplit {
  const un = new Set(p.nodes.filter((n) => isUnapprovedTask(n)).map((n) => n.id));
  const isUn = (ownerId: string) => un.has(ownerId);
  const s: ApprovalSplit = { workApproved: 0, workUnapproved: 0, costApproved: 0, costUnapproved: 0 };
  for (const l of p.laborLines) {
    if (isUn(l.ownerId)) {
      s.workUnapproved += l.workHours;
      s.costUnapproved += lineBase(l.id);
    } else {
      s.workApproved += l.workHours;
      s.costApproved += lineBase(l.id);
    }
  }
  for (const l of p.expenseLines) {
    if (isUn(l.ownerId)) s.costUnapproved += lineBase(l.id);
    else s.costApproved += lineBase(l.id);
  }
  return s;
}

/** Aynı MS Project kaynağından gelen başka bir projedeki onaysız (turuncu) işaretleri id + ad eşleşmesiyle aktarır. */
export function carryApproval(target: Project, from: Project): { project: Project; carried: number } {
  const un = new Map<string, string>();
  for (const n of from.nodes) if (n.kind === 'task' && n.budgetApproved === false) un.set(n.id, n.name);
  let carried = 0;
  const nodes = target.nodes.map((n) => {
    if (n.kind === 'task' && un.get(n.id) === n.name && n.budgetApproved !== false) {
      carried++;
      return { ...n, budgetApproved: false as const };
    }
    return n;
  });
  return { project: carried ? { ...target, nodes } : target, carried };
}