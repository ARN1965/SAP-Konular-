// Veri modeli. Tarihler 'YYYY-MM-DD', aylar 'YYYY-MM' biçimindedir.

export type Currency = string;
export type ISODate = string;
export type YearMonth = string;

export type Calendar = 'work5' | 'cal7'; // iş günü (Pzt–Cum) | takvim günü

/** Eğri türleri: ön yüklü, arka yüklü, çan (normal), S-eğrisi ve ay bazında elle girilen yüzde ağırlıkları. */
export type CurveKind = 'front' | 'back' | 'bell' | 's' | 'custom';

/**
 * Aylara dağıtım: görev tarihlerine göre otomatik (eşit), seçilen aralığa eşit, eğri ile (ağırlıklı)
 * ya da elle aylık tutarlar. 'curve' için start/end yoksa task/WBS tarih aralığı izlenir;
 * 'custom' eğride weights ay bazında yüzde ağırlıklardır (toplam 100 olmalı, değilse oranlanır).
 * 'periodic' (yalnız masraf): her `every` ayda bir ÖDEME yapılır; her ödeme = miktar × birim fiyat. start yoksa
 * task/WBS başlangıç ayı, end yoksa task/WBS bitiş ayı izlenir; count varsa tam o sayıda ödeme yapılır (1 = tek seferlik).
 */
export type Distribution =
  | { mode: 'task' }
  | { mode: 'periodic'; every: number; start?: YearMonth; end?: YearMonth; count?: number }
  | { mode: 'even'; start: YearMonth; end: YearMonth }
  | { mode: 'curve'; curve: CurveKind; start?: YearMonth; end?: YearMonth; weights?: Record<YearMonth, number> }
  | { mode: 'manual'; values: Record<YearMonth, number> };

export interface LaborType {
  id: string;
  code: string; // P1, P2, P3 ...
  name: string;
  hourlyRate: number;
  currency: Currency;
}

export interface Resource {
  id: string;
  name: string;
  laborTypeId: string;
  /** Doluysa işçilik türünün saatlik ücreti yerine bu kullanılır. */
  rateOverride?: number;
  hoursPerDay: number; // günlük kapasite (saat)
}

export interface ExpenseType {
  id: string;
  code: string; // Masraf çeşidi, örn. 7400402002
  name: string;
}

interface NodeBase {
  id: string;
  parentId: string | null;
  name: string;
}

export interface WbsNode extends NodeBase {
  kind: 'wbs';
  code: string;
  codeManual: boolean;
  collapsed?: boolean;
}

export interface TaskNode extends NodeBase {
  kind: 'task';
  taskType: 'labor' | 'expense'; // İşçilik | Masraf
  start: ISODate;
  durationDays: number;
  progress: number; // 0..100
  /** Plan tablosunda task'ın altındaki işçilik/masraf satırlarını gizler. */
  collapsed?: boolean;
  /** Task Timesheet ekranından eklendi (rozet göstermek için). */
  fromTimesheet?: boolean;
  /** Zamanlama milestone'u (süresi 0, ◆ ile gösterilir; MS Project'ten gelir). Süre alanı 1 gün tutulur. */
  milestone?: boolean;
  /** false = bütçesi onaylanmamış kalem (turuncu gösterilir). Yoksa onaylı kabul edilir. */
  budgetApproved?: boolean;
  /** MS Project'ten gelen proje fazı (FAZ I..IV) ve açıklama. */
  phase?: string;
  note?: string;
  /** MS Project WBS kodu (örn. 1.1.6.1) ve görev kısıtı (MSO, SNET ... + tarih); bilgi amaçlı korunur. */
  wbsCode?: string;
  constraint?: { type: string; date?: ISODate };
}

export type PlanNode = WbsNode | TaskNode;

export interface LaborLine {
  id: string;
  ownerId: string; // task ya da WBS
  resourceId: string;
  workHours: number;
  /** Doluysa kaynağın/işçilik türünün saatlik ücreti yerine bu satırda bu ücret kullanılır. */
  rateOverride?: number;
  /** Excel'deki "Task Süre" (içe aktarılan, bilgi amaçlı). */
  sapDuration?: number;
  distribution: Distribution;
}

export interface ExpenseLine {
  id: string;
  ownerId: string;
  name: string;
  materialDesc: string;
  expenseCode: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  currency: Currency;
  distribution: Distribution;
  /** Excel'de miktar "Task Süre/ÖB" sütunlarında ise true (malzeme satırları). */
  qtyInTaskCol?: boolean;
  /**
   * Yalnızca doğrudan WBS altındaki (task'a bağlı olmayan) masraf satırı için: kendi başlangıç tarihi ve süresi (iş günü).
   * Yoksa tarih aralığı bağlı olduğu WBS'ten gelir.
   */
  start?: ISODate;
  durationDays?: number;
}

