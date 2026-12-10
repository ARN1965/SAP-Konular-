import { useStore } from '../store';
import { getNode, linesOf, uid } from '../lib/tree';
import { TaskDepsEditor } from './DepEditor';
import { ExpenseLineRow, LaborLineRow, newExpenseLine, nodePath } from './shared';
import { Btn, Empty, fmt } from './ui';
import { nodeTotals } from '../lib/calc';
import { formatDateTR } from '../lib/dates';

export function DetailPanel({ onAddExpense }: { onAddExpense?: () => void } = {}) {
  const { project, cost, selectedId, update, notify } = useStore();
  const node = getNode(project, selectedId);
  if (!node) return <Empty>Detayları görmek için soldaki tablodan ya da Gantt'tan bir WBS/task seçin.</Empty>;
  const { labor, expense } = linesOf(project, node.id);
  const tot = nodeTotals(project, cost, node.id);
  const sp = cost.schedule.get(node.id);
  const succs = node.kind === 'task' ? project.dependencies.filter((d) => d.from === node.id) : [];

  const addLabor = () => {
    const r = project.resources[0];
    if (!r) {
      notify('Önce "Kaynaklar" sekmesinden en az bir personel ekleyin.');
      return;
    }
    update((p) => ({ ...p, laborLines: [...p.laborLines, { id: uid('l'), ownerId: node.id, resourceId: r.id, workHours: 40, distribution: { mode: 'task' } }] }));
  };
  const addExpense = () =>
    onAddExpense ? onAddExpense() : update((p) => ({ ...p, expenseLines: [...p.expenseLines, { ...newExpenseLine(node.id, uid('e')), currency: p.baseCurrency }] }));

  return (
    <div className="detail">
      <div className="detail-head">
        <b>{node.kind === 'wbs' ? `WBS ${node.code}` : 'Task'} · {node.name}</b>
        {sp && (
          <span className="muted">
            {formatDateTR(sp.start)} – {formatDateTR(sp.end)}
            {node.kind === 'wbs' && " (alt task'lardan otomatik)"}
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
            Masraf planı <Btn kind={node.kind === 'task' && node.taskType === 'expense' && !expense.length ? 'primary' : undefined} onClick={addExpense}>+ Masraf satırı</Btn>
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
            <p className="muted">{node.kind === 'task' && node.taskType === 'expense' ? 'Masraf task\u0027ı: tutarı Plan tablosundaki satırdan (Miktar, Birim fiyat, PB, Dağıtım) doğrudan girebilir ya da "+ Masraf satırı" ile birden fazla kalem ekleyebilirsiniz.' : 'Bu düğüme doğrudan masraf satırı eklenmemiş.'}</p>
          )}
        </section>
        {node.kind === 'task' && (
          <section>
            <h4>Bağımlılıklar (öncül task · tür · gecikme)</h4>
            <TaskDepsEditor taskId={node.id} />
            {succs.length > 0 && <p className="muted">Ardıl task: {succs.map((d) => `${nodePath(project, d.to)} (${d.type}${d.lag ? (d.lag > 0 ? "+" : "") + d.lag : ""})`).join("; ")}</p>}
            <p className="muted">Kaynak ve masraf satırları bu task&apos;ın başlangıç/bitiş tarihlerini izler.</p>
          </section>
        )}
      </div>
    </div>
  );
}
