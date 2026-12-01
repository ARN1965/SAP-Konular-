import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Dependency, DependencyType } from '../types';
import { useStore } from '../store';
import { addDependency, depShort, getNode, nodeNumbers, removeDependency, updateDependency } from '../lib/tree';
import { DEP_LABEL, DEP_TYPES, isViolated } from '../lib/schedule';
import { nodePath } from './shared';
import { Btn, NumCell, SelectCell } from './ui';

const TYPE_OPTIONS = DEP_TYPES.map((t) => ({ value: t, label: DEP_LABEL[t] }));

/** Tek bağımlılık için tür + gecikme düzenleyici (Gantt açılır penceresi, detay paneli ve Öncül sütununda ortak). */
export function DepRowEditor(props: { dep: Dependency; label?: string; onRemoved?: () => void }) {
  const { project, update } = useStore();
  const d = props.dep;
  const violated = !project.autoSchedule && isViolated(project, d);
  return (
    <tr className={violated ? 'dep-violated' : ''}>
      <td title={props.label}>{props.label}</td>
      <td style={{ minWidth: 170 }}>
        <SelectCell value={d.type} options={TYPE_OPTIONS} onChange={(v) => update((p) => updateDependency(p, d.id, { type: v as DependencyType }))} />
      </td>
      <td style={{ width: 70 }}>
        <NumCell value={d.lag} decimals={0} title="Gecikme (+) / öne alma (−), iş günü" onCommit={(v) => update((p) => updateDependency(p, d.id, { lag: Math.round(v) }))} />
      </td>
      <td>
        <Btn
          kind="ghost"
          title="Bağımlılığı sil"
          onClick={() => {
            update((p) => removeDependency(p, d.id));
            props.onRemoved?.();
          }}
        >
          🗑
        </Btn>
      </td>
    </tr>
  );
}

/** Bir task'ın öncüllerini listeler, yeni öncül eklemeyi sağlar. */
export function TaskDepsEditor(props: { taskId: string }) {
  const { project, update, notify } = useStore();
  const [type, setType] = useState<DependencyType>('FS');
  const [from, setFrom] = useState('');
  const [lag, setLag] = useState(0);
  const preds = project.dependencies.filter((d) => d.to === props.taskId);
  const candidates = project.nodes.filter((n) => n.kind === 'task' && n.id !== props.taskId && !preds.some((d) => d.from === n.id));
  const add = () => {
    if (!from) return;
    if (addDependency(project, from, props.taskId, lag, type) === project) notify('Bu bağımlılık döngü oluşturur ya da zaten var.');
    else {
      update((p) => addDependency(p, from, props.taskId, lag, type));
      setFrom('');
      setLag(0);
    }
  };
  return (
    <>
      {preds.length > 0 && (
        <table className="grid">
          <thead>
            <tr>
              <th>Öncül task</th>
              <th>Tür</th>
              <th className="num">Gecikme (gün)</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {preds.map((d) => (
              <DepRowEditor key={d.id} dep={d} label={nodePath(project, d.from)} />
            ))}
          </tbody>
        </table>
      )}
      <div className="dep-add-title">Yeni öncül ekle</div>
      <div className="dep-add">
        <SelectCell value={from} placeholder="Öncül task seç…" options={candidates.map((n) => ({ value: n.id, label: nodePath(project, n.id) }))} onChange={setFrom} />
        <SelectCell value={type} options={TYPE_OPTIONS} onChange={(v) => setType(v as DependencyType)} />
        <div style={{ width: 64 }}>
          <NumCell value={lag} decimals={0} title="Gecikme (+) / öne alma (−), iş günü" onCommit={(v) => setLag(Math.round(v))} />
        </div>
        <Btn kind="primary" disabled={!from} title={from ? 'Öncülü ekle' : 'Önce bir öncül task seçin'} onClick={add}>
          Ekle
        </Btn>
      </div>
    </>
  );
}

/** Plan tablosu "Öncül" hücresi: 3FS+2 gibi etiketler; tıklayınca düzenleme penceresi açılır. */
export function PredCell({ taskId }: { taskId: string }) {
  const { project } = useStore();
  const [open, setOpen] = useState<{ x: number; y: number; top?: number } | null>(null);
  const preds = project.dependencies.filter((d) => d.to === taskId);
  const no = nodeNumbers(project);
  const text = preds.map((d) => depShort(d, no.get(d.from) ?? 0)).join('; ');
  return (
    <>
      <button
        className={`pred-chip ${preds.length ? '' : 'empty'}`}
        title={preds.length ? 'Öncülleri düzenle (no + tür + gecikme)' : 'Öncül ekle'}
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          setOpen({ x: r.left, y: r.bottom + 4, top: r.top });
        }}
      >
        {text || '+'}
      </button>
      {open && (
        <Popover x={open.x} y={open.y} anchorTop={open.top} onClose={() => setOpen(null)} title={`Öncüller · ${getNode(project, taskId)?.name ?? ''}`}>
          <TaskDepsEditor taskId={taskId} />
        </Popover>
      )}
    </>
  );
}

export function Popover(props: { x: number; y: number; anchorTop?: number; title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: Math.max(8, props.x), top: Math.max(8, props.y) });
  // Görünüm alanına sığdır: sağa/alta taşıyorsa kaydır, alta sığmıyorsa tetikleyicinin üstüne aç.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const left = Math.max(8, Math.min(props.x, window.innerWidth - w - 8));
      let top = props.y;
      if (top + h > window.innerHeight - 8) top = props.anchorTop !== undefined ? props.anchorTop - h - 4 : window.innerHeight - h - 8;
      top = Math.max(8, Math.min(top, window.innerHeight - h - 8));
      setPos((p) => (p.left === left && p.top === top ? p : { left, top }));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [props.x, props.y, props.anchorTop]);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) props.onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
    };
  }, [props]);
  return (
    <div className="popover" ref={ref} style={pos} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <div className="popover-head">
        <b>{props.title}</b>
        <button className="btn ghost" onClick={props.onClose} title="Kapat">
          ✕
        </button>
      </div>
      <div className="popover-body">{props.children}</div>
      <div className="popover-foot">
        <Btn kind="primary" onClick={props.onClose}>
          Tamam
        </Btn>
      </div>
    </div>
  );
}

/** Gantt'ta bir bağımlılık okuna tıklayınca açılan pencere. */
export function DepPopover(props: { depId: string; x: number; y: number; onClose: () => void }) {
  const { project } = useStore();
  const d = project.dependencies.find((x) => x.id === props.depId);
  const no = nodeNumbers(project);
  if (!d) return null;
  return (
    <Popover x={props.x} y={props.y} onClose={props.onClose} title="Bağımlılık">
      <table className="grid">
        <thead>
          <tr>
            <th>Öncül → Ardıl</th>
            <th>Tür</th>
            <th className="num">Gecikme</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <DepRowEditor dep={d} label={`${no.get(d.from)} ${getNode(project, d.from)?.name} → ${no.get(d.to)} ${getNode(project, d.to)?.name}`} onRemoved={props.onClose} />
        </tbody>
      </table>
    </Popover>
  );
}
