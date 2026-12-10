/** Çoklu proje depolaması: dizin + proje başına ayrı kayıt (localStorage benzeri bir anahtar-değer deposu üzerinde). */
export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export interface ProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
}

export interface ProjectIndex {
  order: string[];
  current: string;
  meta: Record<string, ProjectMeta>;
  /** Hazır (gömülü) projelerden bir kez eklenmiş olanlar; silinse bile yeniden eklenmez. */
  seeded: string[];
}

export const INDEX_KEY = 'ps-planner:v1:projects';
export const LEGACY_KEY = 'ps-planner:v1:project';
export const projKey = (id: string) => `ps-planner:v1:proj:${id}`;

export function readIndex(kv: KV): ProjectIndex | null {
  try {
    const raw = kv.getItem(INDEX_KEY);
    if (!raw) return null;
    const x = JSON.parse(raw) as ProjectIndex;
    if (!x || !Array.isArray(x.order) || !x.meta) return null;
    const order = x.order.filter((id) => x.meta[id] && kv.getItem(projKey(id)) !== null);
    if (!order.length) return null;
    return { order, current: order.includes(x.current) ? x.current : order[0], meta: x.meta, seeded: x.seeded ?? [] };
  } catch {
    return null;
  }
}

export function writeIndex(kv: KV, idx: ProjectIndex): void {
  kv.setItem(INDEX_KEY, JSON.stringify(idx));
}

export function emptyIndex(): ProjectIndex {
  return { order: [], current: '', meta: {}, seeded: [] };
}

export function newProjectId(idx: ProjectIndex): string {
  let id: string;
  do id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  while (idx.meta[id]);
  return id;
}

/** Projeyi dizine ekler (kayıt yapmaz). */
export function withProject(idx: ProjectIndex, id: string, name: string, now = Date.now()): ProjectIndex {
  return { ...idx, order: idx.order.includes(id) ? idx.order : [...idx.order, id], meta: { ...idx.meta, [id]: { id, name, updatedAt: now } } };
}

export function saveProjectJson(kv: KV, idx: ProjectIndex, id: string, json: string, name: string, now = Date.now()): ProjectIndex {
  kv.setItem(projKey(id), json);
  const next = withProject(idx, id, name, now);
  writeIndex(kv, next);
  return next;
}

export function loadProjectJson(kv: KV, id: string): string | null {
  return kv.getItem(projKey(id));
}

export function removeProject(kv: KV, idx: ProjectIndex, id: string): ProjectIndex {
  kv.removeItem(projKey(id));
  const order = idx.order.filter((x) => x !== id);
  const meta = { ...idx.meta };
  delete meta[id];
  const next: ProjectIndex = { ...idx, order, meta, current: idx.current === id ? order[0] ?? '' : idx.current };
  writeIndex(kv, next);
  return next;
}

/** "#proje=Ad" (ad ya da kimlik) → proje kimliği. */
export function findByHash(idx: ProjectIndex, hash: string): string | null {
  const m = /[#&]proje=([^&]*)/.exec(hash);
  if (!m) return null;
  let q: string;
  try {
    q = decodeURIComponent(m[1]).trim().toLocaleLowerCase('tr-TR');
  } catch {
    return null;
  }
  if (!q) return null;
  const byId = idx.order.find((id) => id.toLowerCase() === q);
  if (byId) return byId;
  const exact = idx.order.find((id) => idx.meta[id].name.trim().toLocaleLowerCase('tr-TR') === q);
  if (exact) return exact;
  return idx.order.find((id) => idx.meta[id].name.toLocaleLowerCase('tr-TR').includes(q)) ?? null;
}

export function hashFor(name: string): string {
  return `#proje=${encodeURIComponent(name)}`;
}

/** Eski tek proje kaydını ("ps-planner:v1:project") ilk proje olarak taşır; eski anahtara dokunmaz. */
export function migrateLegacy(kv: KV, now = Date.now()): { idx: ProjectIndex; id: string } | null {
  const raw = kv.getItem(LEGACY_KEY);
  if (!raw) return null;
  let name = 'Projem';
  try {
    const p = JSON.parse(raw) as { name?: string; code?: string };
    if (p?.name) name = p.name;
  } catch {
    return null;
  }
  const id = 'p1';
  kv.setItem(projKey(id), raw);
  const idx = { ...withProject(emptyIndex(), id, name, now), current: id };
  writeIndex(kv, idx);
  return { idx, id };
}
