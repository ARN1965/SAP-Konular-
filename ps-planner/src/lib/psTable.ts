import type { Project, YearMonth } from '../types';
import { CURRENCIES } from '../types';
import { effectiveRate } from './calc';
import { ensureExpenseType, setLineMonth, updateExpenseLine, updateLaborLine } from './lines';
import { resetCodes, updateNode, uid } from './tree';
import { milestonesOf, monthDate, updateMilestone } from './revenue';
import { ymOf } from './dates';

/** PS tablosundaki bir satırı tanımlar (Excel düzeni; sütun 0-13 sabit, 14+ aylar). */
export interface PsRowRef {
  type: 'node' | 'labor' | 'expense' | 'milestone';
  id: string;
}

/** 14 Excel sütunu + 2 salt okunur tarih sütunu (Başlangıç/Bitiş) */
export const PS_MONTH_COL = 16;

export const trKey = (s: string) =>
  s
    .trim()
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ç/g, 'c')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ğ/g, 'g');

/** "1.500,50", "1,500.50", "1500,5", "1 500" gibi biçimleri sayıya çevirir. */
export function parsePasteNumber(text: string): number | undefined {
  let t = text.replace(/\s|\u00a0/g, '').replace(/[^\d.,\-+]/g, '');
  if (!t || t === '-' || t === '+') return undefined;
  const lastDot = t.lastIndexOf('.');
  const lastComma = t.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? '.' : ',';
    t = dec === '.' ? t.replace(/,/g, '') : t.replace(/\./g, '').replace(',', '.');
  } else if (lastComma >= 0) {
    t = /^[-+]?\d{1,3}(,\d{3}){2,}$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  } else if (lastDot >= 0 && /^[-+]?\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, '');
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** gg.aa.yyyy ya da yyyy-aa-gg metnini ISO tarihe çevirir. */
export function parsePasteDate(text: string): string | undefined {
  const s = text.trim();
  const tr = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s);
  if (tr) {
    const [, d, m, y] = tr;
    const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    const dt = new Date(`${iso}T00:00:00Z`);
    return Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== iso ? undefined : iso;
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
}

/** Panodaki metni (Excel'den kopyalanan sekmeli/satırlı) hücre matrisine böler. */
export function parseClipboardGrid(text: string): string[][] {
  const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  return rows.map((r) => r.split('\t').map((c) => (c.length >= 2 && c.startsWith('"') && c.endsWith('"') ? c.slice(1, -1).replace(/""/g, '"') : c)));
}

/**
 * Bir PS tablosu hücresine metin yazar (yapıştırma ve toplu düzenleme için).
 * Düzenlenemeyen hücreler (örn. sabit ÖB, türetilen para birimi) sessizce atlanır.
 * `costMonthly`: satırın mevcut hesaplanmış aylık dağılımı (elle girişe geçerken korunur).
 */
