import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { exportToXlsx, importFromXlsx } from '../src/lib/excel';
import { computeCosts, nodeTotals, toBase } from '../src/lib/calc';
import { computeRevenue } from '../src/lib/revenue';
import { shiftProject } from '../src/lib/shift';
import { rootNode } from '../src/lib/tree';
import { applyForecast, clearMonthlyFx, forecastRates, fxRate, fxSummary, rebaseFx, setMonthRate } from '../src/lib/fx';
import type { Project } from '../src/types';

const SAMPLE = readFileSync(new URL('../src/sample/PS-Tasarim.xlsx', import.meta.url));
const MONTHS = Array.from({ length: 29 }, (_, i) => `${2027 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`); // 2027-01 .. 2029-05

describe('Kur tahmini üretimi', () => {
  it('bileşik: ilk ay 51, 12. ay 51×1,17, oran aylara eşit bölünür', () => {
    const r = forecastRates({ start: '2027-01', rate: 51, annualPct: 17, method: 'compound' }, MONTHS);
    expect(r['2027-01']).toBe(51);
    expect(r['2028-01']).toBeCloseTo(59.67, 2);
    const m = Math.pow(1.17, 1 / 12);
    expect(r['2027-02'] / r['2027-01']).toBeCloseTo(m, 3);
    expect(r['2027-07'] / r['2027-06']).toBeCloseTo(m, 3);
  });

  it('2028 de aynı %17 ile sürer; yıl bazlı oran girilebilir', () => {
    const same = forecastRates({ start: '2027-01', rate: 51, annualPct: 17, method: 'compound' }, MONTHS);
    expect(same['2029-01'] / same['2028-01']).toBeCloseTo(1.17, 3);
    const over = forecastRates({ start: '2027-01', rate: 51, annualPct: 17, yearly: { '2028': 10 }, method: 'compound' }, MONTHS);
    expect(over['2027-12']).toBeCloseTo(same['2027-12'], 4);
    expect(over['2028-12'] / over['2027-12']).toBeLessThan(same['2028-12'] / same['2027-12']);
  });

  it('doğrusal yöntem ve başlangıç öncesi aylar', () => {
    const r = forecastRates({ start: '2027-03', rate: 100, annualPct: 12, method: 'linear' }, MONTHS);
    expect(r['2027-01']).toBe(100);
    expect(r['2027-03']).toBe(100);
    expect(r['2027-04']).toBeCloseTo(101, 4);
    expect(r['2028-03']).toBeCloseTo(112, 4);
  });
});

