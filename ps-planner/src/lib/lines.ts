import type { ExpenseLine, LaborLine, Project, YearMonth } from '../types';
import { normalizeStart, workdaysBetween } from './dates';
import { expandChain, uid } from './tree';

export type LineKind = 'labor' | 'expense';

export function newExpenseLine(ownerId: string, currency = 'TRY'): ExpenseLine {
  return {
    id: uid('e'),
    ownerId,
    name: '',
    materialDesc: '',
    expenseCode: '',
    quantity: 1,
    unit: 'ADT',
    unitPrice: 0,
    currency,
    distribution: { mode: 'task' },
  };
}

/** Kaynak yoksa null döner (önce Kaynaklar sekmesinden personel eklenmeli). */
export function addLaborLine(p: Project, ownerId: string, resourceId?: string): { project: Project; id: string } | null {
  const r = p.resources.find((x) => x.id === resourceId) ?? p.resources[0];
  if (!r) return null;
  const line: LaborLine = { id: uid('l'), ownerId, resourceId: r.id, workHours: 40, distribution: { mode: 'task' } };
  return { project: expandChain({ ...p, laborLines: [...p.laborLines, line] }, ownerId), id: line.id };
}

export function addExpenseLine(p: Project, ownerId: string): { project: Project; id: string } {
  const line = newExpenseLine(ownerId, p.baseCurrency);
  return { project: expandChain({ ...p, expenseLines: [...p.expenseLines, line] }, ownerId), id: line.id };
}

/**
 * Masraf task'ının tek ve task ile aynı adlı (ya da adsız) masraf satırı Plan tablosunda ayrı satır olarak gösterilmez;
 * değerleri task satırında görünür/düzenlenir. İkinci bir kalem eklenince ya da satır adı değişince alt satırlar görünür.
 */
export function mergedExpenseLines(p: Project): Map<string, ExpenseLine> {
  const out = new Map<string, ExpenseLine>();
  const byOwner = new Map<string, ExpenseLine[]>();
  for (const l of p.expenseLines) (byOwner.get(l.ownerId) ?? byOwner.set(l.ownerId, []).get(l.ownerId)!).push(l);
  for (const n of p.nodes) {
    if (n.kind !== 'task' || n.taskType !== 'expense') continue;
    const ls = byOwner.get(n.id);
    if (ls?.length === 1 && (ls[0].name === '' || ls[0].name === n.name) && !p.laborLines.some((x) => x.ownerId === n.id)) out.set(n.id, ls[0]);
  }
  return out;
}

/** Masraf task'ına doğrudan masraf girişi: task'ın henüz masraf satırı yoksa ilk satır oluşturulur ve `patch` uygulanır. */
export function addTaskExpenseLine(p: Project, taskId: string, patch: Partial<ExpenseLine>): { project: Project; id: string } {
  const existing = p.expenseLines.find((l) => l.ownerId === taskId);
  if (existing) return { project: updateExpenseLine(p, existing.id, patch), id: existing.id };
  const r = addExpenseLine(p, taskId);
  const task = p.nodes.find((n) => n.id === taskId);
  return { project: updateExpenseLine(r.project, r.id, { name: task?.name ?? '', ...patch }), id: r.id };
}

export function updateLaborLine(p: Project, id: string, patch: Partial<LaborLine>): Project {
  return { ...p, laborLines: p.laborLines.map((x) => (x.id === id ? { ...x, ...patch } : x)) };
}

export function updateExpenseLine(p: Project, id: string, patch: Partial<ExpenseLine>): Project {
  return { ...p, expenseLines: p.expenseLines.map((x) => (x.id === id ? { ...x, ...patch } : x)) };
}

/**
 * Doğrudan WBS altındaki masraf satırının kendi tarih aralığını değiştirir. `current` satırın o anki (miras ya da kendi)
 * aralığıdır; `null` verilirse kendi tarihi silinir ve satır yeniden WBS aralığını izler.
 */
export function setExpenseSpan(
  p: Project,
  id: string,
  current: { start: string; end: string } | undefined,
  patch: { start?: string; end?: string; duration?: number } | null,
): Project {
  if (!patch) return updateExpenseLine(p, id, { start: undefined, durationDays: undefined });
  const l = p.expenseLines.find((x) => x.id === id);
  if (!l) return p;
  const start = normalizeStart(patch.start ?? l.start ?? current?.start ?? p.startDate, p.calendar);
  let dur = l.durationDays ?? (current ? workdaysBetween(current.start, current.end, p.calendar) : 1);
  if (patch.duration !== undefined) dur = patch.duration;
  else if (patch.end) dur = workdaysBetween(start, patch.end, p.calendar);
  return updateExpenseLine(p, id, { start, durationDays: Math.max(1, Math.round(dur)) });
}

