import { useMemo, useRef, useState } from 'react';
import type { DependencyType, TaskNode } from '../types';
import { useStore } from '../store';
import { addDays, firstOfMonth, fromDayNum, isWorkday, lastOfMonth, monthShort, normalizeStart, todayISO, toDayNum, workdaysBetween } from '../lib/dates';
import { addDependency } from '../lib/tree';
import { DEP_LABEL, isViolated, lineSpanKey } from '../lib/schedule';
import { computeActuals } from '../lib/timesheet';
import { MS_STATUS_LABEL } from '../lib/revenue';
import { fmt } from './ui';
import { DepPopover } from './DepEditor';
import type { PlanRow } from '../lib/planRows';
import { approvalCounts, approvalState } from '../lib/approval';

export type Zoom = 'day' | 'week' | 'month';
export const ROW_H = 30;
export const HEAD_H = 44;
export const PX_PER_DAY: Record<Zoom, number> = { day: 26, week: 9, month: 2.6 };

export interface Range {
  t0: number; // ilk gün numarası
  days: number;
}

type Side = 'start' | 'end';

const TYPE_OF: Record<string, DependencyType> = { 'end>start': 'FS', 'start>start': 'SS', 'end>end': 'FF', 'start>end': 'SF' };

interface Drag {
  id: string;
  mode: 'move' | 'left' | 'right';
  x0: number;
  start: string;
  dur: number;
  endDay: number;
  began: boolean;
}

export function computeRange(rows: PlanRow[], schedule: Map<string, { start: string; end: string }>, zoom: Zoom): Range {
  let min = Infinity;
  let max = -Infinity;
  for (const r of rows) {
    if (r.type === 'milestone') {
      min = Math.min(min, toDayNum(r.line.date));
      max = Math.max(max, toDayNum(r.line.date));
      continue;
    }
    if (r.type !== 'node') continue;
    const s = schedule.get(r.node.id);
    if (!s) continue;
    min = Math.min(min, toDayNum(s.start));
    max = Math.max(max, toDayNum(s.end));
  }
  if (!Number.isFinite(min)) {
    min = toDayNum(todayISO());
    max = min + 60;
  }
  let t0 = min - 7;
  if (zoom !== 'day') {
    const d = new Date(t0 * 86400000);
    t0 = Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 86400000);
  } else t0 -= (((t0 + 3) % 7) + 7) % 7; // pazartesiye hizala
  const days = Math.max(max + 40 - t0, zoom === 'day' ? 70 : 120);
  return { t0, days };
}

function headerCells(range: Range, zoom: Zoom, ppd: number) {
  const top: { label: string; left: number; width: number }[] = [];
  const bottom: { label: string; left: number; width: number; weekend?: boolean }[] = [];
  const end = range.t0 + range.days;
  let curKey = '';
  for (let n = range.t0; n < end; n++) {
    const dt = new Date(n * 86400000);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    const key = zoom === 'month' ? String(y) : `${y}-${m}`;
    if (key !== curKey) {
      curKey = key;
      top.push({ label: zoom === 'month' ? String(y) : `${monthShort(m)} ${y}`, left: (n - range.t0) * ppd, width: 0 });
    }
    top[top.length - 1].width += ppd;
    if (zoom === 'day') {
      bottom.push({ label: String(d), left: (n - range.t0) * ppd, width: ppd, weekend: !isWorkday(n, 'work5') });
    } else if (zoom === 'week') {
      if ((((n + 3) % 7) + 7) % 7 === 0) bottom.push({ label: String(d), left: (n - range.t0) * ppd, width: 7 * ppd });
    } else if (d === 1) {
      const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
      bottom.push({ label: monthShort(m), left: (n - range.t0) * ppd, width: dim * ppd });
    }
  }
  return { top, bottom };
}

/** Aralığa sığan en ince zaman ölçeği (gün > hafta > ay). */
export function bestZoom(days: number, availPx: number): Zoom {
  if (days * PX_PER_DAY.day <= availPx) return 'day';
  if (days * PX_PER_DAY.week <= availPx) return 'week';
  return 'month';
}

