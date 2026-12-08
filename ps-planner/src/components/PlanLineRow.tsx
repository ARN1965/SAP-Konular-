import type { ReactNode } from 'react';
import type { ExpenseLine, LaborLine, Milestone, MilestoneStatus } from '../types';
import { CURRENCIES } from '../types';
import { effectiveRate } from '../lib/calc';
import { formatDateTR, workdaysBetween } from '../lib/dates';
import { lineSpanKey } from '../lib/schedule';
import { ensureExpenseType, setExpenseSpan, updateExpenseLine, updateLaborLine } from '../lib/lines';
import { useStore } from '../store';
import { DistButton } from './shared';
import { MS_STATUS, MS_STATUS_LABEL, updateMilestone } from '../lib/revenue';
import { Btn, DateCell, NumCell, SelectCell, TextCell, fmt } from './ui';

interface Common {
  depth: number;
  nameW: number;
  restW: number;
  grab: ReactNode;
  onDelete: () => void;
  /** Plan tablosundaki Tip/Başlangıç/Süre/Bitiş sütun genişlikleri; satır bu sütunları gerçek hücrelerle doldurur. */
  cols: { type: number; start: number; dur: number; end: number };
}

/** Satırın tarihleri bağlı olduğu task'tan (WBS ise alt task'lardan) gelir; burada yalnızca gösterilir. */
export function InheritedDates({ ownerId, outside }: { ownerId: string; outside?: boolean }) {
  const { cost } = useStore();
  const sp = cost.schedule.get(ownerId);
  if (!sp) return null;
  return (
    <span className={`ln-dates ${outside ? 'warn' : ''}`} title={outside ? 'Elle girilmiş aylık tutarlar task tarih aralığının dışında kalıyor (aylık dağılımı kontrol edin)' : 'Başlangıç/bitiş bağlı olduğu task\u0027tan gelir (salt okunur)'}>
      {outside ? '⚠ ' : '📅 '}
      {formatDateTR(sp.start)} – {formatDateTR(sp.end)}
    </span>
  );
}

/**
 * Alt satırın Tip / Başlangıç / Süre / Bitiş hücreleri (tablo sütunlarıyla hizalı).
 * Task'a bağlı satırlar tarihleri task'tan miras alır (salt okunur); doğrudan WBS altındaki masraf satırı
 * ise "masraf task'ı" gibi kendi tarih aralığını girebilir (boş bırakılırsa WBS aralığını izler).
 */
function SpanCells({ ownerId, line, kind, cols, outside }: { ownerId: string; line: { id: string }; kind: 'labor' | 'expense'; cols: Common['cols']; outside?: boolean }) {
  const { project, cost, update } = useStore();
  const own = kind === 'expense' && project.nodes.find((n) => n.id === ownerId)?.kind === 'wbs';
  const el = kind === 'expense' ? project.expenseLines.find((x) => x.id === line.id) : undefined;
  const sp = cost.schedule.get(lineSpanKey(cost.schedule, { id: line.id, ownerId }));
  const warn = outside ? 'Elle girilmiş aylık tutarlar tarih aralığının dışında kalıyor (aylık dağılımı kontrol edin)' : undefined;
  const inh = own && !el?.start ? 'inh' : '';
  const hint = own ? (el?.start ? 'Bu satırın kendi tarih aralığı (↺ ile WBS aralığına döner)' : 'WBS tarih aralığı gösteriliyor; değiştirirseniz satır kendi tarihini kazanır') : "Başlangıç/bitiş bağlı olduğu task'tan gelir (salt okunur)";
  const dur = sp ? workdaysBetween(sp.start, sp.end, project.calendar) : 0;
  return (
    <>
      <div className="c-type" style={{ width: cols.type }}>
        <span className={`badge ${kind === 'labor' ? 'labor' : 'exp'}`} title={kind === 'labor' ? 'İşçilik' : 'Masraf'}>
          {kind === 'labor' ? 'İşçilik' : 'Masraf'}
        </span>
        {own && el?.start && (
          <button className="tgl" title="Kendi tarihini kaldır: WBS aralığını izlesin" onClick={() => update((p) => setExpenseSpan(p, line.id, sp, null))}>
            ↺
          </button>
        )}
      </div>
      <div className={`c-date ${inh} ${outside ? 'warn' : ''}`} style={{ width: cols.start }} title={warn ?? hint}>
        {own && sp ? (
          <DateCell value={sp.start} onCommit={(v) => update((p) => setExpenseSpan(p, line.id, sp, { start: v }))} />
        ) : (
          <span className="ro">
            {outside ? '⚠ ' : ''}
            {sp ? formatDateTR(sp.start) : ''}
          </span>
        )}
      </div>
      <div className={`c-dur ${inh}`} style={{ width: cols.dur }} title={hint}>
        {own && sp ? <NumCell value={dur} decimals={0} min={1} onCommit={(v) => update((p) => setExpenseSpan(p, line.id, sp, { duration: Math.max(1, Math.round(v)) }))} /> : <span className="ro">{sp ? dur : ''}</span>}
      </div>
      <div className={`c-date ${inh}`} style={{ width: cols.end }} title={hint}>
        {own && sp ? <DateCell value={sp.end} onCommit={(v) => update((p) => setExpenseSpan(p, line.id, sp, { end: v }))} /> : <span className="ro">{sp ? formatDateTR(sp.end) : ''}</span>}
      </div>
    </>
  );
}

