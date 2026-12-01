import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { emptyProject, exportToXlsx, importFromXlsx } from '../src/lib/excel';
import { computeCosts } from '../src/lib/calc';
import { applyDependencies, computeSchedule, followTaskDates, isViolated } from '../src/lib/schedule';
import { addDependency, addTask, addWbs, rootNode, updateDependency, updateNode, wouldCreateCycle } from '../src/lib/tree';
import { addExpenseLine, addLaborLine } from '../src/lib/lines';
import { taskEnd } from '../src/lib/schedule';
import type { DependencyType, Project, TaskNode } from '../src/types';

/** A: 02.03.2026 (Pzt) başlar, 5 gün → 06.03 (Cum) biter. B: 3 gün, başlangıçta A ile aynı gün. */
function twoTasks(type: DependencyType, lag: number): { p: Project; a: string; b: string } {
  let p = emptyProject('T', '1');
  const root = rootNode(p)!;
  const ra = addTask(p, root.id, { name: 'A', start: '2026-03-02', durationDays: 5 });
  const rb = addTask(ra.project, root.id, { name: 'B', start: '2026-03-02', durationDays: 3 });
  p = addDependency(rb.project, ra.id, rb.id, lag, type);
  const lt = p.laborTypes[0] ?? { id: 'lt1', code: 'P1', name: 'P1', hourlyRate: 100, currency: 'TRY' };
  p = { ...p, laborTypes: p.laborTypes.length ? p.laborTypes : [lt], resources: [{ id: 'r1', name: 'Personel1', laborTypeId: p.laborTypes[0]?.id ?? lt.id, hoursPerDay: 8 }] };
  return { p, a: ra.id, b: rb.id };
}
const startOf = (p: Project, id: string) => (p.nodes.find((n) => n.id === id) as TaskNode).start;

describe('Bağımlılık türleri ve gecikme', () => {
  const cases: [DependencyType, number, string][] = [
    ['FS', 0, '2026-03-09'],
    ['FS', 2, '2026-03-11'],
    ['FS', -1, '2026-03-06'],
    ['SS', 0, '2026-03-02'],
    ['SS', 2, '2026-03-04'],
    ['FF', 0, '2026-03-04'], // B 3 gün: 04-05-06 → bitiş = A bitişi
    ['FF', 2, '2026-03-06'],
    ['SF', 5, '2026-03-05'], // B bitişi ≥ A başlangıcı + 5 iş günü (09.03) → 05,06,09
  ];
  it.each(cases)('%s lag %i → ardıl başlangıcı %s', (type, lag, expected) => {
    const { p, b } = twoTasks(type, lag);
    expect(p.dependencies[0].type).toBe(type);
    const out = applyDependencies(p);
    expect(startOf(out, b)).toBe(expected);
    expect(isViolated(out, out.dependencies[0])).toBe(false);
  });

  it('SF ve FF bağımlılığında ardıl bitişi öncüle göre hesaplanır', () => {
    const { p, a, b } = twoTasks('FF', 0);
    const out = applyDependencies(p);
    expect(taskEnd(out, out.nodes.find((n) => n.id === b) as TaskNode)).toBe(taskEnd(out, out.nodes.find((n) => n.id === a) as TaskNode));
  });

  it('zaten sağlanan bağımlılıkta ardıl geri çekilmez; ihlal tespit edilir', () => {
    const { p, b } = twoTasks('FS', 0);
    const late = updateNode(p, b, { start: '2026-03-16' });
    expect(startOf(applyDependencies(late), b)).toBe('2026-03-16');
    const early = updateNode(p, b, { start: '2026-03-03' });
    expect(isViolated(early, early.dependencies[0])).toBe(true);
  });

  it('tür ve gecikme sonradan değiştirilebilir', () => {
    const { p, b } = twoTasks('FS', 0);
    const q = updateDependency(p, p.dependencies[0].id, { type: 'SS', lag: 1 });
    expect(startOf(applyDependencies(q), b)).toBe('2026-03-03');
  });

  it('döngü ve yinelenen bağımlılık reddedilir (tür ne olursa olsun)', () => {
    const { p, a, b } = twoTasks('SS', 0);
    expect(wouldCreateCycle(p.dependencies, b, a)).toBe(true);
    expect(addDependency(p, b, a, 0, 'FF')).toBe(p);
    expect(addDependency(p, a, b, 0, 'FS')).toBe(p);
    const c = addTask(p, rootNode(p)!.id, { name: 'C' });
    const p2 = addDependency(c.project, b, c.id, 0, 'FS');
    expect(p2.dependencies).toHaveLength(2);
    expect(addDependency(p2, c.id, a, 0, 'SS')).toBe(p2);
  });
});

