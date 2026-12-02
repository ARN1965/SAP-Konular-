import type { Currency, ISODate, Project, TimesheetEntry, YearMonth } from '../types';
import { distributeLine, effectiveRate, laborLinePlanned, toBase, type CostResult, type Money, type MonthlyMoney } from './calc';
import { firstOfMonth, fromDayNum, lastOfMonth, toDayNum, weekday, workdaysBetween, ymOf } from './dates';
import type { Span } from './schedule';
import { addTask, addWbs, ancestorIds, flatten, getNode, rootNode, uid } from './tree';
import { addLaborLine } from './lines';
import { parsePasteNumber } from './psTable';

export const DEFAULT_LIMIT = 12;
export const DEFAULT_DAY_HOURS = 8;
export const dayHoursOf = (p: Project) => p.timesheetDayHours ?? DEFAULT_DAY_HOURS;
/** Gerçekleşen, planın bu oranını aşarsa "sapma" olarak işaretlenir. */
export const OVERRUN_RATIO = 1.1;
export const MAX_DAY_HOURS = 24;

export const lockKey = (resourceId: string, ym: YearMonth) => `${resourceId}|${ym}`;
export const entriesOf = (p: Project): TimesheetEntry[] => p.timesheet ?? [];
export const limitOf = (p: Project) => p.timesheetLimit ?? DEFAULT_LIMIT;
export const isLocked = (p: Project, resourceId: string, ym: YearMonth) => !!p.timesheetLocks?.includes(lockKey(resourceId, ym));
export const isHoliday = (p: Project, date: ISODate) => !!p.holidays?.includes(date);

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Eski/eksik dosyalardaki timesheet alanlarını güvenli varsayılanlara getirir; kaynağı/task'ı olmayan kayıtları atar. */
export function normalizeTimesheet(p: Project): Pick<Project, 'timesheet' | 'timesheetLocks' | 'holidays' | 'timesheetLimit' | 'timesheetDayHours'> {
  const ids = new Set(p.nodes.map((n) => n.id));
  const res = new Set((p.resources ?? []).map((r) => r.id));
  const out: ReturnType<typeof normalizeTimesheet> = {
    timesheet: (p.timesheet ?? []).filter((e) => e && res.has(e.resourceId) && ids.has(e.ownerId) && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.hours > 0),
    timesheetLocks: (p.timesheetLocks ?? []).filter((k) => res.has(k.split('|')[0])),
    holidays: p.holidays ?? [],
  };
  if (p.timesheetLimit !== undefined) out.timesheetLimit = p.timesheetLimit;
  if (p.timesheetDayHours !== undefined) out.timesheetDayHours = p.timesheetDayHours;
  return out;
}

export function setLocked(p: Project, resourceId: string, ym: YearMonth, locked: boolean): Project {
  const key = lockKey(resourceId, ym);
  const cur = p.timesheetLocks ?? [];
  if (locked === cur.includes(key)) return p;
  return { ...p, timesheetLocks: locked ? [...cur, key] : cur.filter((k) => k !== key) };
}

export function toggleHoliday(p: Project, date: ISODate): Project {
  const cur = p.holidays ?? [];
  return { ...p, holidays: cur.includes(date) ? cur.filter((d) => d !== date) : [...cur, date].sort() };
}

/** Bir hücreye saat yazar. 0 (veya boş) kaydı siler. Kilitli ayda değişiklik yapmaz (aynı projeyi döndürür). */
export function setHours(p: Project, resourceId: string, ownerId: string, date: ISODate, hours: number, note?: string): Project {
  if (isLocked(p, resourceId, ymOf(date))) return p;
  const h = Math.min(MAX_DAY_HOURS, Math.max(0, round2(Number.isFinite(hours) ? hours : 0)));
  const list = entriesOf(p);
  const i = list.findIndex((e) => e.resourceId === resourceId && e.ownerId === ownerId && e.date === date);
  if (i < 0) {
    if (h <= 0) return p;
    const e: TimesheetEntry = { id: uid('ts'), resourceId, ownerId, date, hours: h };
    if (note) e.note = note;
    return { ...p, timesheet: [...list, e] };
  }
  if (h <= 0) return { ...p, timesheet: list.filter((_, k) => k !== i) };
  if (list[i].hours === h && note === undefined) return p;
  const next = { ...list[i], hours: h };
  if (note !== undefined) {
    if (note) next.note = note;
    else delete next.note;
  }
  return { ...p, timesheet: list.map((e, k) => (k === i ? next : e)) };
}

