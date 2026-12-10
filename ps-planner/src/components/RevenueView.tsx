import { useMemo } from 'react';
import { ApprovalSummary } from './ApprovalSummary';
import { useStore } from '../store';
import { flatten, rootNode } from '../lib/tree';
import { CURRENCIES } from '../types';
import { monthLabel } from '../lib/dates';
import { toBase } from '../lib/calc';
import { fxSummary, hasMonthlyFx } from '../lib/fx';
import {
  MS_STATUS,
  MS_STATUS_LABEL,
  addMilestone,
  amountFromPercent,
  canMoveMilestone,
  computeRevenue,
  deleteMilestone,
  moveMilestone,
  percentOfContract,
  updateMilestone,
} from '../lib/revenue';
import { Btn, DateCell, NumCell, SelectCell, TextCell, fmt, fmtZ } from './ui';

/** Gelir (milestone) özeti: düzenlenebilir milestone listesi, WBS × ay tablosu ve gelir–maliyet karşılaştırması. */
export function RevenueView() {
  const { project, cost, update, selectedId } = useStore();
  const base = project.baseCurrency;
  const rev = useMemo(() => computeRevenue(project, cost), [project, cost]);
  const root = rootNode(project)!;
  const rows = useMemo(() => flatten(project, true), [project]);
  const owners = rows.map((r) => ({
    value: r.node.id,
    label: `${'\u00a0\u00a0'.repeat(r.depth)}${r.node.kind === 'wbs' ? `${r.node.code} ` : ''}${r.node.name}`,
  }));
  const defaultOwner = useMemo(() => {
    const sel = project.nodes.find((n) => n.id === selectedId);
    if (sel) return sel.id;
    return project.nodes.find((n) => n.kind === 'wbs' && /finansman/i.test(n.name))?.id ?? root.id;
  }, [project.nodes, selectedId, root.id]);

  const months = rev.months;
  const cur = rev.series;
  const profitTotal = rev.totalBase - (cur[cur.length - 1]?.cumCost ?? 0);
  const totalCost = cur[cur.length - 1]?.cumCost ?? 0;
  const marginTotal = rev.totalBase ? (profitTotal / rev.totalBase) * 100 : null;
  const fxCurs = Object.keys(project.fxMonthly ?? {}).filter((c) => hasMonthlyFx(project, c) && c !== base);
  const fmtSigned = (n: number) => (n > 0 ? '+' : '') + fmt(n);
  const wbsRows = rows.filter((r) => rev.nodes.has(r.node.id));

  return (
    <div className="page">
      <h2>Gelirler</h2>
      <p className="lead">
        Milestone (ödeme) satırlarını girin; gelirler WBS bazında toplanır ve maliyetle karşılaştırılır. Plan ekranından da ◆ Milestone ekleyebilirsiniz, iki ekran aynı veriyi düzenler.
      </p>

      {fxCurs.length > 0 && (
        <div className="fx-assume" data-testid="fx-assumption">
          <b>Kur varsayımı:</b> {fxCurs.map((c) => fxSummary(project, c, months)).join(' · ')}
          {rev.fxEffect.profit !== 0 && (
            <span data-testid="fx-effect">
              {' '}· <b>Kur etkisi</b> (ilk ay kuruna göre): gelir {fmtSigned(rev.fxEffect.revenue)}, maliyet {fmtSigned(rev.fxEffect.cost)}, kâr {fmtSigned(rev.fxEffect.profit)} {base}
            </span>
          )}
        </div>
      )}

      <div className="kpis">
        <div className="kpi">
          <div className="l">Toplam gelir ({base})</div>
          <div className="v" data-testid="rev-total">
            {fmt(rev.totalBase)}
          </div>
          {Object.entries(rev.total).map(([c, v]) => (
            <div key={c} className="num">
              {fmt(v)} {c}
            </div>
          ))}
        </div>
        <div className="kpi">
          <div className="l">Sözleşme tutarı ({base})</div>
          <div className="v" style={{ width: 150 }}>
            <NumCell
              value={project.contractAmount ?? rev.totalBase}
              min={0}
              onCommit={(v) => update((p) => ({ ...p, contractAmount: v > 0 ? v : undefined }))}
              title="Milestone yüzdeleri bu tutara göre hesaplanır"
            />
          </div>
          <div className="muted">{rev.contractFromInput ? 'Elle girildi' : 'Milestone toplamı'}</div>
        </div>
        <div className="kpi">
          <div className="l">Toplam maliyet ({base})</div>
          <div className="v">{fmt(totalCost)}</div>
        </div>
        <div className="kpi">
          <div className="l">Kâr / marj</div>
          <div className="v" style={{ color: profitTotal < 0 ? 'var(--danger, #cf222e)' : undefined }}>
            {fmt(profitTotal)}
          </div>
          <div className="muted">{marginTotal === null ? '' : `% ${fmt(marginTotal, 1)}`}</div>
        </div>
        <div className="kpi">
          <div className="l">Duruma göre ({base})</div>
          {MS_STATUS.map((s) => (
            <div key={s} className="num">
              {MS_STATUS_LABEL[s]}: {fmt(rev.byStatusBase[s])}
            </div>
          ))}
        </div>
      </div>

      <h3>Milestone listesi</h3>
      <div className="row-gap" style={{ marginBottom: 6 }}>
        <Btn
          kind="primary"
          onClick={() => update((p) => addMilestone(p, defaultOwner).project)}
          title="Seçili WBS/task'ın (yoksa Finansman WBS'inin) altına milestone ekler"
        >
          ◆ Milestone ekle
        </Btn>
        <span className="muted">Yeni milestone, Plan ekranında seçili WBS/task'ın altına eklenir (yoksa Finansman, o da yoksa proje kökü).</span>
      </div>
      <div className="load-wrap">
        <table className="grid" data-testid="ms-table">
          <thead>
            <tr>
              <th style={{ minWidth: 230 }}>WBS / task</th>
              <th style={{ minWidth: 200 }}>Milestone</th>
              <th>Tarih</th>
              <th className="num">Tutar</th>
              <th>PB</th>
              <th className="num" title="Sözleşme tutarına oran">
                % sözleşme
              </th>
              <th>Durum</th>
              <th className="num">{base} karşılığı</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rev.milestones.length === 0 && (
              <tr>
                <td colSpan={9} className="muted">
                  Henüz milestone yok. "◆ Milestone ekle" ile ekleyin.
                </td>
              </tr>
            )}
            {rev.milestones.map((m) => (
              <tr key={m.id} data-ms={m.id}>
                <td>
                  <SelectCell value={m.ownerId} options={owners} onChange={(v) => update((p) => updateMilestone(p, m.id, { ownerId: v }))} />
                </td>
                <td>
                  <TextCell value={m.name} onCommit={(v) => update((p) => updateMilestone(p, m.id, { name: v }))} />
                </td>
                <td>
                  <DateCell value={m.date} onCommit={(v) => update((p) => updateMilestone(p, m.id, { date: v }))} />
                </td>
                <td>
                  <NumCell value={m.amount} min={0} onCommit={(v) => update((p) => updateMilestone(p, m.id, { amount: v }))} />
                </td>
                <td>
                  <SelectCell value={m.currency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(v) => update((p) => updateMilestone(p, m.id, { currency: v }))} />
                </td>
                <td>
                  <NumCell
                    value={Math.round(percentOfContract(project, rev, m) * 100) / 100}
                    min={0}
                    max={100}
                    onCommit={(v) => update((p) => updateMilestone(p, m.id, { amount: amountFromPercent(p, rev, m.currency, v, rev.monthOf.get(m.id)) }))}
                    title="Yüzde girince tutar sözleşme tutarından hesaplanır"
                  />
                </td>
                <td>
                  <SelectCell
                    value={m.status}
                    options={MS_STATUS.map((s) => ({ value: s, label: MS_STATUS_LABEL[s] }))}
                    onChange={(v) => update((p) => updateMilestone(p, m.id, { status: v as typeof m.status }))}
                  />
                </td>
                <td className="num">{fmt(toBase(project, m.currency, m.amount, rev.monthOf.get(m.id)))}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <Btn kind="ghost" disabled={!canMoveMilestone(project, m.id, -1)} onClick={() => update((p) => moveMilestone(p, m.id, -1))} title="Yukarı">
                    ▲
                  </Btn>
                  <Btn kind="ghost" disabled={!canMoveMilestone(project, m.id, 1)} onClick={() => update((p) => moveMilestone(p, m.id, 1))} title="Aşağı">
                    ▼
                  </Btn>
                  <Btn kind="ghost" onClick={() => update((p) => deleteMilestone(p, m.id))} title="Milestone'u sil">
                    🗑
                  </Btn>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Gelir özeti: WBS × ay ({base})</h3>
      <div className="load-wrap">
        <table className="grid" data-testid="rev-table">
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
            {wbsRows.length === 0 && (
              <tr>
                <td className="muted" colSpan={months.length + 2}>
                  Gelir yok.
                </td>
              </tr>
            )}
            {wbsRows.map((r) => {
              const n = rev.nodes.get(r.node.id)!;
              const vals = months.map((m) => Object.entries(n.monthly).reduce((a, [c, mm]) => a + toBase(project, c, mm[m] ?? 0, m), 0));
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
                    <b>{fmt(tot)}</b>
                  </td>
                </tr>
              );
            })}
            {Object.keys(rev.total).length > 1 &&
              Object.keys(rev.total).map((c) => {
                const mm = rev.nodes.get(root.id)?.monthly[c] ?? {};
                return (
                  <tr key={c} className="sub-total">
                    <td className="sticky">Toplam {c} (kendi para biriminde)</td>
                    {months.map((m) => (
                      <td key={m} className="num">
                        {fmtZ(mm[m])}
                      </td>
                    ))}
                    <td className="num">{fmt(rev.total[c])}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>

      <ApprovalSummary />

      <h3>Gelir – maliyet karşılaştırması ({base})</h3>
      <RevenueChart series={cur} />
      <p className="muted">
        <span className="legend" style={{ background: '#2da44e' }} /> Gelir <span className="legend" style={{ background: 'var(--expense)', marginLeft: 12 }} /> Maliyet{' '}
        <span className="legend" style={{ background: '#1f6feb', marginLeft: 12 }} /> Kümülatif nakit akışı (gelir − maliyet)
      </p>
      <div className="load-wrap">
        <table className="grid" data-testid="cash-table">
          <thead>
            <tr>
              <th className="sticky" style={{ minWidth: 170 }}>
                &nbsp;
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
            {(
              [
                ['Gelir', 'revenue', true],
                ['Maliyet', 'cost', true],
                ['Kâr / zarar (nakit akışı)', 'profit', true],
                ['Marj %', 'margin', false],
                ['Kümülatif gelir', 'cumRevenue', false],
                ['Kümülatif maliyet', 'cumCost', false],
                ['Kümülatif kâr', 'cumProfit', false],
              ] as const
            ).map(([label, key, sum]) => (
              <tr key={key} className={key === 'profit' ? 'wbs-row' : ''}>
                <td className="sticky">{label}</td>
                {cur.map((s) => {
                  const v = s[key];
                  return (
                    <td key={s.month} className="num" style={{ color: typeof v === 'number' && v < 0 ? 'var(--danger, #cf222e)' : undefined }}>
                      {key === 'margin' ? (v === null ? '' : fmt(v as number, 1)) : fmtZ(v as number)}
                    </td>
                  );
                })}
                <td className="num">
                  <b>
                    {sum
                      ? fmt(cur.reduce((a, s) => a + (s[key] as number), 0))
                      : key === 'margin'
                        ? marginTotal === null
                          ? ''
                          : fmt(marginTotal, 1)
                        : fmt(cur[cur.length - 1]?.[key] as number)}
                  </b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">Maliyet: Plan ekranındaki işçilik + masraf aylık dağılımı. Farklı para birimleri Maliyet özeti sekmesindeki kurlarla {base} para birimine çevrilir.</p>
    </div>
  );
}

function RevenueChart({ series }: { series: ReturnType<typeof computeRevenue>['series'] }) {
  const W = Math.max(640, series.length * 56 + 80);
  const H = 240;
  const padL = 64;
  const padB = 34;
  const padT = 12;
  const maxBar = Math.max(1, ...series.map((s) => Math.max(s.revenue, s.cost)));
  const cums = series.map((s) => s.cumProfit);
  const lo = Math.min(0, ...cums);
  const hi = Math.max(maxBar, ...cums, 1);
  const y = (v: number) => padT + ((hi - v) / (hi - lo || 1)) * (H - padT - padB);
  const slot = (W - padL - 10) / Math.max(1, series.length);
  const cx = (i: number) => padL + slot * i + slot / 2;
  const bw = Math.min(18, slot / 3);
  const ticks = [lo, lo + (hi - lo) / 2, hi];
  return (
    <div style={{ overflowX: 'auto' }}>
      <svg width={W} height={H} role="img" aria-label="Aylık gelir, maliyet ve kümülatif nakit akışı" data-testid="rev-chart">
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={padL} x2={W - 6} y1={y(t)} y2={y(t)} stroke="#d0d7de" strokeDasharray="3 3" />
            <text x={padL - 6} y={y(t) + 4} textAnchor="end" fontSize="10" fill="#57606a">
              {fmt(t, 0)}
            </text>
          </g>
        ))}
        <line x1={padL} x2={W - 6} y1={y(0)} y2={y(0)} stroke="#8c959f" />
        {series.map((s, i) => (
          <g key={s.month}>
            <title>{`${monthLabel(s.month)}: gelir ${fmt(s.revenue)}, maliyet ${fmt(s.cost)}, kümülatif ${fmt(s.cumProfit)}`}</title>
            <rect x={cx(i) - bw - 1} y={y(s.revenue)} width={bw} height={Math.max(0, y(0) - y(s.revenue))} fill="#2da44e" />
            <rect x={cx(i) + 1} y={y(s.cost)} width={bw} height={Math.max(0, y(0) - y(s.cost))} fill="var(--expense, #bf8700)" />
            <text x={cx(i)} y={H - 12} textAnchor="middle" fontSize="9.5" fill="#57606a">
              {monthLabel(s.month)}
            </text>
          </g>
        ))}
        <polyline fill="none" stroke="#1f6feb" strokeWidth="2" points={series.map((s, i) => `${cx(i)},${y(s.cumProfit)}`).join(' ')} />
        {series.map((s, i) => (
          <circle key={s.month} cx={cx(i)} cy={y(s.cumProfit)} r="2.5" fill="#1f6feb" />
        ))}
      </svg>
    </div>
  );
}
