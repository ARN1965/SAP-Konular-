import type { Currency, Distribution, ExpenseLine, LaborLine, Project, Resource, YearMonth } from '../types';
import { isWorkday, monthsBetween, toDayNum, ymOf } from './dates';
import { ancestorIds, rootNode } from './tree';
import { computeSchedule, type Span } from './schedule';

export type Money = Record<Currency, number>;
export type MonthlyMoney = Record<Currency, Record<YearMonth, number>>;

export interface LineCalc {
  id: string;
  kind: 'labor' | 'expense';
  ownerId: string;
  currency: Currency;
  planned: number;
  monthly: Record<YearMonth, number>;
  distributed: number;
  rate?: number;
  /** Elle girilmiş aylık tutarlar task tarih aralığının dışında kalıyorsa true. */
  outside?: boolean;
}

export interface Bucket {
  planned: Money;
  monthly: MonthlyMoney;
}
export interface NodeCost {
  labor: Bucket;
  expense: Bucket;
}

export interface CostResult {
  schedule: Map<string, Span>;
  lines: Map<string, LineCalc>;
  nodes: Map<string, NodeCost>;
  months: YearMonth[];
}

/** Toplamı n parçaya kuruş hassasiyetinde böler; kalan son aya eklenir. */
export function evenSplit(total: number, n: number): number[] {
  if (n <= 0) return [];
  const cents = Math.round(total * 100);
  const base = Math.trunc(cents / n);
  const arr = new Array<number>(n).fill(base);
  arr[n - 1] += cents - base * n;
  return arr.map((c) => c / 100);
}

export function effectiveRate(p: Project, r: Resource | undefined): { rate: number; currency: Currency } {
  if (!r) return { rate: 0, currency: p.baseCurrency };
  const lt = p.laborTypes.find((x) => x.id === r.laborTypeId);
  return { rate: r.rateOverride ?? lt?.hourlyRate ?? 0, currency: lt?.currency ?? p.baseCurrency };
}

export function distributionMonths(p: Project, d: Distribution, ownerId: string, schedule: Map<string, Span>): YearMonth[] {
  if (d.mode === 'even') {
    return d.end >= d.start ? monthsBetween(d.start, d.end) : [d.start];
  }
  if (d.mode === 'task') {
    const sp = schedule.get(ownerId) ?? schedule.get(rootNode(p)?.id ?? '');
    if (sp) return monthsBetween(ymOf(sp.start), ymOf(sp.end));
    return [ymOf(p.startDate)];
  }
  return Object.keys(d.values).sort();
}

export function distributeLine(p: Project, d: Distribution, ownerId: string, planned: number, schedule: Map<string, Span>): Record<YearMonth, number> {
  if (d.mode === 'manual') {
    const out: Record<YearMonth, number> = {};
    for (const [k, v] of Object.entries(d.values)) if (v) out[k] = v;
    return out;
  }
  const months = distributionMonths(p, d, ownerId, schedule);
  const parts = evenSplit(planned, months.length);
  const out: Record<YearMonth, number> = {};
  months.forEach((m, i) => (out[m] = parts[i]));
  return out;
}

export function laborLinePlanned(p: Project, l: LaborLine): { planned: number; currency: Currency; rate: number } {
  const r = p.resources.find((x) => x.id === l.resourceId);
  const base = effectiveRate(p, r);
  const rate = l.rateOverride ?? base.rate;
  return { planned: l.workHours * rate, currency: base.currency, rate };
}

export function expenseLinePlanned(l: ExpenseLine): number {
  return l.quantity * l.unitPrice;
}

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

function emptyBucket(): Bucket {
  return { planned: {}, monthly: {} };
}

function addToBucket(b: Bucket, cur: Currency, planned: number, monthly: Record<YearMonth, number>) {
  b.planned[cur] = (b.planned[cur] ?? 0) + planned;
  const m = (b.monthly[cur] ??= {});
  for (const [k, v] of Object.entries(monthly)) m[k] = (m[k] ?? 0) + v;
}