export function setNote(p: Project, resourceId: string, ownerId: string, date: ISODate, note: string): Project {
  if (isLocked(p, resourceId, ymOf(date))) return p;
  const list = entriesOf(p);
  const i = list.findIndex((e) => e.resourceId === resourceId && e.ownerId === ownerId && e.date === date);
  if (i < 0) return p;
  const next = { ...list[i] };
  if (note) next.note = note;
  else delete next.note;
  return { ...p, timesheet: list.map((e, k) => (k === i ? next : e)) };
}

export interface PasteResult {
  project: Project;
  applied: number;
  invalid: number;
  locked: number;
  outside: number;
}

/** Excel'den yapıştırılan saat bloğunu (satır = task, sütun = gün) uygular. */
export function pasteHours(
  p: Project,
  rows: { resourceId: string; ownerId: string }[],
  dates: ISODate[],
  grid: string[][],
  row0: number,
  col0: number,
): PasteResult {
  let cur = p;
  const r: PasteResult = { project: p, applied: 0, invalid: 0, locked: 0, outside: 0 };
  grid.forEach((line, ri) =>
    line.forEach((text, ci) => {
      const row = rows[row0 + ri];
      const date = dates[col0 + ci];
      if (!row || !date) {
        r.outside++;
        return;
      }
      const t = text.trim();
      const h = t === '' ? 0 : parsePasteNumber(t);
      if (h === undefined || h < 0) {
        r.invalid++;
        return;
      }
      if (isLocked(cur, row.resourceId, ymOf(date))) {
        r.locked++;
        return;
      }
      const next = setHours(cur, row.resourceId, row.ownerId, date, h);
      if (next !== cur) r.applied++;
      cur = next;
    }),
  );
  r.project = cur;
  return r;
}

/** Kaynağa planlanmış (işçilik satırı olan) düğümler ve toplam planlanan saat. */
export function plannedOwners(p: Project, resourceId: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of p.laborLines) if (l.resourceId === resourceId) out.set(l.ownerId, (out.get(l.ownerId) ?? 0) + l.workHours);
  return out;
}

/** Plandaki saatlik ücret (satırda özel ücret varsa o, yoksa kaynak/işçilik türü ücreti). */
export function ownerRate(p: Project, resourceId: string, ownerId: string): { rate: number; currency: Currency } {
  const r = p.resources.find((x) => x.id === resourceId);
  const base = effectiveRate(p, r);
  const line = p.laborLines.find((l) => l.resourceId === resourceId && l.ownerId === ownerId);
  return { rate: line?.rateOverride ?? base.rate, currency: base.currency };
}

export interface NodeActual {
  hours: number;
  cost: Money;
  monthlyCost: MonthlyMoney;
  monthlyHours: Record<YearMonth, number>;
}

export interface Actuals {
  /** "kaynak|düğüm" -> toplam saat / maliyet. */
  byResOwner: Map<string, { hours: number; cost: number; currency: Currency }>;
  /** Düğüm (alt düğümlerden yukarı toplanmış). */
  nodes: Map<string, NodeActual>;
  /** "kaynak|tarih" -> o günün toplam saati. */
  byResDay: Map<string, number>;
  totalHours: number;
}