/** Kur tahmini parametreleri: başlangıç ayında rate, sonra yıllık artış (yıl bazında ayrı oran girilebilir). */
export interface FxForecast {
  start: YearMonth;
  rate: number;
  annualPct: number;
  /** Belirli yıllar için farklı yıllık artış % (yoksa annualPct). */
  yearly?: Record<string, number>;
  method: 'compound' | 'linear';
  /** true ise varsayım olarak işaretlenir (kullanıcı verisi değil). */
  assumption?: boolean;
}

/** Gelir milestone'u durumu: planlı, fatura kesildi, tahsil edildi. */
export type MilestoneStatus = 'planned' | 'invoiced' | 'collected';

/** Gelir / milestone (ödeme) satırı: bir WBS ya da task'ın altında, tek tarihte tek tutar. */
export interface Milestone {
  id: string;
  ownerId: string; // WBS ya da task
  name: string;
  amount: number;
  currency: Currency;
  date: ISODate;
  status: MilestoneStatus;
}

/** FS: bitişte başla, SS: başlangıçta başla, FF: bitişte bitir, SF: başlangıçta bitir. */
export type DependencyType = 'FS' | 'SS' | 'FF' | 'SF';

export interface Dependency {
  id: string;
  from: string; // öncül task
  to: string; // ardıl task
  /** Eski dosyalarda yoktur; yoksa FS kabul edilir. */
  type: DependencyType;
  lag: number; // iş günü; negatif = öne alma (lead)
}

/** Günlük timesheet kaydı: bir kaynağın bir gün bir task'a (ya da işçilik satırı olan WBS'e) harcadığı saat. */
export interface TimesheetEntry {
  id: string;
  resourceId: string;
  /** Task ya da WBS düğümü (işçilik satırının sahibi). */
  ownerId: string;
  date: ISODate;
  hours: number;
  note?: string;
}

export interface Project {
  version: 1;
  name: string;
  code: string;
  startDate: ISODate;
  calendar: Calendar;
  baseCurrency: Currency;
  /** 1 birim para = fx[kod] ana para birimi. */
  fx: Record<Currency, number>;
  autoSchedule: boolean;
  laborTypes: LaborType[];
  resources: Resource[];
  expenseTypes: ExpenseType[];
  nodes: PlanNode[]; // düz liste; kardeş sırası dizideki sıradır
  laborLines: LaborLine[];
  expenseLines: ExpenseLine[];
  dependencies: Dependency[];
  /** Aylık kur tablosu: fxMonthly[para birimi][yyyy-aa] = 1 birim = kaç ana para birimi. Yoksa sabit x kullanılır. */
  fxMonthly?: Record<Currency, Record<YearMonth, number>>;
  /** Aylık kur tablosunu üreten tahmin parametreleri (yalnızca bilgi/yeniden üretim için saklanır). */
  fxForecast?: Record<Currency, FxForecast>;
  /** Gelir milestone'ları; eski dosyalarda yoktur (boş kabul edilir). */
  milestones?: Milestone[];
  /** Toplam sözleşme tutarı (ana para biriminde, isteğe bağlı); yoksa milestone toplamı kullanılır. */
  contractAmount?: number;
  /** Eski dosyalarda yoktur; yoksa boş kabul edilir. */
  timesheet?: TimesheetEntry[];
  /** Gönderilmiş/kilitli personel-ay çiftleri: "kaynakId|YYYY-MM". */
  timesheetLocks?: string[];
  /** Günlük saat üst limiti (aşılınca uyarı); varsayılan 12. */
  timesheetLimit?: number;
  /** "Plana göre doldur" için günlük saat (varsayılan 8). */
  timesheetDayHours?: number;
  /** Resmi tatil günleri (timesheet ekranında işaretlenir). */
  holidays?: ISODate[];
  /** Excel aylık sütun aralığı (içe aktarılan başlıklar). */
  monthRange?: { start: YearMonth; end: YearMonth };
  /** MS Project'ten içe aktarıldıysa kaynak bilgisi (bilgi amaçlı). */
  source?: { kind: 'msproject'; title: string; importedAt: string; tasks: number; links: number };
}

export const CURRENCIES = ['TRY', 'USD', 'EUR', 'GBP'];
