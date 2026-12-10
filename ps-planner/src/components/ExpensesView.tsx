import { useMemo, useState } from 'react';
import { CURRENCIES } from '../types';
import { useStore } from '../store';
import { addMonths, formatDateTR, monthLabel } from '../lib/dates';
import { addExpenseLine, canMoveLine, deleteLine, ensureExpenseType, extendMonthRange, moveLine, moveLineTo, updateExpenseLine } from '../lib/lines';
import { EXP_COL, METHODS, METHOD_LABEL, expenseAmount, expenseTotal, methodOf, pasteExpenseGrid, paymentCount, paymentSummary, setDistributionMethod, setExpenseAmount, type DistMethod } from '../lib/expenses';
import { APPR_LABEL, expenseMatchesApproval, hiddenByApproval, type ApprView } from '../lib/costView';
import { flatten, uid } from '../lib/tree';
import { lineSpanKey } from '../lib/schedule';
import type { Project } from '../types';
import { DistButton, Spark, distLabel, nodePath } from './shared';
import { useGridNav } from './gridNav';
import { usePref } from './resize';
import { Btn, NumCell, SelectCell, TextCell, fmt } from './ui';

export function ExpensesView() {
  const { currentId } = useStore();
  return <ExpensesViewInner key={currentId} projectKey={currentId} />;
}