export function computeActuals(p: Project): Actuals {
  const out: Actuals = { byResOwner: new Map(), nodes: new Map(), byResDay: new Map(), totalHours: 0 };
  const node = (id: string) => {
    let n = out.nodes.get(id);
    if (!n) out.nodes.set(id, (n = { hours: 0, cost: {}, monthlyCost: {}, monthlyHours: {} }));
    return n;
  };
  for (const e of entriesOf(p)) {
    if (!p.resources.some((r) => r.id === e.resourceId) || !getNode(p, e.ownerId)) continue;
    const { rate, currency } = ownerRate(p, e.resourceId, e.ownerId);
    const cost = e.hours * rate;
    const ym = ymOf(e.date);
    const ro = out.byResOwner.get(`${e.resourceId}|${e.ownerId}`) ?? { hours: 0, cost: 0, currency };
    ro.hours += e.hours;
    ro.cost += cost;
    out.byResOwner.set(`${e.resourceId}|${e.ownerId}`, ro);
    const dk = `${e.resourceId}|${e.date}`;
    out.byResDay.set(dk, (out.byResDay.get(dk) ?? 0) + e.hours);
    out.totalHours += e.hours;
    for (const id of [e.ownerId, ...ancestorIds(p, e.ownerId)]) {
      const n = node(id);
      n.hours += e.hours;
      n.cost[currency] = (n.cost[currency] ?? 0) + cost;
      const mc = (n.monthlyCost[currency] ??= {});
      mc[ym] = (mc[ym] ?? 0) + cost;
      n.monthlyHours[ym] = (n.monthlyHours[ym] ?? 0) + e.hours;
    }
  }
  return out;
}

export const actualBase = (p: Project, m: Money) => Object.entries(m).reduce((a, [c, v]) => a + toBase(p, c, v), 0);
export const actualMonthBase = (p: Project, m: MonthlyMoney, ym: YearMonth) => Object.entries(m).reduce((a, [c, mm]) => a + toBase(p, c, mm[ym] ?? 0), 0);

/** Kaynak+düğüm için planlanan saatlerin aylık dağılımı (işçilik satırı dağıtımına göre). */
export function plannedMonthlyHours(p: Project, schedule: Map<string, Span>, resourceId: string, ownerId: string): Record<YearMonth, number> {
  const out: Record<YearMonth, number> = {};
  for (const l of p.laborLines) {
    if (l.resourceId !== resourceId || l.ownerId !== ownerId) continue;
    const { planned } = laborLinePlanned(p, l);
    const money = distributeLine(p, l.distribution, l.ownerId, planned, schedule);
    const hours = planned > 0 ? Object.fromEntries(Object.entries(money).map(([m, v]) => [m, (v * l.workHours) / planned])) : distributeLine(p, l.distribution.mode === 'manual' ? { mode: 'task' } : l.distribution, l.ownerId, l.workHours, schedule);
    for (const [m, v] of Object.entries(hours)) out[m] = (out[m] ?? 0) + v;
  }
  return out;
}

export interface MonthRow {
  ownerId: string;
  offPlan: boolean;
  plannedTotal: number;
  plannedMonth: number;
  actualTotal: number;
  actualMonth: number;
  cost: number;
  currency: Currency;
}

/** Kaynağın seçili aydaki satırları: planlı düğümler + o ay girişi olan veya elle eklenen plan dışı düğümler; ağaç sırasıyla. */
export function monthRows(p: Project, cost: CostResult, actuals: Actuals, resourceId: string, ym: YearMonth, extra: string[] = []): MonthRow[] {
  const planned = plannedOwners(p, resourceId);
  const ids = new Set<string>(planned.keys());
  const monthHours = new Map<string, number>();
  for (const e of entriesOf(p)) {
    if (e.resourceId !== resourceId || !getNode(p, e.ownerId)) continue;
    if (ymOf(e.date) === ym) monthHours.set(e.ownerId, (monthHours.get(e.ownerId) ?? 0) + e.hours);
  }
  monthHours.forEach((_, id) => ids.add(id));
  extra.forEach((id) => getNode(p, id) && ids.add(id));
  const order = new Map(flatten(p, true).map((r, i) => [r.node.id, i]));
  return [...ids]
    .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
    .map((ownerId) => {
      const ro = actuals.byResOwner.get(`${resourceId}|${ownerId}`);
      const pm = plannedMonthlyHours(p, cost.schedule, resourceId, ownerId)[ym] ?? 0;
      return {
        ownerId,
        offPlan: !planned.has(ownerId),
        plannedTotal: planned.get(ownerId) ?? 0,
        plannedMonth: round2(pm),
        actualTotal: ro?.hours ?? 0,
        actualMonth: monthHours.get(ownerId) ?? 0,
        cost: ro?.cost ?? 0,
        currency: ro?.currency ?? ownerRate(p, resourceId, ownerId).currency,
      };
    });
}

