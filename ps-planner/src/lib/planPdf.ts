import type { PlanNode, Project } from '../types';
import { PdfDoc, type FontStyle, type PdfPage } from './pdf';
import type { PlanRow } from './planRows';
import type { Span } from './schedule';
import { DEP_LABEL, isViolated, lineSpanKey } from './schedule';
import { approvalCounts, approvalState } from './approval';
import { avgFxRate, nodeTotals, nodeTotalsByCurrency, type CostResult } from './calc';
import { formatDateTR, fromDayNum, isWorkday, monthShort, toDayNum, todayISO, workdaysBetween } from './dates';
import { depShort, nodeNumbers } from './tree';

export type PdfColKey = 'no' | 'name' | 'type' | 'start' | 'dur' | 'end' | 'pct' | 'pred' | 'bud' | 'amt' | 'faz';
export const PDF_COLS: { key: PdfColKey; label: string; fixed?: boolean }[] = [
  { key: 'no', label: 'No' },
  { key: 'name', label: 'WBS / Task', fixed: true },
  { key: 'type', label: 'Tip' },
  { key: 'start', label: 'Başlangıç' },
  { key: 'dur', label: 'Süre' },
  { key: 'end', label: 'Bitiş' },
  { key: 'pct', label: '%' },
  { key: 'pred', label: 'Öncül' },
  { key: 'bud', label: 'Onay' },
  { key: 'amt', label: 'Bütçe tutarı' },
  { key: 'faz', label: 'Faz' },
];
export const DEFAULT_PDF_COLS: PdfColKey[] = ['no', 'name', 'start', 'dur', 'end', 'pct', 'pred', 'bud', 'amt'];

export type PdfZoom = 'auto' | 'day' | 'week' | 'month';
export type PdfPageSize = 'auto' | 'A4' | 'A3' | 'A2' | 'A1';
export type PdfOrientation = 'auto' | 'landscape' | 'portrait';

export interface PdfPlanOptions {
  /** one: her şey tek sayfaya sığar (ölçek otomatik); multi: gerçek boyutta, satır ve zaman blokları sayfalara bölünür. */
  mode: 'one' | 'multi';
  pageSize: PdfPageSize;
  orientation: PdfOrientation;
  zoom: PdfZoom;
  cols: PdfColKey[];
  /** Tutar sütunu: planlanan para birimi (PB'ler toplanmaz) ya da ana para birimine (aylık kurla) çevrilmiş. */
  amtMode: 'planned' | 'base';
  arrows: boolean;
  /** Bütçesi onaysız (turuncu) kalemleri ayrı renkte göster. */
  unapprovedColors: boolean;
  title: string;
  version?: string;
  note?: string;
  minFont: number;
  /** İsteğe bağlı tarih aralığı (ISO); boşsa tüm proje. */
  rangeFrom?: string;
  rangeTo?: string;
}

export const DEFAULT_PDF_OPTIONS: PdfPlanOptions = {
  mode: 'one',
  pageSize: 'auto',
  orientation: 'auto',
  zoom: 'auto',
  cols: DEFAULT_PDF_COLS,
  amtMode: 'planned',
  arrows: true,
  unapprovedColors: true,
  title: '',
  minFont: 6.5,
};

export interface PdfPlanInput {
  project: Project;
  rows: PlanRow[];
  cost: Pick<CostResult, 'schedule' | 'lines' | 'nodes'>;
  options: PdfPlanOptions;
  /** Sınama için sabit tarih. */
  today?: string;
}

const SIZES: Record<Exclude<PdfPageSize, 'auto'>, [number, number]> = { A4: [842, 595], A3: [1191, 842], A2: [1684, 1191], A1: [2384, 1684] };
const SIZE_ORDER: Exclude<PdfPageSize, 'auto'>[] = ['A4', 'A3', 'A2', 'A1'];
const MAX_PT = 14400;
const FS = 8;
const ROW_H = 14;
const HEAD_H = 30;
const NF = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });
const NF1 = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });

interface RRow {
  kind: 'wbs' | 'task' | 'labor' | 'expense' | 'milestone';
  depth: number;
  name: string;
  bold: boolean;
  nodeId?: string;
  node?: PlanNode;
  span: { start: string; end: string; progress: number } | null;
  cells: Partial<Record<PdfColKey, string>>;
  unapproved: boolean;
  taskType?: 'labor' | 'expense';
}

const NF2 = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });
const fmtAmt = (v: number) => (Math.abs(v) >= 1000 ? NF : NF2).format(v);

/** Para birimi başına tek bir tutar yazar; farklı PB'ler toplanmaz, " + " ile ayrı sıralanır. */
function moneyText(m: Record<string, number>): string {
  return Object.entries(m)
    .filter(([, v]) => Math.abs(v) >= 0.005)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([c, v]) => `${fmtAmt(v)} ${c}`)
    .join(' + ');
}

