import type { CurveKind, Distribution, ExpenseLine, Project, YearMonth } from '../types';
import { CURRENCIES } from '../types';
import { CURVE_LABEL, curveWeights, distributionMonths, expenseLinePlanned, percentsOf, type CostResult } from './calc';
import { addExpenseLine, ensureExpenseType, moveLineTo, updateExpenseLine } from './lines';
import { lineSpanKey } from './schedule';
import { monthEdit, parsePasteNumber, trKey } from './psTable';

/** Masraf Planlama ekranındaki dağıtım yöntemleri (satır başına). */
export type DistMethod = 'task' | 'even' | CurveKind | 'manual' | 'periodic';

export const METHOD_LABEL: Record<DistMethod, string> = {
  task: 'Eşit (task/WBS tarihlerine göre)',
  even: 'Eşit (seçili aralık)',
  front: CURVE_LABEL.front,
  back: CURVE_LABEL.back,
  bell: CURVE_LABEL.bell,
  s: CURVE_LABEL.s,
  custom: CURVE_LABEL.custom,
  manual: 'Elle (aylık tutarlar)',
  periodic: 'Periyodik (abonelik)',
};

export const METHODS = Object.keys(METHOD_LABEL) as DistMethod[];
/** İşçilik satırları periyodik ödeme yapmaz. */
export const LABOR_METHODS = METHODS.filter((m) => m !== 'periodic');

export function methodOf(d: Distribution): DistMethod {
  return d.mode === 'curve' ? d.curve : d.mode;
}

/** Yapıştırılan metinden yöntem bulur ("eşit", "S eğrisi", "ön yüklü", "çan", "elle", "özel", "periyodik"...). */
export function parseMethod(text: string): DistMethod | undefined {
  const k = trKey(text);
  if (!k) return undefined;
  for (const m of METHODS) if (trKey(METHOD_LABEL[m]) === k) return m;
  if (k.startsWith('periyodik') || k.startsWith('abonelik') || k.startsWith('yinelen')) return 'periodic';
  if (k.startsWith('on')) return 'front';
  if (k.startsWith('arka')) return 'back';
  if (k.startsWith('can') || k.startsWith('normal')) return 'bell';
  if (k === 's' || k.startsWith('s-') || k.startsWith('s ')) return 's';
  if (k.startsWith('ozel') || k.startsWith('yuzde')) return 'custom';
  if (k.startsWith('elle')) return 'manual';
  if (k.startsWith('esit') || k.startsWith('task')) return k.includes('aralik') ? 'even' : 'task';
  return undefined;
}

/** Satırın toplam tutarı: miktar × birim fiyat; periyodik satırda bu her ödemenin tutarıdır, toplam için cost.lines kullanın. */
export const expenseAmount = (l: ExpenseLine) => expenseLinePlanned(l);

/** Satırın planlanan toplamı (periyodikte ödeme sayısı × her ödeme). */
export const expenseTotal = (l: ExpenseLine, cost: CostResult) => cost.lines.get(l.id)?.planned ?? expenseLinePlanned(l);

/** Satırdaki ödeme sayısı (periyodik değilse 1). */
export const paymentCount = (l: ExpenseLine, cost: CostResult) => (l.distribution.mode === 'periodic' ? Math.max(1, Object.keys(cost.lines.get(l.id)?.monthly ?? {}).length) : 1);

/** Toplam tutarı doğrudan girer: birim fiyatı (miktar 0 ise miktar=1) buna göre ayarlar; periyodikte toplam ödeme sayısına bölünür. */
export function setExpenseAmount(p: Project, id: string, amount: number, payments = 1): Project {
  const l = p.expenseLines.find((x) => x.id === id);
  if (!l) return p;
  const a = Math.max(0, amount) / Math.max(1, payments);
  return l.quantity > 0 ? updateExpenseLine(p, id, { unitPrice: a / l.quantity }) : updateExpenseLine(p, id, { quantity: 1, unitPrice: a });
}

/** Periyodik ödeme özeti: "Her ödeme: X · Ödeme sayısı: N · Toplam: Y". */
export function paymentSummary(each: number, n: number, currency: string, fmt: (v: number) => string): string {
  return `Her ödeme: ${fmt(each)} ${currency} · Ödeme sayısı: ${n} · Toplam: ${fmt(each * n)} ${currency}`;
}

