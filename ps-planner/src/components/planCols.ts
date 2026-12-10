/** Plan tablosu sütunları: ilk yedisi plan alanları, sonrakiler (EXTRA_KEYS) personel/masraf/milestone satırlarının alanlarıdır. */
export type ColKey = 'name' | 'type' | 'start' | 'dur' | 'end' | 'pct' | 'pred' | 'bud' | 'faz' | 'code' | 'work' | 'qty' | 'unit' | 'price' | 'cur' | 'amt' | 'dist' | 'act';

export const PLAN_KEYS: ColKey[] = ['name', 'type', 'start', 'dur', 'end', 'pct', 'pred', 'bud', 'faz'];
export const EXTRA_KEYS: ColKey[] = ['code', 'work', 'qty', 'unit', 'price', 'cur', 'amt', 'dist', 'act'];
export const ALL_KEYS: ColKey[] = [...PLAN_KEYS, ...EXTRA_KEYS];

export const DEFAULT_COLS: Record<ColKey, number> = {
  name: 270,
  type: 74,
  start: 108,
  dur: 58,
  end: 108,
  pct: 48,
  pred: 170,
  bud: 76,
  faz: 78,
  code: 112,
  work: 72,
  qty: 72,
  unit: 52,
  price: 92,
  cur: 62,
  amt: 112,
  dist: 210,
  act: 44,
};
export const MIN_COL: Record<ColKey, number> = {
  name: 120,
  type: 56,
  start: 90,
  dur: 44,
  end: 90,
  pct: 40,
  pred: 60,
  bud: 60,
  faz: 54,
  code: 70,
  work: 54,
  qty: 54,
  unit: 36,
  price: 60,
  cur: 48,
  amt: 70,
  dist: 120,
  act: 36,
};

/** Sütun menüsünde ve başlıkta görünen ad. */
export const COL_LABEL: Record<ColKey, string> = {
  name: 'WBS / Task',
  type: 'Tip',
  start: 'Başlangıç',
  dur: 'Süre',
  end: 'Bitiş',
  pct: '%',
  pred: 'Öncül',
  bud: 'B\u00fct\u00e7e',
  faz: 'Faz',
  code: 'Kod / Tür',
  work: 'Work (sa)',
  qty: 'Miktar',
  unit: 'ÖB',
  price: 'Birim fiyat',
  cur: 'PB',
  amt: 'Tutar',
  dist: 'Dağıtım',
  act: 'İşlem',
};

export const COL_HINT: Partial<Record<ColKey, string>> = {
  code: 'İşçilik türü (P1/P2/P3) · masraf çeşidi kodu · milestone durumu',
  work: 'Personel satırının planlanan Work süresi (saat)',
  qty: 'Masraf satırı miktarı',
  unit: 'Masraf satırı ölçü birimi',
  price: 'Personel satırı: saatlik ücret · masraf satırı: birim fiyat',
  cur: 'Para birimi (WBS/task satırlarında ana para birimi)',
  amt: 'Satır tutarı (personel/masraf: kendi para biriminde, milestone: gelir tutarı) · WBS/task: alt satırlar dahil toplam (ana para birimi)',
  dist: 'Aylara dağıtım yöntemi (eşit, ön/arka yüklü, çan, S-eğrisi, özel %, elle), aylık önizleme ve dağıtım takvimi',
  act: 'Satırı sil',
};

export type ColWidths = Record<ColKey, number>;
export type ColVisibility = Partial<Record<ColKey, boolean>>;

/** Gizli sütunlar 0 genişlik alır; satırlar 0 genişlikli sütunun hücresini hiç çizmez. */
export function effectiveCols(widths: ColWidths, vis: ColVisibility): ColWidths {
  const out = { ...widths };
  for (const k of EXTRA_KEYS) if (vis[k] === false) out[k] = 0;
  return out;
}

export const tableWidth = (eff: ColWidths) => ALL_KEYS.reduce((a, k) => a + eff[k], 0);

/** Eski tercih (plan-cols2: 7 sütun, Öncül sütunu 290 px'ti çünkü alt satır alanlarını da taşıyordu) → yeni varsayılanlar. */
export function migrateLegacyCols(raw: string | null): ColWidths {
  const out = { ...DEFAULT_COLS };
  if (!raw) return out;
  try {
    const old = JSON.parse(raw) as Partial<Record<ColKey, number>>;
    for (const k of PLAN_KEYS) if (k !== 'pred' && typeof old[k] === 'number') out[k] = Math.max(MIN_COL[k], old[k]!);
  } catch {
    /* eski tercih okunamadıysa varsayılan */
  }
  return out;
}