export function prepareRows(input: PdfPlanInput): RRow[] {
  const { project, rows, cost } = input;
  const base = input.options.amtMode === 'base';
  const showAmt = input.options.cols.includes('amt');
  const nodeAmt = (id: string) => {
    if (base) {
      const v = nodeTotals(project, cost as CostResult, id).planned;
      return Math.abs(v) >= 0.005 ? `${fmtAmt(v)} ${project.baseCurrency}` : '';
    }
    return moneyText(nodeTotalsByCurrency(cost as CostResult, id).planned);
  };
  const lineAmt = (id: string) => {
    const lc = cost.lines.get(id);
    if (!lc || Math.abs(lc.planned) < 0.005) return '';
    if (base) return `${fmtAmt(lc.planned * avgFxRate(project, lc.currency, lc.monthly))} ${project.baseCurrency}`;
    return `${fmtAmt(lc.planned)} ${lc.currency}`;
  };
  const no = nodeNumbers(project);
  const appr = approvalCounts(project);
  const preds = new Map<string, string[]>();
  for (const d of project.dependencies) (preds.get(d.to) ?? preds.set(d.to, []).get(d.to)!).push(depShort(d, no.get(d.from) ?? 0));
  const out: RRow[] = [];
  for (const r of rows) {
    if (r.type === 'node') {
      const n = r.node;
      const sp = cost.schedule.get(n.id) ?? null;
      const st = approvalState(appr, n.id);
      const wbs = n.kind === 'wbs';
      out.push({
        kind: wbs ? 'wbs' : 'task',
        depth: r.depth,
        name: wbs ? `${n.code} ${n.name}`.trim() : n.name,
        bold: wbs,
        nodeId: n.id,
        node: n,
        span: sp,
        unapproved: st === 'unapproved',
        taskType: n.kind === 'task' ? n.taskType : undefined,
        cells: {
          no: String(no.get(n.id) ?? ''),
          type: wbs ? 'WBS' : n.taskType === 'expense' ? 'Masraf' : 'İşçilik',
          start: sp ? formatDateTR(sp.start) : '',
          end: sp ? formatDateTR(sp.end) : '',
          dur: wbs ? (sp ? String(workdaysBetween(sp.start, sp.end, project.calendar)) : '') : String(n.durationDays),
          pct: sp ? String(Math.round(wbs ? sp.progress : n.progress)) : '',
          pred: wbs ? '' : (preds.get(n.id) ?? []).join('; '),
          bud: st === 'unapproved' ? 'Onaysız' : st === 'partial' ? 'Kısmen' : 'Onaylı',
          amt: nodeAmt(n.id),
          faz: n.kind === 'task' ? n.phase ?? '' : '',
        },
      });
      continue;
    }
    const ownerUn = approvalState(appr, r.ownerId) === 'unapproved';
    if (r.type === 'milestone') {
      const m = r.line;
      out.push({
        kind: 'milestone',
        depth: r.depth,
        name: `Gelir: ${m.name} (${NF.format(m.amount)} ${m.currency})`,
        bold: false,
        span: { start: m.date, end: m.date, progress: 0 },
        unapproved: false,
        cells: { type: 'Gelir', start: formatDateTR(m.date), end: formatDateTR(m.date) },
      });
      continue;
    }
    if (r.type === 'labor') {
      const l = r.line;
      const res = project.resources.find((q) => q.id === l.resourceId);
      const sp = cost.schedule.get(r.ownerId) ?? null;
      out.push({
        kind: 'labor',
        depth: r.depth,
        name: `${res?.name ?? 'Atanmamış kaynak'} (${NF1.format(l.workHours)} sa)`,
        bold: false,
        span: sp,
        unapproved: ownerUn,
        cells: { type: 'İşçilik', start: sp ? formatDateTR(sp.start) : '', end: sp ? formatDateTR(sp.end) : '', amt: lineAmt(l.id) },
      });
      continue;
    }
    const l = r.line;
    const sp = cost.schedule.get(lineSpanKey(cost.schedule, { id: l.id, ownerId: r.ownerId })) ?? null;
    const planned = cost.lines.get(l.id)?.planned ?? 0;
    out.push({
      kind: 'expense',
      depth: r.depth,
      name: showAmt ? l.name || l.materialDesc || l.expenseCode || 'Masraf' : `${l.name || l.materialDesc || l.expenseCode || 'Masraf'} (${NF.format(planned)} ${l.currency})`,
      bold: false,
      span: sp,
      unapproved: ownerUn,
      cells: { type: 'Masraf', start: sp ? formatDateTR(sp.start) : '', end: sp ? formatDateTR(sp.end) : '', amt: lineAmt(l.id) },
    });
  }
  return out;
}

