import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { importFromXlsx } from '../src/lib/excel';
import { computeCosts } from '../src/lib/calc';
import { applyPsCell, parseClipboardGrid, parsePasteNumber, PS_MONTH_COL } from '../src/lib/psTable';
import type { Project, TaskNode } from '../src/types';

const SAMPLE = readFileSync(new URL('../src/sample/PS-Tasarim.xlsx', import.meta.url));
const base = () => importFromXlsx(SAMPLE).project;
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

describe('PS tablosu hücre yazma / yapıştırma', () => {
  it('sayı biçimlerini çözer', () => {
    expect(parsePasteNumber('1.500,50')).toBe(1500.5);
    expect(parsePasteNumber('1,500.50')).toBe(1500.5);
    expect(parsePasteNumber('1.500')).toBe(1500);
    expect(parsePasteNumber('12,5')).toBe(12.5);
    expect(parsePasteNumber('1 500 TRY')).toBe(1500);
    expect(parsePasteNumber('abc')).toBeUndefined();
  });

  it('Excel panosunu matrise böler', () => {
    expect(parseClipboardGrid('a\tb\r\nc\t"d"\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('işçilik satırı: work saati ve kaynak adı yazılır; toplam güncellenir', () => {
    const p0 = base();
    const l = p0.laborLines[0];
    const res = p0.resources.find((r) => r.id !== l.resourceId)!;
    const c0 = computeCosts(p0);
    let p = applyPsCell(p0, { type: 'labor', id: l.id }, 6, '200', c0.months, {});
    p = applyPsCell(p, { type: 'labor', id: l.id }, 1, res.name.toUpperCase(), c0.months, {});
    const nl = p.laborLines.find((x) => x.id === l.id)!;
    expect(nl.workHours).toBe(200);
    expect(nl.resourceId).toBe(res.id);
    expect(computeCosts(p).lines.get(l.id)!.planned).toBeGreaterThan(0);
  });

  it('masraf satırı: alanlar ve aylık hücre (elle dağıtım) yazılır', () => {
    const p0 = base();
    const l = p0.expenseLines[0];
    const c0 = computeCosts(p0);
    const m = c0.months;
    let p = applyPsCell(p0, { type: 'expense', id: l.id }, 13, '1.250,5', m, {});
    p = applyPsCell(p, { type: 'expense', id: l.id }, 8, '9999999999', m, {});
    p = applyPsCell(p, { type: 'expense', id: l.id }, PS_MONTH_COL + 1, '700', m, c0.lines.get(l.id)!.monthly);
    p = applyPsCell(p, { type: 'expense', id: l.id }, PS_MONTH_COL + 2, '300', m, c0.lines.get(l.id)!.monthly);
    const nl = p.expenseLines.find((x) => x.id === l.id)!;
    expect(nl.unitPrice).toBe(1250.5);
    expect(nl.expenseCode).toBe('9999999999');
    expect(p.expenseTypes.some((t) => t.code === '9999999999')).toBe(true);
    expect(nl.distribution.mode).toBe('manual');
    const mo = computeCosts(p).lines.get(l.id)!.monthly;
    expect(mo[m[1]]).toBe(700);
    expect(mo[m[2]]).toBe(300);
  });

  it('task ve WBS satırı: ad, süre, tip, WBS kodu', () => {
    const p0 = base();
    const t = p0.nodes.find((n): n is TaskNode => n.kind === 'task')!;
    const w = p0.nodes.find((n) => n.kind === 'wbs' && n.parentId !== null)!;
    let p: Project = applyPsCell(p0, { type: 'node', id: t.id }, 1, 'Yeni ad', [], {});
    p = applyPsCell(p, { type: 'node', id: t.id }, 4, '15', [], {});
    p = applyPsCell(p, { type: 'node', id: t.id }, 3, 'Masraf', [], {});
    p = applyPsCell(p, { type: 'node', id: w.id }, 0, 'X.1', [], {});
    const nt = p.nodes.find((n) => n.id === t.id) as TaskNode;
    expect([nt.name, nt.durationDays, nt.taskType]).toEqual(['Yeni ad', 15, 'expense']);
    expect(p.nodes.find((n) => n.id === w.id)).toMatchObject({ code: 'X.1', codeManual: true });
  });

  it('düzenlenemeyen hücre ve geçersiz değer modeli değiştirmez', () => {
    const p0 = base();
    const l = p0.expenseLines[0];
    expect(applyPsCell(p0, { type: 'expense', id: l.id }, 11, 'abc', [], {})).toBe(p0);
    expect(sum(computeCosts(p0).lines.get(l.id)!.monthly)).toBeGreaterThanOrEqual(0);
  });
});
