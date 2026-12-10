import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import {
  addTask,
  addWbs,
  canIndent,
  canOutdent,
  childIndex,
  deleteNode,
  getNode,
  indent,
  moveDown,
  moveNode,
  moveUp,
  nodeNumbers,
  outdent,
  resetCodes,
  rootNode,
  updateNode,
} from '../lib/tree';
import { endDate, workdaysBetween, normalizeStart } from '../lib/dates';
import { addExpenseLine, addLaborLine, canMoveLine, deleteLine, mergedExpenseLines, moveLine, moveLineTo, type LineKind } from '../lib/lines';
import { nodeRows, planRows, type PlanRow } from '../lib/planRows';
import { Btn, DateCell, NumCell, SelectCell, TextCell } from './ui';
import { approvalCounts, approvalState, setBudgetApproved } from '../lib/approval';
import { Gantt, HEAD_H, ROW_H, bestZoom, computeRange, type Zoom } from './Gantt';
import { DetailPanel } from './DetailPanel';
import { PdfDialog } from './PdfDialog';
import { PredCell } from './DepEditor';
import { ExpenseCells, LaborCells, MilestoneCells, NodeAmountCells } from './PlanLineRow';
import { addMilestone, canMoveMilestone, deleteMilestone, moveMilestone } from '../lib/revenue';
import { clamp, trackDrag, usePref } from './resize';
import { BudgetCell } from './PlanLineRow';
import { FilterMenu, colActive, type FilterCol } from './PlanFilterMenu';
import { EMPTY_FILTER, activeCount, filterRows, type PlanFilter } from '../lib/planFilter';
import { COL_HINT, COL_LABEL, DEFAULT_COLS, EXTRA_KEYS, MIN_COL, effectiveCols, migrateLegacyCols, tableWidth, type ColKey, type ColVisibility } from './planCols';

type DropPos = 'before' | 'after' | 'inside';