/** Task tarih aralığı dışındaki gün mü? (WBS için alt task'ların toplam aralığı) */
export function outsideSpan(schedule: Map<string, Span>, ownerId: string, date: ISODate): boolean {
  const sp = schedule.get(ownerId);
  if (!sp) return false;
  const d = toDayNum(date);
  return d < toDayNum(sp.start) || d > toDayNum(sp.end);
}

export const overrun = (actual: number, planned: number) => actual > 0 && actual > planned * OVERRUN_RATIO + 1e-9;

/** Excel/CATS düz listesi için satırlar. */
export interface TimesheetFlatRow {
  resource: string;
  wbs: string;
  task: string;
  date: ISODate;
  hours: number;
  laborType: string;
  note: string;
  offPlan: boolean;
  entry: TimesheetEntry;
}

export function flatRows(p: Project, filter?: { month?: YearMonth; resourceId?: string }): TimesheetFlatRow[] {
  const order = new Map(flatten(p, true).map((r, i) => [r.node.id, i]));
  const planned = new Map<string, Set<string>>();
  for (const l of p.laborLines) {
    if (!planned.has(l.resourceId)) planned.set(l.resourceId, new Set());
    planned.get(l.resourceId)!.add(l.ownerId);
  }
  const rows: TimesheetFlatRow[] = [];
  for (const e of entriesOf(p)) {
    const res = p.resources.find((r) => r.id === e.resourceId);
    const n = getNode(p, e.ownerId);
    if (!res || !n) continue;
    if (filter?.month && ymOf(e.date) !== filter.month) continue;
    if (filter?.resourceId && e.resourceId !== filter.resourceId) continue;
    const parent = n.kind === 'task' ? getNode(p, n.parentId) : n;
    rows.push({
      resource: res.name,
      wbs: parent && parent.kind === 'wbs' ? parent.code : '',
      task: n.kind === 'task' ? n.name : '',
      date: e.date,
      hours: e.hours,
      laborType: p.laborTypes.find((t) => t.id === res.laborTypeId)?.code ?? '',
      note: e.note ?? '',
      offPlan: !planned.get(e.resourceId)?.has(e.ownerId),
      entry: e,
    });
  }
  const ri = new Map(p.resources.map((r, i) => [r.id, i]));
  return rows.sort(
    (a, b) =>
      (ri.get(a.entry.resourceId) ?? 0) - (ri.get(b.entry.resourceId) ?? 0) ||
      (order.get(a.entry.ownerId) ?? 0) - (order.get(b.entry.ownerId) ?? 0) ||
      a.date.localeCompare(b.date),
  );
}

const STEP = 0.25;

export interface SuggestOptions {
  /** `${ownerId}|${date}` — kullanıcının "0" dediği (öneri istemediği) günler. */
  skip?: Set<string>;
  /** true ise bu ayda planlı satırlardaki mevcut girişler yok sayılır (yeniden doldurma). */
  overwrite?: boolean;
}