/** Plan tablosunda task/WBS altındaki "Personel" (işçilik) satırı. */
export function LaborCells({ line, depth, nameW, restW, grab, onDelete, cols }: Common & { line: LaborLine }) {
  const { project, cost, update } = useStore();
  const res = project.resources.find((r) => r.id === line.resourceId);
  const lt = project.laborTypes.find((t) => t.id === res?.laborTypeId);
  const lc = cost.lines.get(line.id);
  const base = effectiveRate(project, res).rate;
  const rate = line.rateOverride ?? base;
  return (
    <>
      <div className="c-name" style={{ width: nameW, paddingLeft: 4 + depth * 16 }}>
        {grab}
        <span className="tgl-sp" />
        <span className="ln-ico" title="İşçilik (kaynak ataması)">
          👤
        </span>
        <SelectCell
          value={line.resourceId}
          options={project.resources.map((r) => ({ value: r.id, label: r.name }))}
          onChange={(v) => update((p) => updateLaborLine(p, line.id, { resourceId: v }))}
        />
        <span className="badge labor" title="İşçilik türü">
          {lt?.code ?? '-'}
        </span>
      </div>
      <SpanCells ownerId={line.ownerId} line={line} kind="labor" cols={cols} outside={lc?.outside} />
      <div className="c-rest" style={{ width: restW }}>
        <label className="lf" style={{ width: 78 }} title="Work (saat)">
          <i>Work</i>
          <NumCell value={line.workHours} min={0} onCommit={(v) => update((p) => updateLaborLine(p, line.id, { workHours: v }))} />
        </label>
        <label className={`lf ${line.rateOverride !== undefined ? 'ovr' : ''}`} style={{ width: 100 }} title={line.rateOverride !== undefined ? `Bu satıra özel ücret (kaynak ücreti: ${fmt(base)})` : 'Saatlik ücret (kaynaktan gelir; değiştirirseniz yalnız bu satır için geçerli olur)'}>
          <i>Ücret</i>
          <NumCell
            value={rate}
            min={0}
            onCommit={(v) => update((p) => updateLaborLine(p, line.id, { rateOverride: v === base ? undefined : v }))}
          />
        </label>
        <span className="amt" title="Planlanan tutar">
          {fmt(lc?.planned)} {lc?.currency}
        </span>
        <DistButton line={line} kind="labor" title={`Aylara dağıtım — ${res?.name ?? ''}`} compact />
        <Btn kind="ghost" title="Satırı sil" onClick={onDelete}>
          🗑
        </Btn>
      </div>
    </>
  );
}

