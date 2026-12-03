import type { Currency, FxForecast, Project, YearMonth } from '../types';
import { addMonths, monthsBetween } from './dates';

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * Bir para biriminin ilgili aydaki kuru (1 birim = kaç ana para birimi).
 * Aylık tablo varsa: ay tabloda ise o değer; tablonun öncesinde ilk, sonrasında son değer geçerli;
 * tablo yoksa (eski dosyalar) sabit `fx`.
 */
export function fxRate(p: Project, cur: Currency, ym?: YearMonth): number {
  if (cur === p.baseCurrency) return 1;
  const t = p.fxMonthly?.[cur];
  if (ym && t) {
    const v = t[ym];
    if (v !== undefined && v > 0) return v;
    const keys = Object.keys(t).filter((k) => t[k] > 0).sort();
    if (keys.length) return ym < keys[0] ? t[keys[0]] : t[keys[keys.length - 1]] ;
  }
  return p.fx[cur] ?? 1;
}

export const hasMonthlyFx = (p: Project, cur: Currency) => !!p.fxMonthly?.[cur] && Object.keys(p.fxMonthly[cur]).length > 0;

/** Bu yıl için geçerli yıllık artış (yüzde). */
export const pctForYear = (f: FxForecast, year: number) => f.yearly?.[String(year)] ?? f.annualPct;

/**
 * Aylık kur üretir: başlangıç ayı = `rate`; sonraki her ay, o ayın yılının oranıyla artar.
 * Bileşik: aylık oran = (1+yıllık)^(1/12) − 1. Doğrusal: her ay başlangıç kurunun yıllık/12'si kadar eklenir.
 * Başlangıç ayından önceki aylar başlangıç kurunda sabit tutulur.
 */
export function forecastRates(f: FxForecast, months: YearMonth[]): Record<YearMonth, number> {
  if (!months.length) return {};
  const first = months[0] < f.start ? months[0] : f.start;
  const last = months[months.length - 1] > f.start ? months[months.length - 1] : f.start;
  const out: Record<YearMonth, number> = {};
  let cur = f.rate;
  for (const m of monthsBetween(first, last)) {
    if (m > f.start) {
      const pct = pctForYear(f, Number(m.slice(0, 4))) / 100;
      cur = f.method === 'linear' ? cur + (f.rate * pct) / 12 : cur * Math.pow(1 + pct, 1 / 12);
    }
    out[m] = r4(cur);
  }
  return out;
}

/** Tahmin parametrelerinden tabloyu üretip projeye yazar (ve sabit kuru başlangıç kuruna çeker). */
export function applyForecast(p: Project, cur: Currency, f: FxForecast, months: YearMonth[]): Project {
  const all = months.length ? months : [f.start];
  const lo = all[0] < f.start ? all[0] : f.start;
  const hi = all[all.length - 1];
  const span = monthsBetween(lo, hi > f.start ? hi : f.start);
  return {
    ...p,
    fx: { ...p.fx, [cur]: f.rate },
    fxMonthly: { ...(p.fxMonthly ?? {}), [cur]: forecastRates(f, span) },
    fxForecast: { ...(p.fxForecast ?? {}), [cur]: f },
  };
}

/** Aylık tabloyu kaldırır; sabit kura dönülür. */
export function clearMonthlyFx(p: Project, cur: Currency): Project {
  const { [cur]: _a, ...m } = p.fxMonthly ?? {};
  const { [cur]: _b, ...f } = p.fxForecast ?? {};
  return { ...p, fxMonthly: Object.keys(m).length ? m : undefined, fxForecast: Object.keys(f).length ? f : undefined };
}

/** Tablodaki tek bir ayın kurunu elle değiştirir; tahmin parametreleri artık bu tabloyu tam açıklamaz. */
export function setMonthRate(p: Project, cur: Currency, ym: YearMonth, v: number): Project {
  const t = { ...(p.fxMonthly?.[cur] ?? {}) };
  if (!(v > 0)) delete t[ym];
  else t[ym] = v;
  return { ...p, fxMonthly: { ...(p.fxMonthly ?? {}), [cur]: t } };
}

/** Proje kaydırılırken kur ayları da aynı ay farkıyla kayar. */
export function shiftFx(p: Project, months: number): Pick<Project, 'fxMonthly' | 'fxForecast'> {
  const out: Pick<Project, 'fxMonthly' | 'fxForecast'> = {};
  if (p.fxMonthly)
    out.fxMonthly = Object.fromEntries(Object.entries(p.fxMonthly).map(([c, t]) => [c, Object.fromEntries(Object.entries(t).map(([k, v]) => [addMonths(k, months), v]))]));
  if (p.fxForecast)
    out.fxForecast = Object.fromEntries(
      Object.entries(p.fxForecast).map(([c, f]) => [
        c,
        {
          ...f,
          start: addMonths(f.start, months),
          yearly: f.yearly && Object.fromEntries(Object.entries(f.yearly).map(([y, v]) => [String(Number(y) + Math.round(months / 12)), v])),
        },
      ]),
    );
  return out;
}

/** Ana para birimi değişince kurları yeni ana para birimine göre yeniden ifade eder. */
export function rebaseFx(p: Project, nb: Currency, months: YearMonth[]): Project {
  const k = p.fx[nb] ?? 1;
  const fx: Record<string, number> = {};
  for (const c of new Set([...Object.keys(p.fx), p.baseCurrency, nb])) fx[c] = c === nb ? 1 : (p.fx[c] ?? 1) / k;
  const next: Project = { ...p, baseCurrency: nb, fx };
  if (p.fxMonthly && Object.keys(p.fxMonthly).length) {
    const span = new Set<YearMonth>(months);
    for (const t of Object.values(p.fxMonthly)) Object.keys(t).forEach((m) => span.add(m));
    const mm: Record<string, Record<YearMonth, number>> = {};
    for (const c of Object.keys(fx)) {
      if (c === nb) continue;
      mm[c] = {};
      for (const m of span) mm[c][m] = r4(fxRate(p, c, m) / fxRate(p, nb, m));
    }
    next.fxMonthly = mm;
    next.fxForecast = undefined;
  }
  return next;
}

/** "USD/TRY: 51 → 70,3 (Oca-28) · %17/yıl bileşik" gibi görünür özet. */
export function fxSummary(p: Project, cur: Currency, months: YearMonth[]): string {
  const t = p.fxMonthly?.[cur];
  const f = p.fxForecast?.[cur];
  const nf = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 4 });
  const ml = (m: string) => m.slice(5) + '/' + m.slice(0, 4);
  if (!t || !Object.keys(t).length) return `${cur}/${p.baseCurrency}: sabit ${nf(p.fx[cur] ?? 1)}`;
  const ks = Object.keys(t).sort();
  const a = ks[0];
  const b = months.length ? months[months.length - 1] : ks[ks.length - 1];
  let s = `${cur}/${p.baseCurrency}: ${nf(fxRate(p, cur, a))} (${ml(a)}) → ${nf(fxRate(p, cur, b))} (${ml(b)})`;
  if (f) {
    const ys = new Set(f.yearly ? Object.keys(f.yearly) : []);
    s += ` · %${nf(f.annualPct)}/yıl ${f.method === 'linear' ? 'doğrusal' : 'bileşik'}${ys.size ? ' (yıllara göre farklı oranlar)' : ''}`;
  } else s += ' · elle girilmiş aylık kurlar';
  return s;
}
