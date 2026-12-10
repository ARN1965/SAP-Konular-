import type { Currency, CurveKind, Distribution, ExpenseLine, LaborLine, Project, Resource, YearMonth } from '../types';
import { addMonths, isWorkday, monthsBetween, toDayNum, ymOf } from './dates';
import { ancestorIds, rootNode } from './tree';
import { computeSchedule, lineSpanKey, type Span } from './schedule';
import { fxRate, hasMonthlyFx } from './fx';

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
  /** Eğri 'custom' ise ay aralığındaki yüzde ağırlıkların toplamı ve aralık dışında kalan ağırlık var mı. */
  weightSum?: number;
  weightOutside?: boolean;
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

/** Eğri ağırlıkları (n ay için, göreli). */
export function curveWeights(kind: Exclude<CurveKind, 'custom'>, n: number): number[] {
  if (n <= 0) return [];
  if (n === 1) return [1];
  const idx = Array.from({ length: n }, (_, i) => i);
  if (kind === 'front') return idx.map((i) => n - i);
  if (kind === 'back') return idx.map((i) => i + 1);
  if (kind === 'bell') {
    const mu = (n - 1) / 2;
    const sigma = Math.max(n / 5, 0.6);
    return idx.map((i) => Math.exp(-0.5 * ((i - mu) / sigma) ** 2));
  }
  const S = (t: number) => t * t * (3 - 2 * t);
  return idx.map((i) => S((i + 1) / n) - S(i / n));
}

/** Toplamı ağırlıklara göre kuruş hassasiyetinde böler; yuvarlama farkı ağırlığı olan son aya eklenir. */
export function weightedSplit(total: number, weights: number[]): number[] {
  const n = weights.length;
  if (!n) return [];
  const sw = weights.reduce((a, b) => a + (b > 0 ? b : 0), 0);
  if (sw <= 0) return evenSplit(total, n);
  const cents = Math.round(total * 100);
  const parts = weights.map((w) => (w > 0 ? Math.round((cents * w) / sw) : 0));
  let last = n - 1;
  while (last > 0 && !(weights[last] > 0)) last--;
  parts[last] += cents - parts.reduce((a, b) => a + b, 0);
  return parts.map((c) => c / 100);
}

/** Göreli ağırlıkları yüzdeye çevirir (2 hane; toplam tam 100, fark son ağırlığa eklenir). */
export function percentsOf(weights: number[]): number[] {
  if (!weights.length) return [];
  const s = weights.reduce((a, b) => a + (b > 0 ? b : 0), 0);
  const w = s > 0 ? weights.map((x) => (x > 0 ? x : 0)) : curveWeights('bell', weights.length);
  const sw = w.reduce((a, b) => a + b, 0);
  const parts = w.map((x) => Math.round((x / sw) * 10000) / 100);
  parts[parts.length - 1] = Math.round((100 - parts.slice(0, -1).reduce((a, b) => a + b, 0)) * 100) / 100;
  return parts;
}

export const CURVE_LABEL: Record<CurveKind, string> = {
  front: 'Ön yüklü eğri',
  back: 'Arka yüklü eğri',
  bell: 'Çan eğrisi (normal)',
  s: 'S-eğrisi',
  custom: 'Özel yüzdeler',
};

export function effectiveRate(p: Project, r: Resource | undefined): { rate: number; currency: Currency } {
  if (!r) return { rate: 0, currency: p.baseCurrency };
  const lt = p.laborTypes.find((x) => x.id === r.laborTypeId);
  return { rate: r.rateOverride ?? lt?.hourlyRate ?? 0, currency: lt?.currency ?? p.baseCurrency };
}

export function distributionMonths(p: Project, d: Distribution, ownerId: string, schedule: Map<string, Span>): YearMonth[] {
  if (d.mode === 'periodic') return periodicMonths(p, d, ownerId, schedule);
  if (d.mode === 'even') {
    return d.end >= d.start ? monthsBetween(d.start, d.end) : [d.start];
  }
  if (d.mode === 'curve' && d.start && d.end) return d.end >= d.start ? monthsBetween(d.start, d.end) : [d.start];
  if (d.mode === 'task' || d.mode === 'curve') {
    const sp = schedule.get(ownerId) ?? schedule.get(rootNode(p)?.id ?? '');
    if (sp) return monthsBetween(ymOf(sp.start), ymOf(sp.end));
    return [ymOf(p.startDate)];
  }
  return Object.keys(d.values).sort();
}

export function curveMonthWeights(d: Extract<Distribution, { mode: 'curve' }>, months: YearMonth[]): number[] {
  return d.curve === 'custom' ? months.map((m) => Math.max(0, d.weights?.[m] ?? 0)) : curveWeights(d.curve, months.length);
}

/** Periyodik (abonelik) ödeme ayları: ilk ödeme ayından itibaren her `every` ayda bir; en az bir ödeme vardır. */
export function periodicMonths(p: Project, d: Extract<Distribution, { mode: 'periodic' }>, ownerId: string, schedule: Map<string, Span>): YearMonth[] {
  const sp = schedule.get(ownerId) ?? schedule.get(rootNode(p)?.id ?? '');
  const first = d.start ?? (sp ? ymOf(sp.start) : ymOf(p.startDate));
  const last = d.end ?? (sp ? ymOf(sp.end) : first);
  const every = Math.max(1, Math.round(d.every) || 1);
  const out: YearMonth[] = [first];
  if (d.count !== undefined) {
    for (let i = 1; i < Math.max(1, Math.round(d.count)) && i < 600; i++) out.push(addMonths(first, i * every));
    return out;
  }
  for (let i = 1; i < 600; i++) {
    const m = addMonths(first, i * every);
    if (m > last) break;
    out.push(m);
  }
  return out;
}

