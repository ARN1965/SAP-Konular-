import { useMemo, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import type { ExpenseLine, LaborLine, PlanNode } from '../types';
import { CURRENCIES } from '../types';
import { useStore } from '../store';
import { PS_HEADERS } from '../lib/excel';
import { addMonths, formatDateTR, monthLabel } from '../lib/dates';
import { effectiveRate } from '../lib/calc';
import { addExpenseLine, addLaborLine, canMoveLine, deleteLine, ensureExpenseType, extendMonthRange, moveLine, moveLineTo, setLineMonth, updateExpenseLine, updateLaborLine, type LineKind } from '../lib/lines';
import { addTask, addWbs, childIndex, childrenOf, deleteNode, moveDown, moveNode, moveUp, resetCodes, rootNode, updateNode } from '../lib/tree';
import { PS_MONTH_COL, applyPsCell, parseClipboardGrid, type PsRowRef } from '../lib/psTable';
import { Btn, NumCell, SelectCell, TextCell, fmt } from './ui';

type Row =
  | { type: 'node'; key: string; node: PlanNode; depth: number }
  | { type: 'labor'; key: string; line: LaborLine; depth: number }
  | { type: 'expense'; key: string; line: ExpenseLine; depth: number };

/** "PS Tasarım" sayfasının düzenlenebilir hali: Plan, Kaynaklar, Masraflar ve Excel çıktısıyla aynı veriyi gösterir. */
export function PsTableView() {
  const { project, cost, selectedId, selectedLineId, select, selectLine, update, notify, undo, redo } = useStore();
  const months = cost.months;

  const rows = useMemo(() => {
    const idx = childIndex(project);
    const out: Row[] = [];
    const lines = (ownerId: string, depth: number) => {
      for (const l of project.laborLines) if (l.ownerId === ownerId) out.push({ type: 'labor', key: l.id, line: l, depth });
      for (const l of project.expenseLines) if (l.ownerId === ownerId) out.push({ type: 'expense', key: l.id, line: l, depth });
    };
    const walk = (parentId: string | null, depth: number) => {
      for (const n of idx.get(parentId) ?? []) {
        out.push({ type: 'node', key: n.id, node: n, depth });
        lines(n.id, depth + 1);
        if (n.kind === 'wbs') walk(n.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [project]);

  const sel = project.nodes.find((n) => n.id === selectedId) ?? null;
  const selLine = useMemo(() => {
    if (!selectedLineId) return null;
    if (project.laborLines.some((l) => l.id === selectedLineId)) return { kind: 'labor' as LineKind, id: selectedLineId };
    if (project.expenseLines.some((l) => l.id === selectedLineId)) return { kind: 'expense' as LineKind, id: selectedLineId };
    return null;
  }, [project, selectedLineId]);

  const root = rootNode(project);
  const wbsTarget = (): string => (sel ? (sel.kind === 'wbs' ? sel.id : sel.parentId ?? root?.id ?? '') : root?.id ?? '');

  const addNode = (kind: 'wbs' | 'labor' | 'expense') => {
    let id = '';
    update((p) => {
      const parent = wbsTarget();
      const r = kind === 'wbs' ? addWbs(p, parent) : addTask(p, parent, { taskType: kind, name: kind === 'labor' ? "Yeni işçilik task'ı" : "Yeni masraf task'ı" });
      id = r.id;
      let q = r.project;
      if (sel && sel.kind === 'task') {
        // seçili satırın hemen altına (aynı WBS içinde) yerleştir
        const sib = childrenOf(q, sel.parentId);
        const i = sib.findIndex((x) => x.id === sel.id);
        const nxt = sib[i + 1];
        if (nxt && nxt.id !== r.id) q = moveNode(q, r.id, sel.parentId!, nxt.id);
      }
      return q;
    });
    select(id);
  };
  const addLine = (kind: LineKind) => {
    if (!sel) return;
    if (kind === 'labor' && project.resources.length === 0) {
      notify('Önce "Kaynaklar" sekmesinden en az bir personel ekleyin.');
      return;
    }
    let id: string | null = null;
    update((p) => {
      const r = kind === 'labor' ? addLaborLine(p, sel.id) : addExpenseLine(p, sel.id);
      if (!r) return p;
      id = r.id;
      let q = r.project;
      if (selLine && selLine.kind === kind) {
        // seçili satırın hemen altına yerleştir
        const same = (kind === 'labor' ? q.laborLines : q.expenseLines).filter((l) => l.ownerId === sel.id);
        const nxt = same[same.findIndex((l) => l.id === selLine.id) + 1];
        if (nxt && nxt.id !== r.id) q = moveLineTo(q, kind, r.id, sel.id, nxt.id);
      }
      return q;
    });
    if (id) selectLine(id, sel.id);
  };
  const delLine = (kind: LineKind, id: string, ownerId: string) => {
    update((p) => deleteLine(p, kind, id));
    select(ownerId);
  };
  const delNode = (n: PlanNode) => {
    if (n.parentId === null) return;
    if (window.confirm(`"${n.name}" ve altındaki her şey (task, işçilik/masraf satırları, bağımlılıklar) silinsin mi?`)) {
      update((p) => deleteNode(p, n.id));
      select(null);
    }
  };

  const setMonth = (kind: LineKind, id: string, ym: string, v: number) => {
    const cur = cost.lines.get(id)?.monthly ?? {};
    update((p) => setLineMonth(p, kind, id, ym, v, cur));
  };

  const dateCells = (ownerId: string | undefined, title: string) => {
    const sp = ownerId ? cost.schedule.get(ownerId) : undefined;
    return [sp?.start, sp?.end].map((d, i) => (
      <td key={'d' + i} className="muted ro-date" title={title} style={{ minWidth: 86, whiteSpace: 'nowrap' }}>
        {d ? formatDateTR(d) : ''}
      </td>
    ));
  };
  const monthCells = (kind: LineKind, id: string) => [
    ...dateCells(cost.lines.get(id)?.ownerId, "Başlangıç/bitiş bağlı olduğu task'tan gelir (salt okunur)"),
    ...months.map((m) => (
      <td key={m} className="num" style={{ minWidth: 84 }}>
        <NumCell value={cost.lines.get(id)?.monthly[m] ?? 0} min={0} onCommit={(v) => setMonth(kind, id, m, v)} />
      </td>
    )),
  ];
  const emptyMonths = (nodeId: string, isWbs: boolean) => [
    ...dateCells(nodeId, isWbs ? "WBS tarihleri alt task'lardan otomatik hesaplanır (salt okunur)" : "Task tarihleri Plan sekmesinden / bağımlılıklardan gelir"),
    ...months.map((m) => <td key={m} />),
  ];

  const lineActions = (kind: LineKind, id: string, ownerId: string) => {
    const lc = cost.lines.get(id);
    const off = lc ? Math.abs(lc.distributed - lc.planned) > 0.5 : false;
    return (
      <td className="act">
        <Btn kind="ghost" title="Yukarı taşı" disabled={!canMoveLine(project, kind, id, -1)} onClick={() => update((p) => moveLine(p, kind, id, -1))}>
          ▲
        </Btn>
        <Btn kind="ghost" title="Aşağı taşı" disabled={!canMoveLine(project, kind, id, 1)} onClick={() => update((p) => moveLine(p, kind, id, 1))}>
          ▼
        </Btn>
        <Btn kind="ghost" title="Satırı sil" onClick={() => delLine(kind, id, ownerId)}>
          🗑
        </Btn>
        {off && (
          <span className="warn" title={`Aylara dağıtılan (${fmt(lc?.distributed)}) planlanan tutardan (${fmt(lc?.planned)}) farklı`}>
            ⚠
          </span>
        )}
      </td>
    );
  };

  const nodeRow = (r: Extract<Row, { type: 'node' }>) => {
    const n = r.node;
    const isSel = selectedId === n.id && !selLine;
    return (
      <tr key={r.key} className={`${n.kind === 'wbs' ? 'wbs-row' : 'task-row'} ${isSel ? 'sel' : ''}`} onMouseDown={() => select(n.id)}>
        <td className="act">
          <Btn kind="ghost" title="Yukarı taşı" onClick={() => update((p) => moveUp(p, n.id))}>
            ▲
          </Btn>
          <Btn kind="ghost" title="Aşağı taşı" onClick={() => update((p) => moveDown(p, n.id))}>
            ▼
          </Btn>
          <Btn kind="ghost" title="Sil" disabled={n.parentId === null} onClick={() => delNode(n)}>
            🗑
          </Btn>
        </td>
        <td style={{ minWidth: 110 }}>
          {n.kind === 'wbs' && (
            <TextCell
              value={n.code}
              title="WBS kodu (elle değiştirirseniz sabitlenir; boşaltırsanız otomatik olur)"
              onCommit={(v) => update((p) => (v.trim() ? updateNode(p, n.id, { code: v.trim(), codeManual: true }) : resetCodes(p, n.id)))}
            />
          )}
        </td>
        <td style={{ minWidth: 220, paddingLeft: 6 + r.depth * 14 }}>
          <TextCell value={n.name} onCommit={(v) => update((p) => updateNode(p, n.id, { name: v }))} />
        </td>
        <td />
        <td style={{ minWidth: 80 }}>
          {n.kind === 'task' && (
            <SelectCell
              value={n.taskType}
              options={[
                { value: 'labor', label: 'İşçilik' },
                { value: 'expense', label: 'Masraf' },
              ]}
              onChange={(v) => update((p) => updateNode(p, n.id, { taskType: v as 'labor' | 'expense' }))}
            />
          )}
        </td>
        <td style={{ minWidth: 70 }}>
          {n.kind === 'task' && <NumCell value={n.durationDays} min={1} decimals={0} onCommit={(v) => update((p) => updateNode(p, n.id, { durationDays: Math.max(1, Math.round(v)) }))} />}
        </td>
        <td className="muted">{n.kind === 'task' ? 'GÜN' : ''}</td>
        {Array.from({ length: 8 }, (_, i) => (
          <td key={i} />
        ))}
        {emptyMonths(n.id, n.kind === 'wbs')}
      </tr>
    );
  };

  const laborRow = (r: Extract<Row, { type: 'labor' }>) => {
    const l = r.line;
    const res = project.resources.find((x) => x.id === l.resourceId);
    const lt = project.laborTypes.find((t) => t.id === res?.laborTypeId);
    const lc = cost.lines.get(l.id);
    const base = effectiveRate(project, res).rate;
    return (
      <tr key={r.key} className={`line-row ${selectedLineId === l.id ? 'sel' : ''}`} onMouseDown={() => selectLine(l.id, l.ownerId)}>
        {lineActions('labor', l.id, l.ownerId)}
        <td />
        <td style={{ paddingLeft: 6 + r.depth * 14 }}>
          <SelectCell value={l.resourceId} options={project.resources.map((x) => ({ value: x.id, label: x.name }))} onChange={(v) => update((p) => updateLaborLine(p, l.id, { resourceId: v }))} />
        </td>
        <td />
        <td className="muted">İşçilik</td>
        <td>
          <NumCell value={l.sapDuration} min={0} onCommit={(v) => update((p) => updateLaborLine(p, l.id, { sapDuration: v || undefined }))} />
        </td>
        <td className="muted">{l.sapDuration !== undefined ? 'GÜN' : ''}</td>
        <td>
          <NumCell value={l.workHours} min={0} onCommit={(v) => update((p) => updateLaborLine(p, l.id, { workHours: v }))} />
        </td>
        <td className="muted">Saat</td>
        <td />
        <td style={{ minWidth: 70 }} title="İşçilik türü kaynağa bağlıdır: değiştirirseniz bu personelin tüm satırları etkilenir">
          <SelectCell
            value={lt?.id ?? ''}
            options={project.laborTypes.map((x) => ({ value: x.id, label: x.code }))}
            onChange={(v) => update((p) => ({ ...p, resources: p.resources.map((x) => (x.id === l.resourceId ? { ...x, laborTypeId: v } : x)) }))}
          />
        </td>
        <td className="muted">{lc?.currency}</td>
        <td />
        <td className="muted">Saat</td>
        <td title="Saatlik ücret (kaynaktan gelir; burada değiştirirseniz yalnız bu satır için geçerli olur)">
          <NumCell value={lc?.rate ?? 0} min={0} onCommit={(v) => update((p) => updateLaborLine(p, l.id, { rateOverride: v === base ? undefined : v }))} />
        </td>
        {monthCells('labor', l.id)}
      </tr>
    );
  };

  const expenseRow = (r: Extract<Row, { type: 'expense' }>) => {
    const l = r.line;
    return (
      <tr key={r.key} className={`line-row ${selectedLineId === l.id ? 'sel' : ''}`} onMouseDown={() => selectLine(l.id, l.ownerId)}>
        {lineActions('expense', l.id, l.ownerId)}
        <td />
        <td style={{ paddingLeft: 6 + r.depth * 14 }}>
          <TextCell value={l.name} placeholder="Masraf / malzeme adı" onCommit={(v) => update((p) => updateExpenseLine(p, l.id, { name: v }))} />
        </td>
        <td style={{ minWidth: 130 }}>
          <TextCell value={l.materialDesc} onCommit={(v) => update((p) => updateExpenseLine(p, l.id, { materialDesc: v }))} />
        </td>
        <td className="muted">Masraf</td>
        <td>{l.qtyInTaskCol ? <NumCell value={l.quantity} min={0} onCommit={(v) => update((p) => updateExpenseLine(p, l.id, { quantity: v }))} /> : null}</td>
        <td className="muted">{l.qtyInTaskCol ? l.unit : ''}</td>
        <td />
        <td />
        <td style={{ minWidth: 110 }}>
          <TextCell
            value={l.expenseCode}
            list="ps-exp-codes"
            title="Masraf çeşidi kodu (listeden seçin ya da yeni kod yazın)"
            onCommit={(v) =>
              update((p) => {
                const t = p.expenseTypes.find((x) => x.code === v.trim());
                const named = updateExpenseLine(p, l.id, { expenseCode: v.trim(), ...(t && !l.name ? { name: t.name } : {}) });
                return ensureExpenseType(named, v, l.name);
              })
            }
          />
        </td>
        <td />
        <td>
          <SelectCell value={l.currency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(v) => update((p) => updateExpenseLine(p, l.id, { currency: v }))} />
        </td>
        <td>{l.qtyInTaskCol ? null : <NumCell value={l.quantity} min={0} onCommit={(v) => update((p) => updateExpenseLine(p, l.id, { quantity: v }))} />}</td>
        <td style={{ minWidth: 60 }}>
          <TextCell value={l.unit} onCommit={(v) => update((p) => updateExpenseLine(p, l.id, { unit: v }))} />
        </td>
        <td>
          <NumCell value={l.unitPrice} min={0} onCommit={(v) => update((p) => updateExpenseLine(p, l.id, { unitPrice: v }))} />
        </td>
        {monthCells('expense', l.id)}
      </tr>
    );
  };

  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const editableAt = (r: number, c: number): HTMLElement | null => {
    const tr = tbodyRef.current?.rows[r];
    const td = tr?.cells[c + 1];
    return (td?.querySelector('input:not([disabled]), select:not([disabled])') as HTMLElement | null) ?? null;
  };
  const focusCell = (el: HTMLElement | null) => {
    if (!el) return false;
    el.focus();
    if (el instanceof HTMLInputElement) el.select();
    return true;
  };
  const posOf = (el: HTMLElement) => {
    const td = el.closest('td');
    const tr = td?.parentElement as HTMLTableRowElement | null;
    if (!td || !tr || tr.parentElement !== tbodyRef.current) return null;
    return { r: tr.sectionRowIndex, c: td.cellIndex - 1 };
  };
  const nCols = PS_MONTH_COL + months.length;
  const vertical = (r: number, c: number, dir: 1 | -1) => {
    for (let i = r + dir; i >= 0 && i < rows.length; i += dir) if (focusCell(editableAt(i, c))) return true;
    return false;
  };
  const horizontal = (r: number, c: number, dir: 1 | -1) => {
    let rr = r;
    let cc = c + dir;
    for (let guard = 0; guard < rows.length * (nCols + 1); guard++) {
      if (cc < 0 || cc >= nCols) {
        rr += dir;
        cc = dir > 0 ? 0 : nCols - 1;
        if (rr < 0 || rr >= rows.length) return false;
      }
      if (focusCell(editableAt(rr, cc))) return true;
      cc += dir;
    }
    return false;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTableElement>) => {
    const el = e.target as HTMLElement;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement)) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase())) {
      if (el.dataset.dirty) return; // hücre içi yazım geri alması tarayıcıda kalsın
      e.preventDefault();
      const p = posOf(el);
      el.blur();
      if (e.key.toLowerCase() === 'y' || e.shiftKey) redo();
      else undo();
      if (p) setTimeout(() => focusCell(editableAt(p.r, p.c)), 0);
      return;
    }
    const pos = posOf(el);
    if (!pos) return;
    const isInput = el instanceof HTMLInputElement;
    let handled = false;
    switch (e.key) {
      case 'Enter':
        handled = vertical(pos.r, pos.c, e.shiftKey ? -1 : 1);
        if (!handled) el.blur();
        handled = true;
        break;
      case 'Tab':
        handled = horizontal(pos.r, pos.c, e.shiftKey ? -1 : 1);
        break;
      case 'ArrowDown':
        if (isInput) handled = vertical(pos.r, pos.c, 1);
        break;
      case 'ArrowUp':
        if (isInput) handled = vertical(pos.r, pos.c, -1);
        break;
      case 'ArrowRight':
        if (isInput && el.selectionStart === el.value.length && el.selectionEnd === el.value.length) handled = horizontal(pos.r, pos.c, 1);
        break;
      case 'ArrowLeft':
        if (isInput && el.selectionStart === 0 && el.selectionEnd === 0) handled = horizontal(pos.r, pos.c, -1);
        break;
    }
    if (handled) e.preventDefault();
  };

  const onPaste = (e: ClipboardEvent<HTMLTableElement>) => {
    const el = e.target as HTMLElement;
    const text = e.clipboardData.getData('text/plain');
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement) || !/[\t\n]/.test(text.replace(/\n$/, ''))) return;
    const pos = posOf(el);
    if (!pos) return;
    e.preventDefault();
    const grid = parseClipboardGrid(text);
    const snapshot = rows.map((r) => ({ type: r.type, id: r.type === 'node' ? r.node.id : r.line.id } as PsRowRef));
    el.blur();
    update((p) => {
      let q = p;
      grid.forEach((cells, i) => {
        const ref = snapshot[pos.r + i];
        if (!ref) return;
        cells.forEach((txt, j) => {
          q = applyPsCell(q, ref, pos.c + j, txt, months, cost.lines.get(ref.id)?.monthly ?? {});
        });
      });
      return q;
    });
    notify(`${grid.length} satır × ${Math.max(...grid.map((g) => g.length))} sütun yapıştırıldı.`);
    setTimeout(() => focusCell(editableAt(pos.r, pos.c)), 0);
  };

  return (
    <div className="page ps-page" style={{ maxWidth: 'none' }}>
      <h2>PS tablosu</h2>
      <p className="lead">
        Excel'e aktaracağınız SAP PS düzeni (WBS | Tanımı | Malzeme Tanımı | Taks Tipi | Task Süre | … | aylık sütunlar). Hücreleri doğrudan düzenleyin: <b>Enter/Tab/ok tuşları</b> ile gezin, Excel'den kopyaladığınız bloğu
        bir hücreye <b>yapıştırın</b>, Ctrl+Z / Ctrl+Y ile geri alın/yineleyin. Satır ekleme düğmeleri seçili satırın altına ekler; ▲▼🗑 ile taşıyıp silebilirsiniz. Plan, Kaynaklar, Masraflar ve Maliyet sekmeleri aynı veriyi kullanır.
        Aylık hücreyi elle girerseniz o satırın dağıtımı "elle girilen"e geçer.
      </p>
      <datalist id="ps-exp-codes">
        {project.expenseTypes.map((t) => (
          <option key={t.id} value={t.code}>
            {t.name}
          </option>
        ))}
      </datalist>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <Btn onClick={() => addNode('wbs')} title="Seçili WBS'in altına yeni WBS elemanı ekler">
          + WBS
        </Btn>
        <Btn onClick={() => addNode('labor')} title="Seçili WBS'in altına işçilik task'ı ekler">
          + İşçilik task'ı
        </Btn>
        <Btn onClick={() => addNode('expense')} title="Seçili WBS'in altına masraf task'ı ekler">
          + Masraf task'ı
        </Btn>
        <span className="sep" />
        <Btn onClick={() => addLine('labor')} disabled={!sel} title="Seçili task/WBS'in altına personel (işçilik) satırı ekler">
          + Personel satırı
        </Btn>
        <Btn onClick={() => addLine('expense')} disabled={!sel} title="Seçili task/WBS'in altına masraf satırı ekler">
          + Masraf satırı
        </Btn>
        <span className="sep" />
        <Btn onClick={() => update((p) => extendMonthRange(p, months, 'start', addMonths))} title="Tablonun başına bir aylık sütun ekler">
          + Önceki ay
        </Btn>
        <Btn onClick={() => update((p) => extendMonthRange(p, months, 'end', addMonths))} title="Tablonun sonuna bir aylık sütun ekler">
          + Ay ekle
        </Btn>
        <span className="muted" style={{ marginLeft: 8 }}>
          Seçili: {selLine ? 'satır' : sel ? sel.name : 'yok'}
        </span>
      </div>
      <div className="load-wrap" style={{ height: 'calc(100vh - 290px)', minHeight: 220 }}>
        <table className="grid pstable" onKeyDown={onKeyDown} onPaste={onPaste} onInput={(e) => ((e.target as HTMLElement).dataset.dirty = '1')} onBlur={(e) => delete (e.target as HTMLElement).dataset.dirty}>
          <thead>
            <tr>
              <th />
              {PS_HEADERS.map((h, i) => (
                <th key={i}>{h}</th>
              ))}
              <th title="Salt okunur: task'tan / alt task'lardan gelir">Başlangıç</th>
              <th title="Salt okunur: task'tan / alt task'lardan gelir">Bitiş</th>
              {months.map((m) => (
                <th key={m} className="num">
                  {monthLabel(m)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={tbodyRef}>{rows.map((r) => (r.type === 'node' ? nodeRow(r) : r.type === 'labor' ? laborRow(r) : expenseRow(r)))}</tbody>
        </table>
      </div>
    </div>
  );
}
