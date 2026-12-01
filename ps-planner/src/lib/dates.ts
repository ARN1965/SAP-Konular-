import type { Calendar, ISODate, YearMonth } from '../types';

const DAY_MS = 86400000;

export function toDayNum(iso: ISODate): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function fromDayNum(n: number): ISODate {
  const dt = new Date(n * DAY_MS);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function todayISO(): ISODate {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

/** 0 = Pazar ... 6 = Cumartesi */
export function weekday(n: number): number {
  return (((n + 4) % 7) + 7) % 7; // 1970-01-01 Perşembe
}

export function isWorkday(n: number, cal: Calendar): boolean {
  if (cal === 'cal7') return true;
  const w = weekday(n);
  return w !== 0 && w !== 6;
}

/** Tatil gününe denk gelen başlangıcı sonraki iş gününe taşır. */
export function normalizeStart(iso: ISODate, cal: Calendar): ISODate {
  let n = toDayNum(iso);
  while (!isWorkday(n, cal)) n++;
  return fromDayNum(n);
}

/** Başlangıçtan itibaren `duration` iş günü süren görevin son günü (dahil). */
export function endDate(start: ISODate, duration: number, cal: Calendar): ISODate {
  let n = toDayNum(normalizeStart(start, cal));
  let left = Math.max(1, Math.round(duration)) - 1;
  while (left > 0) {
    n++;
    if (isWorkday(n, cal)) left--;
  }
  return fromDayNum(n);
}

/** `end` günü biten, `duration` iş günü süren görevin başlangıcı. */
export function startFromEnd(end: ISODate, duration: number, cal: Calendar): ISODate {
  let n = toDayNum(end);
  while (!isWorkday(n, cal)) n--;
  let left = Math.max(1, Math.round(duration)) - 1;
  while (left > 0) {
    n--;
    if (isWorkday(n, cal)) left--;
  }
  return fromDayNum(n);
}

/** İki tarih arasındaki (uçlar dahil) iş günü sayısı, en az 1. */
export function workdaysBetween(start: ISODate, end: ISODate, cal: Calendar): number {
  const a = toDayNum(start);
  const b = toDayNum(end);
  if (b < a) return 1;
  let c = 0;
  for (let n = a; n <= b; n++) if (isWorkday(n, cal)) c++;
  return Math.max(1, c);
}

/** `days` iş günü sonrası (negatif olabilir). */
export function addWorkdays(iso: ISODate, days: number, cal: Calendar): ISODate {
  let n = toDayNum(iso);
  const step = days >= 0 ? 1 : -1;
  let left = Math.abs(days);
  while (left > 0) {
    n += step;
    if (isWorkday(n, cal)) left--;
  }
  return fromDayNum(n);
}

export function addDays(iso: ISODate, days: number): ISODate {
  return fromDayNum(toDayNum(iso) + days);
}

export function maxDate(a: ISODate, b: ISODate): ISODate {
  return a >= b ? a : b;
}
export function minDate(a: ISODate, b: ISODate): ISODate {
  return a <= b ? a : b;
}

export function ymOf(iso: ISODate): YearMonth {
  return iso.slice(0, 7);
}

export function ymIndex(ym: YearMonth): number {
  const [y, m] = ym.split('-').map(Number);
  return y * 12 + (m - 1);
}
export function ymFromIndex(i: number): YearMonth {
  const y = Math.floor(i / 12);
  return `${y}-${String((i % 12) + 1).padStart(2, '0')}`;
}
export function addMonths(ym: YearMonth, n: number): YearMonth {
  return ymFromIndex(ymIndex(ym) + n);
}
export function monthsBetween(start: YearMonth, end: YearMonth): YearMonth[] {
  const out: YearMonth[] = [];
  for (let i = ymIndex(start); i <= ymIndex(end); i++) out.push(ymFromIndex(i));
  return out;
}
export function firstOfMonth(ym: YearMonth): ISODate {
  return `${ym}-01`;
}
export function lastOfMonth(ym: YearMonth): ISODate {
  return fromDayNum(toDayNum(firstOfMonth(addMonths(ym, 1))) - 1);
}

/** Excel seri tarihi (1900 sistemi) -> 'YYYY-MM-DD' */
export function excelSerialToISO(serial: number): ISODate {
  return fromDayNum(Math.floor(serial) - 25569);
}
export function isoToExcelSerial(iso: ISODate): number {
  return toDayNum(iso) + 25569;
}

const MONTHS_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
export function monthLabel(ym: YearMonth): string {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTHS_TR[m - 1]} ${y}`;
}
export function monthShort(m: number): string {
  return MONTHS_TR[m - 1];
}

export function formatDateTR(iso: ISODate): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}