export function deleteLine(p: Project, kind: LineKind, id: string): Project {
  return kind === 'labor' ? { ...p, laborLines: p.laborLines.filter((x) => x.id !== id) } : { ...p, expenseLines: p.expenseLines.filter((x) => x.id !== id) };
}

function reorder<T extends { id: string; ownerId: string }>(arr: T[], id: string, dir: -1 | 1): T[] {
  const cur = arr.find((x) => x.id === id);
  if (!cur) return arr;
  const same = arr.filter((x) => x.ownerId === cur.ownerId);
  const i = same.findIndex((x) => x.id === id);
  const other = same[i + dir];
  if (!other) return arr;
  const a = arr.findIndex((x) => x.id === id);
  const b = arr.findIndex((x) => x.id === other.id);
  const out = [...arr];
  [out[a], out[b]] = [out[b], out[a]];
  return out;
}

/** Satırı aynı üst düğümün diğer satırlarına göre bir yukarı (-1) ya da aşağı (+1) taşır. */
export function moveLine(p: Project, kind: LineKind, id: string, dir: -1 | 1): Project {
  return kind === 'labor' ? { ...p, laborLines: reorder(p.laborLines, id, dir) } : { ...p, expenseLines: reorder(p.expenseLines, id, dir) };
}

export function canMoveLine(p: Project, kind: LineKind, id: string, dir: -1 | 1): boolean {
  const arr: { id: string; ownerId: string }[] = kind === 'labor' ? p.laborLines : p.expenseLines;
  const cur = arr.find((x) => x.id === id);
  if (!cur) return false;
  const same = arr.filter((x) => x.ownerId === cur.ownerId);
  const i = same.findIndex((x) => x.id === id);
  return !!same[i + dir];
}

/** Satırı başka bir WBS/task'ın altına taşır; aynı türden `beforeId` verilirse onun önüne koyar. */
export function moveLineTo(p: Project, kind: LineKind, id: string, ownerId: string, beforeId: string | null = null): Project {
  if (!p.nodes.some((n) => n.id === ownerId)) return p;
  const place = <T extends { id: string; ownerId: string }>(arr: T[]): T[] => {
    const cur = arr.find((x) => x.id === id);
    if (!cur || id === beforeId) return arr;
    const rest = arr.filter((x) => x.id !== id);
    let at = beforeId ? rest.findIndex((x) => x.id === beforeId) : -1;
    if (at < 0) at = rest.length;
    const toTask = p.nodes.find((n) => n.id === ownerId)?.kind === 'task';
    // Kendi tarihi yalnızca doğrudan WBS altındaki masraf satırında anlamlıdır
    const moved = (toTask ? { ...cur, ownerId, start: undefined, durationDays: undefined } : { ...cur, ownerId }) as T;
    rest.splice(at, 0, moved);
    return rest;
  };
  const next = kind === 'labor' ? { ...p, laborLines: place(p.laborLines) } : { ...p, expenseLines: place(p.expenseLines) };
  return expandChain(next, ownerId);
}

/** Aylık hücreyi elle değiştirir: satırın dağıtımı "elle girilen"e geçer, diğer aylar korunur. */
export function setLineMonth(p: Project, kind: LineKind, id: string, ym: YearMonth, value: number, currentMonthly: Record<YearMonth, number>): Project {
  const values: Record<YearMonth, number> = { ...currentMonthly };
  if (value) values[ym] = value;
  else delete values[ym];
  const distribution = { mode: 'manual' as const, values };
  return kind === 'labor' ? updateLaborLine(p, id, { distribution }) : updateExpenseLine(p, id, { distribution });
}

/** Masraf çeşidi katalogda yoksa ekler (Masraflar sekmesiyle tutarlı kalır). */
export function ensureExpenseType(p: Project, code: string, name: string): Project {
  const c = code.trim();
  if (!c || p.expenseTypes.some((t) => t.code === c)) return p;
  return { ...p, expenseTypes: [...p.expenseTypes, { id: uid('x'), code: c, name: name.trim() || c }] };
}

/** Ay aralığını genişletir (PS tablosunda yeni aylık sütun açmak için). */
export function extendMonthRange(p: Project, months: YearMonth[], side: 'start' | 'end', shift: (ym: YearMonth, n: number) => YearMonth): Project {
  const first = months[0];
  const last = months[months.length - 1];
  const start = side === 'start' ? shift(first, -1) : first;
  const end = side === 'end' ? shift(last, 1) : last;
  return { ...p, monthRange: { start, end } };
}
