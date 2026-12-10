import type { ReactNode } from 'react';
import type { ExpenseLine, LaborLine, Milestone, MilestoneStatus, PlanNode, Project } from '../types';
import { setBudgetApproved, type ApprovalCount } from '../lib/approval';
import { CURRENCIES } from '../types';
import { effectiveRate, expenseLinePlanned, nodeTotals } from '../lib/calc';
import type { ColWidths } from './planCols';
import { formatDateTR, workdaysBetween } from '../lib/dates';
import { lineSpanKey } from '../lib/schedule';
import { addTaskExpenseLine, deleteLine, ensureExpenseType, mergedExpenseLines, setExpenseSpan, updateExpenseLine, updateLaborLine } from '../lib/lines';
import { METHODS, METHOD_LABEL, paymentSummary, type DistMethod } from '../lib/expenses';
import { useStore } from '../store';
import { DistCell } from './shared';
import { MS_STATUS, MS_STATUS_LABEL, updateMilestone } from '../lib/revenue';
import { Btn, DateCell, NumCell, SelectCell, TextCell, fmt } from './ui';

interface Common {
  depth: number;
  grab: ReactNode;
  onDelete: () => void;
  /** Plan tablosunun etkin sütun genişlikleri (gizli sütun = 0); satır her sütunu kendi hücresiyle doldurur. */
  cols: ColWidths;
}

/** Bütçe onayı hücresi: task'ta Onaylı/Onaysız seçilir; WBS'te alt task'ların onaysız sayısı gösterilir. */
export function BudgetCell({ node, counts }: { node: PlanNode; counts: Map<string, ApprovalCount> }) {
  const { update } = useStore();
  if (node.kind === 'task') {
    return (
      <SelectCell
        className={node.budgetApproved === false ? 'bud-un' : ''}
        value={node.budgetApproved === false ? 'no' : 'yes'}
        options={[
          { value: 'yes', label: 'Onaylı' },
          { value: 'no', label: 'Onaysız' },
        ]}
        onChange={(v) => update((p) => setBudgetApproved(p, [node.id], v === 'yes'))}
      />
    );
  }
  const c = counts.get(node.id);
  if (!c || !c.unapproved) return null;
  return (
    <span className={`badge unapproved ${c.unapproved >= c.tasks ? '' : 'part'}`} title={`${c.tasks} task'ın ${c.unapproved} tanesi bütçesi onaylanmamış`}>
      {c.unapproved}/{c.tasks} onaysız
    </span>
  );
}

/** Genişliği 0 olan (gizli) sütunun hücresi çizilmez. */
function C({ w, cls, title, children }: { w: number; cls?: string; title?: string; children?: ReactNode }) {
  if (w <= 0) return null;
  return (
    <div className={cls} style={{ width: w }} title={title}>
      {children}
    </div>
  );
}

/** Öncül sütunu yalnızca bağımlılık içindir; alt satırlarda % ve Öncül hücreleri boş kalır. */
function EmptyPlanCells({ cols }: { cols: ColWidths }) {
  return (
    <>
      <C w={cols.pct} cls="c-pct" />
      <C w={cols.pred} cls="c-pred" />
      <C w={cols.bud} cls="c-bud" />
      <C w={cols.faz} cls="c-faz" />
    </>
  );
}

