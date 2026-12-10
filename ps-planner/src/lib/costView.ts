import type { Currency, Project, YearMonth } from '../types';
import { bucketMonthlyBase, bucketPlannedBase, filterCostLines, nodeTotals, type Bucket, type CostResult } from './calc';
import { isUnapprovedTask } from './approval';
import { fxSummary, rebaseFx } from './fx';
import { flatten, rootNode } from './tree';

/** Maliyet özeti görünümü: para birimi (TRY'ye çevir / planlanan para biriminde) ve bütçe onayı süzgeci. */
export type CurView = 'try' | 'native';
export type ApprView = 'all' | 'approved' | 'unapproved';
export interface CostViewPref {
  cur: CurView;
  appr: ApprView;
  /** Seçili fazlar ('' = fazsız); tanımsız = tüm fazlar (yeni faz değerleri kendiliğinden dahil olur). */
  phases?: string[];
  /** WBS / Tanım metin süzgeci (yalnız tablo satırlarını daraltır, toplamları değiştirmez). */
  q?: string;
}
export const DEFAULT_COST_VIEW: CostViewPref = { cur: 'try', appr: 'all' };
export const APPR_LABEL: Record<ApprView, string> = { all: 'Tümü', approved: 'Yalnız onaylı', unapproved: 'Yalnız onaysız (turuncu)' };
export const NO_PHASE_LABEL = 'Fazsız';

const romanVal = (s: string): number | undefined => {
  const m = /^(.*?)\s+([IVXLC]+)$/.exec(s);
  if (!m) return undefined;
  const v: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  let t = 0;
  const r = m[2];
  for (let i = 0; i < r.length; i++) t += v[r[i]] < (v[r[i + 1]] ?? 0) ? -v[r[i]] : v[r[i]];
  return t;
};
const phaseCmp = (a: string, b: string) => {
  const ra = romanVal(a);
  const rb = romanVal(b);
  if (ra !== undefined && rb !== undefined && a.replace(/\s+[IVXLC]+$/, '') === b.replace(/\s+[IVXLC]+$/, '')) return ra - rb;
  return a.localeCompare(b, 'tr', { numeric: true });
};

/** Projedeki task faz değerleri (dinamik liste, FAZ I < FAZ II < ... sıralı) ve fazsız kalem var mı. */
export function phaseValues(p: Project): { phases: string[]; hasNone: boolean } {
  const set = new Set<string>();
  let hasNone = false;
  for (const n of p.nodes) if (n.kind === 'task') (n.phase ? set.add(n.phase) : (hasNone = true));
  if (!set.size) return { phases: [], hasNone: false };
  // WBS'e bağlı satırlar da fazsız sayılır
  if (p.expenseLines.some((l) => p.nodes.find((n) => n.id === l.ownerId)?.kind === 'wbs')) hasNone = true;
  return { phases: [...set].sort(phaseCmp), hasNone };
}

/** Geçerli faz süzgeci: projede kalmamış değerler atılır; boş/tanımsız = süzgeç yok. */
export function effectivePhases(p: Project, view: CostViewPref): Set<string> | undefined {
  if (!view.phases?.length) return undefined;
  const { phases, hasNone } = phaseValues(p);
  const valid = new Set([...phases, ...(hasNone ? [''] : [])]);
  const sel = view.phases.filter((v) => valid.has(v));
  return sel.length && sel.length < valid.size ? new Set(sel) : undefined;
}

/** Onay + faz süzgeci birlikte (VE). */
export function costByView(p: Project, cost: CostResult, view: CostViewPref): CostResult {
  const base = costByApproval(p, cost, view.appr);
  const ph = effectivePhases(p, view);
  if (!ph) return base;
  const phaseOf = new Map(p.nodes.filter((n) => n.kind === 'task').map((n) => [n.id, n.phase ?? '']));
  return filterCostLines(p, base, (lc) => ph.has(phaseOf.get(lc.ownerId) ?? ''));
}

/** Onay süzgecine göre maliyet sonucu; satırın sahibi task ise onay durumu task'ınkidir (WBS'e bağlı masraflar onaylı sayılır). */
export function costByApproval(p: Project, cost: CostResult, appr: ApprView): CostResult {
  if (appr === 'all') return cost;
  const un = new Set(p.nodes.filter((n) => isUnapprovedTask(n)).map((n) => n.id));
  return filterCostLines(p, cost, (lc) => un.has(lc.ownerId) === (appr === 'unapproved'));
}

/** Masraf satırı onay süzgecine uyuyor mu? Onay durumu bağlı olduğu task'tan gelir (WBS'e bağlı satırlar onaylı sayılır). */
export function expenseMatchesApproval(p: Project, ownerId: string, appr: ApprView): boolean {
  if (appr === 'all') return true;
  const unapproved = isUnapprovedTask(p.nodes.find((n) => n.id === ownerId));
  return unapproved === (appr === 'unapproved');
}

/** Süzgeç altında görünmez kalacak satırlar: `watch` içindeki (görünür ya da yeni eklenen) satırlardan süzgece uymayanlar. */
export function hiddenByApproval(p: Project, appr: ApprView, watch: Set<string>): string[] {
  if (appr === 'all') return [];
  return p.expenseLines.filter((l) => watch.has(l.id) && !expenseMatchesApproval(p, l.ownerId, appr)).map((l) => l.id);
}

