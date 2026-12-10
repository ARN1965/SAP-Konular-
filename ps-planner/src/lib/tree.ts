import type { Dependency, DependencyType, ExpenseLine, LaborLine, PlanNode, Project, TaskNode, WbsNode } from '../types';
import { addDays, endDate, normalizeStart } from './dates';

let counter = 0;
export function uid(prefix = 'n'): string {
  counter++;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export function getNode(p: Project, id: string | null | undefined): PlanNode | undefined {
  return id ? p.nodes.find((n) => n.id === id) : undefined;
}

export function rootNode(p: Project): WbsNode | undefined {
  return p.nodes.find((n): n is WbsNode => n.kind === 'wbs' && n.parentId === null);
}

export function childrenOf(p: Project, id: string | null): PlanNode[] {
  return p.nodes.filter((n) => n.parentId === id);
}

export function childIndex(p: Project): Map<string | null, PlanNode[]> {
  const m = new Map<string | null, PlanNode[]>();
  for (const n of p.nodes) {
    const a = m.get(n.parentId);
    if (a) a.push(n);
    else m.set(n.parentId, [n]);
  }
  return m;
}

export interface Row {
  node: PlanNode;
  depth: number;
}

/** Ağacı görünür satırlara açar (daraltılmış WBS'lerin altı gizlenir). */
export function flatten(p: Project, ignoreCollapsed = false): Row[] {
  const idx = childIndex(p);
  const out: Row[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const n of idx.get(parent) ?? []) {
      out.push({ node: n, depth });
      if (n.kind === 'wbs' && (ignoreCollapsed || !n.collapsed)) walk(n.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function descendantIds(p: Project, id: string): Set<string> {
  const idx = childIndex(p);
  const out = new Set<string>();
  const walk = (x: string) => {
    for (const c of idx.get(x) ?? []) {
      out.add(c.id);
      walk(c.id);
    }
  };
  walk(id);
  return out;
}

export function ancestorIds(p: Project, id: string): string[] {
  const out: string[] = [];
  let cur = getNode(p, id);
  while (cur && cur.parentId) {
    out.push(cur.parentId);
    cur = getNode(p, cur.parentId);
  }
  return out;
}

/** Otomatik kodlu WBS'lere "üst.1, üst.2" kodlarını yeniden atar. */
export function renumber(p: Project): Project {
  const idx = childIndex(p);
  const codes = new Map<string, string>();
  const walk = (parent: WbsNode | null, parentCode: string) => {
    let i = 0;
    for (const n of idx.get(parent ? parent.id : null) ?? []) {
      if (n.kind !== 'wbs') continue;
      i++;
      const code = n.codeManual ? n.code : parent ? `${parentCode}.${i}` : p.code || n.code;
      codes.set(n.id, code);
      walk(n, code);
    }
  };
  walk(null, '');
  return {
    ...p,
    nodes: p.nodes.map((n) => (n.kind === 'wbs' && codes.has(n.id) && codes.get(n.id) !== n.code ? { ...n, code: codes.get(n.id)! } : n)),
  };
}

/** Alt WBS'lerin tamamını otomatik koda çevirir (elle girilenleri sıfırlar). */
export function resetCodes(p: Project, id?: string): Project {
  const ids = id ? new Set([id, ...descendantIds(p, id)]) : null;
  const root = rootNode(p);
  return renumber({
    ...p,
    nodes: p.nodes.map((n) => (n.kind === 'wbs' && (!ids || ids.has(n.id)) && n.id !== root?.id ? { ...n, codeManual: false } : n)),
  });
}

export function newWbsNode(parentId: string | null, name = 'Yeni WBS'): WbsNode {
  return { id: uid('w'), kind: 'wbs', parentId, name, code: '', codeManual: false };
}

export function addWbs(p: Project, parentId: string, name = 'Yeni WBS elemanı'): { project: Project; id: string } {
  const node = newWbsNode(parentId, name);
  const project = renumber({ ...p, nodes: [...p.nodes, node] });
  return { project: expandChain(project, parentId), id: node.id };
}

/** Düğümü ve üstlerini açar (Plan tablosunda görünür olması için). */
export function expandChain(p: Project, id: string): Project {
  const open = new Set([id, ...ancestorIds(p, id)]);
  if (!p.nodes.some((n) => n.collapsed && open.has(n.id))) return p;
  return { ...p, nodes: p.nodes.map((n) => (n.collapsed && open.has(n.id) ? { ...n, collapsed: false } : n)) };
}

export function addTask(
  p: Project,
  wbsId: string,
  init: Partial<Pick<TaskNode, 'name' | 'start' | 'durationDays' | 'taskType'>> = {},
): { project: Project; id: string } {
  const siblings = p.nodes.filter((n): n is TaskNode => n.kind === 'task' && n.parentId === wbsId);
  const last = siblings[siblings.length - 1];
  const start = init.start ?? (last ? addDays(endDate(last.start, last.durationDays, p.calendar), 1) : p.startDate);
  const node: TaskNode = {
    id: uid('t'),
    kind: 'task',
    parentId: wbsId,
    name: init.name ?? 'Yeni task',
    taskType: init.taskType ?? 'labor',
    start: normalizeStart(start, p.calendar),
    durationDays: init.durationDays ?? 5,
    progress: 0,
  };
  return { project: expandChain({ ...p, nodes: [...p.nodes, node] }, wbsId), id: node.id };
}

export function updateNode(p: Project, id: string, patch: Partial<PlanNode>): Project {
  const old = p.nodes.find((n) => n.id === id);
  let expenseLines = p.expenseLines;
  // Masraf task'ının tek ve aynı adlı masraf satırı task'la birlikte yeniden adlandırılır (birleşik görünüm bozulmasın)
  if (old && old.kind === 'task' && patch.name !== undefined && patch.name !== old.name) {
    const own = expenseLines.filter((l) => l.ownerId === id);
    if (old.taskType === 'expense' && own.length === 1 && own[0].name === old.name) expenseLines = expenseLines.map((l) => (l.id === own[0].id ? { ...l, name: patch.name! } : l));
  }
  return { ...p, expenseLines, nodes: p.nodes.map((n) => (n.id === id ? ({ ...n, ...patch } as PlanNode) : n)) };
}

export function deleteNode(p: Project, id: string): Project {
  const node = getNode(p, id);
  if (!node || node.parentId === null) return p; // kök silinemez
  const ids = new Set([id, ...descendantIds(p, id)]);
  return renumber({
    ...p,
    nodes: p.nodes.filter((n) => !ids.has(n.id)),
    laborLines: p.laborLines.filter((l) => !ids.has(l.ownerId)),
    expenseLines: p.expenseLines.filter((l) => !ids.has(l.ownerId)),
    milestones: p.milestones?.filter((m) => !ids.has(m.ownerId)),
    dependencies: p.dependencies.filter((d) => !ids.has(d.from) && !ids.has(d.to)),
  });
}

/** Düğümü yeni üst altına taşır; `beforeId` verilirse onun önüne, yoksa son kardeş olarak. */
export function moveNode(p: Project, id: string, newParentId: string, beforeId: string | null = null): Project {
  const node = getNode(p, id);
  const parent = getNode(p, newParentId);
  if (!node || !parent || node.parentId === null || parent.kind !== 'wbs') return p;
  if (id === newParentId || descendantIds(p, id).has(newParentId)) return p;
  if (beforeId === id) return p;
  const moved = { ...node, parentId: newParentId } as PlanNode;
  const rest = p.nodes.filter((n) => n.id !== id);
  let at = beforeId ? rest.findIndex((n) => n.id === beforeId) : -1;
  if (at < 0) at = rest.length;
  rest.splice(at, 0, moved);
  return expandChain(renumber({ ...p, nodes: rest }), newParentId);
}

function siblingsOf(p: Project, id: string): PlanNode[] {
  const n = getNode(p, id);
  return n ? childrenOf(p, n.parentId) : [];
}

export function moveUp(p: Project, id: string): Project {
  const sib = siblingsOf(p, id);
  const i = sib.findIndex((n) => n.id === id);
  const node = getNode(p, id);
  if (i <= 0 || !node || node.parentId === null) return p;
  return moveNode(p, id, node.parentId, sib[i - 1].id);
}

export function moveDown(p: Project, id: string): Project {
  const sib = siblingsOf(p, id);
  const i = sib.findIndex((n) => n.id === id);
  const node = getNode(p, id);
  if (i < 0 || i >= sib.length - 1 || !node || node.parentId === null) return p;
  const next = sib[i + 2];
  return moveNode(p, id, node.parentId, next ? next.id : null);
}
/** Girinti (→): bir önceki kardeş WBS'in altına alır. */
export function indent(p: Project, id: string): Project {
  const sib = siblingsOf(p, id);
  const i = sib.findIndex((n) => n.id === id);
  for (let k = i - 1; k >= 0; k--) if (sib[k].kind === 'wbs') return moveNode(p, id, sib[k].id, null);
  return p;
}

/** Girinti azalt (←): bir üst seviyeye, eski üstün hemen sonrasına alır. */
export function outdent(p: Project, id: string): Project {
  const node = getNode(p, id);
  const parent = getNode(p, node?.parentId);
  if (!node || !parent || parent.parentId === null) return p;
  const sib = childrenOf(p, parent.parentId);
  const pi = sib.findIndex((n) => n.id === parent.id);
  const next = sib[pi + 1];
  return moveNode(p, id, parent.parentId, next ? next.id : null);
}

export function canIndent(p: Project, id: string): boolean {
  const sib = siblingsOf(p, id);
  const i = sib.findIndex((n) => n.id === id);
  return i > 0 && sib.slice(0, i).some((n) => n.kind === 'wbs') && getNode(p, id)?.parentId !== null;
}
export function canOutdent(p: Project, id: string): boolean {
  const parent = getNode(p, getNode(p, id)?.parentId);
  return !!parent && parent.parentId !== null;
}

export function linesOf(p: Project, ownerId: string): { labor: LaborLine[]; expense: ExpenseLine[] } {
  return { labor: p.laborLines.filter((l) => l.ownerId === ownerId), expense: p.expenseLines.filter((l) => l.ownerId === ownerId) };
}

export function wouldCreateCycle(deps: Dependency[], from: string, to: string): boolean {
  if (from === to) return true;
  const adj = new Map<string, string[]>();
  for (const d of deps) adj.set(d.from, [...(adj.get(d.from) ?? []), d.to]);
  const seen = new Set<string>();
  const stack = [to];
  while (stack.length) {
    const x = stack.pop()!;
    if (x === from) return true;
    if (seen.has(x)) continue;
    seen.add(x);
    stack.push(...(adj.get(x) ?? []));
  }
  return false;
}

export function addDependency(p: Project, from: string, to: string, lag = 0, type: DependencyType = 'FS'): Project {
  const a = getNode(p, from);
  const b = getNode(p, to);
  if (!a || !b || a.kind !== 'task' || b.kind !== 'task') return p;
  if (p.dependencies.some((d) => d.from === from && d.to === to)) return p;
  if (wouldCreateCycle(p.dependencies, from, to)) return p;
  return { ...p, dependencies: [...p.dependencies, { id: uid('d'), from, to, type, lag }] };
}

export function updateDependency(p: Project, id: string, patch: Partial<Pick<Dependency, 'type' | 'lag'>>): Project {
  return { ...p, dependencies: p.dependencies.map((d) => (d.id === id ? { ...d, ...patch } : d)) };
}

export function removeDependency(p: Project, id: string): Project {
  return { ...p, dependencies: p.dependencies.filter((d) => d.id !== id) };
}

/** Plan satırı numaraları (1'den başlar; "Öncül" sütunu bu numaralarla yazılır). */
export function nodeNumbers(p: Project): Map<string, number> {
  const m = new Map<string, number>();
  flatten(p, true).forEach((r, i) => m.set(r.node.id, i + 1));
  return m;
}

/** Bağımlılığın kısa gösterimi: "12FS+2" (12 = öncül satır no). */
export function depShort(d: Dependency, no: number): string {
  const lag = d.lag ? (d.lag > 0 ? `+${d.lag}` : `${d.lag}`) : '';
  return `${no}${d.type}${lag}`;
}
