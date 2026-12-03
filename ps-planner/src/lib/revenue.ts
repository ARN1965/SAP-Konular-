import type { Currency, ISODate, Milestone, MilestoneStatus, Project, YearMonth } from '../types';
import { monthsBetween, normalizeStart, firstOfMonth, ymOf } from './dates';
import { fxRate, hasMonthlyFx } from './fx';
import { toBase, bucketMonthlyBase, type CostResult, type Money, type MonthlyMoney } from './calc';
import { ancestorIds, expandChain, getNode, rootNode, uid } from './tree';

export const MS_STATUS: MilestoneStatus[] = ['planned', 'invoiced', 'collected'];
export const MS_STATUS_LABEL: Record<MilestoneStatus, string> = {
  planned: 'Planlı',
  invoiced: 'Fatura kesildi',
  collected: 'Tahsil edildi',
};

export const milestonesOf = (p: Project): Milestone[] => p.milestones ?? [];

/** Bir ayın ilk iş günü (Excel'deki ay sütunundan milestone tarihi türetmek için). */
export function monthDate(ym: YearMonth, p: Pick<Project, 'calendar'>): ISODate {
  return normalizeStart(firstOfMonth(ym), p.calendar);
}

export function addMilestone(p: Project, ownerId: string, patch: Partial<Milestone> = {}): { project: Project; id: string } {
  const owner = getNode(p, ownerId);
  const sp = owner?.kind === 'task' ? owner.start : undefined;
  const m: Milestone = {
    id: uid('m'),
    ownerId,
    name: 'Yeni milestone',
    amount: 0,
    currency: p.baseCurrency,
    date: sp ?? p.startDate,
    status: 'planned',
    ...patch,
  };
  return { project: expandChain({ ...p, milestones: [...milestonesOf(p), m] }, ownerId), id: m.id };
}

export function updateMilestone(p: Project, id: string, patch: Partial<Milestone>): Project {
  return { ...p, milestones: milestonesOf(p).map((m) => (m.id === id ? { ...m, ...patch } : m)) };
}

export function deleteMilestone(p: Project, id: string): Project {
  return { ...p, milestones: milestonesOf(p).filter((m) => m.id !== id) };
}

export function canMoveMilestone(p: Project, id: string, dir: -1 | 1): boolean {
  const all = milestonesOf(p);
  const cur = all.find((m) => m.id === id);
  if (!cur) return false;
  const same = all.filter((m) => m.ownerId === cur.ownerId);
  const i = same.findIndex((m) => m.id === id);
  return !!same[i + dir];
}

export function moveMilestone(p: Project, id: string, dir: -1 | 1): Project {
  if (!canMoveMilestone(p, id, dir)) return p;
  const all = milestonesOf(p);
  const cur = all.find((m) => m.id === id)!;
  const same = all.filter((m) => m.ownerId === cur.ownerId);
  const other = same[same.findIndex((m) => m.id === id) + dir];
  const out = [...all];
  const a = out.findIndex((m) => m.id === id);
  const b = out.findIndex((m) => m.id === other.id);
  [out[a], out[b]] = [out[b], out[a]];
  return { ...p, milestones: out };
}

export interface RevenueNode {
  total: Money;
  monthly: MonthlyMoney;
}

export interface RevenueMonth {
  month: YearMonth;
  revenue: number;
  cost: number;
  profit: number;
  margin: number | null;
  cumRevenue: number;
  cumCost: number;
  cumProfit: number;
}

export interface RevenueResult {
  milestones: Milestone[];
  /** milestone id -> ay */
  monthOf: Map<string, YearMonth>;
  /** WBS/task düğümü -> gelir toplamları (yukarı doğru roll-up). */
  nodes: Map<string, RevenueNode>;
  total: Money;
  totalBase: number;
  /** Toplam sözleşme tutarı (ana para birimi): girilmişse o, yoksa milestone toplamı. */
  contractBase: number;
  contractFromInput: boolean;
  byStatusBase: Record<MilestoneStatus, number>;
  months: YearMonth[];
  /** Ana para biriminde aylık gelir / maliyet / kâr serileri. */
  series: RevenueMonth[];
  /** Kur etkisi: aylık kurla hesaplanan toplam eksi ilk ayın sabit kuruyla hesaplanan toplam (ana para birimi). */
  fxEffect: { revenue: number; cost: number; profit: number };
}

