import { useEffect, useRef, useState } from 'react';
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
  const preds = project.dependencies.filter((d) => d.to === props.taskId);
  const candidates = project.nodes.filter((n) => n.kind === 'task' && n.id !== props.taskId && !preds.some((d) => d.from === n.id));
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
      <div className="dep-add">
        <SelectCell value={type} options={TYPE_OPTIONS} onChange={(v) => setType(v as DependencyType)} />
        <SelectCell
          value=""
          placeholder="+ Öncül task seç…"
          options={candidates.map((n) => ({ value: n.id, label: nodePath(project, n.id) }))}
          onChange={(v) => {
            if (!v) return;
            if (addDependency(project, v, props.taskId, 0, type) === project) notify('Bu bağımlılık döngü oluşturur ya da zaten var.');
            else update((p) => addDependency(p, v, props.taskId, 0, type));
          }}
        />
      </div>
    </>
  );
}

/** Plan tablosu "Öncül" hücresi: 3FS+2 gibi etiketler; tıklayınca düzenleme penceresi açılır. */
export function PredCell({ taskId }: { taskId: string }) {
  const { project } = useStore();
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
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
          setOpen({ x: Math.min(r.left, window.innerWidth - 560), y: Math.min(r.bottom + 4, window.innerHeight - 260) });
        }}
      >
        {text || '+'}
      </button>
      {open && (
        <Popover x={open.x} y={open.y} onClose={() => setOpen(null)} title={`Öncüller · ${getNode(project, taskId)?.name ?? ''}`}>
          <TaskDepsEditor taskId={taskId} />
        </Popover>
      )}
    </>
  );
}

export function Popover(props: { x: number; y: number; title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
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
    <div className="popover" ref={ref} style={{ left: Math.max(8, props.x), top: Math.max(8, props.y) }} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <div className="popover-head">
        <b>{props.title}</b>
        <button className="btn ghost" onClick={props.onClose} title="Kapat">
          ✕
        </button>
      </div>
      {props.children}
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