/**
 * Plana göre günlük saat önerisi (kaydedilmez). Task tarih aralığındaki iş günlerine (hafta sonu/tatil hariç)
 * günlük `dayHoursOf(p)` saat dağıtılır; aynı gün birden çok task aktifse kalan plan saatiyle orantılı paylaşılır,
 * günlük toplam üst sınırı aşmaz. Her task için seçili ayın planlanan saati (aylık dağılım) bütçedir; bütçe bitince
 * (veya toplam planın kalanı bitince) durur. Gerçek girişler hem günlük kapasiteden hem bütçeden düşülür. Anahtar: `${ownerId}|${date}` (yalnızca seçili ay).
 */
export function suggestHours(p: Project, schedule: Map<string, Span>, resourceId: string, ym: YearMonth, opts: SuggestOptions = {}): Map<string, number> {
  const out = new Map<string, number>();
  const planned = plannedOwners(p, resourceId);
  const cap0 = dayHoursOf(p);
  const last = toDayNum(lastOfMonth(ym));
  const monthStart = toDayNum(firstOfMonth(ym));
  const real = new Map<string, number>();
  const realDay = new Map<string, number>();
  const before = new Map<string, number>();
  for (const e of entriesOf(p)) {
    if (e.resourceId !== resourceId) continue;
    if (opts.overwrite && ymOf(e.date) === ym && planned.has(e.ownerId)) continue;
    const d = toDayNum(e.date);
    if (d > last) continue;
    if (d < monthStart) {
      before.set(e.ownerId, (before.get(e.ownerId) ?? 0) + e.hours);
      continue;
    }
    real.set(`${e.ownerId}|${e.date}`, e.hours);
    realDay.set(e.date, (realDay.get(e.date) ?? 0) + e.hours);
  }
  // Ay bütçesi: o ayın planlanan saati, toplam plandan önceki aylarda girilenler düşülmüş kalanı aşamaz.
  const owners: { id: string; rem: number; s: number; e: number }[] = [];
  for (const [id, plan] of planned) {
    const sp = schedule.get(id);
    if (!sp || plan <= 0) continue;
    const monthPlan = round2(plannedMonthlyHours(p, schedule, resourceId, id)[ym] ?? 0);
    const rem = Math.min(monthPlan, plan - (before.get(id) ?? 0));
    if (rem <= 1e-9) continue;
    owners.push({ id, rem, s: toDayNum(sp.start), e: toDayNum(sp.end) });
  }
  if (!owners.length) return out;
  for (let d = monthStart; d <= last; d++) {
    const date = fromDayNum(d);
    for (const o of owners) o.rem -= real.get(`${o.id}|${date}`) ?? 0;
    const wd = weekday(d);
    if (wd === 0 || wd === 6 || isHoliday(p, date)) continue;
    const cap = cap0 - (realDay.get(date) ?? 0);
    const active = owners.filter((o) => d >= o.s && d <= o.e && o.rem > 1e-9 && !real.has(`${o.id}|${date}`) && !opts.skip?.has(`${o.id}|${date}`));
    if (cap <= 1e-9 || !active.length) continue;
    const w = active.reduce((a, o) => a + o.rem, 0);
    const give = new Map<string, number>();
    if (cap >= w - 1e-9) active.forEach((o) => give.set(o.id, o.rem));
    else {
      const shares = active.map((o) => ({ o, share: (cap * o.rem) / w }));
      let left = cap;
      for (const x of shares) {
        const q = Math.floor(x.share / STEP + 1e-9) * STEP;
        give.set(x.o.id, q);
        left -= q;
      }
      for (const x of [...shares].sort((a, b) => b.share - (give.get(b.o.id) ?? 0) - (a.share - (give.get(a.o.id) ?? 0)))) {
        if (left < 1e-9) break;
        const add = Math.min(STEP, left, x.o.rem - (give.get(x.o.id) ?? 0));
        if (add <= 1e-9) continue;
        give.set(x.o.id, (give.get(x.o.id) ?? 0) + add);
        left -= add;
      }
    }
    for (const o of active) {
      const g = round2(give.get(o.id) ?? 0);
      if (g <= 0) continue;
      o.rem -= g;
      if (ymOf(date) === ym) out.set(`${o.id}|${date}`, g);
    }
  }
  return out;
}

