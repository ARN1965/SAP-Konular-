import type { Project } from '../types';
import { nodeTotals, type CostResult } from './calc';
import { workdaysBetween } from './dates';
import { lineSpanKey } from './schedule';
import type { PlanRow } from './planRows';
import { methodOf, type DistMethod } from './expenses';
import { approvalCounts, type ApprovalCount } from './approval';

/** "Tip" sütunu filtresi için satır kategorileri. */
export type RowCategory = 'wbs' | 'labor-task' | 'expense-task' | 'labor-line' | 'expense-line' | 'milestone';

export const CATEGORY_LABEL: Record<RowCategory, string> = {
  wbs: 'WBS',
  'labor-task': "İşçilik task'ı",
  'expense-task': "Masraf task'ı",
  'labor-line': 'Personel satırı',
  'expense-line': 'Masraf satırı',
  milestone: 'Milestone',
};
export const CATEGORIES = Object.keys(CATEGORY_LABEL) as RowCategory[];

export interface DateRange {
  from?: string;
  to?: string;
}
export interface NumRange {
  min?: number;
  max?: number;
}

/** Sütun başlıklarından kurulan filtreler; hepsi birlikte (VE) uygulanır. Boş/undefined alan = filtre yok. */
export interface PlanFilter {
  name?: string;
  types?: RowCategory[];
  start?: DateRange;
  end?: DateRange;
  dur?: NumRange;
  pct?: NumRange;
  pred?: 'has' | 'none';
  /** Bütçe onayı: onaylı / onaysız (turuncu) / karma (alt task'larında ikisi de olan WBS). */
  approval?: ('approved' | 'unapproved')[];
  /** Faz sütunu (MS Project 'Proje Fazı' alanı): seçilen fazlar. */
  phases?: string[];
  currencies?: string[];
  resources?: string[];
  laborTypes?: string[];
  /** Kod / Tür sütunu: masraf çeşidi kodu içerir. */
  code?: string;
  work?: NumRange;
  amt?: NumRange;
  /** Dağıtım sütunu: dağıtım yöntemi. */
  dist?: DistMethod[];
  warnOnly?: boolean;
}
export type FilterKey = keyof PlanFilter;

export const EMPTY_FILTER: PlanFilter = {};

const hasRange = (r?: DateRange | NumRange) => !!r && Object.values(r).some((v) => v !== undefined && v !== '');