/**
 * Seçili masraf/işçilik satırlarına dağıtım yöntemi uygular. 'Özel yüzdeler' ve 'Elle' için mevcut aylık dağılımdan başlar,
 * böylece görünen değerler korunur.
 */
export function setDistributionMethod(p: Project, ids: string[], method: DistMethod, cost: CostResult): Project {
  const idSet = new Set(ids);
  const apply = <T extends { id: string; ownerId: string; distribution: Distribution }>(l: T): T => {
      if (!idSet.has(l.id)) return l;
      if (method === 'periodic') {
        if (!p.expenseLines.some((x) => x.id === l.id)) return l;
        return l.distribution.mode === 'periodic' ? l : { ...l, distribution: { mode: 'periodic', every: 12 } };
      }
      const cur = cost.lines.get(l.id)?.monthly ?? {};
      const curMonths = Object.keys(cur).filter((m) => cur[m]).sort();
      const range = distributionMonths(p, { mode: 'task' }, lineSpanKey(cost.schedule, l), cost.schedule);
      const d = l.distribution;
      const own = (d.mode === 'curve' || d.mode === 'even') && d.start && d.end ? { start: d.start, end: d.end } : undefined;
      let next: Distribution;
      if (method === 'task') next = { mode: 'task' };
      else if (method === 'manual') next = { mode: 'manual', values: { ...cur } };
      else if (method === 'even') {
        const ms = curMonths.length ? curMonths : range;
        next = { mode: 'even', start: own?.start ?? ms[0], end: own?.end ?? ms[ms.length - 1] };
      } else if (method === 'custom') {
        const ms = [...new Set([...range, ...curMonths])].sort();
        const base = ms.map((m) => cur[m] ?? 0);
        const pct = percentsOf(base.some((v) => v > 0) ? base : curveWeights('bell', ms.length));
        const widened = ms.length > range.length;
        next = {
          mode: 'curve',
          curve: 'custom',
          ...(own ? own : widened ? { start: ms[0], end: ms[ms.length - 1] } : {}),
          weights: Object.fromEntries(ms.map((m, i) => [m, pct[i]])),
        };
      } else next = { mode: 'curve', curve: method, ...(own ? own : {}) };
      return { ...l, distribution: next };
  };
  return { ...p, expenseLines: p.expenseLines.map(apply), laborLines: p.laborLines.map(apply) };
}

/** Yapıştırılan WBS / task metnini düğüme eşler: "1950.1", "1950.1 Ad", "Ad", "1950.1 › Task adı", "Task adı". */
export function findOwner(p: Project, text: string): string | undefined {
  const k = trKey(text.replace(/\s+/g, ' '));
  if (!k) return undefined;
  const wbs = p.nodes.filter((n) => n.kind === 'wbs');
  const code = (id: string | null) => {
    const n = wbs.find((x) => x.id === id);
    return n && n.kind === 'wbs' ? n.code : '';
  };
  for (const n of wbs) if (n.kind === 'wbs' && (trKey(n.code) === k || trKey(`${n.code} ${n.name}`) === k)) return n.id;
  for (const n of p.nodes) if (n.kind === 'task' && trKey(`${code(n.parentId)} › ${n.name}`) === k) return n.id;
  for (const n of p.nodes) if (n.kind === 'task' && trKey(n.name) === k) return n.id;
  for (const n of wbs) if (trKey(n.name) === k) return n.id;
  return undefined;
}

/** Masraf Planlama tablosu sütunları (eylem sütunundan sonra). */
export const EXP_COL = {
  owner: 0,
  start: 1,
  end: 2,
  name: 3,
  mat: 4,
  code: 5,
  qty: 6,
  unit: 7,
  price: 8,
  cur: 9,
  amount: 10,
  method: 11,
  preview: 12,
  distributed: 13,
  diff: 14,
  month: 15,
} as const;

export interface ExpensePasteResult {
  project: Project;
  warnings: string[];
  created: number;
}

