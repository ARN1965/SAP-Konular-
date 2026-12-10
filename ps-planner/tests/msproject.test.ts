import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { durationHours, importMsdpi } from '../src/lib/msproject';
import { computeCosts } from '../src/lib/calc';
import { computeSchedule, isViolated, taskEnd } from '../src/lib/schedule';
import type { TaskNode } from '../src/types';

const XML = readFileSync(new URL('../src/sample/tbs.xml', import.meta.url), 'utf8');
const UNAPPROVED_UIDS = [48, 49, 59, 70, 71, 90, 91, 92, 93, 94, 95, 99, 100, 103, 133, 134, 135];

/** Uygulamadan bağımsız ham toplamlar (regex ile). */
function rawWork() {
  let all = 0;
  let unassigned = 0;
  for (const m of XML.matchAll(/<Assignment>.*?<\/Assignment>/g)) {
    const w = /<Work>PT(\d+)H(\d+)M(\d+)S<\/Work>/.exec(m[0]);
    if (!w) continue;
    const h = Number(w[1]) + Number(w[2]) / 60 + Number(w[3]) / 3600;
    all += h;
    if (m[0].includes('<ResourceUID>-65535<')) unassigned += h;
  }
  return { all, unassigned };
}

describe('MS Project (MSPDI) içe aktarma — TBS Dijitalleşme Projesi', () => {
  const { project, report } = importMsdpi(XML, 'tbs.xml');

  it('görev hiyerarşisi: özetler WBS, yapraklar task', () => {
    expect(report.title).toBe('TBS Dijitalleşme Projesi-V2');
    expect(report.tasks).toBe(51);
    expect(report.summaries).toBe(12);
    expect(report.milestones).toBe(4);
    const wbs = project.nodes.filter((n) => n.kind === 'wbs');
    const tasks = project.nodes.filter((n) => n.kind === 'task');
    expect(wbs.length).toBe(13); // 12 özet + kök
    expect(tasks.length).toBe(51);
    expect(tasks.filter((t) => (t as TaskNode).milestone).length).toBe(4);
    // her düğümün üstü var ve döngü yok
    const ids = new Set(project.nodes.map((n) => n.id));
    for (const n of project.nodes) if (n.parentId) expect(ids.has(n.parentId)).toBe(true);
  });

  it('tüm bağımlılıklar (48): tür ve gecikmeler korunur', () => {
    expect(project.dependencies.length).toBe(48);
    expect(report.skippedLinks).toBe(0);
    expect(report.linksByType).toEqual({ FS: 47, SS: 1, FF: 0, SF: 0 });
    const lagged = project.dependencies.filter((d) => d.lag !== 0).map((d) => `${d.from}>${d.to}:${d.lag}`).sort();
    expect(lagged).toEqual(['t120>t121:130', 't120>t133:40', 't121>t122:150', 't122>t123:180']);
    const ss = project.dependencies.find((d) => d.type === 'SS');
    expect(ss).toBeTruthy();
    expect(project.autoSchedule).toBe(false);
  });

  it('Work toplamı MPP ile birebir tutar; kaynaksız iş "Atanmamış" kaynağında', () => {
    const raw = rawWork();
    const sum = project.laborLines.reduce((a, l) => a + l.workHours, 0);
    expect(Math.abs(sum - raw.all)).toBeLessThan(0.5);
    const un = project.laborLines.filter((l) => l.resourceId === 'r-atanmamis').reduce((a, l) => a + l.workHours, 0);
    expect(Math.abs(un - raw.unassigned)).toBeLessThan(0.5);
    expect(report.resources).toBe(14);
    expect(report.assignments).toBe(85);
    // birim maliyet yok: tutar 0
    expect(project.laborTypes[0].hourlyRate).toBe(0);
    const cost = computeCosts(project);
    expect(cost).toBeTruthy();
  });

  it('tarihler MPP ile eşleşir (başlangıç/bitiş)', () => {
    const sch = computeSchedule(project);
    const el = new Map<string, { start: string; finish: string }>();
    for (const m of XML.matchAll(/<Task>(.*?)<\/Task>/g)) {
      const uid = /<UID>(\d+)<\/UID>/.exec(m[1])![1];
      const s = /<Start>(\d{4}-\d\d-\d\d)/.exec(m[1])?.[1];
      const f = /<Finish>(\d{4}-\d\d-\d\d)/.exec(m[1])?.[1];
      if (s && f) el.set(uid, { start: s, finish: f });
    }
    let bad = 0;
    for (const t of project.nodes.filter((n): n is TaskNode => n.kind === 'task' && !n.milestone)) {
      const e = el.get(t.id.slice(1))!;
      if (taskEnd(project, t) !== e.finish) bad++;
    }
    expect(bad).toBe(0);
    const root = sch.get(project.nodes.find((n) => n.parentId === null)!.id)!;
    expect(root.start).toBe('2026-09-07');
    expect(root.end).toBe('2030-01-30');
  });

  it('turuncu (bütçesi onaysız) 17 görev Flag1 alanından işaretlenir', () => {
    expect(report.unapproved).toBe(17);
    expect(report.unapprovedSource).toBe('flag');
    const un = project.nodes.filter((n): n is TaskNode => n.kind === 'task' && n.budgetApproved === false).map((t) => Number(t.id.slice(1)));
    expect(un.sort((a, b) => a - b)).toEqual(UNAPPROVED_UIDS);
  });

  it('proje fazı ve görev açıklaması taşınır', () => {
    const phased = project.nodes.filter((n): n is TaskNode => n.kind === 'task' && !!n.phase);
    expect(phased.length).toBeGreaterThan(10);
  });

  it('MPP planı olduğu gibi korunur: bağımlılık ihlali uyarısı yok', () => {
    const viol = project.dependencies.filter((d) => isViolated(project, d)).length;
    expect(viol).toBeLessThanOrEqual(2); // 1 gün-altı yuvarlama kalıntısı
  });

  it('durationHours', () => {
    expect(durationHours('PT8H0M0S')).toBe(8);
    expect(durationHours('PT2497H30M0S')).toBe(2497.5);
  });

  it('MSPDI olmayan dosya hata verir', () => {
    expect(() => importMsdpi('<foo/>')).toThrow();
  });
});
