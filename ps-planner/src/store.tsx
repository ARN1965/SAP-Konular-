import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Project } from './types';
import { applyDependencies, followTaskDates } from './lib/schedule';
import { computeCosts, type CostResult } from './lib/calc';
import { renumber, rootNode } from './lib/tree';
import { loadSampleProject } from './sample/sample';
import { normalizeTimesheet } from './lib/timesheet';

const KEY = 'ps-planner:v1:project';
const MAX_HISTORY = 100;

function normalizeFxMonthly(x: Project['fxMonthly']): Project['fxMonthly'] {
  if (!x || typeof x !== 'object') return undefined;
  const out: NonNullable<Project['fxMonthly']> = {};
  for (const [c, t] of Object.entries(x)) {
    const e = Object.entries(t ?? {}).filter(([k, v]) => /^\d{4}-\d{2}$/.test(k) && Number(v) > 0).map(([k, v]) => [k, Number(v)] as const);
    if (e.length) out[c] = Object.fromEntries(e);
  }
  return Object.keys(out).length ? out : undefined;
}

export function validateProject(x: unknown): Project {
  const p = x as Project;
  if (!p || p.version !== 1 || !Array.isArray(p.nodes) || !Array.isArray(p.laborLines) || !Array.isArray(p.expenseLines)) {
    throw new Error('Geçerli bir PS Planlayıcı proje dosyası değil.');
  }
  const out: Project = {
    ...p,
    resources: p.resources ?? [],
    laborTypes: p.laborTypes ?? [],
    expenseTypes: p.expenseTypes ?? [],
    dependencies: (p.dependencies ?? []).map((d) => ({ ...d, type: d.type ?? 'FS', lag: d.lag ?? 0 })),
    fx: { [p.baseCurrency]: 1, ...(p.fx ?? {}) },
    fxMonthly: normalizeFxMonthly(p.fxMonthly),
    autoSchedule: p.autoSchedule ?? true,
    calendar: p.calendar ?? 'work5',
    timesheet: undefined,
    timesheetLocks: undefined,
    holidays: undefined,
    milestones: Array.isArray(p.milestones)
      ? p.milestones.map((m) => ({ ...m, name: m.name ?? '', amount: Number(m.amount) || 0, currency: m.currency || p.baseCurrency, status: m.status ?? 'planned' }))
      : undefined,
    ...normalizeTimesheet(p),
  };
  if (!rootNode(out)) throw new Error('Projede kök WBS bulunamadı.');
  return renumber(out);
}

function loadInitial(): { project: Project; fromSample: boolean; warnings: number } {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { project: validateProject(JSON.parse(raw)), fromSample: false, warnings: 0 };
  } catch {
    /* bozuk kayıt: örnekle devam */
  }
  const s = loadSampleProject();
  return { project: s.project, fromSample: true, warnings: s.warnings.length };
}

export type Tab = 'plan' | 'kaynak' | 'masraf' | 'timesheet' | 'maliyet' | 'gelir' | 'pstablo' | 'dosya';

interface Store {
  project: Project;
  cost: CostResult;
  selectedId: string | null;
  select: (id: string | null) => void;
  /** Plan tablosunda seçili işçilik/masraf satırı (seçilince üst düğüm de seçilir). */
  selectedLineId: string | null;
  selectLine: (lineId: string, ownerId: string) => void;
  /** Geçmişe kaydederek projeyi değiştirir (geri al/yinele için). */
  update: (fn: (p: Project) => Project) => void;
  /** Sürükleme gibi sürekli değişimlerde: geçmişe yalnız `begin` ile bir kez yazılır. */
  begin: () => void;
  live: (fn: (p: Project) => Project) => void;
  replaceProject: (p: Project) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  tab: Tab;
  setTab: (t: Tab) => void;
  /** Plan sekmesinde üst başlık ve sekmeleri gizleyip tüm alanı plana verir. */
  focus: boolean;
  setFocus: (v: boolean) => void;
  toast: string | null;
  notify: (msg: string) => void;
  savedAt: number | null;
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('Store yok');
  return s;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const init = useRef(loadInitial());
  const [project, setProject] = useState<Project>(init.current.project);
  const pastRef = useRef<Project[]>([]);
  const futureRef = useRef<Project[]>([]);
  const [, force] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    setSelectedLineId(null);
  }, []);
  const selectLine = useCallback((lineId: string, ownerId: string) => {
    setSelectedId(ownerId);
    setSelectedLineId(lineId);
  }, []);
  const [tab, setTab] = useState<Tab>('plan');
  const [focus, setFocus] = useState(false);
  const [toast, setToast] = useState<string | null>(
    init.current.fromSample
      ? `Örnek proje (PS-Tasarım.xlsx) yüklendi.${init.current.warnings ? ` Kaynak dosyada ${init.current.warnings} satırın aylık dağılımı plan tutarıyla tutmuyor (fark "Maliyet özeti"nde görünür).` : ''} Kendi projeniz için "Dosya" sekmesinden "Boş proje oluştur" seçin.`
      : null,
  );
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;

  const finalize = useCallback((p: Project, prev: Project) => followTaskDates(prev, p.autoSchedule ? applyDependencies(p) : p), []);

  const pushPast = useCallback(() => {
    pastRef.current = [...pastRef.current.slice(-MAX_HISTORY + 1), projectRef.current];
    futureRef.current = [];
  }, []);

  const update = useCallback(
    (fn: (p: Project) => Project) => {
      const next = finalize(fn(projectRef.current), projectRef.current);
      if (next === projectRef.current) return;
      pushPast();
      projectRef.current = next;
      setProject(next);
    },
    [finalize, pushPast],
  );

  const begin = useCallback(() => {
    pushPast();
    force((x) => x + 1);
  }, [pushPast]);

  const live = useCallback(
    (fn: (p: Project) => Project) => {
      const next = finalize(fn(projectRef.current), projectRef.current);
      projectRef.current = next;
      setProject(next);
    },
    [finalize],
  );

  const replaceProject = useCallback((p: Project) => {
    pastRef.current = [];
    futureRef.current = [];
    select(null);
    projectRef.current = p;
    setProject(p);
  }, []);

  const undo = useCallback(() => {
    const prev = pastRef.current[pastRef.current.length - 1];
    if (!prev) return;
    pastRef.current = pastRef.current.slice(0, -1);
    futureRef.current = [projectRef.current, ...futureRef.current];
    projectRef.current = prev;
    setProject(prev);
  }, []);

  const redo = useCallback(() => {
    const next = futureRef.current[0];
    if (!next) return;
    futureRef.current = futureRef.current.slice(1);
    pastRef.current = [...pastRef.current, projectRef.current];
    projectRef.current = next;
    setProject(next);
  }, []);
  const notify = useCallback((msg: string) => setToast(msg), []);

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(project));
        setSavedAt(Date.now());
      } catch {
        setToast('Tarayıcı depolaması dolu veya kapalı: otomatik kayıt yapılamadı. Lütfen "Dosya" sekmesinden JSON/Excel olarak kaydedin.');
      }
    }, 500);
    return () => clearTimeout(t);
  }, [project]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  const cost = useMemo(() => computeCosts(project), [project]);

  const value: Store = {
    project,
    cost,
    selectedId,
    select,
    selectedLineId,
    selectLine,
    update,
    begin,
    live,
    replaceProject,
    undo,
    redo,
    canUndo: pastRef.current.length > 0,
    canRedo: futureRef.current.length > 0,
    tab,
    setTab,
    focus,
    setFocus,
    toast,
    notify,
    savedAt,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
