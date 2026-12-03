import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import type { FxForecast, Project } from '../types';
import { applyForecast, clearMonthlyFx, fxRate, fxSummary, hasMonthlyFx, pctForYear, setMonthRate } from '../lib/fx';
import { computeRevenue } from '../lib/revenue';
import { parsePasteNumber } from '../lib/psTable';
import { monthLabel } from '../lib/dates';
import { useGridNav } from './gridNav';
import { Btn, NumCell, SelectCell } from './ui';

/** Tabloyu (tüm proje ayları) sabit kurdan tohumlar; zaten varsa dokunmaz. */
function seedTable(p: Project, cur: string, months: string[]): Project {
  if (hasMonthlyFx(p, cur)) return p;
  return { ...p, fxMonthly: { ...(p.fxMonthly ?? {}), [cur]: Object.fromEntries(months.map((m) => [m, p.fx[cur] ?? 1])) } };
}

function ForecastForm({ cur, months }: { cur: string; months: string[] }) {
  const { project, update } = useStore();
  const saved = project.fxForecast?.[cur];
  const initial: FxForecast = saved ?? { start: months[0], rate: project.fx[cur] ?? 1, annualPct: 17, method: 'compound' };
  const [f, setF] = useState<FxForecast>(initial);
  const key = JSON.stringify(saved ?? null);
  useEffect(() => {
    if (saved) setF(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const years = [...new Set(months.map((m) => Number(m.slice(0, 4))))];
  const hasTable = hasMonthlyFx(project, cur);

  return (
    <div className="fx-card" data-fx={cur}>
      <div className="fx-title">
        <b>{cur}/{project.baseCurrency}</b>
        {!hasTable && <span className="badge warn" title="Kullanıcı verisi değil; kendi kurunuzu girin">Sabit kur · varsayım</span>}
        {saved?.assumption && <span className="badge warn">Varsayım</span>}
      </div>
      <div className="row-gap fx-form">
        <label>
          Başlangıç kuru{' '}
          <span className="fx-in">
            <NumCell value={f.rate} min={0} decimals={4} onCommit={(v) => setF({ ...f, rate: v })} />
          </span>
        </label>
        <label>
          Başlangıç ayı{' '}
          <input type="month" className="cell" value={f.start} onChange={(e) => e.target.value && setF({ ...f, start: e.target.value })} />
        </label>
        <label>
          Yıllık artış %{' '}
          <span className="fx-in">
            <NumCell value={f.annualPct} decimals={2} onCommit={(v) => setF({ ...f, annualPct: v })} />
          </span>
        </label>
        <label>
          Yöntem{' '}
          <span className="fx-in" style={{ width: 130 }}>
            <SelectCell
              value={f.method}
              options={[
                { value: 'compound', label: 'Bileşik (aylık eşit oran)' },
                { value: 'linear', label: 'Doğrusal' },
              ]}
              onChange={(v) => setF({ ...f, method: v as FxForecast['method'] })}
            />
          </span>
        </label>
      </div>
      <div className="row-gap fx-form">
        <span className="muted">Yıla göre yıllık artış %:</span>
        {years.map((y) => (
          <label key={y} className="row-gap" style={{ gap: 4 }}>
            {y}
            <span className="fx-in" style={{ width: 64 }}>
              <NumCell
                value={pctForYear(f, y)}
                decimals={2}
                onCommit={(v) => setF({ ...f, yearly: { ...(f.yearly ?? {}), [String(y)]: v } })}
              />
            </span>
          </label>
        ))}
      </div>
      <div className="row-gap">
        <Btn kind="primary" onClick={() => update((p) => applyForecast(p, cur, f, months))} title="Aylık kur tablosunu bu parametrelerle yeniden üretir (elle girilenlerin üzerine yazar)">
          Tahmini üret
        </Btn>
        {hasTable && (
          <Btn onClick={() => update((p) => clearMonthlyFx(p, cur))} title="Aylık tabloyu siler; yalnızca sabit kur kullanılır">
            Sabit kura dön
          </Btn>
        )}
        <span className="muted" data-testid={`fx-summary-${cur}`}>{fxSummary(project, cur, months)}</span>
      </div>
    </div>
  );
}

export function FxPanel({ currencies }: { currencies: string[] }) {
  const { project, cost, update, undo, redo } = useStore();
  const months = useMemo(() => computeRevenue(project, cost).months, [project, cost]);
  const rows = currencies;

  const editCell = (p: Project, cur: string, ym: string, v: number): Project => {
    const q = setMonthRate(seedTable(p, cur, months), cur, ym, v);
    return q.fxForecast?.[cur] ? { ...q, fxForecast: { ...q.fxForecast, [cur]: { ...q.fxForecast[cur] } } } : q;
  };
  const { tbodyRef, tableProps } = useGridNav({
    rowCount: rows.length,
    nCols: months.length,
    undo,
    redo,
    onPasteGrid: (grid, pos) =>
      update((p) => {
        let q = p;
        grid.forEach((line, i) => {
          const cur = rows[pos.r + i];
          if (!cur) return;
          line.forEach((txt, j) => {
            const ym = months[pos.c + j];
            const v = parsePasteNumber(txt);
            if (ym && v !== undefined && v > 0) q = editCell(q, cur, ym, v);
          });
        });
        return q;
      }),
  });

  if (!rows.length) return null;
  return (
    <div data-testid="fx-panel">
      <h3>Kur tahmini ve aylık kurlar</h3>
      <p className="muted">
        Her ayın maliyet/gelir tutarı <b>o ayın kuruyla</b> ana para birimine çevrilir (Maliyet özeti, Gelirler, Timesheet gerçekleşen maliyeti). Tablo olmayan para birimleri sabit kurla çevrilir.
        Tablo, tahminden üretilir; hücreleri elle değiştirebilir ya da Excel'den (para birimi satırı × ay sütunları) yapıştırabilirsiniz. Başlangıç ayından önceki aylar başlangıç kurunda, tablo dışındaki aylar en yakın ay değerinde tutulur.
      </p>
      <div className="fx-cards">
        {rows.map((c) => (
          <ForecastForm key={c} cur={c} months={months} />
        ))}
      </div>
      <div className="fx-scroll" style={{ overflowX: 'auto' }}>
        <table className="grid" data-testid="fx-table" {...tableProps}>
          <thead>
            <tr>
              <th>Kur ({project.baseCurrency})</th>
              {months.map((m) => (
                <th key={m} className="num">
                  {monthLabel(m)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={tbodyRef}>
            {rows.map((c) => (
              <tr key={c} data-fx-row={c}>
                <td>
                  <b>1 {c}</b>
                </td>
                {months.map((m) => (
                  <td key={m} className="num" style={{ minWidth: 76 }}>
                    <NumCell value={fxRate(project, c, m)} min={0} decimals={4} onCommit={(v) => update((p) => editCell(p, c, m, v))} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
