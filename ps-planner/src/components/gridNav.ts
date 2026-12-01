import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { parseClipboardGrid } from '../lib/psTable';

export interface GridPos {
  r: number;
  c: number;
}

interface Opts {
  rowCount: number;
  /** Eylem sütunundan sonraki düzenlenebilir sütun sayısı. */
  nCols: number;
  undo: () => void;
  redo: () => void;
  /** Çok hücreli yapıştırma: (hücre metinleri, sol-üst hücre konumu). */
  onPasteGrid: (grid: string[][], pos: GridPos) => void;
}

/**
 * Excel benzeri tablo davranışı (PS tablosu ve Masraf planlama ekranı ortak kullanır):
 * Enter/Tab/ok tuşlarıyla gezinme, Ctrl+Z/Y ve Excel'den çok hücreli yapıştırma.
 * Tablonun ilk sütunu eylem (▲▼🗑) sütunudur; konumlar ondan sonra başlar.
 */
export function useGridNav(o: Opts) {
  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const editableAt = (r: number, c: number): HTMLElement | null => {
    const td = tbodyRef.current?.rows[r]?.cells[c + 1];
    return (td?.querySelector('input:not([disabled]), select:not([disabled])') as HTMLElement | null) ?? null;
  };
  const focusCell = (el: HTMLElement | null) => {
    if (!el) return false;
    el.focus();
    if (el instanceof HTMLInputElement) el.select();
    return true;
  };
  const focusAt = (r: number, c: number) => setTimeout(() => focusCell(editableAt(r, c)), 0);
  const posOf = (el: HTMLElement): GridPos | null => {
    const td = el.closest('td');
    const tr = td?.parentElement as HTMLTableRowElement | null;
    if (!td || !tr || tr.parentElement !== tbodyRef.current) return null;
    return { r: tr.sectionRowIndex, c: td.cellIndex - 1 };
  };
  const vertical = (r: number, c: number, dir: 1 | -1) => {
    for (let i = r + dir; i >= 0 && i < o.rowCount; i += dir) if (focusCell(editableAt(i, c))) return true;
    return false;
  };
  const horizontal = (r: number, c: number, dir: 1 | -1) => {
    let rr = r;
    let cc = c + dir;
    for (let guard = 0; guard < o.rowCount * (o.nCols + 1); guard++) {
      if (cc < 0 || cc >= o.nCols) {
        rr += dir;
        cc = dir > 0 ? 0 : o.nCols - 1;
        if (rr < 0 || rr >= o.rowCount) return false;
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
      if (e.key.toLowerCase() === 'y' || e.shiftKey) o.redo();
      else o.undo();
      if (p) focusAt(p.r, p.c);
      return;
    }
    const pos = posOf(el);
    if (!pos) return;
    const isInput = el instanceof HTMLInputElement;
    let handled = false;
    switch (e.key) {
      case 'Enter':
        if (!vertical(pos.r, pos.c, e.shiftKey ? -1 : 1)) el.blur();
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
    el.blur();
    o.onPasteGrid(parseClipboardGrid(text), pos);
    focusAt(pos.r, pos.c);
  };

  return {
    tbodyRef,
    focusAt,
    tableProps: {
      onKeyDown,
      onPaste,
      onInput: (e: React.FormEvent<HTMLTableElement>) => ((e.target as HTMLElement).dataset.dirty = '1'),
      onBlur: (e: React.FocusEvent<HTMLTableElement>) => delete (e.target as HTMLElement).dataset.dirty,
    },
  };
}