export function computeCosts(p: Project): CostResult {
  const schedule = computeSchedule(p);
  const lines = new Map<string, LineCalc>();
  const nodes = new Map<string, NodeCost>();
  const nodeCost = (id: string) => {
    let n = nodes.get(id);
    if (!n) nodes.set(id, (n = { labor: emptyBucket(), expense: emptyBucket() }));
    return n;
  };
  const add = (lc: LineCalc) => {
    lines.set(lc.id, lc);
    const chain = [lc.ownerId, ...ancestorIds(p, lc.ownerId)];
    for (const id of chain) addToBucket(nodeCost(id)[lc.kind], lc.currency, lc.planned, lc.monthly);
  };
  const outsideTask = (d: Distribution, ownerId: string, monthly: Record<YearMonth, number>) => {
    if (d.mode !== 'manual') return false;
    const ok = new Set(distributionMonths(p, { mode: 'task' }, ownerId, schedule));
    return Object.entries(monthly).some(([m, v]) => v && !ok.has(m));
  };
  for (const l of p.laborLines) {
    const { planned, currency, rate } = laborLinePlanned(p, l);
    const monthly = distributeLine(p, l.distribution, l.ownerId, planned, schedule);
    add({ id: l.id, kind: 'labor', ownerId: l.ownerId, currency, planned, monthly, distributed: sum(monthly), rate, outside: outsideTask(l.distribution, l.ownerId, monthly) });
  }
  for (const l of p.expenseLines) {
    const planned = expenseLinePlanned(l);
    const monthly = distributeLine(p, l.distribution, l.ownerId, planned, schedule);
    add({ id: l.id, kind: 'expense', ownerId: l.ownerId, currency: l.currency, planned, monthly, distributed: sum(monthly), outside: outsideTask(l.distribution, l.ownerId, monthly) });
  }
  const set = new Set<YearMonth>();
  for (const lc of lines.values()) for (const m of Object.keys(lc.monthly)) set.add(m);
  if (p.monthRange) monthsBetween(p.monthRange.start, p.monthRange.end).forEach((m) => set.add(m));
  let months = [...set].sort();
  if (!months.length) months = [ymOf(p.startDate)];
  months = monthsBetween(months[0], months[months.length - 1]);
  return { schedule, lines, nodes, months };
}

export function toBase(p: Project, cur: Currency, amount: number): number {
  if (cur === p.baseCurrency) return amount;
  return amount * (p.fx[cur] ?? 1);
}

export function bucketPlannedBase(p: Project, b: Bucket): number {
  return Object.entries(b.planned).reduce((a, [c, v]) => a + toBase(p, c, v), 0);
}

export function bucketMonthlyBase(p: Project, b: Bucket, m: YearMonth): number {
  return Object.entries(b.monthly).reduce((a, [c, mm]) => a + toBase(p, c, mm[m] ?? 0), 0);
}

export function bucketMonthlyTotalBase(p: Project, b: Bucket): number {
  return Object.entries(b.monthly).reduce((a, [c, mm]) => a + toBase(p, c, sum(mm)), 0);
}

export function nodeTotals(p: Project, cost: CostResult, id: string) {
  const n = cost.nodes.get(id);
  const zero = emptyBucket();
  const labor = n?.labor ?? zero;
  const expense = n?.expense ?? zero;
  const plannedLabor = bucketPlannedBase(p, labor);
  const plannedExpense = bucketPlannedBase(p, expense);
  const monthlyLabor = bucketMonthlyTotalBase(p, labor);
  const monthlyExpense = bucketMonthlyTotalBase(p, expense);
  return {
    plannedLabor,
    plannedExpense,
    planned: plannedLabor + plannedExpense,
    monthlyLabor,
    monthlyExpense,
    monthly: monthlyLabor + monthlyExpense,
  };
}

/** Para birimi bazında (çevrilmemiş) toplamlar. */
export function nodeTotalsByCurrency(cost: CostResult, id: string): { planned: Money; monthly: Money } {
  const n = cost.nodes.get(id);
  const planned: Money = {};
  const monthly: Money = {};
  for (const b of n ? [n.labor, n.expense] : []) {
    for (const [c, v] of Object.entries(b.planned)) planned[c] = (planned[c] ?? 0) + v;
    for (const [c, mm] of Object.entries(b.monthly)) monthly[c] = (monthly[c] ?? 0) + sum(mm);
  }
  return { planned, monthly };
}

export function monthTotalsByCurrency(cost: CostResult, rootId: string, m: YearMonth): Money {
  const n = cost.nodes.get(rootId);
  const out: Money = {};
  for (const b of n ? [n.labor, n.expense] : []) for (const [c, mm] of Object.entries(b.monthly)) if (mm[m]) out[c] = (out[c] ?? 0) + mm[m];
  return out;
}

// ---------- Kaynak yükü ----------

export interface ResourceLoad {
  resource: Resource;
  days: Map<number, number>; // gün numarası -> saat
  totalHours: number;
}

/** Atanan işi, task'ın iş günlerine eşit dağıtarak kaynak yükünü hesaplar. */
export function computeLoad(p: Project, schedule: Map<string, Span>): Map<string, ResourceLoad> {
  const out = new Map<string, ResourceLoad>();
  for (const r of p.resources) out.set(r.id, { resource: r, days: new Map(), totalHours: 0 });
  for (const l of p.laborLines) {
    const rl = out.get(l.resourceId);
    const sp = schedule.get(l.ownerId);
    if (!rl || !sp || !l.workHours) continue;
    const a = toDayNum(sp.start);
    const b = toDayNum(sp.end);
    const days: number[] = [];
    for (let n = a; n <= b; n++) if (isWorkday(n, p.calendar)) days.push(n);
    if (!days.length) days.push(a);
    const per = l.workHours / days.length;
    for (const d of days) rl.days.set(d, (rl.days.get(d) ?? 0) + per);
    rl.totalHours += l.workHours;
  }
  return out;
}