export function Gantt(props: { rows: PlanRow[]; zoom: Zoom; range: Range; arrows?: boolean }) {
  const { project, cost, selectedId, selectedLineId, select, selectLine, begin, live, update, notify } = useStore();
  const { rows, zoom, range } = props;
  const arrowsOn = props.arrows !== false;
  const approval = useMemo(() => approvalCounts(project), [project]);
  const unap = (id: string) => approvalState(approval, id) === 'unapproved';
  const ppd = PX_PER_DAY[zoom];
  const width = range.days * ppd;
  const drag = useRef<Drag | null>(null);
  const [link, setLink] = useState<{ from: string; side: Side; x: number; y: number } | null>(null);
  const [hover, setHover] = useState<{ id: string; side: Side } | null>(null);
  const [depPop, setDepPop] = useState<{ id: string; x: number; y: number } | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const actuals = useMemo(() => computeActuals(project), [project]);
  const hdr = headerCells(range, zoom, ppd);
  const x = (iso: string) => (toDayNum(iso) - range.t0) * ppd;
  const rowIndex = new Map(rows.flatMap((r, i) => (r.type === 'node' ? [[r.node.id, i] as [string, number]] : [])));
  const today = todayISO();

  const startDrag = (e: React.MouseEvent, t: TaskNode, mode: Drag['mode']) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    select(t.id);
    const sp = cost.schedule.get(t.id)!;
    const d: Drag = { id: t.id, mode, x0: e.clientX, start: t.start, dur: t.durationDays, endDay: toDayNum(sp.end), began: false };
    drag.current = d;
    const move = (ev: MouseEvent) => {
      const dx = ev.clientX - d.x0;
      if (!d.began) {
        if (Math.abs(dx) < 3) return;
        d.began = true;
        begin();
      }
      const delta = Math.round(dx / ppd);
      const cal = project.calendar;
      let start = d.start;
      let dur = d.dur;
      if (mode === 'move') {
        start = normalizeStart(addDays(d.start, delta), cal);
      } else if (mode === 'right') {
        dur = workdaysBetween(d.start, fromDayNum(Math.max(toDayNum(d.start), d.endDay + delta)), cal);
      } else {
        const ns = normalizeStart(fromDayNum(Math.min(d.endDay, toDayNum(d.start) + delta)), cal);
        start = ns;
        dur = workdaysBetween(ns, fromDayNum(d.endDay), cal);
      }
      live((p) => ({ ...p, nodes: p.nodes.map((n) => (n.id === d.id && n.kind === 'task' ? { ...n, start, durationDays: dur } : n)) }));
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      drag.current = null;
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const startLink = (e: React.MouseEvent, t: TaskNode, side: Side) => {
    e.stopPropagation();
    e.preventDefault();
    const rect = bodyRef.current!.getBoundingClientRect();
    const pos = (ev: MouseEvent) => ({ x: ev.clientX - rect.left, y: ev.clientY - rect.top });
    const target = (ev: MouseEvent) => {
      const el = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('[data-task-id]') as HTMLElement | null;
      if (!el || !el.dataset.taskId || el.dataset.taskId === t.id) return null;
      const r = el.getBoundingClientRect();
      return { id: el.dataset.taskId, side: (ev.clientX < r.left + r.width / 2 ? 'start' : 'end') as Side };
    };
    setLink({ from: t.id, side, ...pos(e.nativeEvent) });
    const move = (ev: MouseEvent) => {
      setLink({ from: t.id, side, ...pos(ev) });
      setHover(target(ev));
    };
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setLink(null);
      setHover(null);
      const tg = target(ev);
      if (!tg) return;
      const type = TYPE_OF[`${side}>${tg.side}`];
      const next = addDependency(project, t.id, tg.id, 0, type);
      if (next === project) notify('Bu bağımlılık döngü oluşturur ya da bu iki task arasında zaten bir bağımlılık var (okuna tıklayıp türünü değiştirebilirsiniz).');
      else update((p) => addDependency(p, t.id, tg.id, 0, type));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const barY = (i: number) => i * ROW_H;
  const deps = project.dependencies
    .map((d) => {
      const a = rowIndex.get(d.from);
      const b = rowIndex.get(d.to);
      const sa = cost.schedule.get(d.from);
      const sb = cost.schedule.get(d.to);
      if (a === undefined || b === undefined || !sa || !sb) return null;
      const t = d.type ?? 'FS';
      const fromEnd = t === 'FS' || t === 'FF';
      const toEnd = t === 'FF' || t === 'SF';
      const x1 = fromEnd ? x(sa.end) + ppd : x(sa.start);
      const x2 = toEnd ? x(sb.end) + ppd : x(sb.start);
      const y1 = barY(a) + ROW_H / 2;
      const y2 = barY(b) + ROW_H / 2;
      const s1 = x1 + (fromEnd ? 8 : -8);
      const simple = toEnd ? s1 >= x2 + 4 : s1 <= x2 - 4;
      const ym = y2 + (y1 < y2 ? -ROW_H / 2 : ROW_H / 2);
      const t1 = x2 + (toEnd ? 8 : -8);
      const path = simple ? `M${x1},${y1} H${s1} V${y2} H${x2}` : `M${x1},${y1} H${s1} V${ym} H${t1} V${y2} H${x2}`;
      return { id: d.id, from: d.from, to: d.to, path, bad: !project.autoSchedule && isViolated(project, d), title: `${DEP_LABEL[t]}${d.lag ? `, ${d.lag > 0 ? '+' : ''}${d.lag} gün` : ''}` };
    })
    .filter(Boolean) as { id: string; from: string; to: string; path: string; bad: boolean; title: string }[];
  const related = (d: { from: string; to: string }) => !!selectedId && !selectedLineId && (d.from === selectedId || d.to === selectedId);
  const hasSel = deps.some(related);
  const shownDeps = arrowsOn ? deps : deps.filter(related);
  const gridLines =
    zoom === 'day' ? hdr.bottom.filter((c) => c.weekend) : hdr.top;

  return (
    <div className="gantt" style={{ width }}>
      <div className="g-head" style={{ height: HEAD_H, width }}>
        <div className="g-top">
          {hdr.top.map((c, i) => (
            <div key={i} className="g-cell" style={{ left: c.left, width: c.width }}>
              {c.label}
            </div>
          ))}
        </div>
        <div className="g-bottom">
          {hdr.bottom.map((c, i) => (
            <div key={i} className={`g-cell ${c.weekend ? 'we' : ''}`} style={{ left: c.left, width: c.width }}>
              {zoom === 'day' || c.width > 14 ? c.label : ''}
            </div>
          ))}
        </div>
      </div>
      <div className="g-body" ref={bodyRef} style={{ height: rows.length * ROW_H, width }}>
        {gridLines.map((c, i) => (
          <div key={i} className={zoom === 'day' ? 'g-weekend' : 'g-vline'} style={{ left: c.left, width: zoom === 'day' ? c.width : 1 }} />
        ))}
        {rows.map((r, i) =>
          r.type === 'node' ? (
            <div key={r.key} className={`g-row ${selectedId === r.node.id && !selectedLineId ? 'sel' : ''}`} style={{ top: barY(i), height: ROW_H }} onMouseDown={() => select(r.node.id)} />
          ) : (
            <div key={r.key} className={`g-row line ${selectedLineId === r.line.id ? 'sel' : ''}`} style={{ top: barY(i), height: ROW_H }} onMouseDown={() => selectLine(r.line.id, r.ownerId)} />
          ),
        )}
        {toDayNum(today) >= range.t0 && toDayNum(today) < range.t0 + range.days && <div className="g-today" style={{ left: x(today) + ppd / 2 }} title={`Bugün: ${today}`} />}
        <svg className="g-deps" width={width} height={rows.length * ROW_H}>
          <defs>
            {[
              ['arr', '#5b6b7e'],
              ['arr-bad', '#dc2626'],
              ['arr-sel', '#1f6feb'],
            ].map(([id, c]) => (
              <marker key={id} id={id} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                <path d="M0,0 L7,3.5 L0,7 z" fill={c} />
              </marker>
            ))}
          </defs>
          {shownDeps.map((d) => {
            const rel = related(d);
            const sel = depPop?.id === d.id || rel;
            const col = sel ? '#1f6feb' : d.bad ? '#dc2626' : '#5b6b7e';
            return (
              <g key={d.id} className="g-dep" opacity={hasSel && !rel ? 0.35 : 1}>
                <path d={d.path} fill="none" stroke={col} strokeWidth={sel ? 2 : 1.2} strokeDasharray={d.bad ? '4 3' : undefined} markerEnd={`url(#${sel ? 'arr-sel' : d.bad ? 'arr-bad' : 'arr'})`} />
                <path
                  className="g-dep-hit"
                  d={d.path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth="10"
                  onClick={(e) => setDepPop({ id: d.id, x: e.clientX + 8, y: e.clientY + 8 })}
                >
                  <title>{`${d.title} — tür/gecikme için tıklayın`}</title>
                </path>
              </g>
            );
          })}
          {link && (() => {
            const i = rowIndex.get(link.from)!;
            const s = cost.schedule.get(link.from)!;
            return <line x1={link.side === 'end' ? x(s.end) + ppd : x(s.start)} y1={barY(i) + ROW_H / 2} x2={link.x} y2={link.y} stroke="#1f6feb" strokeWidth="1.5" strokeDasharray="4 3" />;
          })()}
        </svg>
        {rows.map((r, i) => {
          if (r.type !== 'node') return null;
          const sp = cost.schedule.get(r.node.id);
          if (!sp) return null;
          const left = x(sp.start);
          const w = Math.max(ppd, (toDayNum(sp.end) - toDayNum(sp.start) + 1) * ppd);
          const n = r.node;
          if (n.kind === 'wbs') {
            return (
              <div key={n.id} className={`g-sum ${unap(n.id) ? 'unapproved' : ''} ${selectedId === n.id ? 'sel' : ''}`} style={{ left, width: w, top: barY(i) + 9 }} title={`${n.code} ${n.name} — %${Math.round(sp.progress)}`} onMouseDown={() => select(n.id)}>
                <div className="g-sum-fill" style={{ width: `${sp.progress}%` }} />
                <span className="g-sum-l" />
                <span className="g-sum-r" />
              </div>
            );
          }
          if (n.milestone) {
            return (
              <div
                key={n.id}
                data-task-id={n.id}
                className={`g-pm ${unap(n.id) ? 'unapproved' : ''} ${selectedId === n.id ? 'sel' : ''} ${hover?.id === n.id ? 'drop-' + hover.side : ''}`}
                style={{ left: left + ppd / 2 - 8, top: barY(i) + 7 }}
                title={`${n.name} (milestone)\n${sp.start}`}
                onMouseDown={(e) => startDrag(e, n, 'move')}
              >
                <span className="g-link r" title="Bağımlılık oluştur" onMouseDown={(e) => startLink(e, n, 'end')} />
                <span className="g-link l" title="Bağımlılık oluştur" onMouseDown={(e) => startLink(e, n, 'start')} />
                <span className="g-ms-t">{n.name}</span>
              </div>
            );
          }
          return (
            <div
              key={n.id}
              data-task-id={n.id}
              className={`g-bar ${n.taskType} ${unap(n.id) ? 'unapproved' : ''} ${selectedId === n.id ? 'sel' : ''} ${hover?.id === n.id ? 'drop-' + hover.side : ''}`}
              style={{ left, width: w, top: barY(i) + 6 }}
              title={`${n.name}\n${sp.start} → ${sp.end}  (${n.durationDays} gün, %${n.progress})`}
              onMouseDown={(e) => startDrag(e, n, 'move')}
            >
              <div className="g-fill" style={{ width: `${n.progress}%` }} />
              <span className="g-grip l" onMouseDown={(e) => startDrag(e, n, 'left')} />
              <span className="g-grip r" onMouseDown={(e) => startDrag(e, n, 'right')} />
              <span className="g-link r" title="Bitişten bağımlılık (FS/FF): sürükleyip başka bir task'ın başlangıç ya da bitiş yarısına bırakın" onMouseDown={(e) => startLink(e, n, 'end')} />
              <span className="g-link l" title="Başlangıçtan bağımlılık (SS/SF): sürükleyip başka bir task'ın başlangıç ya da bitiş yarısına bırakın" onMouseDown={(e) => startLink(e, n, 'start')} />
              {w > 70 && <span className="g-label">{n.name}</span>}
            </div>
          );
        })}
        {rows.map((r, i) => {
          if (r.type === 'node') return null;
          if (r.type === 'milestone') {
            const m = r.line;
            const cx = x(m.date) + ppd / 2;
            const label = `${m.name} · ${fmt(m.amount, 0)} ${m.currency}`;
            return (
              <div
                key={r.key}
                className={`g-ms ${m.status} ${selectedLineId === m.id ? 'sel' : ''}`}
                style={{ left: cx - 8, top: barY(i) + 7 }}
                title={`${label}\n${m.date} · ${MS_STATUS_LABEL[m.status]}`}
                onMouseDown={() => selectLine(m.id, r.ownerId)}
              >
                <span className="g-ms-t">{label}</span>
              </div>
            );
          }
          const sp = cost.schedule.get(r.type === 'expense' ? lineSpanKey(cost.schedule, { id: r.line.id, ownerId: r.ownerId }) : r.ownerId);
          if (!sp) return null;
          const left = x(sp.start);
          const w = Math.max(ppd, (toDayNum(sp.end) - toDayNum(sp.start) + 1) * ppd);
          const top = barY(i) + 9;
          if (r.type === 'labor') {
            const l = r.line;
            const res = project.resources.find((q) => q.id === l.resourceId);
            const work = project.laborLines.filter((q) => q.resourceId === l.resourceId && q.ownerId === l.ownerId).reduce((a, q) => a + q.workHours, 0);
            const act = actuals.byResOwner.get(`${l.resourceId}|${l.ownerId}`)?.hours ?? 0;
            const pct = work > 0 ? Math.min(100, (act / work) * 100) : 0;
            const label = `${res?.name ?? '—'} · ${fmt(l.workHours, 1)} sa`;
            return (
              <div
                key={r.key}
                className={`g-lbar labor ${unap(r.ownerId) ? 'unapproved' : ''} ${selectedLineId === l.id ? 'sel' : ''}`}
                style={{ left, width: w, top }}
                title={`${label}\n${sp.start} → ${sp.end} (task tarihlerini izler, burada değiştirilemez)\nGerçekleşen: ${fmt(act, 1)} sa (%${Math.round(pct)})`}
                onMouseDown={() => selectLine(l.id, r.ownerId)}
              >
                <div className="g-lbar-fill" style={{ width: `${pct}%` }} />
                <span className="g-lbar-t">{w > 60 ? label : ''}</span>
              </div>
            );
          }
          const l = r.line;
          const lc = cost.lines.get(l.id);
          const text = `${l.name || l.materialDesc || l.expenseCode || 'Masraf'} · ${fmt(lc?.planned ?? 0, 0)} ${l.currency}`;
          return (
            <div
              key={r.key}
              className={`g-lbar expense ${selectedLineId === l.id ? 'sel' : ''}`}
              style={{ left, width: w, top }}
              title={`${text}\n${sp.start} → ${sp.end} (task tarihlerini izler, burada değiştirilemez)`}
              onMouseDown={() => selectLine(l.id, r.ownerId)}
            >
              <span className="g-lbar-t">{w > 60 ? text : ''}</span>
            </div>
          );
        })}
        {rows.map((r, i) => {
          if (r.type !== 'expense') return null;
          const sp = cost.schedule.get(lineSpanKey(cost.schedule, { id: r.line.id, ownerId: r.ownerId }));
          const lc = cost.lines.get(r.line.id);
          if (!sp || !lc) return null;
          return Object.entries(lc.monthly)
            .filter(([, v]) => v)
            .map(([ym, v]) => {
              const ms = toDayNum(firstOfMonth(ym));
              const me = toDayNum(lastOfMonth(ym));
              const a = Math.max(ms, toDayNum(sp.start));
              const b = Math.min(me, toDayNum(sp.end));
              const mid = a <= b ? (a + b) / 2 : (ms + me) / 2;
              return (
                <span key={`${r.key}-${ym}`} className="g-mark" style={{ left: (mid - range.t0) * ppd + ppd / 2 - 4, top: barY(i) + 11 }} title={`${ym}: ${fmt(v)} ${r.line.currency}`} />
              );
            });
        })}
      </div>
      {depPop && <DepPopover depId={depPop.id} x={depPop.x} y={depPop.y} onClose={() => setDepPop(null)} />}
    </div>
  );
}
