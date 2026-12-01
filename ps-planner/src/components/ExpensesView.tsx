import { useState } from 'react';
import { useStore } from '../store';
import { flatten, uid } from '../lib/tree';
import { ExpenseLineRow, newExpenseLine, nodePath } from './shared';
import { Btn, SelectCell, TextCell, fmt } from './ui';

export function ExpensesView() {
  const { project, cost, update, selectedId } = useStore();
  const [owner, setOwner] = useState<string>('');
  const rows = flatten(project, true);
  const ownerId = owner || (selectedId && rows.some((r) => r.node.id === selectedId) ? selectedId : rows[1]?.node.id ?? rows[0]?.node.id ?? '');
  const lines = [...project.expenseLines].sort((a, b) => {
    const ia = rows.findIndex((r) => r.node.id === a.ownerId);
    const ib = rows.findIndex((r) => r.node.id === b.ownerId);
    return ia - ib;
  });
  const totals: Record<string, number> = {};
  for (const l of project.expenseLines) totals[l.currency] = (totals[l.currency] ?? 0) + l.quantity * l.unitPrice;
  const used = (code: string) => project.expenseLines.some((l) => l.expenseCode === code);

  return (
    <div className="page">
      <h2>Masraf planlaması</h2>
      <p className="lead">Masraf çeşitlerini (SAP masraf çeşidi kodu) tanımlayın; masraf satırlarını istediğiniz WBS/task'a ekleyip miktar × birim fiyat ve aylara dağıtımını planlayın.</p>

      <h3>Masraf çeşitleri</h3>
      <table className="grid">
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

      <h3>Masraf satırları ({lines.length})</h3>
      <div className="row-gap" style={{ marginBottom: 8 }}>
        <span>Yeni satır için WBS / task:</span>
        <div style={{ width: 360 }}>
          <SelectCell value={ownerId} options={rows.map((r) => ({ value: r.node.id, label: `${'\u2003'.repeat(r.depth)}${nodePath(project, r.node.id)}` }))} onChange={setOwner} />
        </div>
        <Btn
          kind="primary"
          disabled={!ownerId}
          onClick={() => update((p) => ({ ...p, expenseLines: [...p.expenseLines, { ...newExpenseLine(ownerId, uid('e')), currency: p.baseCurrency }] }))}
        >
          + Masraf satırı ekle
        </Btn>
      </div>
      {lines.length === 0 ? (
        <p className="muted">Henüz masraf satırı yok.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="grid">
            <thead>
              <tr>
                <th>WBS / Task</th>
                <th>Masraf adı</th>
                <th>Malzeme tanımı</th>
                <th>Masraf çeşidi</th>
                <th className="num">Miktar</th>
                <th>ÖB</th>
                <th className="num">Birim fiyat</th>
                <th>PB</th>
                <th className="num">Tutar</th>
                <th>Aylara dağıtım</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <ExpenseLineRow key={l.id} line={l} showOwner />
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={8} className="num">
                  <b>Toplam</b>
                </td>
                <td className="num" colSpan={3}>
                  <b>{Object.entries(totals).map(([c, v]) => `${fmt(v)} ${c}`).join(' + ')}</b>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="muted" style={{ marginTop: 8 }}>
        Dağıtılan tutarın plan tutarından farklı olduğu satırlar ⚠ ile işaretlenir ({[...cost.lines.values()].filter((l) => l.kind === 'expense' && Math.abs(l.distributed - l.planned) > 0.01).length} satır).
      </p>
    </div>
  );
}