const ppdOf = { day: 12, week: 4, month: 1.4 };
type Gran = 'day' | 'week' | 'month';

interface Block {
  rowStart: number;
  rowEnd: number;
  dayStart: number;
  dayCount: number;
}

export interface PlanLayout {
  rr: RRow[];
  cols: { key: PdfColKey; label: string; x: number; w: number }[];
  tableW: number;
  t0: number;
  days: number;
  ppd: number;
  gran: Gran;
  ganttW: number;
  pageW: number;
  pageH: number;
  pf: number;
  s: number;
  sizeLabel: string;
  fontPt: number;
  blocks: Block[];
  warnings: string[];
  fits: boolean;
}

export interface PdfPlanSummary {
  pages: number;
  sizeLabel: string;
  fontPt: number;
  warnings: string[];
  rows: number;
  days: number;
}

const mm = (pt: number) => Math.round((pt * 25.4) / 72);

function colWidths(doc: PdfDoc, rr: RRow[], keys: PdfColKey[]) {
  const f = doc.font('regular');
  const fb = doc.font('bold');
  const base: Record<PdfColKey, number> = { no: 20, name: 0, type: 36, start: 46, dur: 24, end: 46, pct: 26, pred: 0, bud: 38, amt: 0, faz: 38 };
  let nameW = 90;
  let predW = 36;
  let amtW = 56;
  for (const r of rr) {
    const w = 8 + r.depth * 7 + (r.bold ? fb : f).width(r.name, FS) + 4;
    if (w > nameW) nameW = w;
    const pw = f.width(r.cells.pred ?? '', FS) + 6;
    if (pw > predW) predW = pw;
    const aw = (r.bold ? fb : f).width(r.cells.amt ?? '', FS) + 6;
    if (aw > amtW) amtW = aw;
  }
  base.name = Math.min(300, Math.max(110, nameW));
  base.pred = Math.min(120, Math.max(40, predW));
  base.amt = Math.min(170, Math.max(amtW, 62));
  let x = 0;
  const cols = keys.map((key) => {
    const w = base[key];
    const c = { key, label: PDF_COLS.find((q) => q.key === key)!.label, x, w };
    x += w;
    return c;
  });
  return { cols, tableW: x };
}

const monday = (n: number) => n - ((((n + 3) % 7) + 7) % 7);
const firstOfMonthNum = (n: number) => {
  const d = new Date(n * 86400000);
  return Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 86400000);
};

