import type { Dependency, DependencyType, ISODate, LaborLine, PlanNode, Project, Resource, TaskNode, WbsNode } from '../types';
import { child, kids, parseXml, txt, type XNode } from './xml';
import { workdaysBetween, normalizeStart } from './dates';
import { renumber } from './tree';

export interface MsImportReport {
  title: string;
  tasks: number;
  summaries: number;
  milestones: number;
  links: number;
  linksByType: Record<DependencyType, number>;
  skippedLinks: number;
  resources: number;
  assignments: number;
  /** Atanmamış (kaynaksız) Work satırı sayısı ve saati. */
  unassignedLines: number;
  unassignedHours: number;
  /** Tüm atamaların toplam Work'ü (saat). */
  totalWork: number;
  unapproved: number;
  unapprovedSource: 'flag' | 'none';
  weekendStarts: number;
  warnings: string[];
}

export interface MsImportResult {
  project: Project;
  report: MsImportReport;
}

const CONSTRAINTS = ['ASAP', 'ALAP', 'MSO', 'MFO', 'SNET', 'SNLT', 'FNET', 'FNLT'];
const LINK_TYPE: Record<string, DependencyType> = { '0': 'FF', '1': 'FS', '2': 'SF', '3': 'SS' };

/** 'PT8H30M0S' (ya da P1DT2H) → saat. */
export function durationHours(s: string): number {
  const m = /^(-)?P(?:(\d+)D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(s.trim());
  if (!m) return 0;
  const v = Number(m[2] ?? 0) * 24 + Number(m[3] ?? 0) + Number(m[4] ?? 0) / 60 + Number(m[5] ?? 0) / 3600;
  return m[1] ? -v : v;
}

const dateOf = (s: string): ISODate | '' => (/^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '');
const round2 = (n: number) => Math.round(n * 100) / 100;

interface AttrDef {
  name: string;
  alias: string;
}

/** Bayrak alanının anlamı: true = onaysız mı yoksa onaylı mı (alias'tan anlaşılır). Alias yoksa true = onaysız kabul edilir. */
function flagMeaning(alias: string): 'unapproved' | 'approved' {
  const a = alias.toLocaleLowerCase('tr-TR');
  if (/onaysız|onaysiz|onaylanmayan|onaylanmamış|unapproved|not approved/.test(a)) return 'unapproved';
  if (/onaylı|onayli|onaylanan|approved/.test(a)) return 'approved';
  return 'unapproved';
}

/**
 * MS Project XML (MSPDI) dosyasını PS Planlayıcı projesine çevirir.
 * Özet görevler WBS, diğerleri task olur; bağımlılıklar (FS/SS/FF/SF + gecikme), kaynaklar, atamalar (Work), milestone'lar,
 * kısıtlar ve tatiller taşınır. Birim maliyetler 0 gelir (sonradan girilir).
 */
export function importMsdpi(xml: string, fileName = ''): MsImportResult {
  const root = parseXml(xml);
  if (root.name !== 'Project') throw new Error('Bu bir MS Project XML (MSPDI) dosyası değil (kök öğe "Project" olmalı).');
  const warnings: string[] = [];
  const title = txt(root, 'Title') || txt(root, 'Name') || fileName.replace(/\.[^.]+$/, '') || 'MS Project projesi';
  const minPerDay = Number(txt(root, 'MinutesPerDay')) || 480;
  const hoursPerDay = minPerDay / 60;
  const baseCurrency = (txt(root, 'CurrencyCode') || 'TRY').toUpperCase();
  const projStart = dateOf(txt(root, 'StartDate'));

  // Genişletilmiş alan tanımları (alias'lar)
  const defs = new Map<string, AttrDef>();
  for (const a of kids(child(root, 'ExtendedAttributes'), 'ExtendedAttribute')) defs.set(txt(a, 'FieldID'), { name: txt(a, 'FieldName'), alias: txt(a, 'Alias') });
  const defOf = (pred: (d: AttrDef) => boolean) => [...defs.entries()].find(([, d]) => pred(d));
  const phaseId = defOf((d) => /faz|phase/i.test(d.alias))?.[0];
  const noteId = defOf((d) => /açıklama|aciklama|detay|description/i.test(d.alias))?.[0];
  const flagDef = defOf((d) => /^Flag\d+$/.test(d.name) && /onay|budget|bütçe|butce/i.test(d.alias)) ?? defOf((d) => d.name === 'Flag1');
  const flagId = flagDef?.[0];
  const flagMeans = flagDef ? flagMeaning(flagDef[1].alias) : 'unapproved';

  // Takvim tatilleri (çalışılmayan istisnalar)
  const holidays: ISODate[] = [];
  for (const cal of kids(child(root, 'Calendars'), 'Calendar')) {
    if (txt(cal, 'IsBaseCalendar') !== '1') continue;
    for (const ex of kids(child(cal, 'Exceptions'), 'Exception')) {
      if (txt(ex, 'DayWorking') !== '0') continue;
      const tp = child(ex, 'TimePeriod');
      const a = dateOf(txt(tp, 'FromDate'));
      const b = dateOf(txt(tp, 'ToDate'));
      if (!a || !b) continue;
      const days = Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
      if (days > 400) continue;
      for (let i = 0; i <= days; i++) holidays.push(new Date(Date.parse(a) + i * 86400000).toISOString().slice(0, 10));
    }
  }

  // Görevler: dosya sırası = anahat sırası; OutlineLevel ile hiyerarşi kurulur
  const taskEls = kids(child(root, 'Tasks'), 'Task');
  const byUid = new Map<string, XNode>();
  for (const t of taskEls) byUid.set(txt(t, 'UID'), t);
  const projectTask = taskEls.find((t) => txt(t, 'OutlineLevel') === '0' || txt(t, 'UID') === '0');
  const rootId = 'w-root';
  const nodes: PlanNode[] = [];
  const rootNodeObj: WbsNode = { id: rootId, kind: 'wbs', parentId: null, name: txt(projectTask, 'Name') || title, code: 'MPP', codeManual: true };
  nodes.push(rootNodeObj);
  const nodeOf = new Map<string, string>(); // MS UID -> düğüm id
  const stack: { level: number; id: string }[] = [{ level: 0, id: rootId }];
  let summaries = 0;
  let milestones = 0;
  let taskCount = 0;
  let unapproved = 0;
  let weekendStarts = 0;
  const durOf = new Map<string, number>();
  const taskMeta = new Map<string, { uid: string; el: XNode }>();

  for (const el of taskEls) {
    if (el === projectTask) continue;
    const uid = txt(el, 'UID');
    const level = Number(txt(el, 'OutlineLevel')) || 1;
    while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
    const parentId = stack[stack.length - 1].id;
    const name = txt(el, 'Name') || `Görev ${uid}`;
    const isSummary = txt(el, 'Summary') === '1';
    const attr = (id?: string) => (id ? kids(el, 'ExtendedAttribute').find((a) => txt(a, 'FieldID') === id) : undefined);
    if (isSummary) {
      const id = `w${uid}`;
      nodes.push({ id, kind: 'wbs', parentId, name, code: txt(el, 'WBS') || txt(el, 'OutlineNumber'), codeManual: true });
      nodeOf.set(uid, id);
      stack.push({ level, id });
      summaries++;
      continue;
    }
    const start = dateOf(txt(el, 'Start')) || projStart || '2000-01-03';
    const finish = dateOf(txt(el, 'Finish')) || start;
    const isMs = txt(el, 'Milestone') === '1';
    const s = normalizeStart(start, 'work5');
    if (s !== start) weekendStarts++;
    const durationDays = isMs ? 1 : workdaysBetween(s, finish < s ? s : finish, 'work5');
    const id = `t${uid}`;
    const flagVal = txt(attr(flagId), 'Value');
    let approved = true;
    if (flagId && flagVal) {
      const on = flagVal === '1' || flagVal.toLowerCase() === 'true';
      approved = flagMeans === 'unapproved' ? !on : on;
    }
    const c = Number(txt(el, 'ConstraintType')) || 0;
    const note = [txt(attr(noteId), 'Value'), txt(el, 'Notes')].filter(Boolean).join('\n\n');
    const t: TaskNode = {
      id,
      kind: 'task',
      parentId,
      name,
      taskType: 'labor',
      start: s,
      durationDays,
      progress: Math.max(0, Math.min(100, Number(txt(el, 'PercentComplete')) || 0)),
      ...(isMs ? { milestone: true } : {}),
      ...(approved ? {} : { budgetApproved: false }),
      ...(phaseId && txt(attr(phaseId), 'Value') ? { phase: txt(attr(phaseId), 'Value') } : {}),
      ...(note ? { note } : {}),
      ...(c > 0 && CONSTRAINTS[c] ? { constraint: { type: CONSTRAINTS[c], ...(dateOf(txt(el, 'ConstraintDate')) ? { date: dateOf(txt(el, 'ConstraintDate')) as ISODate } : {}) } } : {}),
      ...(txt(el, 'WBS') ? { wbsCode: txt(el, 'WBS') } : {}),
    };
    nodes.push(t);
    nodeOf.set(uid, id);
    durOf.set(id, durationDays);
    taskMeta.set(id, { uid, el });
    taskCount++;
    if (isMs) milestones++;
    if (!approved) unapproved++;
  }

  // Bağımlılıklar
  const deps: Dependency[] = [];
  const linksByType: Record<DependencyType, number> = { FS: 0, SS: 0, FF: 0, SF: 0 };
  let skippedLinks = 0;
  let linkCount = 0;
  for (const el of taskEls) {
    const to = nodeOf.get(txt(el, 'UID'));
    for (const l of kids(el, 'PredecessorLink')) {
      linkCount++;
      const from = nodeOf.get(txt(l, 'PredecessorUID'));
      const toIsTask = to ? nodes.find((n) => n.id === to)?.kind === 'task' : false;
      const fromIsTask = from ? from.startsWith('t') : false;
      if (!from || !to || !toIsTask || !fromIsTask) {
        skippedLinks++;
        warnings.push(`Özet görevi içeren bağımlılık atlandı: ${txt(l, 'PredecessorUID')} → ${txt(el, 'UID')}`);
        continue;
      }
      const type = LINK_TYPE[txt(l, 'Type')] ?? 'FS';
      const raw = Number(txt(l, 'LinkLag')) || 0; // 1/10 dakika
      const fmt = Number(txt(l, 'LagFormat')) || 7;
      const mins = raw / 10;
      let lag: number;
      if (fmt === 19 || fmt === 20 || fmt === 51) lag = round2(((raw / 100) * (durOf.get(from) ?? 0)) / 1); // yüzde (öncül süresine göre)
      else if (fmt === 3 || fmt === 4) lag = mins / minPerDay; // dakika
      else if (fmt === 5 || fmt === 6) lag = mins / 60 / hoursPerDay; // saat
      else if (fmt === 9 || fmt === 10) lag = (mins / minPerDay) * 1; // hafta: yaklaşık, aşağıda 5 ile çarpılır
      else if (fmt === 11 || fmt === 12) lag = (mins / minPerDay) * 1;
      else lag = mins / minPerDay; // gün (7) ve geçen gün (8)
      if (fmt === 9 || fmt === 10) lag *= 5;
      if (fmt === 11 || fmt === 12) lag *= 20;
      if (fmt === 8 || fmt === 6 || fmt === 4 || fmt === 10 || fmt === 12) {
        // geçen (elapsed) süre: takvim gününü iş gününe çevir
        lag = Math.round((lag * 5) / 7);
        warnings.push(`Geçen (elapsed) gecikme iş gününe yaklaştırıldı: ${txt(l, 'PredecessorUID')} → ${txt(el, 'UID')}`);
      }
      lag = Math.round(lag);
      deps.push({ id: `d${deps.length + 1}`, from, to, type, lag });
      linksByType[type]++;
    }
  }

  // Kaynaklar
  const lt = { id: 'lt-mpp', code: 'MPP', name: 'MS Project kaynağı (ücret sonra girilecek)', hourlyRate: 0, currency: baseCurrency };
  const resources: Resource[] = [];
  const resOf = new Map<string, string>();
  for (const r of kids(child(root, 'Resources'), 'Resource')) {
    const uid = txt(r, 'UID');
    const name = txt(r, 'Name');
    if (!name || uid === '0') continue;
    resources.push({ id: `r${uid}`, name, laborTypeId: lt.id, hoursPerDay });
    resOf.set(uid, `r${uid}`);
  }

  // Atamalar → işçilik satırları (Work); kaynaksız (-65535) iş "Atanmamış" kaynağına
  const laborLines: LaborLine[] = [];
  let assignments = 0;
  let totalWork = 0;
  let unassignedLines = 0;
  let unassignedHours = 0;
  const assigned = new Set<string>();
  let needUnassigned = false;
  const UN = 'r-atanmamis';
  for (const a of kids(child(root, 'Assignments'), 'Assignment')) {
    const owner = nodeOf.get(txt(a, 'TaskUID'));
    if (!owner) continue;
    const work = round2(durationHours(txt(a, 'Work')));
    const ru = txt(a, 'ResourceUID');
    const res = resOf.get(ru);
    assignments++;
    if (!res) {
      if (work <= 0) continue;
      needUnassigned = true;
      unassignedLines++;
      unassignedHours += work;
      totalWork += work;
      laborLines.push({ id: `l${laborLines.length + 1}`, ownerId: owner, resourceId: UN, workHours: work, distribution: { mode: 'task' } });
      assigned.add(owner);
      continue;
    }
    totalWork += work;
    laborLines.push({ id: `l${laborLines.length + 1}`, ownerId: owner, resourceId: res, workHours: work, distribution: { mode: 'task' } });
    assigned.add(owner);
  }
  // Atama olmayan ama task Work'ü olan görevler
  for (const [id, m] of taskMeta) {
    if (assigned.has(id)) continue;
    const w = round2(durationHours(txt(m.el, 'Work')));
    if (w <= 0) continue;
    needUnassigned = true;
    unassignedLines++;
    unassignedHours += w;
    totalWork += w;
    laborLines.push({ id: `l${laborLines.length + 1}`, ownerId: id, resourceId: UN, workHours: w, distribution: { mode: 'task' } });
  }
  if (needUnassigned) resources.push({ id: UN, name: 'Atanmamış (kaynak yok)', laborTypeId: lt.id, hoursPerDay });

  const project: Project = renumber({
    version: 1,
    name: title,
    code: 'MPP',
    startDate: projStart || nodes.find((n): n is TaskNode => n.kind === 'task')?.start || '2000-01-03',
    calendar: 'work5',
    baseCurrency,
    fx: { ...(baseCurrency === 'TRY' ? { USD: 51, EUR: 38 } : {}), [baseCurrency]: 1 },
    autoSchedule: false,
    laborTypes: [lt],
    resources,
    expenseTypes: [],
    nodes,
    laborLines,
    expenseLines: [],
    dependencies: deps,
    ...(holidays.length ? { holidays } : {}),
    source: { kind: 'msproject', title, importedAt: new Date().toISOString().slice(0, 10), tasks: taskCount, links: deps.length },
  });

  return {
    project,
    report: {
      title,
      tasks: taskCount,
      summaries,
      milestones,
      links: linkCount,
      linksByType,
      skippedLinks,
      resources: resources.filter((r) => r.id !== UN).length,
      assignments,
      unassignedLines,
      unassignedHours: round2(unassignedHours),
      totalWork: round2(totalWork),
      unapproved,
      unapprovedSource: flagId ? 'flag' : 'none',
      weekendStarts,
      warnings,
    },
  };
}