export interface FillResult {
  project: Project;
  applied: number;
  /** overwrite=true iken silinen mevcut giriş sayısı. */
  replaced: number;
}

/** Önerileri gerçek girişe çevirir. Varsayılan: yalnızca boş hücreler; overwrite: ayın planlı satırları plana göre yeniden doldurulur. Kilitli ayda değişiklik yapmaz. */
export function fillSuggestions(p: Project, schedule: Map<string, Span>, resourceId: string, ym: YearMonth, opts: SuggestOptions = {}): FillResult {
  const res: FillResult = { project: p, applied: 0, replaced: 0 };
  if (isLocked(p, resourceId, ym)) return res;
  let cur = p;
  if (opts.overwrite) {
    const planned = plannedOwners(p, resourceId);
    const keep = entriesOf(p).filter((e) => !(e.resourceId === resourceId && ymOf(e.date) === ym && planned.has(e.ownerId)));
    res.replaced = entriesOf(p).length - keep.length;
    cur = { ...p, timesheet: keep };
  }
  for (const [k, h] of suggestHours(cur, schedule, resourceId, ym, { skip: opts.skip })) {
    const [ownerId, date] = k.split('|');
    const next = setHours(cur, resourceId, ownerId, date, h);
    if (next !== cur) res.applied++;
    cur = next;
  }
  res.project = cur;
  return res;
}

export interface NewTimesheetTask {
  resourceId: string;
  /** Mevcut WBS (newWbsName yoksa zorunlu). */
  wbsId?: string;
  /** Doluysa bu adla yeni WBS oluşturulur (üst: parentWbsId, yoksa kök). */
  newWbsName?: string;
  parentWbsId?: string;
  taskName: string;
  start: ISODate;
  end: ISODate;
}

export type NewTimesheetTaskResult = { project: Project; ownerId: string; wbsId: string; workHours: number } | { error: string };

/** Timesheet ekranından WBS (isteğe bağlı) + işçilik task'ı oluşturur ve bu personele atar; plan saati = iş günü × günlük saat. */
export function addTimesheetTask(p: Project, input: NewTimesheetTask): NewTimesheetTaskResult {
  const name = input.taskName.trim();
  if (!name) return { error: 'Task adı boş olamaz.' };
  if (!p.resources.some((r) => r.id === input.resourceId)) return { error: 'Personel bulunamadı.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.start) || !/^\d{4}-\d{2}-\d{2}$/.test(input.end)) return { error: 'Başlangıç ve bitiş tarihi girin.' };
  if (input.end < input.start) return { error: 'Bitiş tarihi başlangıçtan önce olamaz.' };
  let cur = p;
  let wbsId = input.wbsId ?? '';
  if (input.newWbsName?.trim()) {
    const parent = getNode(p, input.parentWbsId);
    const parentId = parent?.kind === 'wbs' ? parent.id : rootNode(p)?.id;
    if (!parentId) return { error: 'Üst WBS bulunamadı.' };
    const r = addWbs(cur, parentId, input.newWbsName.trim());
    cur = r.project;
    wbsId = r.id;
  } else if (getNode(p, wbsId)?.kind !== 'wbs') return { error: 'Bir WBS seçin veya yeni WBS adı girin.' };
  const days = Math.max(1, workdaysBetween(input.start, input.end, p.calendar));
  const t = addTask(cur, wbsId, { name, start: input.start, durationDays: days, taskType: 'labor' });
  cur = { ...t.project, nodes: t.project.nodes.map((n) => (n.id === t.id && n.kind === 'task' ? { ...n, fromTimesheet: true } : n)) };
  const workHours = round2(days * dayHoursOf(p));
  const l = addLaborLine(cur, t.id, input.resourceId);
  if (!l) return { error: 'İşçilik satırı eklenemedi.' };
  cur = { ...l.project, laborLines: l.project.laborLines.map((x) => (x.id === l.id ? { ...x, workHours } : x)) };
  return { project: cur, ownerId: t.id, wbsId, workHours };
}