export function layoutPlan(input: PdfPlanInput, doc: PdfDoc = new PdfDoc()): PlanLayout {
  const o = input.options;
  const rr = prepareRows(input);
  const keys = PDF_COLS.filter((c) => c.fixed || o.cols.includes(c.key)).map((c) => c.key);
  const { cols, tableW } = colWidths(doc, rr, keys);

  let min = Infinity;
  let max = -Infinity;
  for (const r of rr) {
    if (!r.span) continue;
    min = Math.min(min, toDayNum(r.span.start));
    max = Math.max(max, toDayNum(r.span.end));
  }
  if (o.rangeFrom && o.rangeTo && toDayNum(o.rangeTo) >= toDayNum(o.rangeFrom)) {
    min = toDayNum(o.rangeFrom);
    max = toDayNum(o.rangeTo);
  }
  if (!Number.isFinite(min)) {
    min = toDayNum(input.today ?? todayISO());
    max = min + 30;
  }
  const spanDays = max - min + 1;
  let gran: Gran;
  let ppd: number;
  if (o.zoom !== 'auto') {
    gran = o.zoom;
    ppd = ppdOf[o.zoom];
  } else if (o.mode === 'one') {
    const target = Math.min(900, Math.max(480, tableW * 1.1));
    ppd = Math.min(14, target / (spanDays + 7));
    gran = ppd >= 7 ? 'day' : ppd >= 2 ? 'week' : 'month';
  } else {
    gran = spanDays > 900 ? 'month' : spanDays < 120 ? 'day' : 'week';
    ppd = ppdOf[gran];
  }
  const t0 = gran === 'month' ? firstOfMonthNum(min - 1) : monday(min - 2);
  let end = max + 2;
  if (gran === 'month') {
    const d = new Date(end * 86400000);
    end = Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 86400000) - 1;
  } else end = monday(end) + 6;
  const days = end - t0 + 1;
  const ganttW = days * ppd;
  const contentW = tableW + ganttW;
  const contentH = HEAD_H + rr.length * ROW_H;
  const warnings: string[] = [];
  const base = { rr, cols, tableW, t0, days, ppd, gran, ganttW };
  const chrome = (w: number, h: number) => {
    const pf = Math.min(2.2, Math.max(1, Math.max(w, h) / 842));
    return { pf, m: 24 * pf, top: 40 * pf, bottom: 26 * pf };
  };
  const region = (w: number, h: number) => {
    const c = chrome(w, h);
    return { ...c, rw: w - 2 * c.m, rh: h - 2 * c.m - c.top - c.bottom };
  };

  if (o.mode === 'one') {
    const tryPage = (w0: number, h0: number) => {
      const r = region(w0, h0);
      return Math.min(r.rw / contentW, r.rh / contentH, 1.6);
    };
    let pw = 0;
    let ph = 0;
    let s = 0;
    let label = '';
    const orient = (a: [number, number]): [number, number][] =>
      o.orientation === 'landscape' ? [a] : o.orientation === 'portrait' ? [[a[1], a[0]]] : [a, [a[1], a[0]]];
    const best = (name: string) => {
      const cand = orient(SIZES[name as keyof typeof SIZES]).map(([w, h]) => ({ w, h, s: tryPage(w, h) }));
      return cand.reduce((a, b) => (b.s > a.s ? b : a));
    };
    if (o.pageSize === 'auto') {
      for (const name of SIZE_ORDER) {
        const b = best(name);
        pw = b.w;
        ph = b.h;
        s = b.s;
        label = `${name} ${pw >= ph ? 'yatay' : 'dikey'}`;
        if (s * FS >= o.minFont) break;
      }
      if (s * FS < o.minFont) {
        const c = chrome(2000, 1400);
        let s0 = o.minFont / FS;
        s0 = Math.min(s0, (MAX_PT - 2 * c.m) / contentW, (MAX_PT - 2 * c.m - c.top - c.bottom) / contentH);
        pw = Math.ceil(contentW * s0 + 2 * c.m);
        ph = Math.ceil(contentH * s0 + 2 * c.m + c.top + c.bottom);
        s = tryPage(pw, ph);
        label = `Özel ${mm(pw)} × ${mm(ph)} mm`;
        warnings.push(`İçerik en büyük standart sayfaya (A1) okunur boyutta sığmadığı için özel boyutlu sayfa (${mm(pw)} × ${mm(ph)} mm) kullanıldı; yazıcıdan çıktı alacaksanız ölçeklenir.`);
      }
    } else {
      const b = best(o.pageSize);
      pw = b.w;
      ph = b.h;
      s = b.s;
      label = `${o.pageSize} ${pw >= ph ? 'yatay' : 'dikey'}`;
    }
    const fontPt = s * FS;
    if (fontPt < o.minFont) warnings.push(`Yazı boyutu yaklaşık ${NF1.format(fontPt)} pt; okunabilirlik için en az ${o.minFont} pt önerilir. Daha büyük sayfa (A3/A2), daha az satır/sütun ya da "Çok sayfaya böl" seçin.`);
    const l: PlanLayout = { ...base, pageW: pw, pageH: ph, pf: chrome(pw, ph).pf, s, sizeLabel: label, fontPt, blocks: [{ rowStart: 0, rowEnd: rr.length, dayStart: 0, dayCount: days }], warnings, fits: true };
    return l;
  }

  // Çok sayfa: gerçek boyut (ölçek ≤ 1), tablo her sayfada tekrar eder.
  const name = o.pageSize === 'auto' ? 'A4' : o.pageSize;
  const [lw, lh] = SIZES[name];
  const portrait = o.orientation === 'portrait';
  const pw = portrait ? lh : lw;
  const ph = portrait ? lw : lh;
  const r = region(pw, ph);
  const s = Math.min(1, (0.55 * r.rw) / tableW);
  const rowsPer = Math.max(1, Math.floor((r.rh / s - HEAD_H) / ROW_H));
  const sliceW = r.rw / s - tableW;
  let blockDays = Math.max(1, Math.floor(sliceW / ppd));
  if (gran !== 'month') blockDays = Math.max(7, Math.floor(blockDays / 7) * 7);
  const blocks: Block[] = [];
  for (let rs = 0; rs < Math.max(1, rr.length); rs += rowsPer) {
    for (let d = 0; d < days; d += blockDays) blocks.push({ rowStart: rs, rowEnd: Math.min(rr.length, rs + rowsPer), dayStart: d, dayCount: Math.min(blockDays, days - d) });
  }
  const fontPt = s * FS;
  if (fontPt < o.minFont) warnings.push(`Tablo sayfaya sığmak için küçültüldü (yazı ≈ ${NF1.format(fontPt)} pt). Sütun sayısını azaltın ya da daha büyük sayfa seçin.`);
  return { ...base, pageW: pw, pageH: ph, pf: r.pf, s, sizeLabel: `${name} ${portrait ? 'dikey' : 'yatay'}`, fontPt, blocks, warnings, fits: true };
}

export function summarizePlan(input: PdfPlanInput): PdfPlanSummary {
  const l = layoutPlan(input);
  return { pages: l.blocks.length, sizeLabel: l.sizeLabel, fontPt: l.fontPt, warnings: l.warnings, rows: l.rr.length, days: l.days };
}