/** WBS/task satırı: alt satırlar dahil toplam tutar (ana para biriminde); diğer satır alanları boş. */
export function NodeAmountCells({ nodeId, cols }: { nodeId: string; cols: ColWidths }) {
  const { project, cost, update, notify } = useStore();
  const tot = nodeTotals(project, cost, nodeId).planned;
  const node = project.nodes.find((n) => n.id === nodeId);
  // Masraf task'ının henüz masraf satırı yoksa değerler doğrudan bu satırda girilir; ilk giriş masraf satırını oluşturur
  const draft = node?.kind === 'task' && node.taskType === 'expense' && !project.expenseLines.some((l) => l.ownerId === nodeId);
  const merged = mergedExpenseLines(project).get(nodeId);
  if (merged) {
    return <ExpenseFieldCells line={merged} cols={cols} deleteTitle="Masraf bilgisini temizle (task kalır)" onDelete={() => update((p) => deleteLine(p, 'expense', merged.id))} />;
  }
  if (draft) {
    const first = (patch: Partial<ExpenseLine>, after?: (p: Project, id: string) => Project) =>
      update((p) => {
        const r = addTaskExpenseLine(p, nodeId, patch);
        return after ? after(r.project, r.id) : r.project;
      });
    const pick = (v: string) => {
      const m = v as DistMethod;
      first({}, (p, id) =>
        m === 'task' || m === 'even' || m === 'manual' || m === 'custom'
          ? p
          : updateExpenseLine(p, id, { distribution: m === 'periodic' ? { mode: 'periodic', every: 12 } : { mode: 'curve', curve: m } }),
      );
      if (m === 'even' || m === 'manual' || m === 'custom') notify('Masraf satırı oluşturuldu; yöntemi satırın Dağıtım hücresinden ayarlayın.');
      if (m === 'periodic') notify('Periyodik (abonelik) masraf satırı oluşturuldu: varsayılan 12 ayda bir. Periyodu/ilk ödeme ayını satırın 📅 düğmesinden ayarlayın; birim fiyat × miktar = her ödeme.');
    };
    return (
      <>
        <C w={cols.code} cls="c-code" title="Masraf çeşidi kodu (girince masraf satırı oluşur)">
          <TextCell value="" list="exp-codes" placeholder="Masraf çeşidi" onCommit={(v) => v.trim() && first({ expenseCode: v.trim() }, (p, id) => ensureExpenseType(p, v, p.expenseLines.find((l) => l.id === id)?.name ?? ''))} />
        </C>
        <C w={cols.work} cls="c-num" />
        <C w={cols.qty} cls="c-num" title="Miktar">
          <NumCell value={undefined} min={0} onCommit={(v) => first({ quantity: v })} />
        </C>
        <C w={cols.unit} cls="c-unit" title="Ölçü birimi">
          <TextCell value="" placeholder="ADT" onCommit={(v) => v.trim() && first({ unit: v.trim() })} />
        </C>
        <C w={cols.price} cls="c-num" title="Birim fiyat">
          <NumCell value={undefined} min={0} onCommit={(v) => first({ unitPrice: v })} />
        </C>
        <C w={cols.cur} cls="c-cur" title="Para birimi">
          <SelectCell value={project.baseCurrency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(v) => first({ currency: v })} />
        </C>
        <C w={cols.amt} cls="c-amt" title="Toplam tutar (miktar 1 × birim fiyat olarak girilir)">
          <NumCell value={undefined} min={0} onCommit={(v) => first({ quantity: 1, unitPrice: v })} />
        </C>
        <C w={cols.dist} cls="c-dist" title="Aylara dağıtım yöntemi (task tarihlerine göre)">
          <SelectCell value="task" options={METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))} onChange={pick} />
        </C>
        <C w={cols.act} cls="c-act" />
      </>
    );
  }
  return (
    <>
      <C w={cols.code} cls="c-code" />
      <C w={cols.work} cls="c-num" />
      <C w={cols.qty} cls="c-num" />
      <C w={cols.unit} cls="c-unit" />
      <C w={cols.price} cls="c-num" />
      <C w={cols.cur} cls="c-cur">
        {tot ? <span className="ro">{project.baseCurrency}</span> : null}
      </C>
      <C w={cols.amt} cls="c-amt" title="Alt satırlar dahil toplam plan tutarı (ana para birimi)">
        {tot ? <span className="amt sum">{fmt(tot)}</span> : null}
      </C>
      <C w={cols.dist} cls="c-dist" />
      <C w={cols.act} cls="c-act" />
    </>
  );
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
export function LaborCells({ line, depth, grab, onDelete, cols }: Common & { line: LaborLine }) {
  const { project, cost, update } = useStore();
  const res = project.resources.find((r) => r.id === line.resourceId);
  const lt = project.laborTypes.find((t) => t.id === res?.laborTypeId);
  const lc = cost.lines.get(line.id);
  const base = effectiveRate(project, res).rate;
  const rate = line.rateOverride ?? base;
  return (
    <>
      <div className="c-name" style={{ width: cols.name, paddingLeft: 4 + depth * 16 }}>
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
      </div>
      <SpanCells ownerId={line.ownerId} line={line} kind="labor" cols={cols} outside={lc?.outside} />
      <EmptyPlanCells cols={cols} />
      <C w={cols.code} cls="c-code" title="İşçilik türü (kaynaktan gelir)">
        <span className="badge labor">{lt?.code ?? '-'}</span>
      </C>
      <C w={cols.work} cls="c-num" title="Work (saat)">
        <NumCell value={line.workHours} min={0} onCommit={(v) => update((p) => updateLaborLine(p, line.id, { workHours: v }))} />
      </C>
      <C w={cols.qty} cls="c-num" />
      <C w={cols.unit} cls="c-unit">
        <span className="ro">sa</span>
      </C>
      <C w={cols.price} cls={`c-num ${line.rateOverride !== undefined ? 'ovr' : ''}`} title={line.rateOverride !== undefined ? `Bu satıra özel saatlik ücret (kaynak ücreti: ${fmt(base)})` : 'Saatlik ücret (kaynaktan gelir; değiştirirseniz yalnız bu satır için geçerli olur)'}>
        <NumCell value={rate} min={0} onCommit={(v) => update((p) => updateLaborLine(p, line.id, { rateOverride: v === base ? undefined : v }))} />
      </C>
      <C w={cols.cur} cls="c-cur">
        <span className="ro">{lc?.currency}</span>
      </C>
      <C w={cols.amt} cls="c-amt" title="Planlanan tutar (Work × saatlik ücret)">
        <span className="amt">{fmt(lc?.planned)}</span>
      </C>
      <C w={cols.dist} cls="c-dist">
        <DistCell line={line} kind="labor" title={`Aylara dağıtım — ${res?.name ?? ''}`} />
      </C>
      <C w={cols.act} cls="c-act">
        <Btn kind="ghost" title="Satırı sil" onClick={onDelete}>
          🗑
        </Btn>
      </C>
    </>
  );
}

