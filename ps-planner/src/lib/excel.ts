import * as XLSX from 'xlsx';
import type {
  CurveKind,
  Distribution,
  ExpenseLine,
  ExpenseType,
  LaborLine,
  LaborType,
  MilestoneStatus,
  Project,
  Resource,
  TaskNode,
  TimesheetEntry,
  WbsNode,
  YearMonth,
  FxForecast,
} from '../types';
import { flatRows, limitOf } from './timesheet';
import {
  addDays,
  endDate,
  excelSerialToISO,
  firstOfMonth,
  isoToExcelSerial,
  lastOfMonth,
  monthLabel,
  monthsBetween,
  normalizeStart,
  workdaysBetween,
  ymIndex,
  ymOf,
} from './dates';
import { computeCosts, evenSplit, expenseLinePlanned, laborLinePlanned } from './calc';
import { APPR_LABEL, buildCostTables, buildPhaseBreakdown, costTableToRows, effectivePhases, fxNote, phaseSelectionText, visibleCostRows, type CostViewPref } from './costView';
import { MS_STATUS_LABEL, computeRevenue, milestonesOf, monthDate } from './revenue';
import { applyDependencies, computeSchedule, lineSpanKey } from './schedule';
import { childIndex, renumber, uid } from './tree';

// ---- SAP PS tablosu sütun düzeni (ekteki "PS-Tasarım.xlsx") ----
export const PS_HEADERS = [
  'WBS',
  'Tanımı',
  'Malzeme Tanımı',
  'Taks Tipi',
  'Task Süre',
  'ÖB',
  'Work',
  'ÖB',
  'Masraf Çeşidi',
  'İşçilik Türü',
  'Para Birimi',
  'Miktar',
  'ÖB',
  'Birim Fiyat',
];
const FIRST_MONTH_COL = PS_HEADERS.length; // O sütunu
const C = { wbs: 0, name: 1, mat: 2, type: 3, dur: 4, durUnit: 5, work: 6, workUnit: 7, expType: 8, laborType: 9, cur: 10, qty: 11, unit: 12, price: 13 };

export const SHEET_MAIN = 'PS Tasarım';
const SHEET_PLAN = 'Plan';
const SHEET_DEPS = 'Bağımlılıklar';
const SHEET_DIST = 'Dağıtım';
const SHEET_LDATES = 'Satır Tarihleri';
const SHEET_REV = 'Gelirler';
const SHEET_FX = 'Kurlar';
const CURVE_CODE: Record<CurveKind, string> = { front: 'ÖN', back: 'ARKA', bell: 'ÇAN', s: 'S', custom: 'ÖZEL' };
const SHEET_RES = 'Kaynaklar';
const SHEET_LT = 'İşçilik Türleri';
const SHEET_ET = 'Masraf Çeşitleri';
const SHEET_SET = 'Ayarlar';

type Cell = string | number | null | undefined;

const trKey = (s: unknown) =>
  String(s ?? '')
    .trim()
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ç/g, 'c')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ğ/g, 'g');

function str(v: Cell): string {
  return v === null || v === undefined ? '' : String(v).trim();
}
function num(v: Cell): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  const s = str(v);
  if (!s) return undefined;
  const n = Number(s.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
}
const round2 = (v: number) => Math.round(v * 100) / 100;

const TR_MONTHS: Record<string, number> = { oca: 1, sub: 2, mar: 3, nis: 4, may: 5, haz: 6, tem: 7, agu: 8, eyl: 9, eki: 10, kas: 11, ara: 12 };