describe('Satırlar task tarihlerini izler', () => {
  it('task kayınca "eşit" dağılım task tarihlerini izleyen moda döner, aylıklar yeni aralığa kayar; manuel korunur', () => {
    const { p: p0, a } = twoTasks('FS', 0);
    const r = rootNode(p0)!;
    const lab = addLaborLine(p0, a, p0.resources[0].id)!;
    const ex = addExpenseLine(lab.project, a);
    const exs = { ...ex.project, expenseLines: ex.project.expenseLines.map((l) => (l.id === ex.id ? { ...l, quantity: 1, unitPrice: 600, distribution: { mode: 'manual' as const, values: { '2026-03': 600 } } } : l)) };
    const evenP = { ...exs, laborLines: exs.laborLines.map((l) => (l.id === lab.id ? { ...l, workHours: 100, distribution: { mode: 'even' as const, start: '2026-03', end: '2026-03' } } : l)) };
    const moved = followTaskDates(evenP, updateNode(evenP, a, { start: '2026-05-04' }));
    const labAfter = moved.laborLines.find((l) => l.id === lab.id)!;
    expect(labAfter.distribution.mode).toBe('task');
    const c = computeCosts(moved);
    const months = Object.keys(c.lines.get(lab.id)!.monthly).filter((m) => c.lines.get(lab.id)!.monthly[m] > 0);
    expect(months).toEqual(['2026-05']);
    const exAfter = moved.expenseLines.find((l) => l.id === ex.id)!;
    expect(exAfter.distribution.mode).toBe('manual');
    expect(c.lines.get(ex.id)!.outside).toBe(true); // elle girilen ay task aralığı dışında → uyarı
    expect(r.id).toBeTruthy();
  });

  it('satırın tarihleri sahibinin (task) tarihidir: ayrı tarih tutulmaz', () => {
    const { p, a } = twoTasks('FS', 0);
    const lab = addLaborLine(p, a, p.resources[0].id)!;
    expect(Object.keys(lab.project.laborLines[0])).not.toContain('start');
    const q = updateNode(lab.project, a, { start: '2026-04-06', durationDays: 10 });
    const sp = computeSchedule(q).get(a)!;
    expect(sp.start).toBe('2026-04-06');
    expect(sp.end).toBe('2026-04-17');
  });
});

describe('WBS tarihleri aşağıdan yukarıya', () => {
  it('çok seviyeli roll-up: en erken başlangıç, en geç bitiş', () => {
    let p = emptyProject('R', '1');
    const root = rootNode(p)!;
    const w1 = addWbs(p, root.id, 'W1');
    const w2 = addWbs(w1.project, w1.id, 'W1.1');
    const t1 = addTask(w2.project, w2.id, { name: 'x', start: '2026-03-09', durationDays: 5 });
    const t2 = addTask(t1.project, w2.id, { name: 'y', start: '2026-03-02', durationDays: 3 });
    const t3 = addTask(t2.project, w1.id, { name: 'z', start: '2026-03-16', durationDays: 5 });
    p = t3.project;
    const s = computeSchedule(p);
    expect(s.get(w2.id)).toMatchObject({ start: '2026-03-02', end: '2026-03-13' });
    expect(s.get(w1.id)).toMatchObject({ start: '2026-03-02', end: '2026-03-20' });
    expect(s.get(root.id)).toMatchObject({ start: '2026-03-02', end: '2026-03-20' });
    // task değişince üst seviyeler de değişir
    const q = updateNode(p, t3.id, { durationDays: 10 });
    expect(computeSchedule(q).get(root.id)!.end).toBe('2026-03-27');
  });
});

describe('Excel / JSON gidiş-dönüş', () => {
  it('bağımlılık türü ve gecikme Excel ile korunur', () => {
    const { p } = twoTasks('SF', 3);
    const back = importFromXlsx(exportToXlsx(p)).project;
    expect(back.dependencies).toHaveLength(1);
    expect(back.dependencies[0]).toMatchObject({ type: 'SF', lag: 3 });
    const json = JSON.parse(JSON.stringify(p)) as Project;
    expect(json.dependencies[0]).toMatchObject({ type: 'SF', lag: 3 });
  });

  it('eski dosya (Tür sütunu yok) FS olarak içe aktarılır', () => {
    const { p } = twoTasks('FS', 1);
    const wb = XLSX.read(exportToXlsx(p), { type: 'array' });
    const ws = wb.Sheets['Bağımlılıklar'];
    expect(ws).toBeTruthy();
    for (const k of Object.keys(ws)) if (k.startsWith('F')) delete ws[k];
    const old = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const back = importFromXlsx(old).project;
    expect(back.dependencies[0]).toMatchObject({ type: 'FS', lag: 1 });
  });
});