export function applyPsCell(p: Project, row: PsRowRef, col: number, text: string, months: YearMonth[], costMonthly: Record<YearMonth, number>): Project {
  const t = text.trim();
  const num = parsePasteNumber(t);

  if (row.type === 'node') {
    const n = p.nodes.find((x) => x.id === row.id);
    if (!n) return p;
    if (col === 0 && n.kind === 'wbs') return t ? updateNode(p, n.id, { code: t, codeManual: true }) : resetCodes(p, n.id);
    if (col === 1) return t ? updateNode(p, n.id, { name: t }) : p;
    if (n.kind !== 'task') return p;
    if (col === 3) {
      const k = trKey(t);
      if (k.startsWith('is')) return updateNode(p, n.id, { taskType: 'labor' });
      if (k.startsWith('mas')) return updateNode(p, n.id, { taskType: 'expense' });
      return p;
    }
    if (col === 4 && num !== undefined) return updateNode(p, n.id, { durationDays: Math.max(1, Math.round(num)) });
    return p;
  }

  if (row.type === 'labor') {
    const l = p.laborLines.find((x) => x.id === row.id);
    if (!l) return p;
    if (col === 1 && t) {
      const found = p.resources.find((r) => trKey(r.name) === trKey(t));
      if (found) return updateLaborLine(p, l.id, { resourceId: found.id });
      const cur = p.resources.find((r) => r.id === l.resourceId);
      const laborTypeId = cur?.laborTypeId ?? p.laborTypes[0]?.id;
      if (!laborTypeId) return p;
      const id = uid('r');
      return updateLaborLine({ ...p, resources: [...p.resources, { id, name: t, laborTypeId, hoursPerDay: cur?.hoursPerDay ?? 8 }] }, l.id, { resourceId: id });
    }
    if (col === 4) return num === undefined ? (t === '' ? updateLaborLine(p, l.id, { sapDuration: undefined }) : p) : updateLaborLine(p, l.id, { sapDuration: Math.max(0, num) || undefined });
    if (col === 6 && num !== undefined) return updateLaborLine(p, l.id, { workHours: Math.max(0, num) });
    if (col === 9 && t) {
      const lt = p.laborTypes.find((x) => trKey(x.code) === trKey(t));
      if (!lt) return p;
      return { ...p, resources: p.resources.map((r) => (r.id === l.resourceId ? { ...r, laborTypeId: lt.id } : r)) };
    }
    if (col === 13 && num !== undefined) {
      const base = effectiveRate(p, p.resources.find((r) => r.id === l.resourceId)).rate;
      return updateLaborLine(p, l.id, { rateOverride: num === base ? undefined : Math.max(0, num) });
    }
    if (col >= PS_MONTH_COL) return monthEdit(p, 'labor', l.id, months[col - PS_MONTH_COL], t, num, l.distribution, costMonthly);
    return p;
  }

  if (row.type === 'milestone') {
    const m = milestonesOf(p).find((x) => x.id === row.id);
    if (!m) return p;
    if (col === 1) return updateMilestone(p, m.id, { name: t });
    if (col === 10) {
      const cur = CURRENCIES.find((c) => c === t.toUpperCase());
      return cur ? updateMilestone(p, m.id, { currency: cur }) : p;
    }
    if (col === 14) {
      const d = parsePasteDate(t);
      return d ? updateMilestone(p, m.id, { date: d }) : p;
    }
    if (col >= PS_MONTH_COL) {
      const ym = months[col - PS_MONTH_COL];
      if (!ym || (num === undefined && t !== '')) return p;
      const v = Math.max(0, num ?? 0);
      if (ymOf(m.date) === ym) return updateMilestone(p, m.id, { amount: v });
      return v > 0 ? updateMilestone(p, m.id, { amount: v, date: monthDate(ym, p) }) : p;
    }
    return p;
  }

  const l = p.expenseLines.find((x) => x.id === row.id);
  if (!l) return p;
  if (col === 1) return updateExpenseLine(p, l.id, { name: t });
  if (col === 2) return updateExpenseLine(p, l.id, { materialDesc: t });
  if (col === 4 && l.qtyInTaskCol && num !== undefined) return updateExpenseLine(p, l.id, { quantity: Math.max(0, num) });
  if (col === 5 && l.qtyInTaskCol && t) return updateExpenseLine(p, l.id, { unit: t });
  if (col === 8) {
    const named = updateExpenseLine(p, l.id, { expenseCode: t });
    return ensureExpenseType(named, t, l.name);
  }
  if (col === 10) {
    const cur = CURRENCIES.find((c) => c === t.toUpperCase());
    return cur ? updateExpenseLine(p, l.id, { currency: cur }) : p;
  }
  if (col === 11 && !l.qtyInTaskCol && num !== undefined) return updateExpenseLine(p, l.id, { quantity: Math.max(0, num) });
  if (col === 12 && t) return updateExpenseLine(p, l.id, { unit: t });
  if (col === 13 && num !== undefined) return updateExpenseLine(p, l.id, { unitPrice: Math.max(0, num) });
  if (col >= PS_MONTH_COL) return monthEdit(p, 'expense', l.id, months[col - PS_MONTH_COL], t, num, l.distribution, costMonthly);
  return p;
}

export function monthEdit(
  p: Project,
  kind: 'labor' | 'expense',
  id: string,
  ym: YearMonth | undefined,
  t: string,
  num: number | undefined,
  dist: { mode: string; values?: Record<YearMonth, number> },
  costMonthly: Record<YearMonth, number>,
): Project {
  if (!ym) return p;
  const value = t === '' ? 0 : num;
  if (value === undefined) return p;
  const current = dist.mode === 'manual' && dist.values ? dist.values : costMonthly;
  return setLineMonth(p, kind, id, ym, Math.max(0, value), current);
}