/** Plan tablosunda task/WBS altındaki masraf satırı. */
export function ExpenseCells({ line, depth, nameW, restW, grab, onDelete, cols }: Common & { line: ExpenseLine }) {
  const { cost, update } = useStore();
  const lc = cost.lines.get(line.id);
  return (
    <>
      <div className="c-name" style={{ width: nameW, paddingLeft: 4 + depth * 16 }}>
        {grab}
        <span className="tgl-sp" />
        <span className="ln-ico" title="Masraf">
          💰
        </span>
        <TextCell
          className="nm"
          value={line.name}
          placeholder="Masraf / malzeme adı"
          title={line.materialDesc ? `Malzeme: ${line.materialDesc}` : undefined}
          onCommit={(v) => update((p) => updateExpenseLine(p, line.id, { name: v }))}
        />
        <span className="code-in">
          <TextCell
            value={line.expenseCode}
            list="exp-codes"
            placeholder="Masraf çeşidi"
            title="Masraf çeşidi kodu (listeden seçin ya da yeni kod yazın)"
            onCommit={(v) =>
              update((p) => {
                const t = p.expenseTypes.find((x) => x.code === v.trim());
                const named = updateExpenseLine(p, line.id, { expenseCode: v.trim(), ...(t && !line.name ? { name: t.name } : {}) });
                return ensureExpenseType(named, v, line.name);
              })
            }
          />
        </span>
      </div>
      <SpanCells ownerId={line.ownerId} line={line} kind="expense" cols={cols} outside={lc?.outside} />
      <div className="c-rest" style={{ width: restW }}>
        <label className="lf" style={{ width: 66 }} title="Miktar">
          <i>Mkt</i>
          <NumCell value={line.quantity} min={0} onCommit={(v) => update((p) => updateExpenseLine(p, line.id, { quantity: v }))} />
        </label>
        <span style={{ width: 38 }} className="lf-unit">
          <TextCell value={line.unit} title="Ölçü birimi" onCommit={(v) => update((p) => updateExpenseLine(p, line.id, { unit: v }))} />
        </span>
        <label className="lf" style={{ width: 80 }} title="Birim fiyat">
          <i>Fiyat</i>
          <NumCell value={line.unitPrice} min={0} onCommit={(v) => update((p) => updateExpenseLine(p, line.id, { unitPrice: v }))} />
        </label>
        <span style={{ width: 54 }}>
          <SelectCell value={line.currency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(v) => update((p) => updateExpenseLine(p, line.id, { currency: v }))} />
        </span>
        <span className="amt" title="Planlanan tutar">
          {fmt(lc?.planned)}
        </span>
        <DistButton line={line} kind="expense" title={`Aylara dağıtım — ${line.name}`} compact />
        <Btn kind="ghost" title="Satırı sil" onClick={onDelete}>
          🗑
        </Btn>
      </div>
    </>
  );
}

/** Plan tablosunda WBS/task altındaki gelir milestone'u (◆). Kendi tarihi vardır. */
export function MilestoneCells({ line, depth, nameW, restW, onDelete, cols }: Omit<Common, 'grab'> & { line: Milestone }) {
  const { update } = useStore();
  return (
    <>
      <div className="c-name" style={{ width: nameW, paddingLeft: 4 + depth * 16 }}>
        <span className="grab off" />
        <span className="tgl-sp" />
        <span className="ln-ico ms" title="Gelir milestone'u">
          ◆
        </span>
        <TextCell className="nm" value={line.name} placeholder="Milestone adı" onCommit={(v) => update((p) => updateMilestone(p, line.id, { name: v }))} />
      </div>
      <div className="c-type" style={{ width: cols.type }}>
        <span className="badge ms" title="Gelir milestone'u">
          Milestone
        </span>
      </div>
      <div className="c-date" style={{ width: cols.start }} title="Milestone tarihi (gelirin ay sütunu bu tarihten gelir)">
        <DateCell value={line.date} onCommit={(v) => update((p) => updateMilestone(p, line.id, { date: v }))} />
      </div>
      <div className="c-dur" style={{ width: cols.dur }} />
      <div className="c-date" style={{ width: cols.end }}>
        <span className="ro">{formatDateTR(line.date)}</span>
      </div>
      <div className="c-rest" style={{ width: restW }}>
        <label className="lf" style={{ width: 96 }} title="Gelir tutarı">
          <i>Tutar</i>
          <NumCell value={line.amount} min={0} onCommit={(v) => update((p) => updateMilestone(p, line.id, { amount: v }))} />
        </label>
        <span style={{ width: 54 }}>
          <SelectCell value={line.currency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(v) => update((p) => updateMilestone(p, line.id, { currency: v }))} />
        </span>
        <span style={{ width: 100 }}>
          <SelectCell
            value={line.status}
            options={MS_STATUS.map((s) => ({ value: s, label: MS_STATUS_LABEL[s] }))}
            onChange={(v) => update((p) => updateMilestone(p, line.id, { status: v as MilestoneStatus }))}
          />
        </span>
        <Btn kind="ghost" title="Milestone'u sil" onClick={onDelete}>
          🗑
        </Btn>
      </div>
    </>
  );
}