export function isActive(f: PlanFilter, k: FilterKey): boolean {
  const v = f[k];
  if (v === undefined) return false;
  if (typeof v === 'string') return v.trim() !== '';
  if (typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.length > 0;
  return hasRange(v as DateRange | NumRange);
}

export function activeCount(f: PlanFilter): number {
  return (Object.keys(f) as FilterKey[]).filter((k) => isActive(f, k)).length;
}

export function rowCategory(r: PlanRow): RowCategory {
  if (r.type === 'node') return r.node.kind === 'wbs' ? 'wbs' : r.node.taskType === 'labor' ? 'labor-task' : 'expense-task';
  return r.type === 'labor' ? 'labor-line' : r.type === 'expense' ? 'expense-line' : 'milestone';
}

const inNum = (v: number | undefined, r?: NumRange) => {
  if (!hasRange(r)) return true;
  if (v === undefined) return false;
  return (r!.min === undefined || v >= r!.min) && (r!.max === undefined || v <= r!.max);
};
const inDate = (v: string | undefined, r?: DateRange) => {
  if (!hasRange(r)) return true;
  if (!v) return false;
  return (!r!.from || v >= r!.from) && (!r!.to || v <= r!.to);
};
const norm = (s: string) => s.toLocaleLowerCase('tr-TR');

/** Tek satırın tüm sütun filtrelerine uyup uymadığı (üst WBS bağlamı burada dikkate alınmaz). */
export function rowMatches(p: Project, cost: CostResult, r: PlanRow, f: PlanFilter, approval: Map<string, ApprovalCount> = approvalCounts(p)): boolean {
  const cat = rowCategory(r);
  if (isActive(f, 'types') && !f.types!.includes(cat)) return false;

  let span: { start: string; end: string; progress?: number } | undefined;
  let text = '';
  let currency: string | undefined;
  let resourceId: string | undefined;
  let laborTypeId: string | undefined;
  let warn = false;
  let pred = false;
  let unapproved = false;
  let phase = '';
  let progress: number | undefined;
  let work: number | undefined;
  let amount: number | undefined;
  let expCode = '';
  let method: DistMethod | undefined;
  if (r.type === 'node') {
    const n = r.node;
    span = cost.schedule.get(n.id);
    text = `${n.kind === 'wbs' ? n.code : ''} ${n.name}`;
    pred = p.dependencies.some((d) => d.to === n.id);
    phase = n.kind === 'task' ? (n.phase ?? '') : '';
    unapproved = (approval.get(n.id)?.unapproved ?? 0) > 0;
    progress = n.kind === 'task' ? n.progress : span?.progress;
    if (hasRange(f.amt)) amount = nodeTotals(p, cost, n.id).planned;
  } else if (r.type === 'milestone') {
    span = { start: r.line.date, end: r.line.date };
    unapproved = (approval.get(r.ownerId)?.unapproved ?? 0) > 0;
    const ownerNode = p.nodes.find((x) => x.id === r.ownerId);
    phase = ownerNode && ownerNode.kind === 'task' ? (ownerNode.phase ?? '') : '';
    text = r.line.name;
    currency = r.line.currency;
    amount = r.line.amount;
  } else {
    span = cost.schedule.get(lineSpanKey(cost.schedule, { id: r.line.id, ownerId: r.ownerId }));
    unapproved = (approval.get(r.ownerId)?.unapproved ?? 0) > 0;
    const ownerNode = p.nodes.find((x) => x.id === r.ownerId);
    phase = ownerNode && ownerNode.kind === 'task' ? (ownerNode.phase ?? '') : '';
    progress = cost.schedule.get(r.ownerId)?.progress;
    const lc = cost.lines.get(r.line.id);
    warn = !!lc?.outside;
    currency = lc?.currency;
    amount = lc?.planned;
    method = methodOf(r.line.distribution);
    if (r.type === 'labor') {
      work = r.line.workHours;
      const res = p.resources.find((x) => x.id === r.line.resourceId);
      resourceId = res?.id;
      laborTypeId = res?.laborTypeId;
      const lt = p.laborTypes.find((t) => t.id === laborTypeId);
      text = `${res?.name ?? ''} ${lt?.code ?? ''}`;
    } else {
      expCode = r.line.expenseCode ?? '';
      text = `${r.line.name} ${r.line.expenseCode} ${r.line.materialDesc ?? ''}`;
    }
  }

  if (isActive(f, 'name') && !norm(text).includes(norm(f.name!.trim()))) return false;
  if (isActive(f, 'code') && !norm(expCode).includes(norm(f.code!.trim()))) return false;
  if (isActive(f, 'dist') && !(method && f.dist!.includes(method))) return false;
  if (!inNum(work, f.work)) return false;
  if (!inNum(amount, f.amt)) return false;
  if (!inDate(span?.start, f.start)) return false;
  if (!inDate(span?.end, f.end)) return false;
  if (hasRange(f.dur)) {
    const d = span && cat !== 'milestone' ? workdaysBetween(span.start, span.end, p.calendar) : undefined;
    if (!inNum(d, f.dur)) return false;
  }
  if (hasRange(f.pct) && !inNum(progress === undefined ? undefined : Math.round(progress), f.pct)) return false;
  if (f.pred && (f.pred === 'has') !== pred) return false;
  if (isActive(f, 'phases') && !f.phases!.includes(phase)) return false;
  if (isActive(f, 'approval') && !f.approval!.includes(unapproved ? 'unapproved' : 'approved')) return false;
  if (isActive(f, 'currencies') && !(currency && f.currencies!.includes(currency))) return false;
  if (isActive(f, 'resources') && !(resourceId && f.resources!.includes(resourceId))) return false;
  if (isActive(f, 'laborTypes') && !(laborTypeId && f.laborTypes!.includes(laborTypeId))) return false;
  if (f.warnOnly && !warn) return false;
  return true;
}

/**
 * Filtreyi uygular: eşleşen satırlar + bağlam için üst WBS/task zinciri kalır. Satırlar yalnızca görünümden süzülür,
 * proje verisine dokunulmaz (ekleme/silme/taşıma gizli satırları bozmaz).
 */
export function filterRows(p: Project, cost: CostResult, rows: PlanRow[], f: PlanFilter): PlanRow[] {
  if (activeCount(f) === 0) return rows;
  const parent = new Map(p.nodes.map((n) => [n.id, n.parentId] as const));
  const approval = approvalCounts(p);
  const keep = new Set<string>();
  const keepWithAncestors = (id: string | null) => {
    while (id && !keep.has(id)) {
      keep.add(id);
      id = parent.get(id) ?? null;
    }
  };
  for (const r of rows) {
    if (!rowMatches(p, cost, r, f, approval)) continue;
    keep.add(r.key);
    keepWithAncestors(r.type === 'node' ? r.node.parentId : r.ownerId);
  }
  return rows.filter((r) => keep.has(r.key));
}
