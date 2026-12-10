import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Project } from './types';
import { applyDependencies, followTaskDates } from './lib/schedule';
import { computeCosts, type CostResult } from './lib/calc';
import { renumber, rootNode } from './lib/tree';
import { loadSampleProject } from './sample/sample';
import { normalizeTimesheet } from './lib/timesheet';
import { loadTbsProject } from './sample/tbs';
import {
  emptyIndex,
  findByHash,
  hashFor,
  loadProjectJson,
  migrateLegacy,
  newProjectId,
  readIndex,
  removeProject,
  saveProjectJson,
  withProject,
  writeIndex,
  type ProjectIndex,
  type ProjectMeta,
} from './lib/projects';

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
    // Kuru tanımsız TRY projelerinde (ör. MS Project'ten gelenler) USD/EUR 1'e düşmesin: örnek proje varsayımları
    fx: { ...(p.baseCurrency === 'TRY' ? { USD: 51, EUR: 38 } : {}), [p.baseCurrency]: 1, ...(p.fx ?? {}) },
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

function readProject(id: string): Project | null {
  try {
    const raw = loadProjectJson(localStorage, id);
    return raw ? validateProject(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

const trySave = (fn: () => void) => {
  try {
    fn();
  } catch {
    /* depolama dolu/kapalı: bellekte devam */
  }
};

interface Boot {
  project: Project;
  index: ProjectIndex;
  fromSample: boolean;
  warnings: number;
  /** TBS hazır projesi bu açılışta ilk kez eklendi. */
  seededTbs: boolean;
}

/** Dizini okur/oluşturur: eski tek proje kaydını ilk proje olarak taşır, hazır TBS projesini bir kez ekler. */
function bootstrap(): Boot {
  let idx = readIndex(localStorage);
  let fromSample = false;
  let warnings = 0;
  if (!idx) {
    const m = migrateLegacy(localStorage);
    idx = m?.idx ?? emptyIndex();
    if (!m || !readProject(m.id)) {
      if (m) idx = emptyIndex();
      const s = loadSampleProject();
      fromSample = true;
      warnings = s.warnings.length;
      trySave(() => (idx = saveProjectJson(localStorage, idx!, 'p1', JSON.stringify(s.project), s.project.name)));
      idx = { ...withProject(idx, 'p1', s.project.name), current: 'p1' };
    }
  }
  let seededTbs = false;
  if (!idx.seeded.includes('tbs')) {
    try {
      const t = loadTbsProject().project;
      trySave(() => (idx = saveProjectJson(localStorage, idx!, 'tbs', JSON.stringify(t), t.name)));
      idx = { ...withProject(idx, 'tbs', t.name), seeded: [...idx.seeded, 'tbs'] };
      seededTbs = true;
    } catch {
      /* gömülü proje okunamadı: atla */
    }
  }
  const byHash = typeof location !== 'undefined' ? findByHash(idx, location.hash) : null;
  let cur = byHash ?? idx.current;
  let project = readProject(cur);
  if (!project) {
    for (const id of idx.order) {
      project = readProject(id);
      if (project) {
        cur = id;
        break;
      }
    }
  }
  if (!project) {
    const s = loadSampleProject();
    project = s.project;
    cur = 'p1';
    idx = withProject(idx, cur, project.name);
    fromSample = true;
  }
  idx = { ...idx, current: cur };
  trySave(() => writeIndex(localStorage, idx!));
  return { project, index: idx, fromSample, warnings, seededTbs };
}

export type Tab = 'projeler' | 'plan' | 'kaynak' | 'masraf' | 'timesheet' | 'maliyet' | 'gelir' | 'pstablo' | 'dosya';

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
  /** Çoklu proje */
  projects: ProjectMeta[];
  currentId: string;
  switchProject: (id: string) => void;
  /** Yeni projeyi ekleyip açar; kimliğini döndürür. */
  addProject: (p: Project) => string;
  duplicateProject: (id: string) => void;
  renameProject: (id: string, name: string) => void;
  deleteProject: (id: string) => void;
  /** Diğer projelerin (kayıtlı) özet verisi için: açık proje bellekten, diğerleri depodan okunur. */
  getProject: (id: string) => Project | null;
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('Store yok');
  return s;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const init = useRef<Boot>(null as unknown as Boot);
  if (!init.current) init.current = bootstrap();
  const [project, setProject] = useState<Project>(init.current.project);
  const [index, setIndex] = useState<ProjectIndex>(init.current.index);
  const indexRef = useRef(index);
  indexRef.current = index;
  const currentIdRef = useRef(init.current.index.current);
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
  const [tab, setTab] = useState<Tab>(init.current.seededTbs ? 'projeler' : 'plan');
  const [focus, setFocus] = useState(false);
  const [toast, setToast] = useState<string | null>(
    init.current.seededTbs
      ? 'Yeni: "TBS Dijitalleşme Projesi-V2" (MS Project dosyanızdan) hazır projeler arasına eklendi. Projeler arasında üstteki listeden veya bu ekrandan geçebilirsiniz.'
      : init.current.fromSample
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

  const persist = useCallback((p: Project, id: string) => {
    trySave(() => {
      const next = saveProjectJson(localStorage, indexRef.current, id, JSON.stringify(p), p.name);
      indexRef.current = next;
      setIndex(next);
    });
  }, []);

  const goto = useCallback(
    (id: string, p: Project) => {
      persist(projectRef.current, currentIdRef.current);
      currentIdRef.current = id;
      const idx = { ...indexRef.current, current: id };
      indexRef.current = idx;
      setIndex(idx);
      trySave(() => writeIndex(localStorage, idx));
      pastRef.current = [];
      futureRef.current = [];
      setSelectedId(null);
      setSelectedLineId(null);
      projectRef.current = p;
      setProject(p);
      if (typeof history !== 'undefined') trySave(() => history.replaceState(null, '', hashFor(p.name)));
    },
    [persist],
  );

  const switchProject = useCallback(
    (id: string) => {
      if (id === currentIdRef.current) return;
      const p = readProject(id);
      if (!p) {
        setToast('Proje okunamadı (kayıt bozuk olabilir).');
        return;
      }
      goto(id, p);
    },
    [goto],
  );

  const addProject = useCallback(
    (p: Project) => {
      const id = newProjectId(indexRef.current);
      const idx = saveProjectJson(localStorage, indexRef.current, id, JSON.stringify(p), p.name);
      indexRef.current = idx;
      setIndex(idx);
      goto(id, p);
      return id;
    },
    [goto],
  );

  const duplicateProject = useCallback(
    (id: string) => {
      const src = id === currentIdRef.current ? projectRef.current : readProject(id);
      if (!src) return;
      const name = `${src.name} (kopya)`;
      const copy: Project = { ...src, name, nodes: src.nodes.map((n) => (n.parentId === null ? { ...n, name } : n)) };
      addProject(copy);
    },
    [addProject],
  );

  const renameProject = useCallback((id: string, name: string) => {
    const nm = name.trim();
    if (!nm) return;
    const rn = (p: Project): Project => ({ ...p, name: nm, nodes: p.nodes.map((n) => (n.parentId === null ? { ...n, name: nm } : n)) });
    if (id === currentIdRef.current) {
      pastRef.current = [...pastRef.current.slice(-MAX_HISTORY + 1), projectRef.current];
      futureRef.current = [];
      const next = rn(projectRef.current);
      projectRef.current = next;
      setProject(next);
      return;
    }
    const p = readProject(id);
    if (p) persist(rn(p), id);
  }, [persist]);

  const deleteProject = useCallback(
    (id: string) => {
      const idx = indexRef.current;
      if (idx.order.length <= 1) {
        setToast('Son proje silinemez. Önce yeni bir proje oluşturun.');
        return;
      }
      const wasCurrent = id === currentIdRef.current;
      const next = removeProject(localStorage, idx, id);
      indexRef.current = next;
      setIndex(next);
      if (wasCurrent) {
        const p = readProject(next.current);
        if (p) {
          currentIdRef.current = next.current;
          pastRef.current = [];
          futureRef.current = [];
          setSelectedId(null);
          setSelectedLineId(null);
          projectRef.current = p;
          setProject(p);
        }
      }
    },
    [],
  );

  const getProject = useCallback((id: string) => (id === currentIdRef.current ? projectRef.current : readProject(id)), []);

  useEffect(() => {
    const onHash = () => {
      const id = findByHash(indexRef.current, location.hash);
      if (id && id !== currentIdRef.current) switchProject(id);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [switchProject]);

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
    const id = currentIdRef.current;
    const t = setTimeout(() => {
      try {
        const next = saveProjectJson(localStorage, indexRef.current, id, JSON.stringify(project), project.name);
        indexRef.current = next;
        setIndex(next);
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
    projects: index.order.map((id) => index.meta[id]),
    currentId: index.current,
    switchProject,
    addProject,
    duplicateProject,
    renameProject,
    deleteProject,
    getProject,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
