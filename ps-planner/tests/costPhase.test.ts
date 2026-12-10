import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { importMsdpi } from '../src/lib/msproject';
import { computeCosts } from '../src/lib/calc';
import { addExpenseLine, updateExpenseLine } from '../src/lib/lines';
import { buildCostTables, buildPhaseBreakdown, costByView, effectivePhases, phaseSelectionText, phaseValues, visibleCostRows, type CostViewPref } from '../src/lib/costView';
import { exportCostSummary } from '../src/lib/excel';
import { emptyProject } from '../src/lib/excel';
import type { Project, TaskNode } from '../src/types';

const xml = readFileSync(new URL('../src/sample/tbs.xml', import.meta.url), 'utf8');
const { project: tbs } = importMsdpi(xml, 'tbs.xml');

/** Her fazdan (ve fazsız bir task'tan) bir task'a farklı para biriminde masraf ekler. */
function setup(): { p: Project; phases: string[] } {
  const tasks = tbs.nodes.filter((n): n is TaskNode => n.kind === 'task' && !n.milestone);
  const phases = phaseValues(tbs).phases;
  let p: Project = tbs;
  const cur = ['USD', 'EUR', 'TRY', 'USD'];
  phases.forEach((ph, i) => {
    const t = tasks.find((x) => x.phase === ph)!;
    const a = addExpenseLine(p, t.id);
    p = updateExpenseLine(a.project, a.id, { name: `${ph} kalemi`, quantity: 10, unitPrice: 100 * (i + 1), currency: cur[i % cur.length] as 'USD' });
  });
  return { p, phases };
}

const V = (patch: Partial<CostViewPref> = {}): CostViewPref => ({ cur: 'try', appr: 'all', ...patch });

describe('Maliyet özeti Faz süzgeci', () => {
  const { p, phases } = setup();
  const cost = computeCosts(p);

  it('TBS fazları dinamik listelenir ve doğal sırayla gelir', () => {
    expect(phases.length).toBeGreaterThanOrEqual(2);
    expect(phases[0]).toBe('FAZ I');
    expect(phases.slice(0, 3)).toEqual(['FAZ I', 'FAZ II', 'FAZ III'].slice(0, phases.length));
  });

  it('faz bazlı toplamların toplamı genel toplama eşittir (TRY ve planlanan PB)', () => {
    const all = [...phases, ...(phaseValues(p).hasNone ? [''] : [])];
    for (const cur of ['try', 'native'] as const) {
      const total = buildCostTables(p, cost, V({ cur }));
      const per = all.map((ph) => buildCostTables(p, cost, V({ cur, phases: [ph] })));
      for (const t of total) {
        const sum = per.reduce((s, ts) => s + (ts.find((x) => x.currency === t.currency)?.total.planned ?? 0), 0);
        expect(sum).toBeCloseTo(t.total.planned, 2);
        const msum = per.reduce((s, ts) => s + (ts.find((x) => x.currency === t.currency)?.total.months.reduce((a, b) => a + b, 0) ?? 0), 0);
        expect(msum).toBeCloseTo(t.total.months.reduce((a, b) => a + b, 0), 2);
      }
    }
  });

  it('tek faz seçilince yalnız o fazın masrafı kalır', () => {
    const [t] = buildCostTables(p, cost, V({ phases: ['FAZ I'] }));
    expect(t.total.expense).toBeGreaterThan(0);
    const [all] = buildCostTables(p, cost, V());
    expect(t.total.expense).toBeLessThan(all.total.expense);
    // FAZ I'deki 10 × 100 USD → TRY karşılığı (kur tablosuna göre) > 1000
    expect(costByView(p, cost, V({ phases: ['FAZ I'] })).lines.size).toBeLessThan(cost.lines.size);
  });

  it('onay süzgeciyle VE olarak çalışır', () => {
    const ph = phases[0];
    const a = buildCostTables(p, cost, V({ appr: 'approved', phases: [ph] }))[0].total.planned;
    const u = buildCostTables(p, cost, V({ appr: 'unapproved', phases: [ph] }))[0].total.planned;
    const both = buildCostTables(p, cost, V({ phases: [ph] }))[0].total.planned;
    expect(a + u).toBeCloseTo(both, 2);
  });

  it('Faz kırılımı satırları süzgeçteki toplamla uzlaşır; tüm fazlar seçili = süzgeç yok', () => {
    const rows = buildPhaseBreakdown(p, cost, V());
    expect(rows.map((r) => r.phase).filter(Boolean)).toEqual(phases);
    const [tot] = buildCostTables(p, cost, V());
    const sum = rows.reduce((s, r) => s + (r.totals.find((t) => t.currency === 'TRY')?.planned ?? 0), 0);
    expect(sum).toBeCloseTo(tot.total.planned, 2);
    expect(effectivePhases(p, V({ phases: [...phases, ''] }))).toBeUndefined();
    const sel = buildPhaseBreakdown(p, cost, V({ phases: [phases[1]] }));
    expect(sel.map((r) => r.phase)).toEqual([phases[1]]);
  });

  it('projede kalmamış faz değerleri kaydedilmiş tercihten atılır', () => {
    expect(effectivePhases(p, V({ phases: ['FAZ YOK'] }))).toBeUndefined();
    expect([...effectivePhases(p, V({ phases: ['FAZ I', 'FAZ YOK'] }))!]).toEqual(['FAZ I']);
  });

  it('WBS satırı süzgeci: eşleşen satır ve üst WBS’leri; faz süzgecinde tutarsız satırlar gizlenir', () => {
    const [t] = buildCostTables(p, cost, V({ phases: ['FAZ I'] }));
    const shown = visibleCostRows(t.rows, V({ phases: ['FAZ I'] }), true);
    expect(shown.length).toBeLessThan(t.rows.length);
    expect(shown.every((r) => r.planned !== 0 || r.monthly !== 0)).toBe(true);
    const [full] = buildCostTables(p, cost, V());
    const q = full.rows.find((r) => r.depth > 0)!;
    const hit = visibleCostRows(full.rows, V({ q: q.name.slice(0, 6) }), false);
    expect(hit.some((r) => r.id === q.id)).toBe(true);
    expect(hit.some((r) => r.depth === 0)).toBe(true);
  });

  it('faz verisi olmayan proje için faz listesi boştur (süzgeç gizlenir)', () => {
    expect(phaseValues(emptyProject('X')).phases).toEqual([]);
    expect(phaseSelectionText(emptyProject('X'), V({ phases: ['FAZ I'] }))).toBe('Tümü');
  });

  it('Excel dışa aktarımı faz süzgecini ve Faz kırılımı sayfasını içerir', () => {
    const wb = XLSX.read(exportCostSummary(p, V({ phases: ['FAZ I'] })), { type: 'array' });
    const info = XLSX.utils.sheet_to_json<string[]>(wb.Sheets['Görünüm'], { header: 1 });
    expect(info.find((r) => r[0] === 'Faz süzgeci')?.[1]).toBe('FAZ I');
    expect(wb.SheetNames).toContain('Faz kırılımı');
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Faz kırılımı'], { header: 1 });
    expect(rows.slice(1).filter((r) => r[0] !== 'TOPLAM').every((r) => r[0] === 'FAZ I')).toBe(true);
    const [t] = buildCostTables(p, cost, V({ phases: ['FAZ I'] }));
    const tot = rows.find((r) => r[0] === 'TOPLAM')!;
    expect(tot[4]).toBeCloseTo(Math.round(t.total.planned * 100) / 100, 2);
  });
});
