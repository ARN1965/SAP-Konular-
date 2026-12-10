import type { Project } from '../types';
import { effectiveRate } from './calc';

/** MS Project'ten gelen "atanmamış" yer tutucu kaynak; toplu ücret girişinde atlanır. */
export const PLACEHOLDER_RESOURCE = 'r-atanmamis';

export interface BulkRateOptions {
  rate: number;
  /** Boş bırakılırsa (undefined) tüm gerçek kaynaklar; verilirse yalnız bu kaynaklar. */
  resourceIds?: string[];
  /** true: yalnız geçerli ücreti 0 olan kaynaklar. */
  onlyZero?: boolean;
}

/** Kaynakların kişiye özel saatlik ücretini topluca ayarlar; kaynağa bağlı tüm personel satırlarına yansır. */
export function applyBulkRate(p: Project, o: BulkRateOptions): Project {
  const ids = o.resourceIds ? new Set(o.resourceIds) : null;
  return {
    ...p,
    resources: p.resources.map((r) => {
      if (r.id === PLACEHOLDER_RESOURCE) return r;
      if (ids && !ids.has(r.id)) return r;
      if (o.onlyZero && effectiveRate(p, r).rate > 0) return r;
      return { ...r, rateOverride: o.rate > 0 ? o.rate : undefined };
    }),
  };
}

/** İşçilik türünün saatlik ücretini ayarlar (kişiye özel ücreti olmayan tüm kaynaklara yansır). */
export function setLaborTypeRate(p: Project, laborTypeId: string, rate: number): Project {
  return { ...p, laborTypes: p.laborTypes.map((t) => (t.id === laborTypeId ? { ...t, hourlyRate: rate } : t)) };
}

export interface ResourceWork {
  resourceId: string;
  hours: number;
  lines: number;
}

export function workByResource(p: Project): Map<string, ResourceWork> {
  const m = new Map<string, ResourceWork>();
  for (const l of p.laborLines) {
    const e = m.get(l.resourceId) ?? { resourceId: l.resourceId, hours: 0, lines: 0 };
    e.hours += l.workHours;
    e.lines += 1;
    m.set(l.resourceId, e);
  }
  return m;
}
