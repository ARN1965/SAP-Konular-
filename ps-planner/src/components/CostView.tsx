import { useMemo } from 'react';
import { useStore } from '../store';
import { flatten, rootNode, ancestorIds } from '../lib/tree';
import { actualTotalBase, actualMonthBase, computeActuals, OVERRUN_RATIO, overrun } from '../lib/timesheet';
import { bucketMonthlyBase, monthTotalsByCurrency, nodeTotals, nodeTotalsByCurrency } from '../lib/calc';
import { CURRENCIES } from '../types';
import { monthLabel } from '../lib/dates';
import { rebaseFx } from '../lib/fx';
import { computeRevenue } from '../lib/revenue';
import { FxPanel } from './FxPanel';
import { ApprovalSummary } from './ApprovalSummary';
import { NumCell, SelectCell, fmt, fmtZ } from './ui';

export function CostView() {
  const { project, cost, update } = useStore();
  const root = rootNode(project)!;
  const base = project.baseCurrency;
  const rows = useMemo(() => flatten(project, true).filter((r) => r.node.kind === 'wbs'), [project]);
  const months = cost.months;

  const used = new Set<string>([base]);
  project.laborTypes.forEach((t) => used.add(t.currency));
  project.expenseLines.forEach((l) => used.add(l.currency));
  Object.keys(project.fx).forEach((c) => used.add(c));
  const others = [...used].filter((c) => c !== base).sort();

  const rootTot = nodeTotals(project, cost, root.id);
  const byCur = nodeTotalsByCurrency(cost, root.id);
  const monthLabor = months.map((m) => bucketMonthlyBase(project, cost.nodes.get(root.id)?.labor ?? { planned: {}, monthly: {} }, m));
  const monthExp = months.map((m) => bucketMonthlyBase(project, cost.nodes.get(root.id)?.expense ?? { planned: {}, monthly: {} }, m));
  const maxMonth = Math.max(1, ...months.map((_, i) => monthLabor[i] + monthExp[i]));
  const diff = rootTot.monthly - rootTot.planned;

  const actuals = useMemo(() => computeActuals(project), [project]);
  const plannedHours = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of project.laborLines)
      for (const id of [l.ownerId, ...ancestorIds(project, l.ownerId)]) m.set(id, (m.get(id) ?? 0) + l.workHours);
    return m;
  }, [project]);
  const tsMonths = useMemo(() => {
    const s = new Set<string>(months);
    const rn = actuals.nodes.get(root.id);
    for (const cm of Object.values(rn?.monthlyCost ?? {})) Object.keys(cm).forEach((m) => s.add(m));
    return [...s].sort();
  }, [months, actuals, root.id]);
  const maxTs = Math.max(
    1,
    ...tsMonths.map((m) =>
      Math.max(
        bucketMonthlyBase(project, cost.nodes.get(root.id)?.labor ?? { planned: {}, monthly: {} }, m),
        actualMonthBase(project, actuals.nodes.get(root.id)?.monthlyCost ?? {}, m),
      ),
    ),
  );

  const changeBase = (nb: string) => update((p) => rebaseFx(p, nb, computeRevenue(p, cost).months));

  return (
    <div className="page">
      <h2>Maliyet özeti</h2>
      <p className="lead">WBS bazında toplamlar alt elemanlardan otomatik toplanır. Farklı para birimleri, aşağıdaki kurlarla ana para birimine çevrilerek toplanır.</p>

      <h3>Para birimi ve kurlar</h3>
      <div className="row-gap">
        <label>
          Ana para birimi{' '}
          <span style={{ display: 'inline-block', width: 90 }}>
            <SelectCell value={base} options={[...new Set([...CURRENCIES, ...used])].map((c) => ({ value: c, label: c }))} onChange={changeBase} />
          </span>
        </label>
        {others.map((c) => (
          <label key={c} className="row-gap" style={{ gap: 4 }}>
            1 {c} ={' '}
            <span style={{ width: 90, display: 'inline-block' }}>
              <NumCell value={project.fx[c] ?? 1} min={0} decimals={4} onCommit={(v) => update((p) => ({ ...p, fx: { ...p.fx, [c]: v } }))} />
            </span>{' '}
            {base}
          </label>
        ))}
      </div>
      <p className="muted">Kurlar örnek değerlerdir; kendi kurunuzu girin. Excel'e aktarılan sayılar para birimi bazında kalır, kur yalnızca bu özet ekranı ve "Ayarlar" sayfası içindir.</p>

      <FxPanel currencies={others} />

      <div className="kpis">
        <div className="kpi">
          <div className="l">Toplam plan ({base})</div>
          <div className="v">{fmt(rootTot.planned)}</div>
        </div>
        <div className="kpi">
          <div className="l">İşçilik</div>
          <div className="v">{fmt(rootTot.plannedLabor)}</div>
        </div>
        <div className="kpi">
          <div className="l">Masraf</div>
          <div className="v">{fmt(rootTot.plannedExpense)}</div>
        </div>
        <div className="kpi">
          <div className="l">Aylara dağıtılan</div>
          <div className="v">{fmt(rootTot.monthly)}</div>
          {Math.abs(diff) > 0.01 && <div className="warn">Plandan {fmt(Math.abs(diff))} {diff > 0 ? 'fazla' : 'eksik'}</div>}
        </div>
        <div className="kpi">
          <div className="l">Para birimi bazında plan</div>
          {Object.entries(byCur.planned).map(([c, v]) => (
            <div key={c} className="num">
              {fmt(v)} {c}
            </div>
          ))}
        </div>
      </div>

      <ApprovalSummary />

      <h3>WBS bazında roll-up ({base})</h3>
      <table className="grid">
        <thead>
          <tr>
            <th>WBS</th>
            <th>Tanım</th>
            <th className="num">İşçilik</th>
            <th className="num">Masraf</th>
            <th className="num">Toplam plan</th>
            <th className="num">Aylara dağıtılan</th>
            <th className="num">Fark</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const t = nodeTotals(project, cost, r.node.id);
            const d = t.monthly - t.planned;
            return (
              <tr key={r.node.id} className={r.depth === 0 ? 'wbs-row' : ''}>
                <td style={{ paddingLeft: 6 + r.depth * 14 }}>{r.node.kind === 'wbs' ? r.node.code : ''}</td>
                <td>{r.node.name}</td>
                <td className="num">{fmtZ(t.plannedLabor)}</td>
                <td className="num">{fmtZ(t.plannedExpense)}</td>
                <td className="num">
                  <b>{fmtZ(t.planned)}</b>
                </td>
                <td className="num">{fmtZ(t.monthly)}</td>
                <td className={`num ${Math.abs(d) > 0.01 ? 'warn' : ''}`}>{Math.abs(d) > 0.01 ? fmt(d) : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h3>Planlanan vs Gerçekleşen — işçilik ({base})</h3>
      {actuals.totalHours === 0 ? (
        <p className="muted">Henüz timesheet kaydı yok. Personeller Timesheet sekmesine günlük saat girdikçe gerçekleşen saat ve maliyet (saat × saatlik ücret) burada plana göre karşılaştırılır.</p>
      ) : (
        <>
          <p className="muted">Gerçekleşen maliyet = timesheet saati × personelin saatlik ücreti (para birimi kurla ana para birimine çevrilir). Gerçekleşen, plandan %10'dan fazla sapınca işaretlenir.</p>
          <table className="grid">
            <thead>
              <tr>
                <th>WBS</th>
                <th>Tanım</th>
                <th className="num">Plan saat</th>
                <th className="num">Gerçekleşen saat</th>
                <th className="num">Plan işçilik</th>
                <th className="num">Gerçekleşen işçilik</th>
                <th className="num">Fark</th>
                <th className="num">%</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const a = actuals.nodes.get(r.node.id);
                const planned = nodeTotals(project, cost, r.node.id).plannedLabor;
                const act = a ? actualTotalBase(project, a.monthlyCost) : 0;
                const hrs = plannedHours.get(r.node.id) ?? 0;
                const flag = overrun(act, planned) || (act > 0 && planned === 0);
                return (
                  <tr key={r.node.id} className={r.depth === 0 ? 'wbs-row' : ''}>
                    <td style={{ paddingLeft: 6 + r.depth * 14 }}>{r.node.kind === 'wbs' ? r.node.code : ''}</td>
                    <td>{r.node.name}</td>
                    <td className="num">{fmtZ(hrs)}</td>
                    <td className="num">{fmtZ(a?.hours)}</td>
                    <td className="num">{fmtZ(planned)}</td>
                    <td className="num">
                      <b>{fmtZ(act)}</b>
                    </td>
                    <td className={`num ${flag ? 'warn' : ''}`}>{act || planned ? fmt(act - planned) : ''}</td>
                    <td className="num">{planned ? `%${fmt((act / planned) * 100, 0)}` : ''}</td>
                    <td className="warn">{flag ? '⚠ Sapma' : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="chart" style={{ marginTop: 10 }} aria-label="Aylık planlanan ve gerçekleşen işçilik">
            {tsMonths.map((m) => {
              const pl = bucketMonthlyBase(project, cost.nodes.get(root.id)?.labor ?? { planned: {}, monthly: {} }, m);
              const ac = actualMonthBase(project, actuals.nodes.get(root.id)?.monthlyCost ?? {}, m);
              return (
                <div key={m} className="bar-col" title={`${monthLabel(m)}: plan ${fmt(pl)}, gerçekleşen ${fmt(ac)}`}>
                  <div className="bar-stack" style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2 }}>
                    <div style={{ flex: 1, height: `${(pl / maxTs) * 100}%`, background: 'var(--labor)' }} />
                    <div style={{ flex: 1, height: `${(ac / maxTs) * 100}%`, background: ac > pl * OVERRUN_RATIO ? 'var(--danger)' : 'var(--ok)' }} />
                  </div>
                  <div className="bar-lbl">{monthLabel(m).replace(' ', '\n')}</div>
                </div>
              );
            })}
          </div>
          <p className="muted">
            <span className="legend" style={{ background: 'var(--labor)' }} /> Planlanan <span className="legend" style={{ background: 'var(--ok)', marginLeft: 12 }} /> Gerçekleşen{' '}
            <span className="legend" style={{ background: 'var(--danger)', marginLeft: 12 }} /> Plan %10'dan fazla aşıldı
          </p>
          <div className="load-wrap">
            <table className="grid">
              <thead>
                <tr>
                  <th className="sticky" style={{ minWidth: 200 }}>
                    İşçilik ({base})
                  </th>
                  {tsMonths.map((m) => (
                    <th key={m} className="num">
                      {monthLabel(m)}
                    </th>
                  ))}
                  <th className="num">Toplam</th>
                </tr>
              </thead>
              <tbody>
                {(['Planlanan', 'Gerçekleşen'] as const).map((lbl) => {
                  const vals = tsMonths.map((m) =>
                    lbl === 'Planlanan'
                      ? bucketMonthlyBase(project, cost.nodes.get(root.id)?.labor ?? { planned: {}, monthly: {} }, m)
                      : actualMonthBase(project, actuals.nodes.get(root.id)?.monthlyCost ?? {}, m),
                  );
                  return (
                    <tr key={lbl} className="sum-row">
                      <td className="sticky">{lbl}</td>
                      {vals.map((v, i) => (
                        <td key={i} className="num">
                          {fmtZ(v)}
                        </td>
                      ))}
                      <td className="num">{fmtZ(vals.reduce((a, b) => a + b, 0))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h3>Aylık maliyet ({base})</h3>
      <div className="chart">
        {months.map((m, i) => (
          <div key={m} className="bar-col" title={`${monthLabel(m)}: işçilik ${fmt(monthLabor[i])}, masraf ${fmt(monthExp[i])}`}>
            <div className="bar-stack">
              <div style={{ height: `${(monthExp[i] / maxMonth) * 100}%`, background: 'var(--expense)' }} />
              <div style={{ height: `${(monthLabor[i] / maxMonth) * 100}%`, background: 'var(--labor)' }} />
            </div>
            <div className="bar-lbl">{monthLabel(m).replace(' ', '\n')}</div>
          </div>
        ))}
      </div>
      <p className="muted">
        <span className="legend" style={{ background: 'var(--labor)' }} /> İşçilik <span className="legend" style={{ background: 'var(--expense)', marginLeft: 12 }} /> Masraf
      </p>
      <div className="load-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th className="sticky" style={{ minWidth: 260 }}>
                WBS
              </th>
              {months.map((m) => (
                <th key={m} className="num">
                  {monthLabel(m)}
                </th>
              ))}
              <th className="num">Toplam</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const nc = cost.nodes.get(r.node.id);
              const vals = months.map((m) => (nc ? bucketMonthlyBase(project, nc.labor, m) + bucketMonthlyBase(project, nc.expense, m) : 0));
              const tot = vals.reduce((a, b) => a + b, 0);
              return (
                <tr key={r.node.id} className={r.depth === 0 ? 'wbs-row' : ''}>
                  <td className="sticky" style={{ paddingLeft: 6 + r.depth * 14 }}>
                    {r.node.kind === 'wbs' ? `${r.node.code} ` : ''}
                    {r.node.name}
                  </td>
                  {vals.map((v, i) => (
                    <td key={i} className="num">
                      {fmtZ(v)}
                    </td>
                  ))}
                  <td className="num">
                    <b>{fmtZ(tot)}</b>
                  </td>
                </tr>
              );
            })}
            <tr className="sum-row">
              <td className="sticky">İşçilik</td>
              {monthLabor.map((v, i) => (
                <td key={i} className="num">
                  {fmtZ(v)}
                </td>
              ))}
              <td className="num">{fmtZ(monthLabor.reduce((a, b) => a + b, 0))}</td>
            </tr>
            <tr className="sum-row">
              <td className="sticky">Masraf</td>
              {monthExp.map((v, i) => (
                <td key={i} className="num">
                  {fmtZ(v)}
                </td>
              ))}
              <td className="num">{fmtZ(monthExp.reduce((a, b) => a + b, 0))}</td>
            </tr>
            {Object.keys(byCur.monthly)
              .sort()
              .map((c) => (
                <tr key={c} className="sum-row cur-row">
                  <td className="sticky">Para birimi bazında: {c}</td>
                  {months.map((m) => (
                    <td key={m} className="num">
                      {fmtZ(monthTotalsByCurrency(cost, root.id, m)[c])}
                    </td>
                  ))}
                  <td className="num">{fmtZ(byCur.monthly[c])}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