/** "TRY göster": ana para birimi TRY değilse kurlar TRY'ye göre yeniden ifade edilir (aylık kur tablosu korunur). */
export function tryProject(p: Project, months: YearMonth[]): Project {
  return p.baseCurrency === 'TRY' ? p : rebaseFx(p, 'TRY', months);
}

export interface CostRow {
  id: string;
  code: string;
  name: string;
  depth: number;
  labor: number;
  expense: number;
  planned: number;
  monthly: number;
  months: number[];
}
export interface CostTable {
  currency: Currency;
  rows: CostRow[];
  total: CostRow;
  laborMonths: number[];
  expenseMonths: number[];
}

export interface FxLine {
  currency: Currency;
  native: number;
  rate: number;
  base: number;
}

/** Bir WBS/task için para birimi bazında: planlanan tutar × (ağırlıklı ortalama) kur = TRY karşılığı. `cost` onay süzgeciyle süzülmüş olmalı. */
export function fxBreakdown(p: Project, cost: CostResult, id: string, months: YearMonth[]): FxLine[] {
  const pv = tryProject(p, months);
  const n = cost.nodes.get(id);
  if (!n) return [];
  const cur = new Set<Currency>([...Object.keys(n.labor.planned), ...Object.keys(n.expense.planned)]);
  const out: FxLine[] = [];
  for (const c of [...cur].sort()) {
    const native = (n.labor.planned[c] ?? 0) + (n.expense.planned[c] ?? 0);
    if (!native) continue;
    const monthly: Record<YearMonth, number> = {};
    for (const b of [n.labor, n.expense]) for (const [m, v] of Object.entries(b.monthly[c] ?? {})) monthly[m] = (monthly[m] ?? 0) + v;
    const base = bucketPlannedBase(pv, { planned: { [c]: native }, monthly: { [c]: monthly } });
    out.push({ currency: c, native, rate: native ? base / native : 1, base });
  }
  return out;
}

const nf2 = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf4 = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 4 });
export const fxLineText = (l: FxLine, to = 'TRY') => `${nf2(l.native)} ${l.currency}${l.currency === to ? '' : ` × ${nf4(l.rate)}`} = ${nf2(l.base)} ${to}`;

const EMPTY: Bucket = { planned: {}, monthly: {} };
const sumArr = (a: number[]) => a.reduce((x, y) => x + y, 0);

export const phaseLabel = (v: string) => v || NO_PHASE_LABEL;

/** Seçili faz süzgecinin kısa metni ("Tümü" ya da "FAZ I, FAZ II"). */
export function phaseSelectionText(p: Project, view: CostViewPref): string {
  const ph = effectivePhases(p, view);
  return ph ? [...ph].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : phaseCmp(a, b))).map(phaseLabel).join(', ') : 'Tümü';
}

/** WBS roll-up satırı tabloda görünsün mü? Metin süzgeci: kod/tanım eşleşen satırlar ve üst WBS'leri; faz süzgeci aktifken tutarı olmayan satırlar gizlenir. */
export function visibleCostRows(rows: CostRow[], view: CostViewPref, phaseActive: boolean): CostRow[] {
  const q = (view.q ?? '').trim().toLocaleLowerCase('tr');
  let keep = rows.map(() => true);
  if (phaseActive) keep = rows.map((r) => r.planned !== 0 || r.monthly !== 0);
  if (q) {
    const hit = rows.map((r) => `${r.code} ${r.name}`.toLocaleLowerCase('tr').includes(q));
    const show = rows.map(() => false);
    rows.forEach((r, i) => {
      if (!hit[i]) return;
      show[i] = true;
      let d = r.depth;
      for (let j = i - 1; j >= 0 && d > 0; j--) if (rows[j].depth < d) { show[j] = true; d = rows[j].depth; }
    });
    keep = keep.map((k, i) => k && show[i]);
  }
  return rows.filter((_, i) => keep[i]);
}

export interface PhaseBreakRow {
  phase: string;
  label: string;
  /** Para birimi (TRY görünümünde yalnız TRY) başına işçilik / masraf / toplam. */
  totals: { currency: Currency; labor: number; expense: number; planned: number }[];
}

/** Faz × (işçilik, masraf, toplam) özeti; seçili faz süzgeci ve onay/PB görünümüne uyar. */
export function buildPhaseBreakdown(p: Project, cost: CostResult, view: CostViewPref): PhaseBreakRow[] {
  const { phases, hasNone } = phaseValues(p);
  if (!phases.length) return [];
  const sel = effectivePhases(p, view);
  const all = [...phases, ...(hasNone ? [''] : [])].filter((v) => !sel || sel.has(v));
  return all.map((ph) => {
    // tek fazlık bir görünümde de süzgeç uygulansın diye doğrudan hesapla
    const only = { ...view, phases: undefined as string[] | undefined, q: undefined as string | undefined };
    const fcApproval = costByApproval(p, cost, view.appr);
    const phaseOf = new Map(p.nodes.filter((n) => n.kind === 'task').map((n) => [n.id, n.phase ?? '']));
    const fc = filterCostLines(p, fcApproval, (lc) => (phaseOf.get(lc.ownerId) ?? '') === ph);
    const tables = buildCostTables(p, fc, only);
    const totals = tables.map((t) => ({ currency: t.currency, labor: t.total.labor, expense: t.total.expense, planned: t.total.planned }));
    const nz = totals.filter((t) => t.planned !== 0);
    return { phase: ph, label: phaseLabel(ph), totals: nz.length ? nz : totals.slice(0, 1) };
  });
}