/** Plan tablosunda task/WBS altındaki masraf satırı. */
export function ExpenseCells({ line, depth, grab, onDelete, cols }: Common & { line: ExpenseLine }) {
  const { cost, update } = useStore();
  const lc = cost.lines.get(line.id);
  return (
    <>
      <div className="c-name" style={{ width: cols.name, paddingLeft: 4 + depth * 16 }}>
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
      </div>
      <SpanCells ownerId={line.ownerId} line={line} kind="expense" cols={cols} outside={lc?.outside} />
      <EmptyPlanCells cols={cols} />
      <ExpenseFieldCells line={line} cols={cols} onDelete={onDelete} />
    </>
  );
}

/** Masraf satırının Kod/Tür … Dağıtım hücreleri; masraf task'ının birleşik (tek satır) görünümünde de kullanılır. */
function ExpenseFieldCells({ line, cols, onDelete, deleteTitle = 'Satırı sil' }: { line: ExpenseLine; cols: ColWidths; onDelete: () => void; deleteTitle?: string }) {
  const { cost, update } = useStore();
  const lc = cost.lines.get(line.id);
  return (
    <>      <C w={cols.code} cls="c-code" title="Masraf çeşidi kodu (listeden seçin ya da yeni kod yazın)">
        <TextCell
          value={line.expenseCode}
          list="exp-codes"
          placeholder="Masraf çeşidi"
          onCommit={(v) =>
            update((p) => {
              const t = p.expenseTypes.find((x) => x.code === v.trim());
              const named = updateExpenseLine(p, line.id, { expenseCode: v.trim(), ...(t && !line.name ? { name: t.name } : {}) });
              return ensureExpenseType(named, v, line.name);
            })
          }
        />
      </C>
      <C w={cols.work} cls="c-num" />
      <C w={cols.qty} cls="c-num" title="Miktar">
        <NumCell value={line.quantity} min={0} onCommit={(v) => update((p) => updateExpenseLine(p, line.id, { quantity: v }))} />
      </C>
      <C w={cols.unit} cls="c-unit" title="Ölçü birimi">
        <TextCell value={line.unit} onCommit={(v) => update((p) => updateExpenseLine(p, line.id, { unit: v }))} />
      </C>
      <C w={cols.price} cls="c-num" title="Birim fiyat">
        <NumCell value={line.unitPrice} min={0} onCommit={(v) => update((p) => updateExpenseLine(p, line.id, { unitPrice: v }))} />
      </C>
      <C w={cols.cur} cls="c-cur" title="Para birimi">
        <SelectCell value={line.currency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(v) => update((p) => updateExpenseLine(p, line.id, { currency: v }))} />
      </C>
      <C w={cols.amt} cls="c-amt" title={line.distribution.mode === 'periodic' ? `Toplam plan = ödeme sayısı × (Miktar × Birim fiyat); ${paymentSummary(expenseLinePlanned(line), Object.keys(lc?.monthly ?? {}).length, line.currency, (v) => fmt(v))}` : 'Planlanan tutar (Miktar × Birim fiyat)'}>
        <span className="amt">{fmt(lc?.planned)}</span>
      </C>
      <C w={cols.dist} cls="c-dist">
        <DistCell line={line} kind="expense" title={`Aylara dağıtım — ${line.name}`} />
      </C>
      <C w={cols.act} cls="c-act">
        <Btn kind="ghost" title={deleteTitle} onClick={onDelete}>
          🗑
        </Btn>
      </C>
    </>
  );
}

