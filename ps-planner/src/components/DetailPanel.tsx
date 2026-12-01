import { useStore } from '../store';
import { addDependency, getNode, linesOf, uid } from '../lib/tree';
import { ExpenseLineRow, LaborLineRow, newExpenseLine, nodePath } from './shared';
import { Btn, Empty, NumCell, SelectCell, fmt } from './ui';
import { nodeTotals } from '../lib/calc';
import { formatDateTR } from '../lib/dates';

export function DetailPanel() {
  const { project, cost, selectedId, update, notify } = useStore();
  const node = getNode(project, selectedId);
  if (!node) return <Empty>Detayları görmek için soldaki tablodan ya da Gantt'tan bir WBS/task seçin.</Empty>;
  const { labor, expense } = linesOf(project, node.id);
  const tot = nodeTotals(project, cost, node.id);
  const sp = cost.schedule.get(node.id);
  const preds = node.kind === 'task' ? project.dependencies.filter((d) => d.to === node.id) : [];
  const succs = node.kind === 'task' ? project.dependencies.filter((d) => d.from === node.id) : [];
  const candidates = project.nodes.filter((n) => n.kind === 'task' && n.id !== node.id && !preds.some((d) => d.from === n.id));

  const addLabor = () => {
    const r = project.resources[0];
    if (!r) {
      notify('Önce "Kaynaklar" sekmesinden en az bir personel ekleyin.');
      return;
    }
    update((p) => ({ ...p, laborLines: [...p.laborLines, { id: uid('l'), ownerId: node.id, resourceId: r.id, workHours: 40, distribution: { mode: 'task' } }] }));
  };
  const addExpense = () =>
    update((p) => ({ ...p, expenseLines: [...p.expenseLines, { ...newExpenseLine(node.id, uid('e')), currency: p.baseCurrency }] }));

  return (
    <div className="detail">
      <div className="detail-head">
        <b>{node.kind === 'wbs' ? `WBS ${node.code}` : 'Task'} · {node.name}</b>
        {sp && (
          <span className="muted">
            {formatDateTR(sp.start)} – {formatDateTR(sp.end)}
          </span>
        )}
        <span className="muted">
          Plan (alt kırılımlar dahil): İşçilik <b>{fmt(tot.plannedLabor)}</b> · Masraf <b>{fmt(tot.plannedExpense)}</b> · Toplam <b>{fmt(tot.planned)}</b> {project.baseCurrency}
        </span>
      </div>
      <div className="detail-cols">
        <section>
          <h4>
            İşçilik (kaynak ataması) <Btn onClick={addLabor}>+ Kaynak ata</Btn>
          </h4>
          {labor.length ? (
            <table className="grid">
              <thead>
                <tr>
                  <th>Personel</th>
                  <th>Tür</th>
                  <th className="num">Work (saat)</th>
                  <th className="num">Saatlik ücret</th>
                  <th className="num">Tutar</th>
                  <th>Aylara dağıtım</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {labor.map((l) => (
                  <LaborLineRow key={l.id} line={l} />
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Bu düğüme doğrudan atanmış kaynak yok.</p>
          )}
        </section>
        <section>
          <h4>
            Masraf planı <Btn onClick={addExpense}>+ Masraf ekle</Btn>
          </h4>
          {expense.length ? (
            <table className="grid">
              <thead>
                <tr>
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
                {expense.map((l) => (
                  <ExpenseLineRow key={l.id} line={l} />
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Bu düğüme doğrudan masraf satırı eklenmemiş.</p>
          )}
        </section>
        {node.kind === 'task' && (
          <section>
            <h4>Bağımlılıklar (Bitişte Başla, FS)</h4>
            {preds.length > 0 && (
              <table className="grid">
                <thead>
                  <tr>
                    <th>Öncül task</th>
                    <th className="num">Gecikme (gün)</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {preds.map((d) => (
                    <tr key={d.id}>
                      <td>{nodePath(project, d.from)}</td>
                      <td style={{ width: 90 }}>
                        <NumCell value={d.lag} decimals={0} onCommit={(v) => update((p) => ({ ...p, dependencies: p.dependencies.map((x) => (x.id === d.id ? { ...x, lag: Math.round(v) } : x)) }))} />
                      </td>
                      <td>
                        <Btn kind="ghost" onClick={() => update((p) => ({ ...p, dependencies: p.dependencies.filter((x) => x.id !== d.id) }))}>
                          🗑
                        </Btn>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div style={{ marginTop: 6, maxWidth: 360 }}>
              <SelectCell
                value=""
                placeholder="+ Öncül task ekle…"
                options={candidates.map((n) => ({ value: n.id, label: nodePath(project, n.id) }))}
                onChange={(v) => {
                  if (!v) return;
                  const next = addDependency(project, v, node.id, 0);
                  if (next === project) notify('Bu bağımlılık döngü oluşturur ya da zaten var.');
                  else update((p) => addDependency(p, v, node.id, 0));
                }}
              />
            </div>
            {succs.length > 0 && <p className="muted">Ardıl task: {succs.map((d) => nodePath(project, d.to)).join('; ')}</p>}
          </section>
        )}
      </div>
    </div>
  );
}