/** Görünüme göre tablo(lar): TRY görünümünde tek tablo (aylık kurla çevrilmiş), planlanan PB görünümünde para birimi başına bir tablo. */
export function buildCostTables(p: Project, cost: CostResult, view: CostViewPref): CostTable[] {
  const fc = costByView(p, cost, view);
  const months = cost.months;
  const root = rootNode(p);
  if (!root) return [];
  const wbs = flatten(p, true).filter((r) => r.node.kind === 'wbs');
  const pv = view.cur === 'try' ? tryProject(p, months) : p;
  const currencies: Currency[] = view.cur === 'try' ? [pv.baseCurrency] : [...new Set([...fc.lines.values()].map((l) => l.currency))].sort();

  const mk = (cur: Currency): CostTable => {
    const native = view.cur === 'native';
    const bm = (b: Bucket, m: YearMonth) => (native ? (b.monthly[cur]?.[m] ?? 0) : bucketMonthlyBase(pv, b, m));
    const row = (id: string, code: string, name: string, depth: number): CostRow => {
      const n = fc.nodes.get(id);
      const lab = n?.labor ?? EMPTY;
      const exp = n?.expense ?? EMPTY;
      const lm = months.map((m) => bm(lab, m));
      const em = months.map((m) => bm(exp, m));
      let labor: number;
      let expense: number;
      let monthly: number;
      if (native) {
        labor = lab.planned[cur] ?? 0;
        expense = exp.planned[cur] ?? 0;
        monthly = Object.values(lab.monthly[cur] ?? {}).reduce((a, b) => a + b, 0) + Object.values(exp.monthly[cur] ?? {}).reduce((a, b) => a + b, 0);
      } else {
        const t = nodeTotals(pv, fc, id);
        labor = t.plannedLabor;
        expense = t.plannedExpense;
        monthly = t.monthly;
      }
      return { id, code, name, depth, labor, expense, planned: labor + expense, monthly, months: months.map((_, i) => lm[i] + em[i]) };
    };
    const total = row(root.id, '', 'Toplam', 0);
    const rn = fc.nodes.get(root.id);
    return {
      currency: cur,
      rows: wbs.map((r) => row(r.node.id, r.node.kind === 'wbs' ? r.node.code : '', r.node.name, r.depth)),
      total,
      laborMonths: months.map((m) => bm(rn?.labor ?? EMPTY, m)),
      expenseMonths: months.map((m) => bm(rn?.expense ?? EMPTY, m)),
    };
  };
  return currencies.map(mk);
}

/** Hangi kurun kullanıldığını anlatan kısa not. */
export function fxNote(p: Project, cost: CostResult, view: CostViewPref): string {
  if (view.cur === 'native') return 'Her kalem planlandığı para biriminde gösterilir; farklı para birimleri toplanmaz, kur kullanılmaz.';
  const months = cost.months;
  const pv = tryProject(p, months);
  const used = [...new Set([...cost.lines.values()].map((l) => l.currency))].filter((c) => c !== 'TRY').sort();
  if (!used.length) return 'Tüm kalemler zaten TRY; kur uygulanmadı.';
  const hasTable = used.some((c) => pv.fxMonthly?.[c] && Object.keys(pv.fxMonthly[c]).length);
  return `${hasTable ? 'Her ayın tutarı o ayın kur tahminiyle TRY\'ye çevrilir' : 'Sabit kurla TRY\'ye çevrilir'} — ${used.map((c) => fxSummary(pv, c, months)).join(' · ')}.`;
}

export function costTableToRows(t: CostTable, months: YearMonth[], monthName: (m: YearMonth) => string): (string | number)[][] {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const out: (string | number)[][] = [['WBS', 'Tanım', 'PB', 'İşçilik', 'Masraf', 'Toplam plan', 'Aylara dağıtılan', ...months.map(monthName)]];
  const line = (r: CostRow) => [r.code, r.name, t.currency, r2(r.labor), r2(r.expense), r2(r.planned), r2(r.monthly), ...r.months.map(r2)];
  for (const r of t.rows) out.push(line(r));
  out.push(['', 'İşçilik (aylık)', t.currency, '', '', '', r2(sumArr(t.laborMonths)), ...t.laborMonths.map(r2)]);
  out.push(['', 'Masraf (aylık)', t.currency, '', '', '', r2(sumArr(t.expenseMonths)), ...t.expenseMonths.map(r2)]);
  out.push(line({ ...t.total, name: 'GENEL TOPLAM' }));
  return out;
}