export function computeRevenue(p: Project, cost: CostResult): RevenueResult {
  const milestones = milestonesOf(p);
  const monthOf = new Map<string, YearMonth>();
  const nodes = new Map<string, RevenueNode>();
  const total: Money = {};
  const byStatusBase: Record<MilestoneStatus, number> = { planned: 0, invoiced: 0, collected: 0 };
  const node = (id: string) => {
    let n = nodes.get(id);
    if (!n) nodes.set(id, (n = { total: {}, monthly: {} }));
    return n;
  };
  for (const m of milestones) {
    const ym = ymOf(m.date);
    monthOf.set(m.id, ym);
    total[m.currency] = (total[m.currency] ?? 0) + m.amount;
    byStatusBase[m.status] += toBase(p, m.currency, m.amount, ym);
    for (const id of [m.ownerId, ...ancestorIds(p, m.ownerId)]) {
      const n = node(id);
      n.total[m.currency] = (n.total[m.currency] ?? 0) + m.amount;
      const mm = (n.monthly[m.currency] ??= {});
      mm[ym] = (mm[ym] ?? 0) + m.amount;
    }
  }
  const totalBase = byStatusBase.planned + byStatusBase.invoiced + byStatusBase.collected;
  const contractFromInput = !!p.contractAmount && p.contractAmount > 0;
  const contractBase = contractFromInput ? p.contractAmount! : totalBase;

  const set = new Set<YearMonth>(cost.months);
  for (const ym of monthOf.values()) set.add(ym);
  const sorted = [...set].sort();
  const months = sorted.length ? monthsBetween(sorted[0], sorted[sorted.length - 1]) : [ymOf(p.startDate)];

  const rootId = rootNode(p)?.id ?? '';
  const rn = nodes.get(rootId);
  const rc = cost.nodes.get(rootId);
  let cumRevenue = 0;
  let cumCost = 0;
  const series = months.map<RevenueMonth>((month) => {
    const revenue = Object.entries(rn?.monthly ?? {}).reduce((a, [c, mm]) => a + toBase(p, c, mm[month] ?? 0, month), 0);
    const c = rc ? bucketMonthlyBase(p, rc.labor, month) + bucketMonthlyBase(p, rc.expense, month) : 0;
    cumRevenue += revenue;
    cumCost += c;
    return {
      month,
      revenue,
      cost: c,
      profit: revenue - c,
      margin: revenue ? ((revenue - c) / revenue) * 100 : null,
      cumRevenue,
      cumCost,
      cumProfit: cumRevenue - cumCost,
    };
  });
  const fxEffect = fxEffectOf(p, rn, rc, months, series);
  return { milestones, monthOf, nodes, total, totalBase, contractBase, contractFromInput, byStatusBase, months, series, fxEffect };
}

function fxEffectOf(p: Project, rn: RevenueNode | undefined, rc: CostResult['nodes'] extends Map<string, infer V> ? V | undefined : never, months: YearMonth[], series: RevenueMonth[]) {
  if (!Object.keys(p.fxMonthly ?? {}).some((c) => hasMonthlyFx(p, c)) || !months.length) return { revenue: 0, cost: 0, profit: 0 };
  const fx: Record<string, number> = { ...p.fx };
  for (const c of Object.keys(p.fxMonthly ?? {})) fx[c] = fxRate(p, c, months[0]);
  const ref: Project = { ...p, fx, fxMonthly: undefined };
  let revenue = 0;
  let cost = 0;
  for (const month of months) {
    revenue += Object.entries(rn?.monthly ?? {}).reduce((a, [c, mm]) => a + toBase(ref, c, mm[month] ?? 0), 0);
    cost += rc ? bucketMonthlyBase(ref, rc.labor, month) + bucketMonthlyBase(ref, rc.expense, month) : 0;
  }
  const sr = series.reduce((a, s) => a + s.revenue, 0);
  const sc = series.reduce((a, s) => a + s.cost, 0);
  return { revenue: sr - revenue, cost: sc - cost, profit: sr - sc - (revenue - cost) };
}

/** Milestone tutarı sözleşme tutarının yüzde kaçı (0-100). */
export function percentOfContract(p: Project, r: RevenueResult, m: Milestone): number {
  return r.contractBase ? (toBase(p, m.currency, m.amount, r.monthOf.get(m.id) ?? ymOf(m.date)) / r.contractBase) * 100 : 0;
}

/** Yüzde girilince milestone tutarını (kendi para biriminde, kuruş hassasiyetinde) hesaplar. */
export function amountFromPercent(p: Project, r: RevenueResult, currency: Currency, percent: number, ym?: YearMonth): number {
  const fx = fxRate(p, currency, ym) || 1;
  return Math.round(((r.contractBase * percent) / 100 / fx) * 100) / 100;
}