/** Masraf Planlama: Excel benzeri düzenlenebilir masraf tablosu (PS tablosuyla aynı gezinme/yapıştırma altyapısı). */
function ExpensesViewInner({ projectKey }: { projectKey: string }) {
  const { project, cost, update, notify, selectedId, undo, redo } = useStore();
  const months = cost.months;
  const [appr, setAppr] = usePref<ApprView>(`exp-appr-${projectKey}`, 'all');
  const nodes = useMemo(() => flatten(project, true), [project]);
  const allLines = useMemo(() => {
    const order = new Map(nodes.map((r, i) => [r.node.id, i]));
    return project.expenseLines
      .map((l, i) => ({ l, i }))
      .sort((a, b) => (order.get(a.l.ownerId) ?? 0) - (order.get(b.l.ownerId) ?? 0) || a.i - b.i)
      .map((x) => x.l);
  }, [project.expenseLines, nodes]);
  const lines = useMemo(() => allLines.filter((l) => expenseMatchesApproval(project, l.ownerId, appr)), [allLines, project, appr]);

  /** Değişikliği uygular; süzgeç altında satır görünmez kalacaksa süzgeci "Tümü"ne alıp kullanıcıyı bilgilendirir. */
  const apply = (next: Project): void => {
    const known = new Set(project.expenseLines.map((l) => l.id));
    const watch = new Set(lines.map((l) => l.id));
    for (const l of next.expenseLines) if (!known.has(l.id)) watch.add(l.id);
    update(() => next);
    if (appr !== 'all' && hiddenByApproval(next, appr, watch).length) {
      setAppr('all');
      notify(`Satır, “${APPR_LABEL[appr]}” süzgecine uymadığı için görünmez kalacaktı; süzgeç “Tümü”ne alındı.`);
    }
  };

  const [owner, setOwner] = useState('');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<DistMethod>('s');
  const ownerId = owner || (selectedId && nodes.some((r) => r.node.id === selectedId) ? selectedId : (nodes[1]?.node.id ?? nodes[0]?.node.id ?? ''));
  const ownerOptions = nodes.map((r) => ({ value: r.node.id, label: `${'\u2003'.repeat(r.depth)}${nodePath(project, r.node.id)}` }));

  const { tbodyRef, tableProps } = useGridNav({
    rowCount: lines.length,
    nCols: EXP_COL.month + months.length,
    undo,
    redo,
    onPasteGrid: (grid, pos) => {
      const r = pasteExpenseGrid(project, grid, pos.r, pos.c, lines.map((x) => x.id), months, cost, ownerId);
      notify(
        `${grid.length} satır × ${Math.max(...grid.map((g) => g.length))} sütun yapıştırıldı${r.created ? ` (${r.created} yeni satır)` : ''}.` +
          (r.warnings.length ? ` Uyarı: ${r.warnings.slice(0, 3).join(' | ')}${r.warnings.length > 3 ? ` (+${r.warnings.length - 3})` : ''}` : ''),
      );
      apply(r.project);
    },
  });

  const toggle = (id: string) =>
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allChecked = lines.length > 0 && lines.every((l) => checked.has(l.id));

  const setMonth = (id: string, ym: string, v: number) => {
    const l = project.expenseLines.find((x) => x.id === id);
    if (!l) return;
    const cur = l.distribution.mode === 'manual' ? l.distribution.values : (cost.lines.get(id)?.monthly ?? {});
    const values = { ...cur };
    if (v) values[ym] = v;
    else delete values[ym];
    update((p) => updateExpenseLine(p, id, { distribution: { mode: 'manual', values } }));
  };

  const setAmount = (id: string, v: number) => {
    const l = project.expenseLines.find((x) => x.id === id);
    update((p) => setExpenseAmount(p, id, v, l ? paymentCount(l, cost) : 1));
    if (l?.distribution.mode === 'manual') notify('Bu satırın aylık tutarları elle girilmiş: tutar değişince otomatik yeniden dağıtılmaz. Yeniden dağıtmak için bir dağıtım yöntemi seçin.');
  };

  const applyBulk = () => {
    const ids = lines.filter((l) => checked.has(l.id)).map((l) => l.id);
    if (!ids.length) return notify('Önce satırların solundaki kutuları işaretleyin.');
    update((p) => setDistributionMethod(p, ids, bulk, cost));
    notify(`${ids.length} satıra "${METHOD_LABEL[bulk]}" uygulandı.`);
  };

  const totals = new Map<string, { planned: number; distributed: number; monthly: Record<string, number> }>();
  for (const l of lines) {
    const lc = cost.lines.get(l.id);
    const t = totals.get(l.currency) ?? { planned: 0, distributed: 0, monthly: {} };
    t.planned += expenseTotal(l, cost);
    t.distributed += lc?.distributed ?? 0;
    for (const [m, v] of Object.entries(lc?.monthly ?? {})) t.monthly[m] = (t.monthly[m] ?? 0) + v;
    totals.set(l.currency, t);
  }
  const used = (code: string) => project.expenseLines.some((l) => l.expenseCode === code);

  return (
    <div className="page ps-page" style={{ maxWidth: 'none' }}>
      <h2>Masraf planlama</h2>
      <p className="lead">
        Excel gibi düzenleyin: <b>Enter/Tab/ok tuşları</b> ile gezin, Excel'den kopyaladığınız bloğu (WBS/Task | Masraf adı | Malzeme | Masraf çeşidi | Miktar | ÖB | Birim fiyat | PB | Tutar | Yöntem | … | aylar) bir hücreye <b>yapıştırın</b>.
        Tutar (veya miktar × birim fiyat) girilince seçilen <b>dağıtım yöntemiyle</b> WBS/task tarih aralığındaki aylara otomatik dağıtılır; yuvarlama farkı son aya eklenir. Aylık hücreyi elle girerseniz satır "Elle" olur. Başlangıç/bitiş tarihleri
        WBS/task'tan gelir (salt okunur).
      </p>

      <div className="toolbar" style={{ marginBottom: 8 }}>
        <span>Yeni satır için WBS / task:</span>
        <div style={{ width: 300 }}>
          <SelectCell value={ownerId} options={ownerOptions} onChange={setOwner} />
        </div>
        <Btn kind="primary" disabled={!ownerId} onClick={() => apply(addExpenseLine(project, ownerId).project)}>
          + Masraf satırı
        </Btn>
        <span className="sep" />
        <span className="row-gap" style={{ flexWrap: 'nowrap', gap: 6 }}>
          <span className="muted">Bütçe onayı:</span>
          <span className="seg" role="group" aria-label="Bütçe onayı süzgeci">
            {(['all', 'approved', 'unapproved'] as const).map((a) => (
              <Btn key={a} active={appr === a} onClick={() => setAppr(a)} title="Satırın onay durumu bağlı olduğu task'ın Bütçe durumundan gelir">
                {APPR_LABEL[a]}
              </Btn>
            ))}
          </span>
        </span>
        {appr !== 'all' && (
          <span className="muted" data-testid="exp-appr-count">
            {lines.length} / {allLines.length} satır
          </span>
        )}
        <span className="sep" />
        <span>Seçili {checked.size} satıra:</span>
        <div style={{ width: 210 }}>
          <SelectCell value={bulk} options={METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))} onChange={(v) => setBulk(v as DistMethod)} />
        </div>
        <Btn onClick={applyBulk} title="İşaretli satırların dağıtım yöntemini topluca değiştirir">
          Yöntemi uygula
        </Btn>
        <span className="sep" />
        <Btn onClick={() => update((p) => extendMonthRange(p, months, 'start', addMonths))}>+ Önceki ay</Btn>
        <Btn onClick={() => update((p) => extendMonthRange(p, months, 'end', addMonths))}>+ Ay ekle</Btn>
      </div>

      <div className="load-wrap" style={{ height: 'calc(100vh - 330px)', minHeight: 240 }}>
        <table className="grid pstable exptable" {...tableProps}>
          <thead>
            <tr>
              <th className="act">
                <input type="checkbox" aria-label="Tümünü seç" checked={allChecked} onChange={() => setChecked(allChecked ? new Set() : new Set(lines.map((l) => l.id)))} />
              </th>
              <th>WBS / Task</th>
              <th title="Salt okunur: WBS/task tarihlerinden">Başlangıç</th>
              <th title="Salt okunur: WBS/task tarihlerinden">Bitiş</th>
              <th>Masraf adı</th>
              <th>Malzeme tanımı</th>
              <th>Masraf çeşidi</th>
              <th className="num">Miktar</th>
              <th>ÖB</th>
              <th className="num">Birim fiyat</th>
              <th>PB</th>
              <th className="num">Tutar</th>
              <th>Dağıtım yöntemi</th>
              <th title="Aylık dağılım önizlemesi">Eğri</th>
              <th className="num">Dağıtılan</th>
              <th className="num">Fark</th>
              {months.map((m) => (
                <th key={m} className="num">
                  {monthLabel(m)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={tbodyRef}>
            {lines.map((l) => {
              const lc = cost.lines.get(l.id);
              const sp = cost.schedule.get(lineSpanKey(cost.schedule, l));
              const diff = Math.round(((lc?.distributed ?? 0) - expenseTotal(l, cost)) * 100) / 100;
              const periodic = l.distribution.mode === 'periodic';
              const wOff = lc?.weightSum !== undefined && Math.abs(lc.weightSum - 100) > 0.005;
              return (
                <tr key={l.id} className={`line-row ${checked.has(l.id) ? 'sel' : ''}`}>
                  <td className="act">
                    <input type="checkbox" aria-label="Satırı seç" checked={checked.has(l.id)} onChange={() => toggle(l.id)} />
                    <Btn kind="ghost" title="Yukarı taşı" disabled={!canMoveLine(project, 'expense', l.id, -1)} onClick={() => update((p) => moveLine(p, 'expense', l.id, -1))}>
                      ▲
                    </Btn>
                    <Btn kind="ghost" title="Aşağı taşı" disabled={!canMoveLine(project, 'expense', l.id, 1)} onClick={() => update((p) => moveLine(p, 'expense', l.id, 1))}>
                      ▼
                    </Btn>
                    <Btn kind="ghost" title="Satırı sil" onClick={() => update((p) => deleteLine(p, 'expense', l.id))}>
                      🗑
                    </Btn>
                  </td>
                  <td style={{ minWidth: 230 }}>
                    <SelectCell value={l.ownerId} options={ownerOptions} onChange={(v) => apply(moveLineTo(project, 'expense', l.id, v))} />
                  </td>
                  <td className="muted ro-date" title="WBS/task tarihlerinden (salt okunur)">
                    {sp ? formatDateTR(sp.start) : ''}
                  </td>
                  <td className="muted ro-date" title="WBS/task tarihlerinden (salt okunur)">
                    {sp ? formatDateTR(sp.end) : ''}
                  </td>
                  <td style={{ minWidth: 150 }}>
                    <TextCell value={l.name} placeholder="Masraf / malzeme adı" onCommit={(v) => update((p) => updateExpenseLine(p, l.id, { name: v }))} />
                  </td>
                  <td style={{ minWidth: 130 }}>
                    <TextCell value={l.materialDesc} onCommit={(v) => update((p) => updateExpenseLine(p, l.id, { materialDesc: v }))} />
                  </td>
                  <td style={{ minWidth: 110 }}>
                    <TextCell
                      value={l.expenseCode}
                      list="exp-codes"
                      title="Masraf çeşidi kodu (listeden seçin ya da yeni kod yazın)"
                      onCommit={(v) =>
                        update((p) => {
                          const t = p.expenseTypes.find((x) => x.code === v.trim());
                          return ensureExpenseType(updateExpenseLine(p, l.id, { expenseCode: v.trim(), ...(t && !l.name ? { name: t.name } : {}) }), v, l.name);
                        })
                      }
                    />
                  </td>
                  <td style={{ minWidth: 70 }}>
                    <NumCell value={l.quantity} min={0} onCommit={(v) => update((p) => updateExpenseLine(p, l.id, { quantity: v }))} />
                  </td>
                  <td style={{ minWidth: 56 }}>
                    <TextCell value={l.unit} onCommit={(v) => update((p) => updateExpenseLine(p, l.id, { unit: v }))} />
                  </td>
                  <td style={{ minWidth: 90 }}>
                    <NumCell value={l.unitPrice} min={0} onCommit={(v) => update((p) => updateExpenseLine(p, l.id, { unitPrice: v }))} />
                  </td>
                  <td style={{ minWidth: 60 }}>
                    <SelectCell value={l.currency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(v) => update((p) => updateExpenseLine(p, l.id, { currency: v }))} />
                  </td>
                  <td style={{ minWidth: 100 }}>
                    <NumCell
                      value={expenseTotal(l, cost)}
                      min={0}
                      title={periodic ? paymentSummary(expenseAmount(l), paymentCount(l, cost), l.currency, (v) => fmt(v)) + ' — toplamı girerseniz birim fiyat ödeme sayısına bölünür' : 'Toplam tutar: girerseniz birim fiyat buna göre hesaplanır'}
                      onCommit={(v) => setAmount(l.id, v)}
                    />
                  </td>
                  <td style={{ minWidth: 210 }}>
                    <div className="row-gap" style={{ gap: 2, flexWrap: 'nowrap' }}>
                      <SelectCell
                        value={methodOf(l.distribution)}
                        options={METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))}
                        onChange={(v) => {
                          update((p) => setDistributionMethod(p, [l.id], v as DistMethod, cost));
                        }}
                      />
                      <DistButton line={l} kind="expense" title={`${l.name || 'Masraf satırı'} — aylara dağıtım`} compact />
                    </div>
                    {periodic && (
                      <div className="muted dist-pay" title={paymentSummary(expenseAmount(l), paymentCount(l, cost), l.currency, (v) => fmt(v))}>
                        {distLabel(l.distribution, paymentCount(l, cost))} · her ödeme {fmt(expenseAmount(l))}
                      </div>
                    )}
                  </td>
                  <td className="muted" style={{ padding: '1px 6px' }}>
                    <Spark values={months.map((m) => lc?.monthly[m] ?? 0)} />
                  </td>
                  <td className="num muted">{fmt(lc?.distributed ?? 0)}</td>
                  <td className="num" title={wOff ? `Özel yüzdelerin toplamı %${fmt(lc?.weightSum)} — 100'e oranlanarak dağıtıldı` : undefined}>
                    {Math.abs(diff) > 0.01 || wOff ? (
                      <span className="warn" title={l.distribution.mode === 'manual' ? 'Aylıklar elle girilmiş; bir dağıtım yöntemi seçerek yeniden dağıtın' : undefined}>
                        {Math.abs(diff) > 0.01 ? `⚠ ${fmt(diff)}` : `⚠ %${fmt(lc?.weightSum)}`}
                      </span>
                    ) : (
                      <span className="muted">0</span>
                    )}
                  </td>
                  {months.map((m) => (
                    <td key={m} className="num" style={{ minWidth: 84 }}>
                      <NumCell value={lc?.monthly[m] ?? 0} min={0} onCommit={(v) => setMonth(l.id, m, v)} />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            {[...totals.entries()].map(([cur, t]) => (
              <tr key={cur} className="sum-row">
                <td colSpan={11}>
                  <b>Toplam ({cur})</b>
                </td>
                <td className="num">{fmt(t.planned)}</td>
                <td colSpan={2} />
                <td className="num">{fmt(t.distributed)}</td>
                <td className="num">{Math.abs(t.distributed - t.planned) > 0.01 ? <span className="warn">⚠ {fmt(t.distributed - t.planned)}</span> : ''}</td>
                {months.map((m) => (
                  <td key={m} className="num">
                    {fmt(t.monthly[m] ?? 0)}
                  </td>
                ))}
              </tr>
            ))}
          </tfoot>
        </table>
      </div>
      {lines.length === 0 && (
        <p className="muted">
          {allLines.length > 0 ? `“${APPR_LABEL[appr]}” süzgecine uyan masraf satırı yok.` : 'Henüz masraf satırı yok — "+ Masraf satırı" ile ekleyin ya da Excel\'den yapıştırın.'}
        </p>
      )}
      <datalist id="exp-codes">
        {project.expenseTypes.map((t) => (
          <option key={t.id} value={t.code}>
            {t.name}
          </option>
        ))}
      </datalist>

      <details style={{ marginTop: 12 }}>
        <summary>
          <b>Masraf çeşitleri (SAP masraf çeşidi kodları)</b> — {project.expenseTypes.length}
        </summary>
        <table className="grid" style={{ marginTop: 6 }}>
          <thead>
            <tr>
              <th>Masraf çeşidi (kod)</th>
              <th>Ad</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {project.expenseTypes.map((t) => (
              <tr key={t.id}>
                <td style={{ width: 180 }}>
                  <TextCell
                    value={t.code}
                    onCommit={(v) =>
                      update((p) => ({
                        ...p,
                        expenseTypes: p.expenseTypes.map((x) => (x.id === t.id ? { ...x, code: v } : x)),
                        expenseLines: p.expenseLines.map((l) => (l.expenseCode === t.code ? { ...l, expenseCode: v } : l)),
                      }))
                    }
                  />
                </td>
                <td style={{ width: 300 }}>
                  <TextCell value={t.name} onCommit={(v) => update((p) => ({ ...p, expenseTypes: p.expenseTypes.map((x) => (x.id === t.id ? { ...x, name: v } : x)) }))} />
                </td>
                <td>
                  <Btn kind="ghost" disabled={used(t.code)} title={used(t.code) ? 'Masraf satırlarında kullanılıyor' : 'Sil'} onClick={() => update((p) => ({ ...p, expenseTypes: p.expenseTypes.filter((x) => x.id !== t.id) }))}>
                    🗑
                  </Btn>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 6 }}>
          <Btn onClick={() => update((p) => ({ ...p, expenseTypes: [...p.expenseTypes, { id: uid('et'), code: '', name: 'Yeni masraf çeşidi' }] }))}>+ Masraf çeşidi ekle</Btn>
        </div>
      </details>
    </div>
  );
}
