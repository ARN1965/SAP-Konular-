import { useState } from 'react';
import type { Distribution, ExpenseLine, LaborLine, Project } from '../types';
import { CURRENCIES } from '../types';
import { monthLabel } from '../lib/dates';
import { getNode } from '../lib/tree';
import { CURVE_LABEL, effectiveRate, expenseLinePlanned } from '../lib/calc';
import { lineSpanKey } from '../lib/schedule';
import { LABOR_METHODS, METHODS, METHOD_LABEL, methodOf, paymentSummary, setDistributionMethod, type DistMethod } from '../lib/expenses';
import { useStore } from '../store';
import { DistributionEditor } from './DistributionEditor';
import { Btn, NumCell, SelectCell, TextCell, fmt } from './ui';

export function distLabel(d: Distribution, n?: number): string {
  if (d.mode === 'task') return 'Task süresine göre';
  if (d.mode === 'periodic') return `${d.every} ayda bir ödeme${n ? ` (${n} ödeme)` : ''}`;
  if (d.mode === 'even') return d.start === d.end ? `${monthLabel(d.start)}` : `Eşit: ${monthLabel(d.start)} – ${monthLabel(d.end)}`;
  if (d.mode === 'curve') return CURVE_LABEL[d.curve] + (d.start && d.end ? `: ${monthLabel(d.start)} – ${monthLabel(d.end)}` : '');
  const k = n ?? Object.keys(d.values).length;
  return `Elle girilen (${k} ay)`;
}

export function nodePath(p: Project, id: string): string {
  const n = getNode(p, id);
  if (!n) return '?';
  if (n.kind === 'wbs') return `${n.code} ${n.name}`;
  const par = getNode(p, n.parentId);
  return `${par && par.kind === 'wbs' ? par.code : ''} › ${n.name}`;
}

