import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CURRENCIES, type Project } from '../types';
import { METHODS, METHOD_LABEL, type DistMethod } from '../lib/expenses';
import { CATEGORIES, CATEGORY_LABEL, isActive, type FilterKey, type PlanFilter, type RowCategory } from '../lib/planFilter';

export type FilterCol = 'name' | 'type' | 'start' | 'dur' | 'end' | 'pct' | 'pred' | 'bud' | 'faz' | 'code' | 'work' | 'cur' | 'amt' | 'dist';

/** Hangi filtre alanları hangi sütun başlığından yönetilir. */
export const COL_FILTER_KEYS: Record<FilterCol, FilterKey[]> = {
  name: ['name', 'resources', 'warnOnly'],
  type: ['types'],
  start: ['start'],
  dur: ['dur'],
  end: ['end'],
  pct: ['pct'],
  pred: ['pred'],
  bud: ['approval'],
  faz: ['phases'],
  code: ['laborTypes', 'code'],
  work: ['work'],
  cur: ['currencies'],
  amt: ['amt'],
  dist: ['dist'],
};

export const colActive = (f: PlanFilter, c: FilterCol) => COL_FILTER_KEYS[c].some((k) => isActive(f, k));

const num = (s: string): number | undefined => {
  const v = parseFloat(s.replace(',', '.'));
  return Number.isFinite(v) ? v : undefined;
};

const phaseList = (p: Project) => {
  const set = new Set<string>();
  for (const n of p.nodes) if (n.kind === 'task') set.add(n.phase ?? '');
  return [...set].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'tr', { numeric: true }))).map((v) => ({ id: v, label: v || '(faz yok)' }));
};

function toggle<T>(arr: T[] | undefined, v: T, on: boolean): T[] | undefined {
  const s = new Set(arr ?? []);
  if (on) s.add(v);
  else s.delete(v);
  return s.size ? [...s] : undefined;
}

function Checks<T extends string>({ items, value, onChange }: { items: { id: T; label: string }[]; value: T[] | undefined; onChange: (v: T[] | undefined) => void }) {
  return (
    <div className="flt-checks">
      {items.map((it) => (
        <label key={it.id}>
          <input type="checkbox" checked={!!value?.includes(it.id)} onChange={(e) => onChange(toggle(value, it.id, e.target.checked))} /> {it.label}
        </label>
      ))}
    </div>
  );
}