const C = {
  text: '#0f172a',
  muted: '#64748b',
  line: '#e2e8f0',
  head: '#f1f5f9',
  headLine: '#cbd5e1',
  wbsBg: '#e8edf4',
  unBg: '#fff1e3',
  unAcc: '#ed7d31',
  weekend: '#f1f5f9',
  today: '#e5484d',
  dep: '#5b6b7e',
  bad: '#dc2626',
};

class Canvas {
  constructor(readonly p: PdfPage, readonly ox: number, readonly oy: number, readonly s: number) {}
  X(x: number) {
    return this.ox + x * this.s;
  }
  Y(y: number) {
    return this.oy + y * this.s;
  }
  rect(x: number, y: number, w: number, h: number, paint: { fill?: string; stroke?: string; lw?: number; dash?: number[] }) {
    this.p.rect(this.X(x), this.Y(y), w * this.s, h * this.s, { ...paint, lw: paint.lw === undefined ? undefined : paint.lw * this.s, dash: paint.dash?.map((d) => d * this.s) });
  }
  line(x1: number, y1: number, x2: number, y2: number, color: string, lw = 0.4) {
    this.p.line(this.X(x1), this.Y(y1), this.X(x2), this.Y(y2), { stroke: color, lw: lw * this.s });
  }
  poly(pts: [number, number][], paint: { fill?: string; stroke?: string; lw?: number; dash?: number[] }, open = false) {
    const q = pts.map(([x, y]) => [this.X(x), this.Y(y)] as [number, number]);
    const pp = { ...paint, lw: (paint.lw ?? 0.5) * this.s, dash: paint.dash?.map((d) => d * this.s) };
    if (open) this.p.polyline(q, pp);
    else this.p.polygon(q, pp);
  }
  clip(x: number, y: number, w: number, h: number) {
    this.p.clipBegin(this.X(x), this.Y(y), w * this.s, h * this.s);
  }
  unclip() {
    this.p.clipEnd();
  }
  text(t: string, x: number, y: number, size: number, o: { color?: string; style?: FontStyle; align?: 'left' | 'center' | 'right' } = {}) {
    this.p.text(t, this.X(x), this.Y(y), size * this.s, o);
  }
  fit(t: string, w: number, size: number, style: FontStyle = 'regular') {
    return this.p.fit(t, w, size, style);
  }
  measure(t: string, size: number, style: FontStyle = 'regular') {
    return this.p.measure(t, size, style);
  }
}

interface HCell {
  label: string;
  short?: string;
  x: number;
  w: number;
  we?: boolean;
}
function headerCells(t0: number, days: number, gran: Gran, ppd: number) {
  const top: HCell[] = [];
  const bottom: HCell[] = [];
  let cur = '';
  for (let n = t0; n < t0 + days; n++) {
    const dt = new Date(n * 86400000);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    const key = gran === 'month' ? String(y) : `${y}-${m}`;
    if (key !== cur) {
      cur = key;
      top.push({ label: gran === 'month' ? String(y) : `${monthShort(m)} ${y}`, short: gran === 'month' ? undefined : monthShort(m), x: (n - t0) * ppd, w: 0 });
    }
    top[top.length - 1].w += ppd;
    if (gran === 'day') bottom.push({ label: String(d), x: (n - t0) * ppd, w: ppd, we: !isWorkday(n, 'work5') });
    else if (gran === 'week') {
      if (monday(n) === n) bottom.push({ label: String(d), x: (n - t0) * ppd, w: 7 * ppd });
    } else if (d === 1) bottom.push({ label: monthShort(m), x: (n - t0) * ppd, w: new Date(Date.UTC(y, m, 0)).getUTCDate() * ppd });
  }
  return { top, bottom };
}

