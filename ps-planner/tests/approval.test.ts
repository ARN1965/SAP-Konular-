import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { importMsdpi } from '../src/lib/msproject';
import { approvalCounts, approvalSplit, carryApproval, approvalState, setBudgetApproved } from '../src/lib/approval';
import { applyBulkRate, PLACEHOLDER_RESOURCE, workByResource } from '../src/lib/wages';
import { computeCosts, toBase } from '../src/lib/calc';
import { rootNode } from '../src/lib/tree';
import { exportToXlsx, importFromXlsx } from '../src/lib/excel';
import { shiftProject } from '../src/lib/shift';
import { EMPTY_FILTER, filterRows } from '../src/lib/planFilter';
import { planRows } from '../src/lib/planRows';

const xml = readFileSync(new URL('../src/sample/tbs.xml', import.meta.url), 'utf8');
const { project: tbs } = importMsdpi(xml, 'tbs.xml');

describe('bÃ¼tÃ§e onayÄ± (turuncu) ve toplu Ã¼cret', () => {
  it('onaysÄ±z task sayÄ±sÄ± ve WBS durumu', () => {
    const counts = approvalCounts(tbs);
    const root = rootNode(tbs)!;
    expect(counts.get(root.id)!.unapproved).toBe(17);
    expect(counts.get(root.id)!.tasks).toBe(51);
    expect(approvalState(counts, root.id)).toBe('partial');
  });

  it('toplu iÅŸaretleme: WBS seÃ§ilince altÄ±ndaki tÃ¼m task\'lar deÄŸiÅŸir, onaylÄ±ya Ã§evirince alan silinir', () => {
    const root = rootNode(tbs)!;
    const all = setBudgetApproved(tbs, [root.id], false);
    expect(approvalCounts(all).get(root.id)!.unapproved).toBe(51);
    const none = setBudgetApproved(all, [root.id], true);
    expect(approvalCounts(none).get(root.id)!.unapproved).toBe(0);
    expect(none.nodes.some((n) => n.kind === 'task' && 'budgetApproved' in n)).toBe(false);
  });

  it('onaylÄ±/onaysÄ±z Work ayrÄ±mÄ± toplamÄ± tutar', () => {
    const cost = computeCosts(tbs);
    const s = approvalSplit(tbs, (id) => {
      const lc = cost.lines.get(id);
      return lc ? toBase(tbs, lc.currency, lc.planned) : 0;
    });
    const total = tbs.laborLines.reduce((a, l) => a + l.workHours, 0);
    expect(s.workApproved + s.workUnapproved).toBeCloseTo(total, 6);
    expect(s.workUnapproved).toBeGreaterThan(0);
    expect(s.costApproved + s.costUnapproved).toBe(0);
  });

  it('toplu Ã¼cret: kaynaÄŸa baÄŸlÄ± tÃ¼m satÄ±rlara yansÄ±r, atanmamÄ±ÅŸ yer tutucu atlanÄ±r', () => {
    const next = applyBulkRate(tbs, { rate: 500, onlyZero: true });
    const costBefore = computeCosts(tbs).lines;
    const cost = computeCosts(next);
    const real = next.resources.filter((r) => r.id !== PLACEHOLDER_RESOURCE);
    expect(real.every((r) => r.rateOverride === 500)).toBe(true);
    expect(next.resources.find((r) => r.id === PLACEHOLDER_RESOURCE)?.rateOverride).toBeUndefined();
    const work = workByResource(next);
    const expected = real.reduce((a, r) => a + (work.get(r.id)?.hours ?? 0) * 500, 0);
    const got = next.laborLines
      .filter((l) => l.resourceId !== PLACEHOLDER_RESOURCE)
      .reduce((a, l) => a + (cost.lines.get(l.id)?.planned ?? 0), 0);
    expect(got).toBeCloseTo(expected, 4);
    expect([...costBefore.values()].every((l) => l.planned === 0)).toBe(true);
    // tek kaynak
    const one = applyBulkRate(tbs, { rate: 800, resourceIds: [real[0].id] });
    expect(one.resources.filter((r) => r.rateOverride === 800)).toHaveLength(1);
  });

  it('BÃ¼tÃ§e sÃ¼tun filtresi: yalnÄ±z onaysÄ±z task\'lar ve baÄŸlam WBS\'leri kalÄ±r', () => {
    const cost = computeCosts(tbs);
    const rows = planRows(tbs, false);
    const out = filterRows(tbs, cost, rows, { ...EMPTY_FILTER, approval: ['unapproved'] });
    const tasks = out.filter((r) => r.type === 'node' && r.node.kind === 'task');
    expect(tasks).toHaveLength(17);
    expect(tasks.every((r) => r.type === 'node' && r.node.kind === 'task' && r.node.budgetApproved === false)).toBe(true);
    expect(out.length).toBeGreaterThan(10);
  });

  it('Excel gidiÅŸ-dÃ¶nÃ¼ÅŸ: onaysÄ±z, milestone, faz ve baÄŸÄ±mlÄ±lÄ±klar korunur', () => {
    const back = importFromXlsx(exportToXlsx(tbs), 'x').project;
    const tasks = (p: typeof tbs) => p.nodes.filter((n) => n.kind === 'task');
    expect(tasks(back)).toHaveLength(51);
    expect(tasks(back).filter((n) => n.kind === 'task' && n.budgetApproved === false)).toHaveLength(17);
    expect(tasks(back).filter((n) => n.kind === 'task' && n.milestone)).toHaveLength(4);
    expect(tasks(back).some((n) => n.kind === 'task' && n.phase)).toBe(true);
    expect(back.dependencies).toHaveLength(48);
    expect(back.dependencies.filter((d) => d.type === 'SS')).toHaveLength(1);
    expect(back.dependencies.filter((d) => d.lag > 0)).toHaveLength(4);
    expect(back.laborLines.reduce((a, l) => a + l.workHours, 0)).toBeCloseTo(tbs.laborLines.reduce((a, l) => a + l.workHours, 0), 4);
  });

  it('Faz filtresi: yalnÄ±z seÃ§ilen fazÄ±n task\'larÄ± kalÄ±r', () => {
    const cost = computeCosts(tbs);
    const rows = planRows(tbs, false);
    const out = filterRows(tbs, cost, rows, { ...EMPTY_FILTER, phases: ['FAZ II'] });
    const tasks = out.filter((r) => r.type === 'node' && r.node.kind === 'task');
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((r) => r.type === 'node' && r.node.kind === 'task' && r.node.phase === 'FAZ II')).toBe(true);
  });

  it('turuncu bilgisi olmayan XML iÃ§in aynÄ± projeden id+ad eÅŸleÅŸmesiyle aktarÄ±lÄ±r', () => {
    const bare = importMsdpi(xml.replace(/<Flag1>[^<]*<\/Flag1>/g, ''), 'x.xml').project;
    const stripped = { ...tbs, nodes: tbs.nodes.map((n) => (n.kind === 'task' ? { ...n, budgetApproved: undefined } : n)) };
    const c = carryApproval(stripped, tbs);
    expect(c.carried).toBe(17);
    expect(bare.nodes.length).toBe(tbs.nodes.length);
    expect(carryApproval(c.project, tbs).carried).toBe(0);
  });

  it('JSON gidiÅŸ-dÃ¶nÃ¼ÅŸ ve proje kaydÄ±rma yeni alanlarÄ± korur', () => {
    const j = JSON.parse(JSON.stringify(tbs)) as typeof tbs;
    expect(j.source?.kind).toBe('msproject');
    const sh = shiftProject(tbs, '2027-09-06');
    expect(sh.nodes.filter((n) => n.kind === 'task' && n.budgetApproved === false)).toHaveLength(17);
    expect(sh.dependencies).toHaveLength(48);
    expect(sh.source?.links).toBe(tbs.source?.links);
  });
});
