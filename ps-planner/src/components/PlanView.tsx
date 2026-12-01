import { useMemo, useState } from 'react';
import { useStore } from '../store';
import {
  addTask,
  addWbs,
  canIndent,
  canOutdent,
  childIndex,
  deleteNode,
  flatten,
  getNode,
  indent,
  moveDown,
  moveNode,
  moveUp,
  outdent,
  resetCodes,
  rootNode,
  updateNode,
  type Row,
} from '../lib/tree';
import { endDate, workdaysBetween, normalizeStart } from '../lib/dates';
import { Btn, DateCell, NumCell, SelectCell, TextCell } from './ui';
import { Gantt, HEAD_H, ROW_H, computeRange, type Zoom } from './Gantt';
import { DetailPanel } from './DetailPanel';

type DropPos = 'before' | 'after' | 'inside';

export function PlanView() {
  const s = useStore();
  const { project, cost, selectedId, select, update } = s;
  const [zoom, setZoom] = useState<Zoom>('week');
  const [showDetail, setShowDetail] = useState(true);
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; pos: DropPos } | null>(null);
  const rows = useMemo(() => flatten(project), [project]);
  const range = useMemo(() => computeRange(rows, cost.schedule, zoom), [rows, cost.schedule, zoom]);
  const root = rootNode(project)!;
  const sel = getNode(project, selectedId);

  const wbsTarget = (): string => (sel ? (sel.kind === 'wbs' ? sel.id : sel.parentId ?? root.id) : root.id);

  const doAddWbs = () => {
    let id = '';
    update((p) => {
      const r = addWbs(p, wbsTarget());
      id = r.id;
      return r.project;
    });
    select(id);
  };
  const doAddTask = (taskType: 'labor' | 'expense') => {
    let id = '';
    update((p) => {
      const r = addTask(p, wbsTarget(), { taskType, name: taskType === 'labor' ? 'Yeni işçilik task\'ı' : 'Yeni masraf task\'ı' });
      id = r.id;
      return r.project;
    });
    select(id);
  };
  const doDelete = () => {
    if (!sel || sel.parentId === null) return;
    if (window.confirm(`"${sel.name}" ve altındaki her şey (task, işçilik/masraf satırları, bağımlılıklar) silinsin mi?`)) {
      update((p) => deleteNode(p, sel.id));
      select(null);
    }
  };
  const allCollapsed = project.nodes.filter((n) => n.kind === 'wbs' && n.parentId !== null).every((n) => n.kind === 'wbs' && n.collapsed);
  const toggleAll = () =>
    update((p) => ({ ...p, nodes: p.nodes.map((n) => (n.kind === 'wbs' && n.parentId !== null ? { ...n, collapsed: !allCollapsed } : n)) }));

  const onDrop = (target: Row) => {
    if (!dragId || !drop) return;
    const t = target.node;
    const idx = childIndex(project);
    update((p) => {
      if (drop.pos === 'inside' && t.kind === 'wbs') return moveNode(p, dragId, t.id, null);
      if (t.parentId === null) return p;
      if (drop.pos === 'before') return moveNode(p, dragId, t.parentId, t.id);
      const sib = (idx.get(t.parentId) ?? []).filter((x) => x.id !== dragId);
      return moveNode(p, dragId, t.parentId, sib[sib.findIndex((x) => x.id === t.id) + 1]?.id ?? null);
    });
    setDragId(null);
    setDrop(null);
  };

  return (
    <div className="plan">
      <div className="toolbar">
        <Btn onClick={doAddWbs} title="Seçili WBS'in altına yeni WBS elemanı ekler">
          + WBS
        </Btn>
        <Btn onClick={() => doAddTask('labor')} kind="primary" title="Seçili WBS'in altına yeni task ekler">
          + İşçilik task'ı
        </Btn>
        <Btn onClick={() => doAddTask('expense')} title="Seçili WBS'in altına masraf task'ı ekler">
          + Masraf task'ı
        </Btn>
        <Btn onClick={doDelete} kind="danger" disabled={!sel || sel.parentId === null}>
          Sil
        </Btn>
        <span className="sep" />
        <Btn onClick={() => sel && update((p) => moveUp(p, sel.id))} disabled={!sel} title="Yukarı taşı">
          ↑
        </Btn>
        <Btn onClick={() => sel && update((p) => moveDown(p, sel.id))} disabled={!sel} title="Aşağı taşı">
          ↓
        </Btn>
        <Btn onClick={() => sel && update((p) => outdent(p, sel.id))} disabled={!sel || !canOutdent(project, sel.id)} title="Bir üst seviyeye al">
          ⇤
        </Btn>
        <Btn onClick={() => sel && update((p) => indent(p, sel.id))} disabled={!sel || !canIndent(project, sel.id)} title="Bir önceki WBS'in altına al">
          ⇥
        </Btn>
        <Btn onClick={toggleAll}>{allCollapsed ? 'Tümünü aç' : 'Tümünü kapat'}</Btn>
        <Btn onClick={() => update((p) => resetCodes(p))} title="Elle girilen WBS kodlarını otomatik numaraya (1.1, 1.2…) çevirir">
          Kodları otomatik yap
        </Btn>
        <span className="sep" />
        <label className="chk" title="Açıkken öncül task kayınca ardıl task'lar otomatik ileri kayar">
          <input type="checkbox" checked={project.autoSchedule} onChange={(e) => update((p) => ({ ...p, autoSchedule: e.target.checked }))} /> Bağımlılıkları otomatik uygula
        </label>
        <span className="spacer" />
        <div className="seg">
          {(['day', 'week', 'month'] as Zoom[]).map((z) => (
            <Btn key={z} active={zoom === z} onClick={() => setZoom(z)}>
              {z === 'day' ? 'Gün' : z === 'week' ? 'Hafta' : 'Ay'}
            </Btn>
          ))}
        </div>
        <Btn active={showDetail} onClick={() => setShowDetail(!showDetail)}>
          Detay paneli
        </Btn>
      </div>
      <div className="split">
        <div className="plan-inner">
          <div className="plan-left">
            <div className="p-head" style={{ height: HEAD_H }}>
              <div className="c-name">WBS / Task</div>
              <div className="c-type">Tip</div>
              <div className="c-date">Başlangıç</div>
              <div className="c-dur">Süre (gün)</div>
              <div className="c-date">Bitiş</div>
              <div className="c-pct">%</div>
            </div>
            {rows.map((r) => {
              const n = r.node;
              const sp = cost.schedule.get(n.id);
              const isSel = selectedId === n.id;
              const dz = drop?.id === n.id ? drop.pos : null;
              return (
                <div
                  key={n.id}
                  className={`p-row ${n.kind} ${isSel ? 'sel' : ''} ${dz ? `drop-${dz}` : ''} ${dragId === n.id ? 'dragging' : ''}`}
                  style={{ height: ROW_H }}
                  onMouseDown={() => select(n.id)}
                  onDragOver={(e) => {
                    if (!dragId || dragId === n.id) return;
                    e.preventDefault();
                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    const f = (e.clientY - rect.top) / rect.height;
                    const pos: DropPos = n.parentId === null ? 'inside' : n.kind === 'wbs' ? (f < 0.28 ? 'before' : f > 0.72 ? 'after' : 'inside') : f < 0.5 ? 'before' : 'after';
                    if (drop?.id !== n.id || drop.pos !== pos) setDrop({ id: n.id, pos });
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    onDrop(r);
                  }}
                >
                  <div className="c-name" style={{ paddingLeft: 4 + r.depth * 16 }}>
                    <span
                      className="grab"
                      draggable={n.parentId !== null}
                      title="Sürükleyerek taşıyın"
                      onDragStart={(e) => {
                        setDragId(n.id);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', n.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setDrop(null);
                      }}
                    >
                      ⋮⋮
                    </span>
                    {n.kind === 'wbs' ? (
                      <button className="tgl" onClick={() => update((p) => updateNode(p, n.id, { collapsed: !n.collapsed }))} title={n.collapsed ? 'Aç' : 'Kapat'}>
                        {n.collapsed ? '▸' : '▾'}
                      </button>
                    ) : (
                      <span className="tgl-sp" />
                    )}
                    {n.kind === 'wbs' && (
                      <span className="code">
                        <TextCell
                          value={n.code}
                          title="WBS kodu (elle değiştirirseniz sabitlenir; boşaltırsanız otomatik olur)"
                          onCommit={(v) => update((p) => (v.trim() ? updateNode(p, n.id, { code: v.trim(), codeManual: true }) : resetCodes(p, n.id)))}
                        />
                      </span>
                    )}
                    <TextCell className="nm" value={n.name} onCommit={(v) => update((p) => updateNode(p, n.id, { name: v }))} />
                  </div>
                  <div className="c-type">
                    {n.kind === 'task' ? (
                      <SelectCell
                        value={n.taskType}
                        options={[
                          { value: 'labor', label: 'İşçilik' },
                          { value: 'expense', label: 'Masraf' },
                        ]}
                        onChange={(v) => update((p) => updateNode(p, n.id, { taskType: v as 'labor' | 'expense' }))}
                      />
                    ) : (
                      <span className="muted">WBS</span>
                    )}
                  </div>
                  <div className="c-date">
                    {n.kind === 'task' ? (
                      <DateCell value={n.start} onCommit={(v) => update((p) => updateNode(p, n.id, { start: normalizeStart(v, p.calendar) }))} />
                    ) : (
                      <span className="ro">{sp?.start ?? ''}</span>
                    )}
                  </div>
                  <div className="c-dur">
                    {n.kind === 'task' ? (
                      <NumCell value={n.durationDays} decimals={0} min={1} onCommit={(v) => update((p) => updateNode(p, n.id, { durationDays: Math.max(1, Math.round(v)) }))} />
                    ) : (
                      <span className="ro">{sp ? workdaysBetween(sp.start, sp.end, project.calendar) : ''}</span>
                    )}
                  </div>
                  <div className="c-date">
                    {n.kind === 'task' ? (
                      <DateCell
                        value={sp?.end ?? endDate(n.start, n.durationDays, project.calendar)}
                        onCommit={(v) => update((p) => updateNode(p, n.id, { durationDays: workdaysBetween(n.start, v, p.calendar) }))}
                      />
                    ) : (
                      <span className="ro">{sp?.end ?? ''}</span>
                    )}
                  </div>
                  <div className="c-pct">
                    {n.kind === 'task' ? (
                      <NumCell value={n.progress} decimals={0} min={0} max={100} onCommit={(v) => update((p) => updateNode(p, n.id, { progress: Math.round(v) }))} />
                    ) : (
                      <span className="ro">{sp ? Math.round(sp.progress) : 0}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <Gantt rows={rows} zoom={zoom} range={range} />
        </div>
      </div>
      {showDetail && (
        <div className="detail-wrap">
          <DetailPanel />
        </div>
      )}
    </div>
  );
}