/** Bir masraf satırı hücresine metin yazar; WBS/task eşleşmezse uyarı üretir. */
export function applyExpenseCell(p: Project, id: string, col: number, text: string, months: YearMonth[], cost: CostResult, warn: (m: string) => void): Project {
  const l = p.expenseLines.find((x) => x.id === id);
  if (!l) return p;
  const t = text.trim();
  const num = parsePasteNumber(t);
  switch (col) {
    case EXP_COL.owner: {
      if (!t) return p;
      const owner = findOwner(p, t);
      if (!owner) {
        warn(`"${t}" ile eşleşen WBS/task bulunamadı; satır mevcut WBS/task'ında bırakıldı.`);
        return p;
      }
      return owner === l.ownerId ? p : moveLineTo(p, 'expense', id, owner);
    }
    case EXP_COL.name:
      return updateExpenseLine(p, id, { name: t });
    case EXP_COL.mat:
      return updateExpenseLine(p, id, { materialDesc: t });
    case EXP_COL.code: {
      const type = p.expenseTypes.find((x) => trKey(x.code) === trKey(t) || (t && trKey(x.name) === trKey(t)));
      const code = type ? type.code : t;
      const named = updateExpenseLine(p, id, { expenseCode: code, ...(type && !l.name ? { name: type.name } : {}) });
      return ensureExpenseType(named, code, l.name || t);
    }
    case EXP_COL.qty:
      return num === undefined ? p : updateExpenseLine(p, id, { quantity: Math.max(0, num) });
    case EXP_COL.unit:
      return t ? updateExpenseLine(p, id, { unit: t }) : p;
    case EXP_COL.price:
      return num === undefined ? p : updateExpenseLine(p, id, { unitPrice: Math.max(0, num) });
    case EXP_COL.cur: {
      const c = CURRENCIES.find((x) => x === t.toUpperCase());
      return c ? updateExpenseLine(p, id, { currency: c }) : p;
    }
    case EXP_COL.amount:
      return num === undefined ? p : setExpenseAmount(p, id, num, paymentCount(l, cost));
    case EXP_COL.method: {
      const m = parseMethod(t);
      return m ? setDistributionMethod(p, [id], m, cost) : p;
    }
  }
  if (col >= EXP_COL.month) return monthEdit(p, 'expense', id, months[col - EXP_COL.month], t, num, l.distribution, cost.lines.get(id)?.monthly ?? {});
  return p;
}

/**
 * Excel'den yapıştırılan bloğu (satırlar × sütunlar) masraf satırlarına yazar.
 * Tablonun sonunu aşan satırlar için yeni masraf satırı açılır (WBS/task sütunuyla eşleşmezse son satırın / varsayılan WBS'inde).
 * Satırda aylık tutar var ama plan tutarı 0 ise tutar aylıkların toplamı olarak alınır.
 */
export function pasteExpenseGrid(
  p: Project,
  grid: string[][],
  startRow: number,
  startCol: number,
  rowIds: string[],
  months: YearMonth[],
  cost: CostResult,
  defaultOwner: string,
): ExpensePasteResult {
  const warnings: string[] = [];
  let q = p;
  let created = 0;
  let data = grid;
  if (startCol === 0 && data.length > 1 && /^wbs/.test(trKey(data[0][0] ?? '')) && !findOwner(p, data[0][0])) data = data.slice(1);
  const ids = [...rowIds];
  data.forEach((cells, i) => {
    let id = ids[startRow + i];
    if (!id) {
      const last = q.expenseLines.find((x) => x.id === ids[ids.length - 1]);
      const owner = (startCol === 0 ? findOwner(q, cells[0] ?? '') : undefined) ?? last?.ownerId ?? defaultOwner;
      if (!owner) return;
      const r = addExpenseLine(q, owner);
      q = r.project;
      id = r.id;
      ids.push(id);
      created++;
    }
    const lineNo = startRow + i + 1;
    let anyMonth = false;
    cells.forEach((txt, j) => {
      const col = startCol + j;
      if (col >= EXP_COL.month && txt.trim() !== '') anyMonth = true;
      q = applyExpenseCell(q, id, col, txt, months, cost, (m) => warnings.push(`Satır ${lineNo}: ${m}`));
    });
    if (anyMonth) {
      const l = q.expenseLines.find((x) => x.id === id);
      if (l && l.distribution.mode === 'manual' && expenseLinePlanned(l) === 0) {
        const total = Object.values(l.distribution.values).reduce((a, b) => a + b, 0);
        if (total > 0) q = setExpenseAmount(q, id, Math.round(total * 100) / 100);
      }
    }
  });
  return { project: q, warnings, created };
}
