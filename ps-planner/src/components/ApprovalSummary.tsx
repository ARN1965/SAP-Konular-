import { useMemo } from 'react';
import { useStore } from '../store';
import { approvalCounts, approvalSplit } from '../lib/approval';
import { toBase } from '../lib/calc';
import { rootNode } from '../lib/tree';
import { fmt } from './ui';

/** Onaylı / onaysız (MS Project'te turuncu) bütçe ayrımı: task sayısı, Work saati ve maliyet. */
export function ApprovalSummary() {
  const { project, cost } = useStore();
  const base = project.baseCurrency;
  const root = rootNode(project);
  const { counts, split } = useMemo(() => {
    const counts = approvalCounts(project);
    const split = approvalSplit(project, (id) => {
      const lc = cost.lines.get(id);
      return lc ? toBase(project, lc.currency, lc.planned) : 0;
    });
    return { counts, split };
  }, [project, cost]);
  const c = root ? counts.get(root.id) : undefined;
  if (!c || !c.tasks) return null;
  const totWork = split.workApproved + split.workUnapproved;
  const totCost = split.costApproved + split.costUnapproved;
  const pct = (a: number, t: number) => (t > 0 ? ` (%${Math.round((a / t) * 100)})` : '');
  return (
    <>
      <h3>Bütçe onayı: onaylı vs onaysız</h3>
      <table className="grid" style={{ maxWidth: 720 }}>
        <thead>
          <tr>
            <th />
            <th className="num">Task</th>
            <th className="num">Work (saat)</th>
            <th className="num">Maliyet ({base})</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Onaylı</td>
            <td className="num">{c.tasks - c.unapproved}</td>
            <td className="num">{fmt(split.workApproved, 1)}{pct(split.workApproved, totWork)}</td>
            <td className="num">{fmt(split.costApproved)}{pct(split.costApproved, totCost)}</td>
          </tr>
          <tr className="unapproved-row">
            <td>
              <span className="badge unapproved">Bütçesi onaysız</span>
            </td>
            <td className="num">{c.unapproved}</td>
            <td className="num">{fmt(split.workUnapproved, 1)}{pct(split.workUnapproved, totWork)}</td>
            <td className="num">{fmt(split.costUnapproved)}{pct(split.costUnapproved, totCost)}</td>
          </tr>
          <tr className="wbs-row">
            <td>Toplam</td>
            <td className="num">{c.tasks}</td>
            <td className="num">{fmt(totWork, 1)}</td>
            <td className="num">{fmt(totCost)}</td>
          </tr>
        </tbody>
      </table>
      <p className="muted">Onay durumu Plan ekranındaki “Bütçe” sütunundan ya da “Onaysız yap / Onaylı yap” düğmelerinden değiştirilir. Birim ücretler girilmediyse maliyet 0 görünür.</p>
    </>
  );
}
