import type { ReactNode } from 'react';
import type { ExpenseLine, LaborLine, Milestone, MilestoneStatus } from '../types';
import { CURRENCIES } from '../types';
import { effectiveRate } from '../lib/calc';
import { formatDateTR } from '../lib/dates';
import { ensureExpenseType, updateExpenseLine, updateLaborLine } from '../lib/lines';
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

/** Plan tablosunda task/WBS altındaki "Personel" (işçilik) satırı. */
export function LaborCells({ line, depth, nameW, restW, grab, onDelete }: Common & { line: LaborLine }) {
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
      <div className="c-rest" style={{ width: restW }}>
        <InheritedDates ownerId={line.ownerId} outside={lc?.outside} />
        <label className="lf" style={{ width: 92 }} title="Work (saat)">
          <i>Work</i>
          <NumCell value={line.workHours} min={0} onCommit={(v) => update((p) => updateLaborLine(p, line.id, { workHours: v }))} />
        </label>
        <label className={`lf ${line.rateOverride !== undefined ? 'ovr' : ''}`} style={{ width: 118 }} title={line.rateOverride !== undefined ? `Bu satıra özel ücret (kaynak ücreti: ${fmt(base)})` : 'Saatlik ücret (kaynaktan gelir; değiştirirseniz yalnız bu satır için geçerli olur)'}>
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
export function ExpenseCells({ line, depth, nameW, restW, grab, onDelete }: Common & { line: ExpenseLine }) {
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
      <div className="c-rest" style={{ width: restW }}>
        <InheritedDates ownerId={line.ownerId} outside={lc?.outside} />
        <label className="lf" style={{ width: 74 }} title="Miktar">
          <i>Mkt</i>
          <NumCell value={line.quantity} min={0} onCommit={(v) => update((p) => updateExpenseLine(p, line.id, { quantity: v }))} />
        </label>
        <span style={{ width: 44 }} className="lf-unit">
          <TextCell value={line.unit} title="Ölçü birimi" onCommit={(v) => update((p) => updateExpenseLine(p, line.id, { unit: v }))} />
        </span>
        <label className="lf" style={{ width: 92 }} title="Birim fiyat">
          <i>Fiyat</i>
          <NumCell value={line.unitPrice} min={0} onCommit={(v) => update((p) => updateExpenseLine(p, line.id, { unitPrice: v }))} />
        </label>
        <span style={{ width: 58 }}>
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
export function MilestoneCells({ line, depth, nameW, restW, onDelete }: Omit<Common, 'grab'> & { line: Milestone }) {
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
      <div className="c-rest" style={{ width: restW }}>
        <span style={{ width: 128 }} title="Milestone tarihi (gelirin ay sütunu bu tarihten gelir)">
          <DateCell value={line.date} onCommit={(v) => update((p) => updateMilestone(p, line.id, { date: v }))} />
        </span>
        <label className="lf" style={{ width: 110 }} title="Gelir tutarı">
          <i>Tutar</i>
          <NumCell value={line.amount} min={0} onCommit={(v) => update((p) => updateMilestone(p, line.id, { amount: v }))} />
        </label>
        <span style={{ width: 58 }}>
          <SelectCell value={line.currency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(v) => update((p) => updateMilestone(p, line.id, { currency: v }))} />
        </span>
        <span style={{ width: 118 }}>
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