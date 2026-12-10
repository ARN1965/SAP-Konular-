import { useEffect, useRef, useState, type ReactNode } from 'react';

const nf = (d: number) => new Intl.NumberFormat('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
const nf0 = nf(0);
const nf2 = nf(2);

export function fmt(n: number | undefined | null, decimals = 2): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '';
  return decimals === 0 ? nf0.format(n) : decimals === 2 ? nf2.format(n) : nf(decimals).format(n);
}

/** 0 ise boş bırakır (tablolarda gürültüyü azaltmak için). */
export function fmtZ(n: number | undefined | null, decimals = 2): string {
  return !n ? '' : fmt(n, decimals);
}

export function parseNum(s: string): number | undefined {
  const t = s.trim().replace(/\s/g, '');
  if (!t) return undefined;
  // "46.000" Türkçe biçimde binlik ayraçtır (fmt çıktısı); "1.5" ise ondalık kalır.
  const norm = /,/.test(t) ? t.replace(/\./g, '').replace(',', '.') : /^[-+]?\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t;
  const n = Number(norm);
  return Number.isFinite(n) ? n : undefined;
}

export function TextCell(props: { value: string; onCommit: (v: string) => void; placeholder?: string; className?: string; title?: string; disabled?: boolean; list?: string }) {
  const [v, setV] = useState(props.value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setV(props.value);
  }, [props.value]);
  return (
    <input
      className={`cell ${props.className ?? ''}`}
      value={v}
      title={props.title}
      disabled={props.disabled}
      placeholder={props.placeholder}
      list={props.list}
      onFocus={() => (focused.current = true)}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        focused.current = false;
        if (v !== props.value) props.onCommit(v);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setV(props.value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function NumCell(props: {
  value: number | undefined;
  onCommit: (v: number) => void;
  decimals?: number;
  min?: number;
  max?: number;
  className?: string;
  disabled?: boolean;
  title?: string;
}) {
  const d = props.decimals ?? 2;
  const show = (n: number | undefined) => (n === undefined ? '' : fmt(n, Number.isInteger(n) ? 0 : d));
  const [v, setV] = useState(show(props.value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setV(show(props.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value]);
  const commit = () => {
    focused.current = false;
    if (v === show(props.value)) return;
    let n = parseNum(v);
    if (n === undefined) {
      setV(show(props.value));
      return;
    }
    if (props.min !== undefined) n = Math.max(props.min, n);
    if (props.max !== undefined) n = Math.min(props.max, n);
    setV(show(n));
    if (n !== props.value) props.onCommit(n);
  };
  return (
    <input
      className={`cell num ${props.className ?? ''}`}
      value={v}
      title={props.title}
      disabled={props.disabled}
      inputMode="decimal"
      onFocus={(e) => {
        focused.current = true;
        e.target.select();
      }}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setV(show(props.value));
          focused.current = false;
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function DateCell(props: { value: string; onCommit: (v: string) => void; className?: string; disabled?: boolean }) {
  return (
    <input
      type="date"
      className={`cell date ${props.className ?? ''}`}
      disabled={props.disabled}
      value={props.value}
      onChange={(e) => {
        if (e.target.value && e.target.value !== props.value) props.onCommit(e.target.value);
      }}
    />
  );
}

export function SelectCell(props: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  className?: string;
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <select className={`cell ${props.className ?? ''}`} disabled={props.disabled} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
      {props.placeholder !== undefined && <option value="">{props.placeholder}</option>}
      {props.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Modal(props: { title: string; onClose: () => void; children: ReactNode; width?: number; footer?: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [props]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal" style={{ width: props.width ?? 560 }} role="dialog" aria-label={props.title}>
        <div className="modal-head">
          <b>{props.title}</b>
          <button className="btn ghost" onClick={props.onClose} aria-label="Kapat">
            ✕
          </button>
        </div>
        <div className="modal-body">{props.children}</div>
        {props.footer && <div className="modal-foot">{props.footer}</div>}
      </div>
    </div>
  );
}

export function Btn(props: {
  children: ReactNode;
  onClick?: () => void;
  title?: string;
  disabled?: boolean;
  kind?: 'primary' | 'danger' | 'ghost' | 'default';
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      className={`btn ${props.kind ?? ''} ${props.active ? 'active' : ''} ${props.className ?? ''}`}
      onClick={props.onClick}
      title={props.title}
      disabled={props.disabled}
    >
      {props.children}
    </button>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function downloadBlob(data: BlobPart | Uint8Array, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function safeFileName(s: string): string {
  return s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'proje';
}
