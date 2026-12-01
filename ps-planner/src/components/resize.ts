import { useCallback, useState, type PointerEvent as RPointerEvent } from 'react';

const PREFIX = 'ps-planner:v1:ui:';

/** Arayüz tercihi (panel/sütun boyutları); localStorage'da saklanır. */
export function usePref<T>(key: string, def: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      if (raw === null) return def;
      const parsed = JSON.parse(raw);
      return def && typeof def === 'object' && parsed && typeof parsed === 'object' ? { ...def, ...parsed } : (parsed as T);
    } catch {
      return def;
    }
  });
  const set = useCallback(
    (next: T) => {
      setV(next);
      try {
        if (next === null || next === undefined) localStorage.removeItem(PREFIX + key);
        else localStorage.setItem(PREFIX + key, JSON.stringify(next));
      } catch {
        /* saklanamadıysa yalnız oturumda geçerli */
      }
    },
    [key],
  );
  return [v, set];
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Sürükleme başlatır; `move` başlangıca göre (dx, dy) alır. */
export function trackDrag(e: RPointerEvent, move: (dx: number, dy: number) => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  const x0 = e.clientX;
  const y0 = e.clientY;
  const mv = (ev: PointerEvent) => move(ev.clientX - x0, ev.clientY - y0);
  const up = () => {
    window.removeEventListener('pointermove', mv);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    document.body.classList.remove('resizing');
  };
  window.addEventListener('pointermove', mv);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  document.body.classList.add('resizing');
}
