import { describe, expect, it } from 'vitest';
import { emptyProject } from '../src/lib/excel';
import { addDependency, addTask, addWbs, deleteNode, getNode, indent, moveNode, rootNode, wouldCreateCycle } from '../src/lib/tree';
import { applyDependencies, computeSchedule } from '../src/lib/schedule';
import { computeCosts, nodeTotals } from '../src/lib/calc';
import type { Project } from '../src/types';

function base() {
  const p0 = emptyProject('Test', '1000');
  const root = rootNode(p0)!;
  const a = addWbs(p0, root.id, 'A');
  const b = addWbs(a.project, root.id, 'B');
  return { p: b.project, root, a: a.id, b: b.id };
}

describe('WBS ağacı', () => {
  it('WBS kodlarını otomatik üretir ve taşımada yeniden numaralar', () => {
    const { p, a, b } = base();
    expect(getNode(p, a)).toMatchObject({ code: '1000.1' });
    expect(getNode(p, b)).toMatchObject({ code: '1000.2' });
    const moved = indent(p, b);
    expect(getNode(moved, b)!.parentId).toBe(a);
    expect(getNode(moved, b)).toMatchObject({ code: '1000.1.1' });
  });

  it('alt ağacı taşır, silince bağlı satır ve bağımlılıkları temizler', () => {
    const { p, a, b } = base();
    const t1 = addTask(p, a, { start: '2026-01-05', durationDays: 5 });
    const t2 = addTask(t1.project, b, { start: '2026-01-05', durationDays: 5 });
    const withDep = addDependency(t2.project, t1.id, t2.id);
    expect(withDep.dependencies).toHaveLength(1);
    const after = deleteNode(moveNode(withDep, a, b), b);
    expect(after.nodes.find((n) => n.id === t1.id)).toBeUndefined();
    expect(after.dependencies).toHaveLength(0);
  });
});

describe('Bağımlılık ve zamanlama', () => {
  it('FS bağımlılığı ardıl task’ı öncül bitince başlatır; özet bar alt task’lardan gelir', () => {
    const { p, a } = base();
    const t1 = addTask(p, a, { start: '2026-01-05', durationDays: 5 }); // 05–09 Oca
    const t2 = addTask(t1.project, a, { start: '2026-01-05', durationDays: 3 });
    const scheduled = applyDependencies(addDependency(t2.project, t1.id, t2.id));
    expect((getNode(scheduled, t2.id) as { start: string }).start).toBe('2026-01-12');
    const sch = computeSchedule(scheduled);
    expect(sch.get(a)!.start).toBe('2026-01-05');
    expect(sch.get(a)!.end).toBe('2026-01-14');
  });

  it('döngü oluşturan bağımlılığı reddeder', () => {
    expect(wouldCreateCycle([{ from: 'x', to: 'y', lag: 0 } as never], 'y', 'x')).toBe(true);
    expect(wouldCreateCycle([], 'x', 'y')).toBe(false);
  });
});

describe('Maliyet', () => {
  it('işçilik work × ücret, masraf miktar × birim fiyat; WBS roll-up toplar', () => {
    const { p, a } = base();
    const t = addTask(p, a, { start: '2026-01-05', durationDays: 10 });
    const proj: Project = {
      ...t.project,
      laborTypes: [{ id: 'lt', code: 'P1', name: 'P1', hourlyRate: 3000, currency: 'TRY' }],
      resources: [{ id: 'r1', name: 'Kişi', laborTypeId: 'lt', hoursPerDay: 8 }],
      laborLines: [{ id: 'l1', ownerId: t.id, resourceId: 'r1', workHours: 100, distribution: { mode: 'task' } }],
      expenseLines: [
        {
          id: 'e1',
          ownerId: a,
          name: 'Seyahat',
          materialDesc: '',
          expenseCode: '',
          quantity: 4,
          unit: 'ADT',
          unitPrice: 1500,
          currency: 'TRY',
          distribution: { mode: 'task' },
        },
      ],
    };
    const costs = computeCosts(proj);
    expect(nodeTotals(proj, costs, a).planned).toBe(300000 + 6000);
    expect(nodeTotals(proj, costs, rootNode(proj)!.id).planned).toBe(306000);
  });
});