/** `planned` periyodik modda TEK ödeme tutarıdır: her ödeme ayına bu tutar yazılır. */
export function distributeLine(p: Project, d: Distribution, ownerId: string, planned: number, schedule: Map<string, Span>): Record<YearMonth, number> {
  if (d.mode === 'manual') {
    const out: Record<YearMonth, number> = {};
    for (const [k, v] of Object.entries(d.values)) if (v) out[k] = v;
    return out;
  }
  const months = distributionMonths(p, d, ownerId, schedule);
  if (d.mode === 'periodic') return Object.fromEntries(months.map((m) => [m, planned]));
  const parts = d.mode === 'curve' ? weightedSplit(planned, curveMonthWeights(d, months)) : evenSplit(planned, months.length);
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
  const weightInfo = (d: Distribution, ownerId: string): { weightSum?: number; weightOutside?: boolean } => {
    if (d.mode !== 'curve' || d.curve !== 'custom') return {};
    const ms = new Set(distributionMonths(p, d, ownerId, schedule));
    let inSum = 0;
    let outside = false;
    for (const [m, w] of Object.entries(d.weights ?? {})) {
      if (ms.has(m)) inSum += w;
      else if (w) outside = true;
    }
    return { weightSum: Math.round(inSum * 100) / 100, weightOutside: outside };
  };
  for (const l of p.laborLines) {
    const { planned, currency, rate } = laborLinePlanned(p, l);
    const monthly = distributeLine(p, l.distribution, l.ownerId, planned, schedule);
    add({ id: l.id, kind: 'labor', ownerId: l.ownerId, currency, planned, monthly, distributed: sum(monthly), rate, outside: outsideTask(l.distribution, l.ownerId, monthly), ...weightInfo(l.distribution, l.ownerId) });
  }
  for (const l of p.expenseLines) {
    const payment = expenseLinePlanned(l);
    const key = lineSpanKey(schedule, l);
    const monthly = distributeLine(p, l.distribution, key, payment, schedule);
    const planned = l.distribution.mode === 'periodic' ? payment * Object.keys(monthly).length : payment;
    add({ id: l.id, kind: 'expense', ownerId: l.ownerId, currency: l.currency, planned, monthly, distributed: sum(monthly), outside: outsideTask(l.distribution, key, monthly), ...weightInfo(l.distribution, key) });
  }
  const set = new Set<YearMonth>();
  for (const lc of lines.values()) for (const m of Object.keys(lc.monthly)) set.add(m);
  if (p.monthRange) monthsBetween(p.monthRange.start, p.monthRange.end).forEach((m) => set.add(m));
  let months = [...set].sort();
  if (!months.length) months = [ymOf(p.startDate)];
  months = monthsBetween(months[0], months[months.length - 1]);
  return { schedule, lines, nodes, months };
}

/** Yalnız `keep` koşulunu sağlayan satırlarla düğüm toplamlarını yeniden kurar (satır → sahip task/WBS). */
export function filterCostLines(p: Project, cost: CostResult, keep: (lc: LineCalc) => boolean): CostResult {
  const nodes = new Map<string, NodeCost>();
  const lines = new Map<string, LineCalc>();
  for (const lc of cost.lines.values()) {
    if (!keep(lc)) continue;
    lines.set(lc.id, lc);
    for (const id of [lc.ownerId, ...ancestorIds(p, lc.ownerId)]) {
      let n = nodes.get(id);
      if (!n) nodes.set(id, (n = { labor: emptyBucket(), expense: emptyBucket() }));
      addToBucket(n[lc.kind], lc.currency, lc.planned, lc.monthly);
    }
  }
  return { ...cost, lines, nodes };
}

/** Tutarı ana para birimine çevirir; `ym` verilirse o ayın kuru (aylık kur tablosu varsa), yoksa sabit kur kullanılır. */
export function toBase(p: Project, cur: Currency, amount: number, ym?: YearMonth): number {
  if (cur === p.baseCurrency) return amount;
  return amount * fxRate(p, cur, ym);
}

/** Plan tutarı aya bağlı olmadığından, aylık dağılımın etkin (ağırlıklı ortalama) kuruyla çevrilir. */
export function avgFxRate(p: Project, cur: Currency, mm: Record<YearMonth, number> | undefined): number {
  if (cur === p.baseCurrency) return 1;
  if (!hasMonthlyFx(p, cur) || !mm) return fxRate(p, cur);
  let s = 0;
  let b = 0;
  for (const [m, v] of Object.entries(mm)) {
    s += v;
    b += v * fxRate(p, cur, m);
  }
  return s ? b / s : fxRate(p, cur);
}

export function bucketPlannedBase(p: Project, b: Bucket): number {
  return Object.entries(b.planned).reduce((a, [c, v]) => a + v * avgFxRate(p, c, b.monthly[c]), 0);
}

export function bucketMonthlyBase(p: Project, b: Bucket, m: YearMonth): number {
  return Object.entries(b.monthly).reduce((a, [c, mm]) => a + toBase(p, c, mm[m] ?? 0, m), 0);
}

export function bucketMonthlyTotalBase(p: Project, b: Bucket): number {
  return Object.entries(b.monthly).reduce((a, [c, mm]) => a + Object.entries(mm).reduce((s, [m, v]) => s + toBase(p, c, v, m), 0), 0);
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