/** Excel hücresinden 'YYYY-MM' (ay) çıkarır. */
export function parseMonthCell(v: Cell): YearMonth | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'number') return v > 20000 && v < 80000 ? ymOf(excelSerialToISO(v)) : undefined;
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}`;
  m = /^(\d{1,2})[./](\d{4})$/.exec(s);
  if (m) return `${m[2]}-${m[1].padStart(2, '0')}`;
  m = /^([A-Za-zÇĞİÖŞÜçğıöşü]{3})\D*(\d{2,4})$/.exec(s);
  if (m) {
    const mo = TR_MONTHS[trKey(m[1])];
    if (mo) return `${m[2].length === 2 ? 2000 + Number(m[2]) : m[2]}-${String(mo).padStart(2, '0')}`;
  }
  return undefined;
}

function parseDateCell(v: Cell): string | undefined {
  if (typeof v === 'number') return v > 20000 && v < 80000 ? excelSerialToISO(v) : undefined;
  const s = str(v);
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return undefined;
}

// ======================= DIŞA AKTARIM =======================

function sheetFromRows(rows: Cell[][], widths: number[]): XLSX.WorkSheet {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = widths.map((wch) => ({ wch }));
  return ws;
}

export const SHEET_TS = 'Timesheet';
const SHEET_TS_SET = 'Timesheet Ayarları';
const TS_HEADERS = ['Personel', 'WBS', 'Task', 'Tarih', 'Saat', 'İşçilik türü', 'Not', 'Plan dışı'];

/** Timesheet düz listesi (SAP CATS'e yüklemeye uygun: personel, WBS, task, tarih, saat). */
function timesheetSheet(p: Project, filter?: { month?: YearMonth; resourceId?: string }): XLSX.WorkSheet {
  const rows: Cell[][] = [TS_HEADERS];
  for (const r of flatRows(p, filter)) rows.push([r.resource, r.wbs, r.task, isoToExcelSerial(r.date), r.hours, r.laborType, r.note, r.offPlan ? 'Evet' : '']);
  const ws = sheetFromRows(rows, [24, 14, 32, 12, 8, 12, 30, 10]);
  for (let i = 1; i < rows.length; i++) {
    const c = ws[XLSX.utils.encode_cell({ r: i, c: 3 })];
    if (c) c.z = 'dd.mm.yyyy';
  }
  return ws;
}

/** Yalnızca timesheet düz listesini içeren çalışma kitabı (CATS yükleme dosyası). */
export function exportTimesheetXlsx(p: Project, filter?: { month?: YearMonth; resourceId?: string }): Uint8Array {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, timesheetSheet(p, filter), SHEET_TS);
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer);
}

export function exportToWorkbook(p: Project): XLSX.WorkBook {
  const cost = computeCosts(p);
  const idx = childIndex(p);
  const months = computeRevenue(p, cost).months;
  const revRows: Cell[][] = [['Satır no (PS Tasarım)', 'Tarih', 'Durum']];
  const header: Cell[] = [...PS_HEADERS, 'Toplam'];
  const rows: Cell[][] = [header];
  const planKeys = new Map<string, string>(); // node id -> anahtar
  const keyCount = new Map<string, number>();
  const wbsCodeOf = (id: string) => {
    const n = p.nodes.find((x) => x.id === id);
    return n && n.kind === 'wbs' ? n.code : '';
  };
  const planKey = (wbsCode: string, name: string) => {
    const base = `${wbsCode}|${name}`;
    const c = (keyCount.get(base) ?? 0) + 1;
    keyCount.set(base, c);
    return c === 1 ? base : `${base}#${c}`;
  };

  const monthCells = (lineId: string): Cell[] => {
    const lc = cost.lines.get(lineId);
    return months.map((m) => {
      const v = lc?.monthly[m];
      return v ? round2(v) : null;
    });
  };
  // O sütunu: satır toplamı (aylık sütunlar P'den başlar; içe aktarım her iki düzeni de okur)
  const blank = (): Cell[] => new Array(FIRST_MONTH_COL + 1).fill(null);
  const pushRow = (row: Cell[], cells: Cell[]) => {
    const s = cells.reduce<number>((a, v) => a + (typeof v === 'number' ? v : 0), 0);
    row[FIRST_MONTH_COL] = s ? round2(s) : null;
    rows.push([...row, ...cells]);
  };
  const distRows: Cell[][] = [['Satır no (PS Tasarım)', 'Yöntem', 'Eğri', 'İlk ay', 'Son ay', 'Ağırlıklar % (ay=yüzde;...)', 'Periyot (ay)', 'Ödeme sayısı']];
  const ldRows: Cell[][] = [['Satır no (PS Tasarım)', 'Başlangıç', 'Süre (iş günü)']];
  const noteDist = (d: Distribution) => {
    if (d.mode === 'periodic') {
      distRows.push([rows.length, 'Periyodik', null, d.start ?? null, d.end ?? null, null, d.every, d.count ?? null]);
      return;
    }
    if (d.mode !== 'curve') return;
    const w = d.curve === 'custom' ? Object.entries(d.weights ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([m, v]) => `${m}=${v}`).join(';') : '';
    distRows.push([rows.length, 'Eğri', CURVE_CODE[d.curve], d.start ?? null, d.end ?? null, w || null]);
  };

  const writeLines = (ownerId: string) => {
    for (const l of p.laborLines.filter((x) => x.ownerId === ownerId)) {
      const r = p.resources.find((x) => x.id === l.resourceId);
      const lt = p.laborTypes.find((x) => x.id === r?.laborTypeId);
      const lc = cost.lines.get(l.id);
      const row = blank();
      row[C.name] = r?.name ?? '(kaynak yok)';
      row[C.type] = 'İşçilik';
      if (l.sapDuration !== undefined) {
        row[C.dur] = l.sapDuration;
        row[C.durUnit] = 'GÜN';
      }
      row[C.work] = l.workHours;
      row[C.workUnit] = 'Saat';
      row[C.laborType] = lt?.code ?? '';
      row[C.cur] = lt?.currency ?? p.baseCurrency;
      row[C.unit] = 'Saat';
      row[C.price] = lc?.rate ?? 0;
      pushRow(row, monthCells(l.id));
      noteDist(l.distribution);
    }
    for (const l of p.expenseLines.filter((x) => x.ownerId === ownerId)) {
      const row = blank();
      row[C.name] = l.name;
      row[C.mat] = l.materialDesc || null;
      row[C.type] = 'Masraf';
      if (l.qtyInTaskCol) {
        row[C.dur] = l.quantity;
        row[C.durUnit] = l.unit;
      } else row[C.qty] = l.quantity;
      row[C.expType] = l.expenseCode;
      row[C.cur] = l.currency;
      row[C.unit] = l.unit;
      row[C.price] = l.unitPrice;
      pushRow(row, monthCells(l.id));
      noteDist(l.distribution);
      if (l.start && l.durationDays) ldRows.push([rows.length, l.start, l.durationDays]);
    }
    for (const m of milestonesOf(p).filter((x) => x.ownerId === ownerId)) {
      const row = blank();
      row[C.name] = m.name;
      row[C.type] = 'Milestone';
      row[C.cur] = m.currency;
      const ym = ymOf(m.date);
      pushRow(row, months.map((x) => (x === ym && m.amount ? round2(m.amount) : null)));
      revRows.push([rows.length, isoToExcelSerial(m.date), MS_STATUS_LABEL[m.status]]);
    }
  };

  const planRows: Cell[][] = [['WBS kodu', 'Task adı', 'Başlangıç', 'Süre (iş günü)', 'İlerleme %', 'Task tipi', 'Kaynak', 'Bütçe onayı', 'Milestone', 'Faz', 'Not']];
  const walk = (parentId: string | null) => {
    for (const n of idx.get(parentId) ?? []) {
      if (n.kind === 'wbs') {
        const row = blank();
        row[C.wbs] = n.code;
        row[C.name] = n.name;
        rows.push([...row, ...months.map(() => null)]);
        writeLines(n.id);
        walk(n.id);
      } else {
        const row = blank();
        row[C.name] = n.name;
        row[C.type] = n.taskType === 'expense' ? 'Masraf' : 'İşçilik';
        row[C.dur] = n.durationDays;
        row[C.durUnit] = 'GÜN';
        rows.push([...row, ...months.map(() => null)]);
        writeLines(n.id);
        const wc = wbsCodeOf(n.parentId ?? '');
        const key = planKey(wc, n.name);
        planKeys.set(n.id, key);
        planRows.push([wc, n.name, n.start, n.durationDays, n.progress, n.taskType === 'expense' ? 'Masraf' : 'İşçilik', n.fromTimesheet ? 'Timesheet' : '', n.budgetApproved === false ? 'Onaysız' : '', n.milestone ? 'Evet' : '', n.phase ?? '', n.note ?? '']);
      }
    }
  };
  walk(null);

  const ws = sheetFromRows(rows, [20, 32, 18, 12, 10, 8, 8, 8, 16, 11, 11, 9, 8, 11, 13, ...months.map(() => 11)]);
  months.forEach((m, i) => {
    const addr = XLSX.utils.encode_cell({ r: 0, c: FIRST_MONTH_COL + 1 + i });
    ws[addr] = { t: 'n', v: isoToExcelSerial(firstOfMonth(m)), z: 'mmm-yy' };
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, SHEET_MAIN);

  XLSX.utils.book_append_sheet(wb, sheetFromRows(planRows, [14, 32, 12, 14, 11, 10, 10, 12, 10, 18, 30]), SHEET_PLAN);

  const depRows: Cell[][] = [['Öncül WBS', 'Öncül task', 'Ardıl WBS', 'Ardıl task', 'Gecikme (gün)', 'Tür (FS/SS/FF/SF)']];
  for (const d of p.dependencies) {
    const a = p.nodes.find((n) => n.id === d.from);
    const b = p.nodes.find((n) => n.id === d.to);
    if (!a || !b) continue;
    depRows.push([wbsCodeOf(a.parentId ?? ''), a.name, wbsCodeOf(b.parentId ?? ''), b.name, d.lag, d.type ?? 'FS']);
  }
  XLSX.utils.book_append_sheet(wb, sheetFromRows(depRows, [14, 32, 14, 32, 14, 16]), SHEET_DEPS);
  if (distRows.length > 1) XLSX.utils.book_append_sheet(wb, sheetFromRows(distRows, [20, 10, 10, 10, 10, 60, 12, 12]), SHEET_DIST);
  if (ldRows.length > 1) XLSX.utils.book_append_sheet(wb, sheetFromRows(ldRows, [20, 12, 14]), SHEET_LDATES);
  if (revRows.length > 1) {
    const rs = sheetFromRows(revRows, [20, 12, 16]);
    for (let i = 1; i < revRows.length; i++) {
      const c = rs[XLSX.utils.encode_cell({ r: i, c: 1 })];
      if (c) c.z = 'dd.mm.yyyy';
    }
    XLSX.utils.book_append_sheet(wb, rs, SHEET_REV);
  }

  const ltRows: Cell[][] = [['Kod', 'Tanım', 'Saatlik ücret', 'Para birimi']];
  for (const t of p.laborTypes) ltRows.push([t.code, t.name, t.hourlyRate, t.currency]);
  XLSX.utils.book_append_sheet(wb, sheetFromRows(ltRows, [10, 28, 14, 12]), SHEET_LT);

  const resRows: Cell[][] = [['Ad', 'İşçilik türü', 'Ücret (özel)', 'Günlük kapasite (saat)']];
  for (const r of p.resources) resRows.push([r.name, p.laborTypes.find((t) => t.id === r.laborTypeId)?.code ?? '', r.rateOverride ?? null, r.hoursPerDay]);
  XLSX.utils.book_append_sheet(wb, sheetFromRows(resRows, [26, 14, 14, 22]), SHEET_RES);

  const etRows: Cell[][] = [['Masraf çeşidi', 'Ad']];
  for (const t of p.expenseTypes) etRows.push([t.code, t.name]);
  XLSX.utils.book_append_sheet(wb, sheetFromRows(etRows, [18, 36]), SHEET_ET);

  const setRows: Cell[][] = [
    ['Ayar', 'Değer'],
    ['Proje adı', p.name],
    ['Proje kodu', p.code],
    ['Başlangıç tarihi', p.startDate],
    ['Takvim', p.calendar === 'work5' ? 'İş günü' : 'Takvim günü'],
    ['Ana para birimi', p.baseCurrency],
    ['Otomatik zamanlama', p.autoSchedule ? 'Evet' : 'Hayır'],
  ];
  for (const [c, v] of Object.entries(p.fx)) if (c !== p.baseCurrency) setRows.push([`Kur ${c}`, v]);
  if (p.contractAmount) setRows.push(['Sözleşme tutarı', p.contractAmount]);
  for (const [c, f] of Object.entries(p.fxForecast ?? {})) setRows.push([('Kur tahmini ' + c), JSON.stringify(f)]);
  XLSX.utils.book_append_sheet(wb, sheetFromRows(setRows, [22, 28]), SHEET_SET);
  const fxRows: Cell[][] = [['Para Birimi', 'Ay', 'Kur']];
  for (const [c, tb] of Object.entries(p.fxMonthly ?? {})) for (const ym of Object.keys(tb).sort()) fxRows.push([c, ym, tb[ym]]);
  if (fxRows.length > 1) XLSX.utils.book_append_sheet(wb, sheetFromRows(fxRows, [14, 10, 12]), SHEET_FX);
  const tsSetRows: Cell[][] = [['Ayar', 'Değer 1', 'Değer 2']];
  for (const k of p.timesheetLocks ?? []) {
    const [rid, ym] = k.split('|');
    const res = p.resources.find((r) => r.id === rid);
    if (res) tsSetRows.push(['Kilit', res.name, ym]);
  }
  for (const h of p.holidays ?? []) tsSetRows.push(['Tatil', isoToExcelSerial(h), '']);
  tsSetRows.push(['Günlük limit', limitOf(p), '']);
  if (p.timesheetDayHours !== undefined) tsSetRows.push(['Saat/gün', p.timesheetDayHours, '']);
  if (flatRows(p).length || tsSetRows.length > 2 || p.timesheetLimit !== undefined) {
    XLSX.utils.book_append_sheet(wb, timesheetSheet(p), SHEET_TS);
    XLSX.utils.book_append_sheet(wb, sheetFromRows(tsSetRows, [16, 24, 12]), SHEET_TS_SET);
  }
  return wb;
}