/** Sütun başlığındaki ▼ simgesine tıklayınca açılan Excel otomatik filtresi benzeri menü. */
export function FilterMenu({
  col,
  anchor,
  project,
  filter,
  onChange,
  onClose,
}: {
  col: FilterCol;
  anchor: DOMRect;
  project: Project;
  filter: PlanFilter;
  onChange: (f: PlanFilter) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: anchor.left, top: anchor.bottom + 2 });
  const set = (patch: Partial<PlanFilter>) => onChange({ ...filter, ...patch });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(4, Math.min(anchor.left, window.innerWidth - w - 4));
    let top = anchor.bottom + 2;
    if (top + h > window.innerHeight - 4) top = Math.max(4, anchor.top - h - 2);
    setPos({ left, top });
  }, [anchor, col]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (ref.current && !ref.current.contains(t) && !t.closest('.flt-btn')) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [onClose]);

  const clear = () => {
    const next = { ...filter };
    for (const k of COL_FILTER_KEYS[col]) delete next[k];
    onChange(next);
  };

  const range = (k: 'dur' | 'pct' | 'work' | 'amt', label: string) => (
    <div className="flt-range">
      <label>
        En az
        <input type="number" aria-label={`${label} en az`} value={filter[k]?.min ?? ''} onChange={(e) => set({ [k]: { ...filter[k], min: num(e.target.value) } })} />
      </label>
      <label>
        En çok
        <input type="number" aria-label={`${label} en çok`} value={filter[k]?.max ?? ''} onChange={(e) => set({ [k]: { ...filter[k], max: num(e.target.value) } })} />
      </label>
    </div>
  );
  const dates = (k: 'start' | 'end') => (
    <div className="flt-range">
      <label>
        ≥ (şundan sonra)
        <input type="date" aria-label={`${k === 'start' ? 'Başlangıç' : 'Bitiş'} ≥`} value={filter[k]?.from ?? ''} onChange={(e) => set({ [k]: { ...filter[k], from: e.target.value || undefined } })} />
      </label>
      <label>
        ≤ (şundan önce)
        <input type="date" aria-label={`${k === 'start' ? 'Başlangıç' : 'Bitiş'} ≤`} value={filter[k]?.to ?? ''} onChange={(e) => set({ [k]: { ...filter[k], to: e.target.value || undefined } })} />
      </label>
    </div>
  );

  const title: Record<FilterCol, string> = {
    name: 'WBS / Task filtresi',
    type: 'Tip filtresi',
    start: 'Başlangıç filtresi',
    dur: 'Süre (iş günü) filtresi',
    end: 'Bitiş filtresi',
    pct: '% tamamlanma filtresi',
    pred: 'Öncül filtresi',
    bud: 'Bütçe onayı filtresi',
    faz: 'Faz filtresi',
    code: 'Kod / Tür filtresi',
    work: 'Work (sa) filtresi',
    cur: 'Para birimi filtresi',
    amt: 'Tutar filtresi',
    dist: 'Dağıtım yöntemi filtresi',
  };

  return createPortal(
    <div ref={ref} className="flt-menu" role="dialog" aria-label={title[col]} style={{ left: pos.left, top: pos.top }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="flt-title">{title[col]}</div>
      {col === 'name' && (
        <>
          <input
            className="flt-text"
            autoFocus
            placeholder="Ad, kod, malzeme, personel içerir…"
            value={filter.name ?? ''}
            onChange={(e) => set({ name: e.target.value || undefined })}
          />
          <div className="flt-sub">Personel</div>
          <Checks items={project.resources.map((r) => ({ id: r.id, label: r.name }))} value={filter.resources} onChange={(v) => set({ resources: v })} />
          <label className="flt-one">
            <input type="checkbox" checked={!!filter.warnOnly} onChange={(e) => set({ warnOnly: e.target.checked || undefined })} /> ⚠ Yalnız uyarısı olanlar
          </label>
        </>
      )}
      {col === 'code' && (
        <>
          <div className="flt-sub">İşçilik türü</div>
          <Checks items={project.laborTypes.map((t) => ({ id: t.id, label: t.code }))} value={filter.laborTypes} onChange={(v) => set({ laborTypes: v })} />
          <div className="flt-sub">Masraf çeşidi</div>
          <input className="flt-text" placeholder="Masraf çeşidi kodu içerir…" aria-label="Masraf çeşidi içerir" value={filter.code ?? ''} onChange={(e) => set({ code: e.target.value || undefined })} />
        </>
      )}
      {col === 'cur' && <Checks items={CURRENCIES.map((c) => ({ id: c as string, label: c }))} value={filter.currencies} onChange={(v) => set({ currencies: v })} />}
      {col === 'dist' && <Checks<DistMethod> items={METHODS.map((m) => ({ id: m, label: METHOD_LABEL[m] }))} value={filter.dist} onChange={(v) => set({ dist: v })} />}
      {col === 'work' && range('work', 'Work')}
      {col === 'amt' && range('amt', 'Tutar')}
      {col === 'type' && <Checks<RowCategory> items={CATEGORIES.map((c) => ({ id: c, label: CATEGORY_LABEL[c] }))} value={filter.types} onChange={(v) => set({ types: v })} />}
      {col === 'start' && dates('start')}
      {col === 'end' && dates('end')}
      {col === 'dur' && range('dur', 'Süre')}
      {col === 'pct' && range('pct', '%')}
      {col === 'bud' && <Checks<'approved' | 'unapproved'> items={[{ id: 'approved', label: 'Onaylı' }, { id: 'unapproved', label: 'Onaysız (turuncu)' }]} value={filter.approval} onChange={(v) => set({ approval: v })} />}
      {col === 'faz' && <Checks items={phaseList(project)} value={filter.phases} onChange={(v) => set({ phases: v })} />}
  {col === 'pred' && (
        <div className="flt-checks">
          {([undefined, 'has', 'none'] as const).map((v) => (
            <label key={v ?? 'all'}>
              <input type="radio" name="flt-pred" checked={filter.pred === v} onChange={() => set({ pred: v })} /> {v === 'has' ? 'Öncülü var' : v === 'none' ? 'Öncülü yok' : 'Hepsi'}
            </label>
          ))}
        </div>
      )}
      <div className="flt-actions">
        <button className="btn ghost" onClick={clear} disabled={!colActive(filter, col)}>
          Bu sütunu temizle
        </button>
        <button className="btn primary" onClick={onClose}>
          Tamam
        </button>
      </div>
    </div>,
    document.body,
  );
}