const LEGACY_KEY = 'ps-planner:v1:ui:plan-cols2';
const EXTRA_CLS: Record<ColKey, string> = { name: 'c-name', type: 'c-type', start: 'c-date', dur: 'c-dur', end: 'c-date', pct: 'c-pct', pred: 'c-pred', bud: 'c-bud', faz: 'c-faz', code: 'c-code', work: 'c-num', qty: 'c-num', unit: 'c-unit', price: 'c-num', cur: 'c-cur', amt: 'c-amt', dist: 'c-dist', act: 'c-act' };
const MIN_PANE = 240;
const MIN_GANTT = 300;
const FILTERABLE: ColKey[] = ['code', 'work', 'cur', 'amt', 'dist'];
export function PlanView() {
  const s = useStore();
  const { project, cost, selectedId, selectedLineId, select, selectLine, update, notify } = s;
  const [zoom, setZoom] = useState<Zoom>('week');
  const [showDetail, setShowDetail] = useState(true);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [showArrows, setShowArrows] = usePref<boolean>('plan-arrows', true);
  const [showLines, setShowLines] = usePref<boolean>('plan-lines', true);
  const [storedCols, setCols] = usePref<Record<ColKey, number>>('plan-cols3', migrateLegacyCols(localStorage.getItem(LEGACY_KEY)));
  const [vis, setVis] = usePref<ColVisibility>('plan-col-vis2', {});
  const [colMenu, setColMenu] = useState(false);
  const cols = { ...DEFAULT_COLS, ...storedCols };
  const eff = effectiveCols(cols, vis);
    const [filter, setFilter] = useState<PlanFilter>(EMPTY_FILTER);
    const [fmenu, setFmenu] = useState<{ col: FilterCol; rect: DOMRect } | null>(null);
    const nFilters = activeCount(filter);
    const filtering = nFilters > 0;
  const [detailH, setDetailH] = usePref<number | null>('plan-detail-h', null);
  const planRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const rowNo = useMemo(() => nodeNumbers(project), [project]);
  const leftW = tableWidth(eff);
  // Tablo görünüm alanının çoğunu kaplıyorsa sol bölüm sabitlenmez; yatay kaydırınca Gantt'a ulaşılır.
  const splitRef = useRef<HTMLDivElement>(null);
  const [splitW, setSplitW] = useState(0);
  useEffect(() => {
    const el = splitRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSplitW(el.clientWidth));
    ro.observe(el);
    setSplitW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  // Tablo bölümü sınırlı genişlikte kalır ve kendi içinde yatay kaydırılır; Gantt en az MIN_GANTT px görünür kalır.
  const [storedPane, setPaneW] = usePref<number | null>('plan-pane-w', null);
  const maxPane = Math.max(MIN_PANE, splitW - MIN_GANTT);
  const autoPane = Math.round(splitW * 0.58);
  const paneW = splitW === 0 ? leftW + 2 : clamp(Math.min(storedPane ?? autoPane, leftW + 2), MIN_PANE, maxPane);
  const headRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const syncScroll = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (from && to && to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
  };
  const resizePane = (e: React.PointerEvent) => {
    const start = paneW;
    trackDrag(e, (dx) => setPaneW(clamp(Math.round(start + dx), MIN_PANE, maxPane)));
  };

  const resizeCol = (k: ColKey, e: React.PointerEvent) => {
    const start = cols[k];
    trackDrag(e, (dx) => setCols({ ...cols, [k]: clamp(Math.round(start + dx), MIN_COL[k], 900) }));
  };
  const resizeDetail = (e: React.PointerEvent) => {
    const start = detailRef.current?.offsetHeight ?? 300;
    const max = Math.max(90, (planRef.current?.clientHeight ?? 600) - 150);
    trackDrag(e, (_, dy) => setDetailH(clamp(Math.round(start - dy), 90, max)));
  };
  const colStyle = (k: ColKey) => ({ width: eff[k] });
  const rz = (k: ColKey) => (
    <span
      className="col-rz"
      title="Sütun genişliğini sürükleyerek değiştirin (çift tıklayın: varsayılan)"
      onPointerDown={(e) => resizeCol(k, e)}
      onDoubleClick={() => setCols({ ...cols, [k]: DEFAULT_COLS[k] })}
    />
  );
  const fb = (c: FilterCol, label: string) => (
    <button
      className={`flt-btn ${colActive(filter, c) ? 'on' : ''}`}
      title={`${label} sütununu filtrele`}
      aria-label={`${label} filtresi`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setFmenu((m) => (m?.col === c ? null : { col: c, rect }));
      }}
    >
      ▼
    </button>
  );
  const hc = (c: FilterCol) => (colActive(filter, c) ? 'flt-on' : '');
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragLine, setDragLine] = useState<{ kind: LineKind; id: string } | null>(null);
  const [drop, setDrop] = useState<{ id: string; pos: DropPos } | null>(null);
  const rows = useMemo(() => {
    if (!filtering) return planRows(project, showLines);
    const hidden = new Set([...mergedExpenseLines(project).values()].map((l) => l.id));
    return filterRows(project, cost, planRows(project, true, true, false), filter).filter((r) => !(r.type === 'expense' && hidden.has(r.line.id)));
  }, [project, cost, showLines, filter, filtering]);
  const range = useMemo(() => computeRange(rows, cost.schedule, zoom), [rows, cost.schedule, zoom]);
  const fitZoom = () => {
    const span = computeRange(rows, cost.schedule, 'week').days;
    setZoom(bestZoom(span, Math.max(MIN_GANTT, splitW - paneW)));
  };
  // Proje değişince zaman ölçeği proje aralığına sığacak şekilde seçilir.
  useEffect(() => {
    if (splitW > 0) fitZoom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.currentId, splitW > 0]);
  const approval = useMemo(() => approvalCounts(project), [project]);
  const isUn = (id: string) => approvalState(approval, id) === 'unapproved';
  const root = rootNode(project)!;
  const sel = getNode(project, selectedId);
  const selLine = useMemo(() => {
    if (!selectedLineId) return null;
    const l = project.laborLines.find((x) => x.id === selectedLineId);
    if (l) return { kind: 'labor' as LineKind, id: l.id };
    const e = project.expenseLines.find((x) => x.id === selectedLineId);
    if (e) return { kind: 'expense' as LineKind, id: e.id };
    const m = (project.milestones ?? []).find((x) => x.id === selectedLineId);
    return m ? { kind: 'milestone' as const, id: m.id } : null;
  }, [project, selectedLineId]);
  const lineCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of project.laborLines) m.set(l.ownerId, (m.get(l.ownerId) ?? 0) + 1);
    for (const l of project.expenseLines) m.set(l.ownerId, (m.get(l.ownerId) ?? 0) + 1);
    for (const l of project.milestones ?? []) m.set(l.ownerId, (m.get(l.ownerId) ?? 0) + 1);
    return m;
  }, [project.laborLines, project.expenseLines, project.milestones]);

  const wbsTarget = (): string => (sel ? (sel.kind === 'wbs' ? sel.id : sel.parentId ?? root.id) : root.id);

  const doAddLine = (kind: LineKind) => {
    const label = kind === 'labor' ? 'Personel' : 'Masraf';
    if (!sel) {
      notify(`${label} satırı eklemek için önce tablodan bir task ya da WBS satırı seçin.`);
      return;
    }
    let id: string | null = null;
    if (kind === 'labor' && project.resources.length === 0) {
      notify('Önce "Kaynaklar" sekmesinden en az bir personel ekleyin.');
      return;
    }
    try {
      update((p) => {
        const r = kind === 'labor' ? addLaborLine(p, sel.id) : addExpenseLine(p, sel.id);
        if (!r) return p;
        id = r.id;
        return r.project;
      });
    } catch (err) {
      console.error('Satır ekleme hatası', err);
      notify(`${label} satırı eklenemedi: ${(err as Error)?.message ?? err}`);
      return;
    }
    if (!id) {
      notify(`${label} satırı eklenemedi: "${sel.name}" satırının altına satır eklenemiyor.`);
      return;
    }
    selectLine(id, sel.id);
    const hidden = !showLines;
    if (hidden) setShowLines(true);
    const cleared = filtering;
    if (cleared) setFilter(EMPTY_FILTER);
    notify(`${label} satırı "${sel.name}" altına eklendi${hidden ? ' ("Alt satırlar" görünümü açıldı)' : ''}${cleared ? ' (yeni satır görünsün diye sütun filtreleri temizlendi)' : ''}; tarihleri task'tan gelir. Miktar/ÖB/Birim fiyat/PB/Dağıtım'ı satırdan düzenleyin.`);
    setTimeout(() => document.querySelector('.p-row.sel')?.scrollIntoView({ block: 'nearest' }), 60);
  };

  const doAddMilestone = () => {
    if (!sel) return;
    let id: string | null = null;
    update((p) => {
      const r = addMilestone(p, sel.id);
      id = r.id;
      return r.project;
    });
    if (id) selectLine(id, sel.id);
    filterNote();
  };

  const doAddWbs = () => {
    let id = '';
    update((p) => {
      const r = addWbs(p, wbsTarget());
      id = r.id;
      return r.project;
    });
    select(id);
    filterNote();
  };
  const doAddTask = (taskType: 'labor' | 'expense') => {
    let id = '';
    update((p) => {
      const r = addTask(p, wbsTarget(), { taskType, name: taskType === 'labor' ? 'Yeni işçilik task\'ı' : 'Yeni masraf task\'ı' });
      id = r.id;
      return r.project;
    });
    select(id);
    filterNote();
  };

  const doDelete = () => {
    if (selLine) {
      update((p) => (selLine.kind === 'milestone' ? deleteMilestone(p, selLine.id) : deleteLine(p, selLine.kind, selLine.id)));
      if (selectedId) select(selectedId);
      return;
    }
    if (!sel || sel.parentId === null) return;
    if (window.confirm(`"${sel.name}" ve altındaki her şey (task, işçilik/masraf satırları, bağımlılıklar) silinsin mi?`)) {
      update((p) => deleteNode(p, sel.id));
      select(null);
    }
  };
  const move = (dir: -1 | 1) => {
    if (selLine) update((p) => (selLine.kind === 'milestone' ? moveMilestone(p, selLine.id, dir) : moveLine(p, selLine.kind, selLine.id, dir)));
    else if (sel) update((p) => (dir < 0 ? moveUp(p, sel.id) : moveDown(p, sel.id)));
  };
  const canMove = (dir: -1 | 1) =>
    filtering
      ? false
      : selLine
        ? selLine.kind === 'milestone'
          ? canMoveMilestone(project, selLine.id, dir)
          : canMoveLine(project, selLine.kind, selLine.id, dir)
        : !!sel;
  const filterNote = () => {
    if (filtering) notify('Filtre açık: yeni satır filtreye uymuyorsa listede görünmeyebilir ("Filtreleri temizle" ile tümünü görün).');
  };
  const allCollapsed = project.nodes.filter((n) => n.kind === 'wbs' && n.parentId !== null).every((n) => n.kind === 'wbs' && n.collapsed);
  const toggleAll = () =>
    update((p) => ({ ...p, nodes: p.nodes.map((n) => (n.kind === 'wbs' && n.parentId !== null ? { ...n, collapsed: !allCollapsed } : n)) }));

  const onDrop = (target: PlanRow) => {
    if (dragLine && drop && target.type !== 'milestone') {
      const owner = target.type === 'node' ? target.node.id : target.ownerId;
      const before = target.type === dragLine.kind ? target.key : null;
      update((p) => moveLineTo(p, dragLine.kind, dragLine.id, owner, before));
      setDragLine(null);
      setDrop(null);
      return;
    }
    if (!dragId || !drop || target.type !== 'node') return;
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

  const renderLine = (r: Exclude<PlanRow, { type: 'node' }>) => {
    const isSel = selectedLineId === r.line.id;
    if (r.type === 'milestone') {
      return (
        <div key={r.key} className={`p-row line milestone ${isSel ? 'sel' : ''}`} style={{ height: ROW_H }} onMouseDown={() => selectLine(r.line.id, r.ownerId)}>
          <MilestoneCells
            line={r.line}
            depth={r.depth}
            cols={eff}
            onDelete={() => {
              update((p) => deleteMilestone(p, r.line.id));
              select(r.ownerId);
            }}
          />
        </div>
      );
    }
    const dz = drop?.id === r.line.id ? drop.pos : null;
    const grab = (
      <span
        className="grab"
        draggable={!filtering}
        title={filtering ? 'Filtre açıkken sürükleyerek taşıma kapalıdır (önce filtreleri temizleyin)' : "Sürükleyerek başka bir task/WBS'e ya da başka sıraya taşıyın"}
        onDragStart={(e) => {
          setDragLine({ kind: r.type, id: r.line.id });
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', r.line.id);
        }}
        onDragEnd={() => {
          setDragLine(null);
          setDrop(null);
        }}
      >
        ⋮⋮
      </span>
    );
    const common = {
      depth: r.depth,
      cols: eff,
      grab,
      onDelete: () => {
        update((p) => deleteLine(p, r.type, r.line.id));
        select(r.ownerId);
      },
    };
    return (
      <div
        key={r.key}
        className={`p-row line ${r.type} ${isSel ? 'sel' : ''} ${dz ? 'drop-before' : ''} ${dragLine?.id === r.line.id ? 'dragging' : ''}`}
        style={{ height: ROW_H }}
        onMouseDown={() => selectLine(r.line.id, r.ownerId)}
        onDragOver={(e) => {
          if (!dragLine || dragLine.id === r.line.id) return;
          e.preventDefault();
          if (drop?.id !== r.line.id) setDrop({ id: r.line.id, pos: 'before' });
        }}
        onDrop={(e) => {
          e.preventDefault();
          onDrop(r);
        }}
      >
        {r.type === 'labor' ? <LaborCells line={r.line} {...common} /> : <ExpenseCells line={r.line} {...common} />}
      </div>
    );
  };

  return (
    <div className={`plan ${s.focus ? 'focus' : ''}`} ref={planRef}>
      <datalist id="exp-codes">
        {project.expenseTypes.map((t) => (
          <option key={t.id} value={t.code}>
            {t.name}
          </option>
        ))}
      </datalist>
      <div className="toolbar">
        {filtering && (
          <span className="flt-bar" title="Sütun başlıklarındaki ▼ simgeleriyle kurulan filtreler (VE ile birleşir)">
            Filtre <span className="badge-n">{nFilters}</span>
            <Btn kind="ghost" onClick={() => setFilter(EMPTY_FILTER)} title="Tüm sütun filtrelerini kaldırır">
              Filtreleri temizle
            </Btn>
          </span>
        )}
        <Btn onClick={doAddWbs} title="Seçili WBS'in altına yeni WBS elemanı ekler">
          + WBS
        </Btn>
        <Btn onClick={() => doAddTask('labor')} kind="primary" title="Seçili WBS'in altına yeni task ekler">
          + İşçilik task'ı
        </Btn>
        <Btn onClick={() => doAddTask('expense')} title="Seçili WBS'in altına masraf task'ı ekler">
          + Masraf task'ı
        </Btn>
        <Btn onClick={() => doAddLine('labor')} title="Seçili task/WBS'in altına personel (işçilik) satırı ekler (önce bir satır seçin)">
          + Personel satırı
        </Btn>
        <Btn onClick={() => doAddLine('expense')} title="Seçili task/WBS'in altına masraf satırı ekler (işçilik ve masraf task'ları dahil; önce bir satır seçin)">
          + Masraf satırı
        </Btn>
        <Btn onClick={doAddMilestone} disabled={!sel} title="Seçili WBS/task'ın altına gelir milestone'u (◆) ekler">
          + Milestone
        </Btn>
        <Btn onClick={doDelete} kind="danger" disabled={!selLine && (!sel || sel.parentId === null)} title={selLine ? 'Seçili satırı sil' : 'Seçili WBS/task\'ı sil'}>
          Sil
        </Btn>
        <span className="sep" />
        <Btn onClick={() => move(-1)} disabled={!canMove(-1)} title="Yukarı taşı">
          ↑
        </Btn>
        <Btn onClick={() => move(1)} disabled={!canMove(1)} title="Aşağı taşı">
          ↓
        </Btn>
        <Btn onClick={() => sel && update((p) => outdent(p, sel.id))} disabled={!sel || !!selLine || filtering || !canOutdent(project, sel.id)} title="Bir üst seviyeye al">
          ⇤
        </Btn>
        <Btn onClick={() => sel && update((p) => indent(p, sel.id))} disabled={!sel || !!selLine || filtering || !canIndent(project, sel.id)} title="Bir önceki WBS'in altına al">
          ⇥
        </Btn>
        <Btn onClick={toggleAll}>{allCollapsed ? 'Tümünü aç' : 'Tümünü kapat'}</Btn>
        <span className="col-menu-wrap">
          <Btn active={colMenu} onClick={() => setColMenu(!colMenu)} title="Satır alanı sütunlarını (Kod, Work, Miktar, Fiyat, PB, Tutar…) gösterir/gizler">
            Sütunlar ▾
          </Btn>
          {colMenu && (
            <>
              <div className="col-menu-bg" onClick={() => setColMenu(false)} />
              <div className="col-menu" role="dialog" aria-label="Sütunlar">
                <div className="col-menu-h">Satır alanı sütunları</div>
                {EXTRA_KEYS.map((k) => (
                  <label key={k} className="chk" title={COL_HINT[k]}>
                    <input type="checkbox" checked={vis[k] !== false} onChange={(e) => setVis({ ...vis, [k]: e.target.checked })} /> {COL_LABEL[k]}
                  </label>
                ))}
                <div className="col-menu-f">
                  <Btn onClick={() => setVis(Object.fromEntries(EXTRA_KEYS.map((k) => [k, true])) as ColVisibility)}>Tümünü göster</Btn>
                  <Btn onClick={() => setVis(Object.fromEntries(EXTRA_KEYS.map((k) => [k, false])) as ColVisibility)}>Tümünü gizle</Btn>
                </div>
              </div>
            </>
          )}
        </span>
        <Btn active={showLines} onClick={() => setShowLines(!showLines)} title="Task'ların altındaki personel ve masraf satırlarını gösterir/gizler">
          Alt satırlar
        </Btn>
        <Btn onClick={() => sel && update((p) => setBudgetApproved(p, [sel.id], false))} disabled={!sel || !!selLine} title="Seçili task'ı (WBS ise altındaki tüm task'ları) bütçesi onaylanmamış (turuncu) olarak işaretler">
          Onaysız yap
        </Btn>
        <Btn onClick={() => sel && update((p) => setBudgetApproved(p, [sel.id], true))} disabled={!sel || !!selLine} title="Seçili task'ı (WBS ise altındaki tüm task'ları) bütçesi onaylı olarak işaretler">
          Onaylı yap
        </Btn>
        <Btn onClick={() => update((p) => resetCodes(p))} title="Elle girilen WBS kodlarını otomatik numaraya (1.1, 1.2…) çevirir">
          Kodları otomatik yap
        </Btn>
        <span className="sep" />
        <label className="chk" title="Açıkken öncül task kayınca ardıl task'lar otomatik ileri kayar">
          <input type="checkbox" checked={project.autoSchedule} onChange={(e) => update((p) => ({ ...p, autoSchedule: e.target.checked }))} /> Bağımlılıkları otomatik uygula
        </label>
        <span className="spacer" />
        <span className="g-legend" title="Gantt renk açıklaması">
          <span><i className="ok" />Onaylı</span>
          <span><i className="un" />Bütçesi onaysız</span>
          <span><i className="sum" />Özet (WBS)</span>
          <span><i className="pm" />Milestone</span>
        </span>
        <Btn active={showArrows} onClick={() => setShowArrows(!showArrows)} title="Bağımlılık oklarını gösterir/gizler (gizliyken seçili task'ın öncül/ardıl okları yine görünür)">
          Oklar
        </Btn>
        <Btn onClick={fitZoom} title="Zaman ölçeğini projenin tüm tarih aralığı görünecek şekilde ayarlar">
          Sığdır
        </Btn>
        <div className="seg">
          {(['day', 'week', 'month'] as Zoom[]).map((z) => (
            <Btn key={z} active={zoom === z} onClick={() => setZoom(z)}>
              {z === 'day' ? 'Gün' : z === 'week' ? 'Hafta' : 'Ay'}
            </Btn>
          ))}
        </div>
        <Btn active={showDetail} onClick={() => setShowDetail(!showDetail)} title="Alttaki detay panelini gösterir/gizler">
          Detay paneli
        </Btn>
        {s.focus && (
          <>
            <Btn onClick={s.undo} disabled={!s.canUndo} title="Geri al (Ctrl+Z)">
              ↶
            </Btn>
            <Btn onClick={s.redo} disabled={!s.canRedo} title="Yinele (Ctrl+Y)">
              ↷
            </Btn>
          </>
        )}
        <Btn onClick={() => setPdfOpen(true)} title="Plan tablosunu ve Gantt'ı vektör PDF olarak indirir (varsayılan: tek sayfaya sığdırılır)">
          ⬇ PDF indir
        </Btn>
        <Btn active={s.focus} onClick={() => s.setFocus(!s.focus)} title="Üst başlığı ve sekmeleri gizleyip planı tüm ekrana yayar (Esc ile çıkılır)">
          {s.focus ? '⤡ Tam ekrandan çık (Esc)' : '⤢ Tam ekran'}
        </Btn>
      </div>
      {pdfOpen && (
        <PdfDialog
          project={project}
          rows={rows}
          cost={cost}
          zoom={zoom}
          note={filtering ? `${nFilters} sütun filtresi etkin` : undefined}
          onClose={() => setPdfOpen(false)}
          notify={notify}
        />
      )}
      {fmenu && <FilterMenu col={fmenu.col} anchor={fmenu.rect} project={project} filter={filter} onChange={setFilter} onClose={() => setFmenu(null)} />}
      <div className="split" ref={splitRef}>
        <div className="plan-inner">
          <div className="plan-left" style={{ width: paneW }}>
            <div
              className="h-split"
              title="Tablo / Gantt oranını sürükleyerek değiştirin (çift tıklayın: varsayılan)"
              onPointerDown={resizePane}
              onDoubleClick={() => setPaneW(null)}
            />
            <div className="p-headwrap" ref={headRef} style={{ height: HEAD_H }} onScroll={() => syncScroll(headRef.current, bodyRef.current)}>
            <div className="p-head" style={{ height: HEAD_H - 8, width: leftW }}>
              <div className={`c-name ${hc('name')}`} style={colStyle('name')}>
                WBS / Task
                {fb('name', 'WBS / Task')}
                {rz('name')}
              </div>
              <div className={`c-type ${hc('type')}`} style={colStyle('type')}>
                Tip
                {fb('type', 'Tip')}
                {rz('type')}
              </div>
              <div className={`c-date ${hc('start')}`} style={colStyle('start')}>
                Başlangıç
                {fb('start', 'Başlangıç')}
                {rz('start')}
              </div>
              <div className={`c-dur ${hc('dur')}`} style={colStyle('dur')} title="Süre (iş günü)">
                Süre
                {fb('dur', 'Süre')}
                {rz('dur')}
              </div>
              <div className={`c-date ${hc('end')}`} style={colStyle('end')}>
                Bitiş
                {fb('end', 'Bitiş')}
                {rz('end')}
              </div>
              <div className={`c-pct ${hc('pct')}`} style={colStyle('pct')}>
                %
                {fb('pct', '%')}
                {rz('pct')}
              </div>
              <div className={`c-pred ${hc('pred')}`} style={colStyle('pred')} title="Öncül: satır no + tür (FS/SS/FF/SF) + gecikme, örn. 3FS+2">
                Öncül
                {fb('pred', 'Öncül')}
                {rz('pred')}
              </div>
              <div className={`c-bud ${hc('bud')}`} style={colStyle('bud')} title="Bütçe onayı: onaysız kalemler (MS Project'te turuncu) turuncu gösterilir">
                Bütçe
                {fb('bud', 'Bütçe')}
                {rz('bud')}
              </div>
              <div className={`c-faz ${hc('faz')}`} style={colStyle('faz')} title="Proje fazı (MS Project 'Proje Fazı' alanı)">
                Faz
                {fb('faz', 'Faz')}
                {rz('faz')}
              </div>
              {EXTRA_KEYS.filter((k) => eff[k] > 0).map((k) => (
                <div key={k} className={`${EXTRA_CLS[k]} ${FILTERABLE.includes(k) ? hc(k as FilterCol) : ''}`} style={colStyle(k)} title={COL_HINT[k]}>
                  {COL_LABEL[k]}
                  {FILTERABLE.includes(k) && fb(k as FilterCol, COL_LABEL[k])}
                  {rz(k)}
                </div>
              ))}
            </div>
            </div>
            <div className="p-body" ref={bodyRef} onScroll={() => syncScroll(bodyRef.current, headRef.current)}>
            <div style={{ width: leftW }}>
            {rows.map((r) => {
              if (r.type !== 'node') return renderLine(r);
              const n = r.node;
              const sp = cost.schedule.get(n.id);
              const isSel = selectedId === n.id && !selLine;
              const dz = drop?.id === n.id ? drop.pos : null;
              return (
                <div
                  key={n.id}
                  className={`p-row ${n.kind} ${isUn(n.id) ? 'unapproved' : ''} ${isSel ? 'sel' : ''} ${dz ? `drop-${dz}` : ''} ${dragId === n.id ? 'dragging' : ''}`}
                  style={{ height: ROW_H }}
                  onMouseDown={() => select(n.id)}
                  onDragOver={(e) => {
                    if (dragLine) {
                      e.preventDefault();
                      if (drop?.id !== n.id || drop.pos !== 'inside') setDrop({ id: n.id, pos: 'inside' });
                      return;
                    }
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
                  <div className="c-name" style={{ ...colStyle('name'), paddingLeft: 4 + r.depth * 16 }}>
                    <span className="rowno" title="Satır no (Öncül sütununda kullanılır)">
                      {rowNo.get(n.id)}
                    </span>
                    <span
                      className="grab"
                      draggable={n.parentId !== null && !filtering}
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
                    {n.kind === 'wbs' || lineCount.has(n.id) ? (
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
                  <div className="c-type" style={colStyle('type')}>
                    {n.kind === 'task' ? (
                      <SelectCell
                        value={n.taskType}
                        options={[
                          { value: 'labor', label: 'İşçilik' },
                          { value: 'expense', label: 'Masraf' },
                        ]}
                        onChange={(v) => {
                          const nl = project.laborLines.filter((l) => l.ownerId === n.id).length;
                          update((p) => updateNode(p, n.id, { taskType: v as 'labor' | 'expense' }));
                          if (v === 'expense' && nl > 0) notify(`Task "${n.name}" Masraf tipine çevrildi; altındaki ${nl} işçilik (kaynak) satırı korunur ve maliyete dahil kalır. Masraf girmek için satırdaki Miktar/Birim fiyat/PB hücrelerini kullanın ya da "+ Masraf satırı" ile ekleyin.`);
                        }}
                      />
                    ) : (
                      <span className="muted">WBS</span>
                    )}
                  </div>
                  <div className="c-date" style={colStyle('start')}>
                    {n.kind === 'task' ? (
                      <DateCell value={n.start} onCommit={(v) => update((p) => updateNode(p, n.id, { start: normalizeStart(v, p.calendar) }))} />
                    ) : (
                      <span className="ro">{sp?.start ?? ''}</span>
                    )}
                  </div>
                  <div className="c-dur" style={colStyle('dur')}>
                    {n.kind === 'task' ? (
                      <NumCell value={n.durationDays} decimals={0} min={1} onCommit={(v) => update((p) => updateNode(p, n.id, { durationDays: Math.max(1, Math.round(v)) }))} />
                    ) : (
                      <span className="ro">{sp ? workdaysBetween(sp.start, sp.end, project.calendar) : ''}</span>
                    )}
                  </div>
                  <div className="c-date" style={colStyle('end')}>
                    {n.kind === 'task' ? (
                      <DateCell
                        value={sp?.end ?? endDate(n.start, n.durationDays, project.calendar)}
                        onCommit={(v) => update((p) => updateNode(p, n.id, { durationDays: workdaysBetween(n.start, v, p.calendar) }))}
                      />
                    ) : (
                      <span className="ro">{sp?.end ?? ''}</span>
                    )}
                  </div>
                  <div className="c-pct" style={colStyle('pct')}>
                    {n.kind === 'task' ? (
                      <NumCell value={n.progress} decimals={0} min={0} max={100} onCommit={(v) => update((p) => updateNode(p, n.id, { progress: Math.round(v) }))} />
                    ) : (
                      <span className="ro">{sp ? Math.round(sp.progress) : 0}</span>
                    )}
                  </div>
                  <div className="c-pred" style={colStyle('pred')}>
                    {n.kind === 'task' ? <PredCell taskId={n.id} /> : <span className="ro" title="WBS tarihleri alt task'lardan otomatik hesaplanır">↑ otomatik</span>}
                  </div>
                  <div className="c-bud" style={colStyle('bud')}>
                    <BudgetCell node={n} counts={approval} />
                  </div>
                  <div className="c-faz" style={colStyle('faz')} title={n.kind === 'task' ? n.phase : undefined}>
                    {n.kind === 'task' ? n.phase ?? '' : ''}
                  </div>
                  <NodeAmountCells nodeId={n.id} cols={eff} />
                </div>
              );
            })}
            </div>
            </div>
          </div>
          <Gantt rows={rows} zoom={zoom} range={range} arrows={showArrows} />
        </div>
      </div>
      {showDetail && (
        <>
          <div className="v-split" title="Yüksekliği sürükleyerek değiştirin (çift tıklayın: varsayılan)" onPointerDown={resizeDetail} onDoubleClick={() => setDetailH(null)} />
          <div className="detail-wrap" ref={detailRef} style={detailH ? { height: detailH } : undefined}>
            <DetailPanel onAddExpense={() => doAddLine('expense')} />
          </div>
        </>
      )}
    </div>
  );
}