function drawBlock(page: PdfPage, L: PlanLayout, input: PdfPlanInput, b: Block, idx: number, total: number) {
  const o = input.options;
  const { rr, cols, tableW, ppd, gran, pageW, pageH, pf, s } = L;
  const M = 24 * pf;
  const topH = 40 * pf;
  const ox = M;
  const oy = M + topH;
  const cv = new Canvas(page, ox, oy, s);
  const rowsN = b.rowEnd - b.rowStart;
  const bodyH = rowsN * ROW_H;
  const gx0 = tableW;
  const gW = b.dayCount * ppd;
  const W = tableW + gW;
  const t0 = L.t0 + b.dayStart;
  const gx = (dayNum: number) => gx0 + (dayNum - t0) * ppd;
  const rowY = (i: number) => HEAD_H + (i - b.rowStart) * ROW_H;
  const today = toDayNum(input.today ?? todayISO());
  const col = o.unapprovedColors;

  // başlık metni
  page.text(o.title, M, M + 14 * pf, 14 * pf, { style: 'bold', color: C.text });
  const when = new Date();
  const dateStr = `${String(when.getDate()).padStart(2, '0')}.${String(when.getMonth() + 1).padStart(2, '0')}.${when.getFullYear()}`;
  const sub = ['Plan (WBS + Gantt)', dateStr, o.version ? `PS Planlayıcı ${o.version}` : 'PS Planlayıcı', o.note].filter(Boolean).join('  ·  ');
  page.text(sub, M, M + 28 * pf, 8 * pf, { color: C.muted });

  // üst başlık bandı
  cv.rect(0, 0, W, HEAD_H, { fill: C.head });
  cv.line(0, HEAD_H, W, HEAD_H, C.headLine, 0.6);
  for (const c of cols) {
    cv.text(c.label, c.key === 'dur' || c.key === 'pct' || c.key === 'amt' ? c.x + c.w - 2 : c.x + 3, HEAD_H / 2 + FS * 0.35 + 7.5, FS - 0.5, { style: 'bold', color: C.text, align: c.key === 'dur' || c.key === 'pct' || c.key === 'amt' ? 'right' : 'left' });
    if (c.x > 0) cv.line(c.x, 0, c.x, HEAD_H + bodyH, C.line);
  }
  cv.line(gx0, 0, gx0, HEAD_H + bodyH, C.headLine, 0.8);

  const hd = headerCells(t0, b.dayCount, gran, ppd);
  cv.clip(gx0, 0, gW, HEAD_H + bodyH);
  for (const c of hd.top) {
    cv.rect(gx0 + c.x, 0, c.w, HEAD_H / 2, { stroke: C.headLine, lw: 0.4 });
    const lbl = cv.measure(c.label, FS - 1, 'bold') + 3 <= c.w ? c.label : c.short && cv.measure(c.short, FS - 1, 'bold') + 3 <= c.w ? c.short : '';
    cv.text(lbl, gx0 + Math.max(c.x, 0) + 2, 10.5, FS - 1, { style: 'bold', color: C.text });
  }
  for (const c of hd.bottom) {
    if (c.we) cv.rect(gx0 + c.x, HEAD_H / 2, c.w, HEAD_H / 2, { fill: '#e2e8f0' });
    cv.rect(gx0 + c.x, HEAD_H / 2, c.w, HEAD_H / 2, { stroke: C.headLine, lw: 0.3 });
    if (cv.measure(c.label, FS - 1.5) + 1.5 <= c.w) cv.text(c.label, gx0 + c.x + c.w / 2, HEAD_H / 2 + 10.5, FS - 1.5, { color: C.muted, align: 'center' });
  }
  // gövde ızgarası
  if (gran === 'day') for (const c of hd.bottom) if (c.we) cv.rect(gx0 + c.x, HEAD_H, c.w, bodyH, { fill: C.weekend });
  for (const c of hd.top) cv.line(gx0 + c.x, HEAD_H, gx0 + c.x, HEAD_H + bodyH, C.line, 0.4);
  cv.unclip();

  // satırlar (tablo + zemin)
  for (let i = b.rowStart; i < b.rowEnd; i++) {
    const r = rr[i];
    const y = rowY(i);
    if (r.kind === 'wbs') cv.rect(0, y, tableW, ROW_H, { fill: r.unapproved && col ? '#ffe8cc' : C.wbsBg });
    else if (r.unapproved && col) cv.rect(0, y, tableW, ROW_H, { fill: C.unBg });
    if (r.unapproved && col) cv.rect(0, y, 1.6, ROW_H, { fill: C.unAcc });
    if (r.kind === 'wbs') cv.rect(gx0, y, gW, ROW_H, { fill: '#f4f6fa' });
    cv.line(0, y + ROW_H, W, y + ROW_H, C.line, 0.3);
    const base = y + ROW_H / 2 + FS * 0.35;
    const lineRow = r.kind === 'labor' || r.kind === 'expense' || r.kind === 'milestone';
    const color = lineRow ? C.muted : C.text;
    for (const c of cols) {
      if (c.key === 'name') {
        const ind = 3 + r.depth * 7;
        const style: FontStyle = r.bold ? 'bold' : 'regular';
        cv.text(cv.fit(r.name, c.w - ind - 2, FS, style), c.x + ind, base, FS, { style, color });
        continue;
      }
      const v = r.cells[c.key] ?? '';
      if (!v) continue;
      const right = c.key === 'dur' || c.key === 'pct' || c.key === 'no' || c.key === 'amt';
      const tc = c.key === 'bud' ? (v === 'Onaysız' && col ? '#c2571a' : v === 'Kısmen' && col ? '#9a3f0a' : C.muted) : c.key === 'no' ? C.muted : color;
      cv.text(cv.fit(v, c.w - 4, FS), right ? c.x + c.w - 2 : c.x + 3, base, FS, { color: tc, align: right ? 'right' : 'left', style: c.key === 'bud' && v === 'Onaysız' && col ? 'bold' : r.bold && c.key !== 'pred' ? 'bold' : 'regular' });
    }
  }
  cv.line(0, HEAD_H, tableW, HEAD_H, C.headLine, 0.6);

  // Gantt gövdesi
  cv.clip(gx0, HEAD_H, gW, bodyH);
  if (today >= t0 && today < t0 + b.dayCount) cv.line(gx(today) + ppd / 2, HEAD_H, gx(today) + ppd / 2, HEAD_H + bodyH, '#f0a0a3', 0.8);
  const bar = (r: RRow, i: number) => {
    const sp = r.span;
    if (!sp) return;
    const y = rowY(i);
    const a = gx(toDayNum(sp.start));
    const w = Math.max(1.5, (toDayNum(sp.end) - toDayNum(sp.start) + 1) * ppd);
    if (a + w < gx0 || a > W) return;
    const un = r.unapproved && col;
    if (r.kind === 'wbs') {
      const fill = un ? '#c2571a' : '#334155';
      cv.rect(a, y + 4, w, 4.5, { fill });
      if (sp.progress > 0) cv.rect(a, y + 4, (w * sp.progress) / 100, 4.5, { fill: un ? '#ed7d31' : '#94a3b8' });
      cv.poly([[a, y + 8.5], [a + 3.5, y + 8.5], [a, y + 12]], { fill });
      cv.poly([[a + w, y + 8.5], [a + w - 3.5, y + 8.5], [a + w, y + 12]], { fill });
    } else if (r.kind === 'milestone') {
      const cx = a + ppd / 2;
      cv.poly([[cx, y + 2.5], [cx + 4.5, y + ROW_H / 2], [cx, y + ROW_H - 2.5], [cx - 4.5, y + ROW_H / 2]], { fill: '#16a34a', stroke: '#166534', lw: 0.4 });
    } else if (r.kind === 'task' && r.node?.kind === 'task' && r.node.milestone) {
      const cx = a + ppd / 2;
      cv.poly([[cx, y + 2.5], [cx + 4.5, y + ROW_H / 2], [cx, y + ROW_H - 2.5], [cx - 4.5, y + ROW_H / 2]], { fill: un ? '#ed7d31' : '#1e293b', stroke: un ? '#9a3f0a' : '#0f172a', lw: 0.4 });
    } else if (r.kind === 'task') {
      const exp = r.taskType === 'expense';
      const fill = un ? '#f8b27d' : exp ? '#fcd34d' : '#93c5fd';
      const stroke = un ? '#ed7d31' : exp ? '#d97706' : '#3b82f6';
      cv.rect(a, y + 3, w, 8, { fill, stroke, lw: 0.4 });
      const pr = r.node?.kind === 'task' ? r.node.progress : 0;
      if (pr > 0) cv.rect(a, y + 3, (w * Math.min(100, pr)) / 100, 8, { fill: un ? '#c2571a' : exp ? '#d97706' : '#3b82f6' });
    } else {
      const exp = r.kind === 'expense';
      cv.rect(a, y + 4.5, w, 5, { fill: un ? '#ffe8cc' : exp ? '#fef3c7' : '#dbeafe', stroke: un ? '#ed7d31' : exp ? '#f59e0b' : '#93c5fd', lw: 0.4, dash: exp ? [1.5, 1] : undefined });
    }
  };
  for (let i = b.rowStart; i < b.rowEnd; i++) bar(rr[i], i);

  if (o.arrows) {
    const rowOf = new Map<string, number>();
    rr.forEach((r, i) => {
      if (r.nodeId) rowOf.set(r.nodeId, i);
    });
    const sch = input.cost.schedule;
    for (const d of input.project.dependencies) {
      const a = rowOf.get(d.from);
      const bb = rowOf.get(d.to);
      const sa = sch.get(d.from);
      const sb = sch.get(d.to);
      if (a === undefined || bb === undefined || !sa || !sb) continue;
      if ((a < b.rowStart || a >= b.rowEnd) && (bb < b.rowStart || bb >= b.rowEnd)) continue;
      const t = d.type ?? 'FS';
      const fromEnd = t === 'FS' || t === 'FF';
      const toEnd = t === 'FF' || t === 'SF';
      const x1 = fromEnd ? gx(toDayNum(sa.end)) + ppd : gx(toDayNum(sa.start));
      const x2 = toEnd ? gx(toDayNum(sb.end)) + ppd : gx(toDayNum(sb.start));
      const y1 = rowY(a) + ROW_H / 2;
      const y2 = rowY(bb) + ROW_H / 2;
      const off = Math.min(5, Math.max(2, ppd * 1.5));
      const s1 = x1 + (fromEnd ? off : -off);
      const simple = toEnd ? s1 >= x2 + 2 : s1 <= x2 - 2;
      const ym = y2 + (y1 < y2 ? -ROW_H / 2 : ROW_H / 2);
      const t1 = x2 + (toEnd ? off : -off);
      const pts: [number, number][] = simple
        ? [[x1, y1], [s1, y1], [s1, y2], [x2, y2]]
        : [[x1, y1], [s1, y1], [s1, ym], [t1, ym], [t1, y2], [x2, y2]];
      const bad = !input.project.autoSchedule && isViolated(input.project, d);
      const color = bad ? C.bad : C.dep;
      cv.poly(pts, { stroke: color, lw: 0.55, dash: bad ? [2, 1.5] : undefined }, true);
      const px = pts[pts.length - 2][0];
      const dir = x2 >= px ? 1 : -1;
      cv.poly([[x2, y2], [x2 - dir * 3.6, y2 - 2], [x2 - dir * 3.6, y2 + 2]], { fill: color });
    }
  }
  cv.unclip();
  cv.rect(0, 0, W, HEAD_H + bodyH, { stroke: C.headLine, lw: 0.6 });

  // alt bilgi: gösterge + sayfa no
  const fy = pageH - M + 2 * pf;
  const fsz = 7.5 * pf;
  let lx = M;
  const items: [string, () => void][] = [];
  const sw = 8 * pf;
  const sample = (fill: string, stroke: string, label: string, diamond = false) =>
    items.push([label, () => {
      if (diamond) page.polygon([[lx + sw / 2, fy - sw], [lx + sw, fy - sw / 2], [lx + sw / 2, fy], [lx, fy - sw / 2]], { fill, stroke, lw: 0.4 });
      else page.rect(lx, fy - sw + 1, sw * 1.6, sw - 2, { fill, stroke, lw: 0.4 });
    }]);
  sample('#93c5fd', '#3b82f6', 'İşçilik');
  sample('#fcd34d', '#d97706', 'Masraf');
  if (col) sample('#f8b27d', '#ed7d31', 'Bütçesi onaysız');
  sample('#334155', '#334155', 'Özet (WBS)');
  sample('#16a34a', '#166534', 'Gelir / milestone', true);
  for (const [label, draw] of items) {
    draw();
    const w = sw * 1.6 + 3 * pf;
    page.text(label, lx + w, fy, fsz, { color: C.muted });
    lx += w + page.measure(label, fsz) + 12 * pf;
  }
  if (o.arrows) {
    page.line(lx, fy - sw / 2, lx + sw * 1.6, fy - sw / 2, { stroke: C.dep, lw: 0.7 });
    page.polygon([[lx + sw * 1.6 + 2, fy - sw / 2], [lx + sw * 1.6 - 2, fy - sw / 2 - 2], [lx + sw * 1.6 - 2, fy - sw / 2 + 2]], { fill: C.dep });
    page.text(`Bağımlılık (${Object.keys(DEP_LABEL).join('/')})`, lx + sw * 1.6 + 5 * pf, fy, fsz, { color: C.muted });
  }
  const more = L.blocks.length > 1 ? `  ·  satır ${b.rowStart + 1}–${b.rowEnd}, ${formatDateTR(fromDayNum(t0))} → ${formatDateTR(fromDayNum(t0 + b.dayCount - 1))}` : '';
  page.text(`Sayfa ${idx + 1} / ${total}${more}`, pageW - M, fy, fsz, { color: C.muted, align: 'right' });
}

export function planFilename(name: string, now = new Date()): string {
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const clean = (name || 'proje').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'proje';
  return `${clean}-plan-${d}.pdf`;
}

export interface PdfPlanResult extends PdfPlanSummary {
  bytes: Uint8Array;
  filename: string;
  pageW: number;
  pageH: number;
}

export async function buildPlanPdf(input: PdfPlanInput): Promise<PdfPlanResult> {
  const doc = new PdfDoc();
  const L = layoutPlan(input, doc);
  const title = input.options.title || input.project.name;
  const inp = { ...input, options: { ...input.options, title } };
  doc.info = { title: `${title} — Plan (WBS + Gantt)`, author: 'PS Planlayıcı', subject: 'Plan (WBS + Gantt)' };
  L.blocks.forEach((b, i) => {
    const page = doc.addPage(L.pageW, L.pageH);
    drawBlock(page, L, inp, b, i, L.blocks.length);
  });
  const bytes = await doc.save();
  return { bytes, filename: planFilename(title), pages: L.blocks.length, sizeLabel: L.sizeLabel, fontPt: L.fontPt, warnings: L.warnings, rows: L.rr.length, days: L.days, pageW: L.pageW, pageH: L.pageH };
}