/** Plan tablosunda WBS/task altındaki gelir milestone'u (◆). Kendi tarihi vardır. */
export function MilestoneCells({ line, depth, onDelete, cols }: Omit<Common, 'grab'> & { line: Milestone }) {
  const { update } = useStore();
  return (
    <>
      <div className="c-name" style={{ width: cols.name, paddingLeft: 4 + depth * 16 }}>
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
      <EmptyPlanCells cols={cols} />
      <C w={cols.code} cls="c-code" title="Milestone durumu">
        <SelectCell
          value={line.status}
          options={MS_STATUS.map((s) => ({ value: s, label: MS_STATUS_LABEL[s] }))}
          onChange={(v) => update((p) => updateMilestone(p, line.id, { status: v as MilestoneStatus }))}
        />
      </C>
      <C w={cols.work} cls="c-num" />
      <C w={cols.qty} cls="c-num" />
      <C w={cols.unit} cls="c-unit" />
      <C w={cols.price} cls="c-num" />
      <C w={cols.cur} cls="c-cur" title="Para birimi">
        <SelectCell value={line.currency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(v) => update((p) => updateMilestone(p, line.id, { currency: v }))} />
      </C>
      <C w={cols.amt} cls="c-amt" title="Gelir tutarı">
        <NumCell value={line.amount} min={0} onCommit={(v) => update((p) => updateMilestone(p, line.id, { amount: v }))} />
      </C>
      <C w={cols.dist} cls="c-dist" />
      <C w={cols.act} cls="c-act">
        <Btn kind="ghost" title="Milestone'u sil" onClick={onDelete}>
          🗑
        </Btn>
      </C>
    </>
  );
}