export function DistButton(props: { line: LaborLine | ExpenseLine; kind: 'labor' | 'expense'; title: string; compact?: boolean }) {
  const { cost, update } = useStore();
  const [open, setOpen] = useState(false);
  const lc = cost.lines.get(props.line.id);
  if (!lc) return null;
  const off = Math.abs(lc.distributed - lc.planned) > 0.01;
  const save = (distribution: Distribution) =>
    update((p) =>
      props.kind === 'labor'
        ? { ...p, laborLines: p.laborLines.map((x) => (x.id === props.line.id ? { ...x, distribution } : x)) }
        : { ...p, expenseLines: p.expenseLines.map((x) => (x.id === props.line.id ? { ...x, distribution } : x)) },
    );
  return (
    <>
      <button
        className={`link ${off ? 'warn' : ''}`}
        onClick={() => setOpen(true)}
        title={off ? `Dağıtılan ${fmt(lc.distributed)} ≠ plan ${fmt(lc.planned)}` : `Aylara dağıtımı düzenle — ${distLabel(props.line.distribution, Object.keys(lc.monthly).length)}`}
      >
        {props.compact ? (off ? '⚠' : '📅') : `${off ? '⚠ ' : ''}${distLabel(props.line.distribution, Object.keys(lc.monthly).length)}`}
      </button>
      {open && (
        <DistributionEditor
          title={props.title}
          planned={lc.planned}
          payment={props.kind === 'expense' ? expenseLinePlanned(props.line as ExpenseLine) : undefined}
          currency={lc.currency}
          ownerId={lineSpanKey(cost.schedule, props.line)}
          distribution={props.line.distribution}
          onSave={save}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** Satırın aylık dağılımının küçük çubuk önizlemesi. */
export function Spark({ values }: { values: number[] }) {
  const max = Math.max(...values, 0);
  if (max <= 0) return <span className="muted">—</span>;
  const w = 3;
  return (
    <svg className="spark" width={values.length * (w + 1)} height={20} role="img" aria-label="Aylık dağılım eğrisi">
      {values.map((v, i) => {
        const h = Math.max(v > 0 ? 1 : 0, Math.round((v / max) * 18));
        return <rect key={i} x={i * (w + 1)} y={20 - h} width={w} height={h} />;
      })}
    </svg>
  );
}

/** Plan tablosu "Dağıtım" hücresi: yöntem seçimi + aylık önizleme + dağıtım takvimi (Elle/Özel için düzenleyici açılır). */
export function DistCell({ line, kind, title }: { line: LaborLine | ExpenseLine; kind: 'labor' | 'expense'; title: string }) {
  const { cost, update } = useStore();
  const [open, setOpen] = useState(false);
  const lc = cost.lines.get(line.id);
  if (!lc) return null;
  const off = Math.abs(lc.distributed - lc.planned) > 0.01;
  const save = (distribution: Distribution) =>
    update((p) => (kind === 'labor' ? { ...p, laborLines: p.laborLines.map((x) => (x.id === line.id ? { ...x, distribution } : x)) } : { ...p, expenseLines: p.expenseLines.map((x) => (x.id === line.id ? { ...x, distribution } : x)) }));
  const periodic = line.distribution.mode === 'periodic';
  const nPay = Object.keys(lc.monthly).length;
  const pick = (v: string) => {
    update((p) => setDistributionMethod(p, [line.id], v as DistMethod, cost));
    if (v === 'manual' || v === 'custom' || v === 'periodic') setOpen(true);
  };
  return (
    <>
      <SelectCell value={methodOf(line.distribution)} options={(kind === 'expense' ? METHODS : LABOR_METHODS).map((m) => ({ value: m, label: METHOD_LABEL[m] }))} onChange={pick} />
      {periodic && (
        <span className="muted dist-pay" title={paymentSummary(expenseLinePlanned(line as ExpenseLine), nPay, lc.currency, (v) => fmt(v))}>
          ↻ {line.distribution.mode === 'periodic' ? `${line.distribution.every} ay · ${nPay}×` : ''}
        </span>
      )}
      <span className="dist-spark" title={off ? `Dağıtılan ${fmt(lc.distributed)} ≠ plan ${fmt(lc.planned)}` : 'Aylık dağılım önizlemesi'}>
        <Spark values={cost.months.map((m) => lc.monthly[m] ?? 0)} />
      </span>
      <button className={`link ${off ? 'warn' : ''}`} onClick={() => setOpen(true)} title={off ? `Dağıtılan ${fmt(lc.distributed)} ≠ plan ${fmt(lc.planned)}` : `Aylara dağıtım takvimini aç — ${distLabel(line.distribution, Object.keys(lc.monthly).length)}`}>
        {off ? '⚠' : '📅'}
      </button>
      {open && <DistributionEditor title={title} planned={lc.planned} payment={kind === 'expense' ? expenseLinePlanned(line as ExpenseLine) : undefined} currency={lc.currency} ownerId={lineSpanKey(cost.schedule, line)} distribution={line.distribution} onSave={save} onClose={() => setOpen(false)} />}
    </>
  );
}

export function LaborLineRow({ line }: { line: LaborLine }) {
  const { project, cost, update } = useStore();
  const set = (patch: Partial<LaborLine>) => update((p) => ({ ...p, laborLines: p.laborLines.map((x) => (x.id === line.id ? { ...x, ...patch } : x)) }));
  const res = project.resources.find((r) => r.id === line.resourceId);
  const lt = project.laborTypes.find((t) => t.id === res?.laborTypeId);
  const lc = cost.lines.get(line.id);
  return (
    <tr>
      <td style={{ minWidth: 170 }}>
        <SelectCell
          value={line.resourceId}
          options={project.resources.map((r) => ({ value: r.id, label: r.name }))}
          onChange={(v) => set({ resourceId: v })}
        />
      </td>
      <td>
        <span className="badge labor">{lt?.code ?? '-'}</span>
      </td>
      <td style={{ width: 90 }}>
        <NumCell value={line.workHours} min={0} onCommit={(v) => set({ workHours: v })} />
      </td>
      <td className="num" style={{ width: 130 }}>
        <NumCell
          value={lc?.rate ?? 0}
          min={0}
          title={line.rateOverride !== undefined ? 'Bu satıra özel ücret' : 'Kaynaktan gelen saatlik ücret; değiştirirseniz yalnız bu satır için geçerli olur'}
          onCommit={(v) => {
            const base = effectiveRate(project, res).rate;
            set({ rateOverride: v === base ? undefined : v });
          }}
        />
        <small className="muted">{lc?.currency}</small>
      </td>
      <td className="num">
        {fmt(lc?.planned)} {lc?.currency}
      </td>
      <td>
        <DistButton line={line} kind="labor" title={`Aylara dağıtım — ${res?.name ?? ''}`} />
      </td>
      <td>
        <Btn kind="ghost" title="Satırı sil" onClick={() => update((p) => ({ ...p, laborLines: p.laborLines.filter((x) => x.id !== line.id) }))}>
          🗑
        </Btn>
      </td>
    </tr>
  );
}

export function ExpenseLineRow({ line, showOwner }: { line: ExpenseLine; showOwner?: boolean }) {
  const { project, cost, update, select, setTab } = useStore();
  const set = (patch: Partial<ExpenseLine>) => update((p) => ({ ...p, expenseLines: p.expenseLines.map((x) => (x.id === line.id ? { ...x, ...patch } : x)) }));
  const lc = cost.lines.get(line.id);
  const types = project.expenseTypes.some((t) => t.code === line.expenseCode) || !line.expenseCode ? project.expenseTypes : [...project.expenseTypes, { id: '_x', code: line.expenseCode, name: '(katalogda yok)' }];
  return (
    <tr>
      {showOwner && (
        <td style={{ minWidth: 170 }}>
          <button
            className="link"
            onClick={() => {
              select(line.ownerId);
              setTab('plan');
            }}
          >
            {nodePath(project, line.ownerId)}
          </button>
        </td>
      )}
      <td style={{ minWidth: 150 }}>
        <TextCell value={line.name} onCommit={(v) => set({ name: v })} placeholder="Masraf adı" />
      </td>
      <td style={{ minWidth: 120 }}>
        <TextCell value={line.materialDesc} onCommit={(v) => set({ materialDesc: v })} placeholder="Malzeme tanımı" />
      </td>
      <td style={{ minWidth: 150 }}>
        <SelectCell
          value={line.expenseCode}
          placeholder="—"
          options={types.map((t) => ({ value: t.code, label: `${t.code} ${t.name}` }))}
          onChange={(v) => {
            const t = project.expenseTypes.find((x) => x.code === v);
            set({ expenseCode: v, ...(t && !line.name ? { name: t.name } : {}) });
          }}
        />
      </td>
      <td style={{ width: 80 }}>
        <NumCell value={line.quantity} min={0} onCommit={(v) => set({ quantity: v })} />
      </td>
      <td style={{ width: 60 }}>
        <TextCell value={line.unit} onCommit={(v) => set({ unit: v })} />
      </td>
      <td style={{ width: 100 }}>
        <NumCell value={line.unitPrice} min={0} onCommit={(v) => set({ unitPrice: v })} />
      </td>
      <td style={{ width: 70 }}>
        <SelectCell value={line.currency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(v) => set({ currency: v })} />
      </td>
      <td className="num">
        {fmt(lc?.planned)} {line.currency}
      </td>
      <td>
        <DistButton line={line} kind="expense" title={`Aylara dağıtım — ${line.name}`} />
      </td>
      <td>
        <Btn kind="ghost" title="Satırı sil" onClick={() => update((p) => ({ ...p, expenseLines: p.expenseLines.filter((x) => x.id !== line.id) }))}>
          🗑
        </Btn>
      </td>
    </tr>
  );
}

export function newExpenseLine(ownerId: string, id: string): ExpenseLine {
  return {
    id,
    ownerId,
    name: '',
    materialDesc: '',
    expenseCode: '',
    quantity: 1,
    unit: 'ADT',
    unitPrice: 0,
    currency: 'TRY',
    distribution: { mode: 'task' },
  };
}