export function exportToXlsx(p: Project): Uint8Array {
  const out = XLSX.write(exportToWorkbook(p), { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer;
  return new Uint8Array(out);
}

/** Maliyet özeti ekranındaki seçili görünümü (TRY / planlanan PB, onay süzgeci) tek dosyada dışa aktarır. */
export function exportCostSummary(p: Project, view: CostViewPref): Uint8Array {
  const cost = computeCosts(p);
  const wb = XLSX.utils.book_new();
  const info: Cell[][] = [
    ['Proje', p.name],
    ['Para birimi görünümü', view.cur === 'try' ? 'TRY (aylık kur tahminiyle çevrilmiş)' : 'Planlanan para biriminde (çevrim yok)'],
    ['Bütçe onayı', APPR_LABEL[view.appr]],
    ['Faz süzgeci', phaseSelectionText(p, view)],
    ['WBS / Tanım metin süzgeci', view.q?.trim() || '—'],
    ['Kur notu', fxNote(p, cost, view)],
  ];
  XLSX.utils.book_append_sheet(wb, sheetFromRows(info, [24, 90]), 'Görünüm');
  const tables = buildCostTables(p, cost, view);
  const phaseActive = !!effectivePhases(p, view);
  for (const t of tables) {
    const rows = costTableToRows({ ...t, rows: visibleCostRows(t.rows, view, phaseActive) }, cost.months, monthLabel) as Cell[][];
    XLSX.utils.book_append_sheet(wb, sheetFromRows(rows, [14, 32, 6, 14, 14, 14, 16, ...cost.months.map(() => 12)]), `Maliyet ${t.currency}`);
  }
  const pb = buildPhaseBreakdown(p, cost, view);
  if (pb.length) {
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const rows: Cell[][] = [['Faz', 'PB', 'İşçilik', 'Masraf', 'Toplam']];
    for (const r of pb) for (const t of r.totals) rows.push([r.label, t.currency, r2(t.labor), r2(t.expense), r2(t.planned)]);
    for (const t of tables) rows.push(['TOPLAM', t.currency, r2(t.total.labor), r2(t.total.expense), r2(t.total.planned)]);
    XLSX.utils.book_append_sheet(wb, sheetFromRows(rows, [18, 6, 16, 16, 16]), 'Faz kırılımı');
  }
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer;
  return new Uint8Array(out);
}

// ======================= İÇE AKTARIM =======================

export interface ImportResult {
  project: Project;
  warnings: string[];
}

function sheetRows(ws: XLSX.WorkSheet): Cell[][] {
  return XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
}

function findSheet(wb: XLSX.WorkBook, name: string): XLSX.WorkSheet | undefined {
  const key = trKey(name);
  const found = wb.SheetNames.find((n) => trKey(n) === key);
  return found ? wb.Sheets[found] : undefined;
}

export function emptyProject(name = 'Yeni proje', code = '1000'): Project {
  const rootId = uid('w');
  return {
    version: 1,
    name,
    code,
    startDate: normalizeStart(new Date().toISOString().slice(0, 10), 'work5'),
    calendar: 'work5',
    baseCurrency: 'TRY',
    fx: { TRY: 1, USD: 35, EUR: 38 },
    autoSchedule: true,
    laborTypes: [],
    resources: [],
    expenseTypes: [],
    nodes: [{ id: rootId, kind: 'wbs', parentId: null, name, code, codeManual: true }],
    laborLines: [],
    expenseLines: [],
    dependencies: [],
  };
}

export function importFromXlsx(data: ArrayBuffer | Uint8Array, fallbackName = 'İçe aktarılan proje'): ImportResult {
  const wb = XLSX.read(data, { type: 'array' });
  const main =
    wb.SheetNames.map((n) => wb.Sheets[n]).find((ws) => trKey(sheetRows(ws)[0]?.[0]) === 'wbs') ?? undefined;
  if (!main) throw new Error('Excel dosyasında "WBS" başlıklı SAP PS tablosu bulunamadı (A1 hücresi "WBS" olmalı).');
  const rows = sheetRows(main);
  const warnings: string[] = [];

  // Ay sütunları
  const monthCols: { col: number; ym: YearMonth }[] = [];
  (rows[0] ?? []).forEach((h, i) => {
    if (i >= FIRST_MONTH_COL) {
      const ym = parseMonthCell(h);
      if (ym) monthCols.push({ col: i, ym });
    }
  });

  const p: Project = emptyProject(fallbackName, '');
  p.nodes = [];
  p.fx = { TRY: 1 };
  const laborTypes = new Map<string, LaborType>();
  const resources = new Map<string, Resource>();
  const expenseTypes = new Map<string, ExpenseType>();
  const rawMonthly = new Map<string, Record<YearMonth, number>>();
  const rowOfLine = new Map<number, string>();
  const wbsStack: WbsNode[] = [];
  let root: WbsNode | undefined;
  let curWbs: WbsNode | undefined;
  let curTask: TaskNode | undefined;
  const taskDur = new Map<string, number>();
  const pendingMs: { id: string; ownerId: string; name: string; amount: number; currency: string; ym?: YearMonth; row?: number }[] = [];

  const ensureLaborType = (code: string, cur: string, rate: number): LaborType => {
    const c = code || 'P0';
    let lt = laborTypes.get(`${c}|${cur}`);
    if (!lt) {
      const dupCode = [...laborTypes.values()].some((x) => x.code === c);
      lt = { id: uid('lt'), code: dupCode ? `${c} (${cur})` : c, name: `İşçilik türü ${c}`, hourlyRate: rate, currency: cur };
      laborTypes.set(`${c}|${cur}`, lt);
    }
    return lt;
  };

  rows.slice(1).forEach((row, ri) => {
    const A = str(row[C.wbs]);
    const B = str(row[C.name]);
    if (!A && !B && row.slice(2).every((v) => v === null || v === undefined || v === '')) return;
    const monthly: Record<YearMonth, number> = {};
    for (const mc of monthCols) {
      const v = num(row[mc.col]);
      if (v) monthly[mc.ym] = (monthly[mc.ym] ?? 0) + v;
    }
    const type = trKey(row[C.type]);

    if (A) {
      const node: WbsNode = { id: uid('w'), kind: 'wbs', parentId: null, name: B || A, code: A, codeManual: true };
      if (!root) {
        root = node;
        p.code = A;
        p.name = node.name;
      } else {
        while (wbsStack.length && !(A.startsWith(wbsStack[wbsStack.length - 1].code + '.') && wbsStack[wbsStack.length - 1].id !== root.id)) wbsStack.pop();
        node.parentId = wbsStack.length ? wbsStack[wbsStack.length - 1].id : root.id;
      }
      p.nodes.push(node);
      wbsStack.push(node);
      curWbs = node;
      curTask = undefined;
      return;
    }
    if (!root || !curWbs) {
      warnings.push(`Satır ${ri + 2}: WBS satırından önce geldiği için atlandı.`);
      return;
    }
    const owner = curTask ?? curWbs;
    const work = num(row[C.work]);
    const price = num(row[C.price]);
    const laborCode = str(row[C.laborType]);
    const cur = str(row[C.cur]).toUpperCase();
    if (type === 'milestone') {
      const ms = Object.entries(monthly).sort(([a], [b]) => a.localeCompare(b));
      const cur0 = cur || 'TRY';
      const name0 = B || 'Milestone';
      if (!ms.length) {
        const amt = (num(row[C.qty]) ?? 1) * (price ?? 0);
        pendingMs.push({ id: uid('m'), ownerId: owner.id, name: name0, amount: amt, currency: cur0, row: ri + 2 });
        if (!amt) warnings.push(`Satır ${ri + 2}: "${name0}" milestone satırında tutar bulunamadı; tutar 0 ve tarih proje başlangıcı olarak alındı.`);
      } else {
        if (ms.length > 1) warnings.push(`Satır ${ri + 2}: "${name0}" milestone satırında birden fazla ayda tutar var; her ay ayrı milestone olarak alındı.`);
        ms.forEach(([ym, v], i) =>
          pendingMs.push({ id: uid('m'), ownerId: owner.id, name: ms.length > 1 ? `${name0} (${ym})` : name0, amount: round2(v), currency: cur0, ym, row: i === 0 ? ri + 2 : undefined }),
        );
      }
      return;
    }
    const hasLaborData = work !== undefined || laborCode !== '';
    const hasExpenseData = str(row[C.expType]) !== '' || price !== undefined || cur !== '' || num(row[C.qty]) !== undefined;
    // "Taks Tipi" boş bırakılmış satırlarda (örn. malzeme satırları) türü sütunlardaki verilerden çıkar.
    const isLabor = type === 'iscilik' ? hasLaborData || price !== undefined : type === '' && hasLaborData;
    const isExpense = type === 'masraf' ? hasExpenseData : type === '' && !hasLaborData && hasExpenseData;

    if (isLabor) {
      const currency = cur || 'TRY';
      const rate = price ?? 0;
      const lt = ensureLaborType(laborCode, currency, rate);
      const name = B || 'Kaynak';
      let res = resources.get(name);
      if (res && (res.laborTypeId !== lt.id || (res.rateOverride ?? lt.hourlyRate) !== rate)) {
        const alt = `${name} (${lt.code})`;
        res = resources.get(alt);
        if (!res) {
          res = { id: uid('r'), name: alt, laborTypeId: lt.id, hoursPerDay: 8 };
          if (rate !== lt.hourlyRate) res.rateOverride = rate;
          resources.set(alt, res);
        }
      } else if (!res) {
        res = { id: uid('r'), name, laborTypeId: lt.id, hoursPerDay: 8 };
        if (rate !== lt.hourlyRate) res.rateOverride = rate;
        resources.set(name, res);
      }
      const line: LaborLine = {
        id: uid('ll'),
        ownerId: owner.id,
        resourceId: res.id,
        workHours: work ?? 0,
        distribution: { mode: 'task' },
      };
      const d = num(row[C.dur]);
      if (d !== undefined) line.sapDuration = d;
      p.laborLines.push(line);
      rawMonthly.set(line.id, monthly);
      rowOfLine.set(ri + 2, line.id);
      return;
    }
    if (isExpense) {
      const code = str(row[C.expType]);
      const qtyL = num(row[C.qty]);
      const qtyE = num(row[C.dur]);
      const qtyInTaskCol = qtyL === undefined && qtyE !== undefined;
      const unit = str(row[C.unit]) || str(row[C.durUnit]);
      if (code && !expenseTypes.has(code)) expenseTypes.set(code, { id: uid('et'), code, name: str(row[C.mat]) ? 'Malzeme / hizmet alımı' : B });
      const line: ExpenseLine = {
        id: uid('el'),
        ownerId: owner.id,
        name: B,
        materialDesc: str(row[C.mat]),
        expenseCode: code,
        quantity: qtyL ?? qtyE ?? 1,
        unit,
        unitPrice: price ?? 0,
        currency: cur || 'TRY',
        distribution: { mode: 'task' },
      };
      if (qtyInTaskCol) line.qtyInTaskCol = true;
      p.expenseLines.push(line);
      rawMonthly.set(line.id, monthly);
      rowOfLine.set(ri + 2, line.id);
      return;
    }
    // Task satırı
    const taskType: TaskNode['taskType'] = type === 'masraf' ? 'expense' : 'labor';
    const task: TaskNode = {
      id: uid('t'),
      kind: 'task',
      parentId: curWbs.id,
      name: B || 'Task',
      taskType,
      start: '',
      durationDays: 0,
      progress: 0,
    };
    const d = num(row[C.dur]);
    if (d !== undefined) taskDur.set(task.id, d);
    p.nodes.push(task);
    curTask = task;
  });

  if (!root) throw new Error('Tabloda hiç WBS satırı (A sütunu dolu) bulunamadı.');

  // Para birimleri ve kurlar
  const curSet = new Set<string>(['TRY']);
  for (const lt of laborTypes.values()) curSet.add(lt.currency);
  for (const l of p.expenseLines) curSet.add(l.currency);
  for (const m of pendingMs) curSet.add(m.currency);
  for (const c of curSet) p.fx[c] = c === 'TRY' ? 1 : c === 'USD' ? 35 : c === 'EUR' ? 38 : 1;
  p.laborTypes = [...laborTypes.values()];
  p.resources = [...resources.values()];
  p.expenseTypes = [...expenseTypes.values()];
  if (monthCols.length) {
    const ys = monthCols.map((m) => m.ym).sort();
    p.monthRange = { start: ys[0], end: ys[ys.length - 1] };
  }

  // Ek sayfalar (varsa): ayarlar, işçilik türleri, kaynaklar, masraf çeşitleri
  const set = findSheet(wb, SHEET_SET);
  if (set) {
    const kv = new Map(sheetRows(set).slice(1).map((r) => [trKey(r[0]), r[1]] as const));
    if (kv.has('proje adi') && str(kv.get('proje adi'))) p.name = str(kv.get('proje adi'));
    if (kv.has('proje kodu') && str(kv.get('proje kodu'))) p.code = str(kv.get('proje kodu'));
    const sd = parseDateCell(kv.get('baslangic tarihi'));
    if (sd) p.startDate = sd;
    if (kv.has('takvim')) p.calendar = trKey(kv.get('takvim')).startsWith('is') ? 'work5' : 'cal7';
    if (kv.has('ana para birimi') && str(kv.get('ana para birimi'))) p.baseCurrency = str(kv.get('ana para birimi')).toUpperCase();
    if (num(kv.get('sozlesme tutari')) !== undefined) p.contractAmount = num(kv.get('sozlesme tutari'));
    if (kv.has('otomatik zamanlama')) p.autoSchedule = trKey(kv.get('otomatik zamanlama')) !== 'hayir';
    for (const [k, v] of kv) {
      const m = /^kur ([a-z]{3})$/.exec(k);
      if (m && num(v) !== undefined) p.fx[m[1].toUpperCase()] = num(v)!;
      const fm = /^kur tahmini ([a-z]{3})$/.exec(k);
      if (fm && typeof v === 'string') {
        try {
          const f = JSON.parse(v) as FxForecast;
          if (f && typeof f.rate === 'number' && typeof f.start === 'string') (p.fxForecast ??= {})[fm[1].toUpperCase()] = { ...f, annualPct: Number(f.annualPct) || 0, method: f.method === 'linear' ? 'linear' : 'compound' };
        } catch {
          /* bozuk tahmin parametresi: yok say */
        }
      }
    }
  }
  p.fx[p.baseCurrency] = 1;
  const fxSheet = findSheet(wb, SHEET_FX);
  if (fxSheet)
    for (const r of sheetRows(fxSheet).slice(1)) {
      const c = str(r[0]).toUpperCase();
      const ym = str(r[1]);
      const v = num(r[2]);
      if (c && /^\d{4}-\d{2}$/.test(ym) && v !== undefined && v > 0) ((p.fxMonthly ??= {})[c] ??= {})[ym] = v;
    }
  const ltSheet = findSheet(wb, SHEET_LT);
  if (ltSheet)
    for (const r of sheetRows(ltSheet).slice(1)) {
      const code = str(r[0]);
      if (!code) continue;
      const ex = p.laborTypes.find((t) => t.code === code);
      const patch = { code, name: str(r[1]) || `İşçilik türü ${code}`, hourlyRate: num(r[2]) ?? 0, currency: str(r[3]).toUpperCase() || 'TRY' };
      if (ex) ex.name = patch.name; // ücretler ana tablodaki satırlardan gelir
      else p.laborTypes.push({ id: uid('lt'), ...patch });
    }
  const resSheet = findSheet(wb, SHEET_RES);
  if (resSheet)
    for (const r of sheetRows(resSheet).slice(1)) {
      const name = str(r[0]);
      if (!name) continue;
      const lt = p.laborTypes.find((t) => t.code === str(r[1]));
      let ex = p.resources.find((x) => x.name === name);
      if (!ex) {
        if (!lt) continue;
        ex = { id: uid('r'), name, laborTypeId: lt.id, hoursPerDay: 8 };
        p.resources.push(ex);
      }
      if (num(r[3]) !== undefined) ex.hoursPerDay = num(r[3])!;
    }
  const etSheet = findSheet(wb, SHEET_ET);
  if (etSheet)
    for (const r of sheetRows(etSheet).slice(1)) {
      const code = str(r[0]);
      if (!code) continue;
      const ex = p.expenseTypes.find((t) => t.code === code);
      if (ex) ex.name = str(r[1]) || ex.name;
      else p.expenseTypes.push({ id: uid('et'), code, name: str(r[1]) });
    }

  // Satır dağılımları (eşit mi, elle mi?)
  for (const l of p.laborLines) l.distribution = detectDistribution(rawMonthly.get(l.id) ?? {}, laborLinePlanned(p, l).planned);
  for (const l of p.expenseLines) l.distribution = detectDistribution(rawMonthly.get(l.id) ?? {}, expenseLinePlanned(l));

  // Eğri ile dağıtılan satırlar (Dağıtım sayfası); aylıklar eşleşmezse elle kalır, doğrulama aşağıda
  const curveRows = new Map<string, Distribution>();
  const distSheet = findSheet(wb, SHEET_DIST);
  if (distSheet) {
    const byCode = new Map(Object.entries(CURVE_CODE).map(([k, v]) => [trKey(v), k as CurveKind]));
    for (const r of sheetRows(distSheet).slice(1)) {
      const id = rowOfLine.get(num(r[0]) ?? -1);
      if (id && trKey(r[1]).startsWith('periyodik')) {
        const every = Math.max(1, Math.round(num(r[6]) ?? 12));
        const count = num(r[7]);
        const a = parseMonthCell(r[3]);
        const b = parseMonthCell(r[4]);
        curveRows.set(id, { mode: 'periodic', every, ...(a ? { start: a } : {}), ...(b ? { end: b } : {}), ...(count !== undefined && count >= 1 ? { count: Math.round(count) } : {}) });
        continue;
      }
      const curve = byCode.get(trKey(r[2]));
      if (!id || !curve) continue;
      const d: Distribution = { mode: 'curve', curve };
      const a = parseMonthCell(r[3]);
      const b = parseMonthCell(r[4]);
      if (a && b) {
        d.start = a;
        d.end = b;
      }
      if (curve === 'custom') {
        const w: Record<YearMonth, number> = {};
        for (const part of str(r[5]).split(';')) {
          const [m, v] = part.split('=');
          const ym = parseMonthCell((m ?? '').trim());
          const n = Number((v ?? '').trim().replace(',', '.'));
          if (ym && Number.isFinite(n)) w[ym] = n;
        }
        d.weights = w;
      }
      curveRows.set(id, d);
    }
  }
  const applyCurve = <T extends { id: string; distribution: Distribution }>(l: T) => {
    const d = curveRows.get(l.id);
    if (d) l.distribution = d;
  };
  p.laborLines.forEach(applyCurve);
  p.expenseLines.forEach(applyCurve);

  // Task tarihleri: önce satırlardaki aylardan türet
  const planSheet = findSheet(wb, SHEET_PLAN);
  const planMap = new Map<string, Cell[]>();
  if (planSheet) {
    const cnt = new Map<string, number>();
    for (const r of sheetRows(planSheet).slice(1)) {
      const base = `${str(r[0])}|${str(r[1])}`;
      const c = (cnt.get(base) ?? 0) + 1;
      cnt.set(base, c);
      planMap.set(c === 1 ? base : `${base}#${c}`, r);
    }
  }
  const taskKeyCount = new Map<string, number>();
  const firstMonth = monthCols.length ? monthCols[0].ym : undefined;
  if (firstMonth && !set) p.startDate = normalizeStart(firstOfMonth(firstMonth), p.calendar);
  const wbsCode = (id: string | null) => {
    const n = p.nodes.find((x) => x.id === id);
    return n && n.kind === 'wbs' ? n.code : '';
  };
  let cursor = p.startDate;
  for (const n of p.nodes) {
    if (n.kind !== 'task') continue;
    const lines = [...p.laborLines.filter((l) => l.ownerId === n.id), ...p.expenseLines.filter((l) => l.ownerId === n.id)];
    const ms = new Set<YearMonth>();
    for (const l of lines) for (const m of monthsOfDistribution(l.distribution, rawMonthly.get(l.id) ?? {})) ms.add(m);
    const sorted = [...ms].sort();
    const base = `${wbsCode(n.parentId)}|${n.name}`;
    const c = (taskKeyCount.get(base) ?? 0) + 1;
    taskKeyCount.set(base, c);
    const plan = planMap.get(c === 1 ? base : `${base}#${c}`);
    const start = plan ? parseDateCell(plan[2]) : undefined;
    if (plan && start) {
      n.start = start;
      n.durationDays = Math.max(1, Math.round(num(plan[3]) ?? 1));
      n.progress = Math.min(100, Math.max(0, num(plan[4]) ?? 0));
      if (trKey(plan[6]) === 'timesheet') n.fromTimesheet = true;
      if (trKey(plan[7]) === 'onaysiz') n.budgetApproved = false;
      if (trKey(plan[8]) === 'evet') n.milestone = true;
      if (str(plan[9])) n.phase = str(plan[9]);
      if (str(plan[10])) n.note = str(plan[10]);
    } else {
      n.start = normalizeStart(sorted.length ? firstOfMonth(sorted[0]) : cursor, p.calendar);
      const lineDur = p.laborLines.find((l) => l.ownerId === n.id && l.sapDuration !== undefined)?.sapDuration;
      const dur = taskDur.get(n.id) ?? lineDur;
      n.durationDays = Math.max(
        1,
        Math.round(dur ?? (sorted.length ? workdaysBetween(n.start, lastOfMonth(sorted[sorted.length - 1]), p.calendar) : 5)),
      );
    }
    cursor = addDays(endDate(n.start, n.durationDays, p.calendar), 1);
  }

  // Doğrudan WBS altındaki masraf satırları: kendi tarih aralığı (Excel'de "Satır Tarihleri" sayfasından, yoksa aylık tutarların ay aralığından)
  const ownDates = new Map<string, { start: string; dur: number }>();
  const ldSheet = findSheet(wb, SHEET_LDATES);
  if (ldSheet)
    for (const r of sheetRows(ldSheet).slice(1)) {
      const id = rowOfLine.get(num(r[0]) ?? -1);
      const s = parseDateCell(r[1]);
      const dn = num(r[2]);
      if (id && s && dn !== undefined && dn > 0) ownDates.set(id, { start: s, dur: Math.round(dn) });
    }
  for (const l of p.expenseLines) {
    if (p.nodes.find((n) => n.id === l.ownerId)?.kind !== 'wbs') continue;
    const od = ownDates.get(l.id);
    if (od) {
      l.start = od.start;
      l.durationDays = od.dur;
      continue;
    }
    const ms = monthsOfDistribution(l.distribution, rawMonthly.get(l.id) ?? {}).sort();
    if (!ms.length) continue;
    l.start = normalizeStart(firstOfMonth(ms[0]), p.calendar);
    l.durationDays = Math.max(1, workdaysBetween(l.start, lastOfMonth(ms[ms.length - 1]), p.calendar));
  }

  // Bağımlılıklar
  const depSheet = findSheet(wb, SHEET_DEPS);
  if (depSheet) {
    const find = (code: string, name: string) => p.nodes.find((n) => n.kind === 'task' && n.name === name && wbsCode(n.parentId) === code);
    for (const r of sheetRows(depSheet).slice(1)) {
      const a = find(str(r[0]), str(r[1]));
      const b = find(str(r[2]), str(r[3]));
      if (a && b && a.id !== b.id) {
        const t = str(r[5]).toUpperCase();
        p.dependencies.push({ id: uid('d'), from: a.id, to: b.id, type: t === 'SS' || t === 'FF' || t === 'SF' ? t : 'FS', lag: num(r[4]) ?? 0 });
      }
    }
  }

  // Timesheet (varsa)
  const tsSheet = findSheet(wb, SHEET_TS);
  if (tsSheet) {
    const entries: TimesheetEntry[] = [];
    const seen = new Set<string>();
    let skipped = 0;
    for (const r of sheetRows(tsSheet).slice(1)) {
      const name = str(r[0]);
      if (!name) continue;
      const res = p.resources.find((x) => x.name === name);
      const code = str(r[1]);
      const taskName = str(r[2]);
      const owner = taskName
        ? p.nodes.find((n) => n.kind === 'task' && n.name === taskName && wbsCode(n.parentId) === code)
        : p.nodes.find((n) => n.kind === 'wbs' && n.code === code);
      const date = parseDateCell(r[3]);
      const hours = num(r[4]);
      if (!res || !owner || !date || hours === undefined || hours <= 0) {
        skipped++;
        continue;
      }
      const key = `${res.id}|${owner.id}|${date}`;
      if (seen.has(key)) {
        const ex = entries.find((e) => `${e.resourceId}|${e.ownerId}|${e.date}` === key)!;
        ex.hours += hours;
        continue;
      }
      seen.add(key);
      const e: TimesheetEntry = { id: uid('ts'), resourceId: res.id, ownerId: owner.id, date, hours };
      if (str(r[6])) e.note = str(r[6]);
      entries.push(e);
    }
    p.timesheet = entries;
    if (skipped) warnings.push(`Timesheet sayfasında ${skipped} satır (bilinmeyen personel/WBS/task, tarih veya saat) atlandı.`);
    const tsSet = findSheet(wb, SHEET_TS_SET);
    if (tsSet)
      for (const r of sheetRows(tsSet).slice(1)) {
        const k = trKey(r[0]);
        if (k === 'kilit') {
          const res = p.resources.find((x) => x.name === str(r[1]));
          const ym = parseMonthCell(r[2]);
          if (res && ym) p.timesheetLocks = [...(p.timesheetLocks ?? []), `${res.id}|${ym}`];
        } else if (k === 'tatil') {
          const d = parseDateCell(r[1]);
          if (d) p.holidays = [...(p.holidays ?? []), d];
        } else if (k === 'gunluk limit' && num(r[1]) !== undefined) p.timesheetLimit = num(r[1]);
        else if (k === 'saat/gun' && num(r[1]) !== undefined) p.timesheetDayHours = num(r[1]);
      }
  }

  // Başlangıç = en erken task
  if (!set) {
    const starts = p.nodes.filter((n): n is TaskNode => n.kind === 'task').map((n) => n.start);
    if (starts.length) p.startDate = starts.sort()[0];
  }
  if (!p.nodes.some((n) => n.kind === 'wbs' && n.parentId === null)) throw new Error('Kök WBS bulunamadı.');

  // Gelir milestone'ları: tarih Gelirler sayfasından, yoksa tutarın bulunduğu ayın ilk iş gününden
  if (pendingMs.length) {
    const msSheet = findSheet(wb, SHEET_REV);
    const extra = new Map<number, { date?: string; status?: MilestoneStatus }>();
    if (msSheet)
      for (const r of sheetRows(msSheet).slice(1)) {
        const rn = num(r[0]);
        if (rn === undefined) continue;
        const st = trKey(r[2]);
        extra.set(rn, { date: parseDateCell(r[1]), status: st.startsWith('fatura') ? 'invoiced' : st.startsWith('tahsil') ? 'collected' : st ? 'planned' : undefined });
      }
    p.milestones = pendingMs.map((m) => {
      const ex = m.row !== undefined ? extra.get(m.row) : undefined;
      return {
        id: m.id,
        ownerId: m.ownerId,
        name: m.name,
        amount: m.amount,
        currency: m.currency,
        date: ex?.date ?? (m.ym ? monthDate(m.ym, p) : p.startDate),
        status: ex?.status ?? 'planned',
      };
    });
  }
  const renumbered = renumber(p);
  const scheduled = p.autoSchedule ? applyDependencies(renumbered) : renumbered;
  const result = inheritTaskDates(scheduled);

  // Eğri dağılımı Excel'deki aylıklarla uyuşmuyorsa (dosya elle değiştirilmiş) aylıkları koru
  if (curveRows.size) {
    const c0 = computeCosts(result);
    const revert = <T extends { id: string; distribution: Distribution }>(ls: T[], planned: (l: T) => number): T[] =>
      ls.map((l) => {
        if (l.distribution.mode !== 'curve' && l.distribution.mode !== 'periodic') return l;
        const lc = c0.lines.get(l.id);
        const raw = rawMonthly.get(l.id) ?? {};
        const ms = new Set([...Object.keys(raw), ...Object.keys(lc?.monthly ?? {})]);
        if ([...ms].every((m) => Math.abs((lc?.monthly[m] ?? 0) - (raw[m] ?? 0)) < 0.011)) return l;
        warnings.push(`Satır ${[...rowOfLine].find(([, id]) => id === l.id)?.[0] ?? '?'}: ${l.distribution.mode === 'periodic' ? 'periyodik ödeme planı' : 'eğri dağılımı'} Excel'deki aylık değerlerle uyuşmadığından aylık değerler elle girilmiş olarak korundu.`);
        return { ...l, distribution: l.distribution.mode === 'periodic' ? ({ mode: 'manual', values: { ...raw } } as Distribution) : detectDistribution(raw, planned(l)) };
      });
    result.laborLines = revert(result.laborLines, (l) => laborLinePlanned(result, l).planned);
    result.expenseLines = revert(result.expenseLines, (l) => expenseLinePlanned(l));
  }

  // Uyarılar: plan tutarı ile aylık dağılım toplamı uyuşmuyorsa
  const cost = computeCosts(result);
  for (const lc of cost.lines.values()) {
    if (Math.abs(lc.planned - lc.distributed) > 0.5) {
      const owner = result.nodes.find((n) => n.id === lc.ownerId);
      const line = result.laborLines.find((l) => l.id === lc.id);
      const lineName = line ? result.resources.find((r) => r.id === line.resourceId)?.name : result.expenseLines.find((l) => l.id === lc.id)?.name;
      warnings.push(
        `"${lineName ?? lc.id}" (${owner?.name ?? ''}): plan tutarı ${lc.planned.toLocaleString('tr-TR')} ${lc.currency}, aylık dağılım toplamı ${lc.distributed.toLocaleString('tr-TR')} ${lc.currency}. Aylık değerler Excel'deki gibi korundu.`,
      );
    }
  }
  return { project: result, warnings };
}

/** Aylık değerleri eşit dağılan ve task'ın tüm ay aralığını kaplayan satırlar task tarihlerini izler. */
function inheritTaskDates(p: Project): Project {
  const sched = computeSchedule(p);
  const follows = (l: { id: string; ownerId: string; distribution: Distribution }) => {
    const d = l.distribution;
    const sp = sched.get(lineSpanKey(sched, l));
    return d.mode === 'even' && !!sp && d.start === ymOf(sp.start) && d.end === ymOf(sp.end);
  };
  const fix = <T extends { id: string; ownerId: string; distribution: Distribution }>(ls: T[]): T[] => ls.map((l) => (follows(l) ? { ...l, distribution: { mode: 'task' } as Distribution } : l));
  return { ...p, laborLines: fix(p.laborLines), expenseLines: fix(p.expenseLines) };
}

function monthsOfDistribution(d: Distribution, raw: Record<YearMonth, number>): YearMonth[] {
  if (d.mode === 'even') return monthsBetween(d.start, d.end);
  if (d.mode === 'manual') return Object.keys(d.values);
  return Object.keys(raw);
}

/** Aylık değerler ardışık ve eşit dağılıma uyuyorsa 'even', değilse 'manual'. */
export function detectDistribution(monthly: Record<YearMonth, number>, planned: number): Distribution {
  const ms = Object.keys(monthly).sort();
  if (!ms.length) return { mode: 'task' };
  const a = ms[0];
  const b = ms[ms.length - 1];
  const contiguous = ymIndex(b) - ymIndex(a) + 1 === ms.length;
  if (contiguous) {
    const even = evenSplit(planned, ms.length);
    if (ms.every((m, i) => Math.abs(monthly[m] - even[i]) < 0.005)) return { mode: 'even', start: a, end: b };
  }
  return { mode: 'manual', values: { ...monthly } };
}