describe('Aylık kur ile çeviri', () => {
  const base = importFromXlsx(SAMPLE).project;
  const p0 = shiftProject(base, '2027-01-01');
  const months = computeRevenue(p0, computeCosts(p0)).months;
  const p = applyForecast(p0, 'USD', { start: '2027-01', rate: 51, annualPct: 17, method: 'compound' }, months);

  it('tablo yokken sabit kur; kenar aylar son/ilk değerde tutulur', () => {
    expect(fxRate(p0, 'USD', '2027-05')).toBe(p0.fx.USD);
    expect(fxRate(p, 'TRY')).toBe(1);
    expect(fxRate(p, 'USD', '2020-01')).toBe(51);
    expect(fxRate(p, 'USD', '2040-01')).toBe(fxRate(p, 'USD', months[months.length - 1]));
    expect(fxRate(p, 'USD', '2027-01')).toBe(51);
    expect(fxRate(p, 'EUR', '2027-06')).toBe(p.fx.EUR ?? 1);
  });

  it('tüm proje ayları (2028 dahil) tabloda yer alır', () => {
    expect(months.some((m) => m.startsWith('2028'))).toBe(true);
    for (const m of months) expect(p.fxMonthly!.USD[m]).toBeGreaterThan(0);
  });

  it('toBase ay kurunu kullanır', () => {
    expect(toBase(p, 'USD', 100, '2027-01')).toBeCloseTo(5100, 4);
    expect(toBase(p, 'USD', 100, '2028-01')).toBeCloseTo(100 * fxRate(p, 'USD', '2028-01'), 4);
    expect(toBase(p, 'TRY', 100, '2028-01')).toBe(100);
  });

  it('maliyet toplamı: kur sabit değilse ay bazlı toplam sabit kurdakinden farklıdır, TRY kalemleri aynı', () => {
    const c0 = computeCosts(p0);
    const c1 = computeCosts(p);
    const root = rootNode(p)!.id;
    const t0 = nodeTotals(p0, c0, root);
    const t1 = nodeTotals(p, c1, root);
    expect(t1.monthly).not.toBeCloseTo(t0.monthly, 0);
    // tablo kaldırılınca sabit başlangıç kuru (51) ile aynı sonuç
    const noUsd: Project = { ...p, fxMonthly: undefined, fxForecast: undefined };
    const p51: Project = { ...p0, fx: { ...p0.fx, USD: 51 } };
    expect(nodeTotals(noUsd, computeCosts(noUsd), root).monthly).toBeCloseTo(nodeTotals(p51, computeCosts(p51), root).monthly, 4);
  });

  it('gelir ve kâr serisi ay kuru ile tutarlı, kur etkisi hesaplanır', () => {
    const rev = computeRevenue(p, computeCosts(p));
    const rev0 = computeRevenue(p0, computeCosts(p0));
    expect(rev.totalBase).toBeCloseTo(rev0.totalBase, 4); // gelirler TRY
    expect(rev0.fxEffect).toEqual({ revenue: 0, cost: 0, profit: 0 });
    expect(rev.fxEffect.revenue).toBeCloseTo(0, 4);
    expect(rev.fxEffect.cost).toBeGreaterThan(0); // USD maliyetler zamanla pahalılaşır
    expect(rev.fxEffect.profit).toBeCloseTo(rev.fxEffect.revenue - rev.fxEffect.cost, 4);
    const last = rev.series[rev.series.length - 1];
    expect(last.cumProfit).toBeCloseTo(last.cumRevenue - last.cumCost, 4);
  });

  it('elle hücre düzenleme tabloyu günceller; sabit kura dönüş tabloyu siler', () => {
    const q = setMonthRate(p, 'USD', '2027-04', 60);
    expect(fxRate(q, 'USD', '2027-04')).toBe(60);
    expect(fxRate(q, 'USD', '2027-05')).toBe(fxRate(p, 'USD', '2027-05'));
    const c = clearMonthlyFx(q, 'USD');
    expect(c.fxMonthly?.USD).toBeUndefined();
    expect(fxRate(c, 'USD', '2027-04')).toBe(c.fx.USD);
  });

  it('özet metni varsayımı gösterir', () => {
    const s = fxSummary(p, 'USD', months);
    expect(s).toContain('USD/TRY');
    expect(s).toContain('51');
    expect(s).toMatch(/17/);
  });

  it('proje başlangıcını kaydırınca kur ayları da kayar', () => {
    const q = shiftProject(p, '2027-07-01');
    expect(fxRate(q, 'USD', '2027-07')).toBe(51);
    expect(q.fxForecast!.USD.start).toBe('2027-07');
    expect(Object.keys(q.fxMonthly!.USD).sort()[0]).toBe('2027-07');
    expect(fxRate(q, 'USD', '2028-07')).toBeCloseTo(fxRate(p, 'USD', '2028-01'), 4);
  });

  it('ana para birimi değişince tutarlar korunur', () => {
    const q = rebaseFx(p, 'USD', months);
    expect(q.fx.USD).toBe(1);
    expect(fxRate(q, 'TRY', '2028-01')).toBeCloseTo(1 / fxRate(p, 'USD', '2028-01'), 4);
    expect(toBase(q, 'USD', 100, '2028-01')).toBe(100);
  });
});

describe('Kur Excel / JSON gidiş-dönüş', () => {
  const p0 = shiftProject(importFromXlsx(SAMPLE).project, '2027-01-01');
  const months = computeRevenue(p0, computeCosts(p0)).months;
  const p = setMonthRate(applyForecast(p0, 'USD', { start: '2027-01', rate: 51, annualPct: 17, yearly: { '2028': 15 }, method: 'compound' }, months), 'USD', '2027-03', 55.5);

  it('Kurlar sayfası ve tahmin parametreleri korunur', () => {
    const q = importFromXlsx(exportToXlsx(p)).project;
    for (const m of months) expect(q.fxMonthly!.USD[m]).toBeCloseTo(p.fxMonthly!.USD[m], 4);
    expect(q.fxMonthly!.USD['2027-03']).toBeCloseTo(55.5, 4);
    expect(q.fxForecast!.USD).toMatchObject({ start: '2027-01', rate: 51, annualPct: 17, method: 'compound', yearly: { '2028': 15 } });
  });

  it('JSON gidiş-dönüş ve eski dosya (tablosuz) bozulmaz', () => {
    const j = JSON.parse(JSON.stringify(p)) as Project;
    expect(fxRate(j, 'USD', '2028-02')).toBe(fxRate(p, 'USD', '2028-02'));
    const old = importFromXlsx(exportToXlsx(p0)).project;
    expect(old.fxMonthly).toBeUndefined();
    expect(old.fx.USD).toBe(p0.fx.USD);
  });
});
