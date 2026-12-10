import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { flatten, rootNode, ancestorIds } from '../lib/tree';
import { actualTotalBase, actualMonthBase, computeActuals, OVERRUN_RATIO, overrun } from '../lib/timesheet';
import { bucketMonthlyBase, nodeTotals } from '../lib/calc';
import { CURRENCIES } from '../types';
import { monthLabel } from '../lib/dates';
import { rebaseFx } from '../lib/fx';
import { computeRevenue } from '../lib/revenue';
import { exportCostSummary } from '../lib/excel';
import {
  APPR_LABEL,
  DEFAULT_COST_VIEW,
  buildCostTables,
  buildPhaseBreakdown,
  costByView,
  effectivePhases,
  fxBreakdown,
  fxLineText,
  fxNote,
  phaseLabel,
  phaseSelectionText,
  phaseValues,
  visibleCostRows,
  type CostViewPref,
  type FxLine,
} from '../lib/costView';
import { FxPanel } from './FxPanel';
import { ApprovalSummary } from './ApprovalSummary';
import { usePref } from './resize';
import { Btn, NumCell, SelectCell, downloadBlob, fmt, fmtZ, safeFileName } from './ui';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function CostView() {
  const { currentId } = useStore();
  return <CostViewInner key={currentId} projectKey={currentId} />;
}

/** Tablo başlığındaki Excel benzeri ▼ süzgeç açılır kutusu. */
function HeadFilter({ label, active, children }: { label: string; active: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);
  return (
    <span ref={ref} className="head-flt">
      <button className={`flt-btn ${active ? 'on' : ''}`} title={`${label} sütununu filtrele`} aria-label={`${label} filtresi`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        ▼
      </button>
      {open && (
        <div className="head-flt-menu" role="dialog" aria-label={`${label} filtresi`}>
          {children}
        </div>
      )}
    </span>
  );
}

function CostViewInner({ projectKey }: { projectKey: string }) {
  const { project, cost, update, notify } = useStore();
  const [view, setView] = usePref<CostViewPref>(`cost-view-${projectKey}`, DEFAULT_COST_VIEW);
  const root = rootNode(project)!;
  const base = project.baseCurrency;
  const rows = useMemo(() => flatten(project, true).filter((r) => r.node.kind === 'wbs'), [project]);
  const months = cost.months;
  const used = new Set<string>([base]);
  project.laborTypes.forEach((t) => used.add(t.currency));
  project.expenseLines.forEach((l) => used.add(l.currency));
  Object.keys(project.fx).forEach((c) => used.add(c));
  const others = [...used].filter((c) => c !== base).sort();

  const pv = useMemo(() => phaseValues(project), [project]);
  const hasPhases = pv.phases.length > 0;
  const allPhases = useMemo(() => [...pv.phases, ...(pv.hasNone ? [''] : [])], [pv]);
  const phSel = useMemo(() => effectivePhases(project, view), [project, view]);
  const phaseActive = !!phSel;
  const togglePhase = (v: string, on: boolean) => {
    const cur = new Set(phSel ?? allPhases);
    if (on) cur.add(v);
    else if (cur.size > 1) cur.delete(v);
    setView({ ...view, phases: cur.size >= allPhases.length ? undefined : [...cur] });
  };
  const onlyPhase = (v: string) => setView({ ...view, phases: [v] });

  const tables = useMemo(() => buildCostTables(project, cost, view), [project, cost, view]);
  const note = useMemo(() => fxNote(project, cost, view), [project, cost, view]);
  const phaseRows = useMemo(() => (hasPhases ? buildPhaseBreakdown(project, cost, view) : []), [project, cost, view, hasPhases]);
  const native = view.cur === 'native';
  const filterText = [view.appr !== 'all' ? APPR_LABEL[view.appr] : '', phaseActive ? phaseSelectionText(project, view) : ''].filter(Boolean).join(' · ');
  const fxBy = useMemo(() => {
    const fc = costByView(project, cost, view);
    const m = new Map<string, FxLine[]>();
    for (const r of rows) m.set(r.node.id, fxBreakdown(project, fc, r.node.id, cost.months));
    const rootId = rootNode(project)?.id;
    // WBS başına tutarı olan fazlar (Faz sütunu)
    const ph = new Map<string, Set<string>>();
    for (const lc of fc.lines.values()) {
      const n = project.nodes.find((x) => x.id === lc.ownerId);
      const f = n && n.kind === 'task' ? (n.phase ?? '') : '';
      for (const id of [lc.ownerId, ...ancestorIds(project, lc.ownerId)]) {
        if (!ph.has(id)) ph.set(id, new Set());
        ph.get(id)!.add(f);
      }
    }
    return { rows: m, root: rootId ? fxBreakdown(project, fc, rootId, cost.months) : [], phases: ph };
  }, [project, cost, view, rows]);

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
      <p className="lead">WBS bazında toplamlar alt elemanlardan otomatik toplanır. Aşağıdaki “Görünüm” ile tutarları TRY'ye (aylık kur tahminiyle) çevirerek ya da planlanan para biriminde, ayrı toplamlarla görebilir; onaylı/onaysız bütçeyi ayrı inceleyebilirsiniz.</p>

      <h3>Görünüm</h3>
      <div className="row-gap cost-view-bar" role="group" aria-label="Maliyet özeti görünümü">
        <span className="muted">Para birimi:</span>
        <span className="seg" role="group" aria-label="Para birimi görünümü">
          <Btn active={!native} onClick={() => setView({ ...view, cur: 'try' })} title="Her ayın tutarı o ayın kur tahminiyle TRY'ye çevrilip toplanır">
            TRY göster
          </Btn>
          <Btn active={native} onClick={() => setView({ ...view, cur: 'native' })} title="Her kalem kendi para biriminde; para birimi bazında ayrı toplamlar (karıştırılmaz)">
            Planlanan para biriminden göster
          </Btn>
        </span>
        <span className="muted" style={{ marginLeft: 12 }}>Bütçe onayı:</span>
        <span className="seg" role="group" aria-label="Bütçe onayı süzgeci">
          {(['all', 'approved', 'unapproved'] as const).map((a) => (
            <Btn key={a} active={view.appr === a} onClick={() => setView({ ...view, appr: a })}>
              {APPR_LABEL[a]}
            </Btn>
          ))}
        </span>
        <Btn
          onClick={() => {
            downloadBlob(exportCostSummary(project, view), `${safeFileName(project.name)}-maliyet-ozeti.xlsx`, XLSX_MIME);
            notify('Seçili görünüm Excel\'e aktarıldı.');
          }}
        >
          ⬇ Bu görünümü Excel'e aktar
        </Btn>
      </div>
      {hasPhases && (
        <div className="row-gap cost-view-bar cost-phase-bar" role="group" aria-label="Faz süzgeci" data-testid="phase-bar">
          <span className="muted">Faz:</span>
          <span className="seg" role="group" aria-label="Faz seçimi">
            <Btn active={!phaseActive} onClick={() => setView({ ...view, phases: undefined })} title="Tüm fazlar (yeni faz değerleri otomatik dahil olur)">
              Tümü
            </Btn>
          </span>
          {allPhases.map((v) => (
            <label key={v || '_none'} className={`phase-chip ${phSel?.has(v) ? 'on' : ''}`} title={`${phaseLabel(v)} kalemlerini dahil et / çıkar`}>
              <input type="checkbox" checked={phSel ? phSel.has(v) : true} onChange={(e) => togglePhase(v, e.target.checked)} /> {phaseLabel(v)}{' '}
              <button className="link-btn phase-only" title={`Yalnız ${phaseLabel(v)}`} onClick={(e) => { e.preventDefault(); onlyPhase(v); }}>
                yalnız
              </button>
            </label>
          ))}
        </div>
      )}
      <p className="muted cost-fx-note" data-testid="fx-note">
        {note}
      </p>

      <div className="kpis">
        <div className="kpi">
          <div className="l">Toplam plan {native ? '' : `(${tables[0]?.currency ?? 'TRY'})`}</div>
          <div className="v">{tables.map((t) => <div key={t.currency} data-cur={t.currency}>{fmt(t.total.planned)}{native ? ` ${t.currency}` : ''}</div>)}</div>
        </div>
        <div className="kpi">
          <div className="l">İşçilik</div>
          <div className="v">{tables.map((t) => <div key={t.currency}>{fmt(t.total.labor)}{native ? ` ${t.currency}` : ''}</div>)}</div>
        </div>
        <div className="kpi">
          <div className="l">Masraf</div>
          <div className="v">{tables.map((t) => <div key={t.currency}>{fmt(t.total.expense)}{native ? ` ${t.currency}` : ''}</div>)}</div>
        </div>
        <div className="kpi">
          <div className="l">Aylara dağıtılan</div>
          <div className="v">{tables.map((t) => <div key={t.currency}>{fmt(t.total.monthly)}{native ? ` ${t.currency}` : ''}</div>)}</div>
          {tables.map((t) => {
            const d = t.total.monthly - t.total.planned;
            return Math.abs(d) > 0.01 ? <div key={t.currency} className="warn">Plandan {fmt(Math.abs(d))} {native ? t.currency + ' ' : ''}{d > 0 ? 'fazla' : 'eksik'}</div> : null;
          })}
        </div>
      </div>
      {!tables.length || tables.every((t) => t.total.planned === 0 && t.total.monthly === 0) ? <p className="muted">Seçili görünümde{filterText ? ` (“${filterText}”)` : ''} tutar yok. Birim ücretler girilmediyse işçilik maliyeti 0 görünür.</p> : null}

      {fxBy.root.length > 0 && (
        <details className="cost-fx-detail" open={fxBy.root.some((l) => l.currency !== project.baseCurrency)}>
          <summary>
            <b>Kur dökümü</b> — planlanan para birimi → TRY karşılığı (toplam)
          </summary>
          <table className="grid" data-testid="fx-breakdown" style={{ marginTop: 6, maxWidth: 640 }}>
            <thead>
              <tr>
                <th>PB</th>
                <th className="num">Planlanan tutar</th>
                <th className="num">Ort. kur</th>
                <th className="num">TRY karşılığı</th>
              </tr>
            </thead>
            <tbody>
              {fxBy.root.map((l) => (
                <tr key={l.currency} data-cur={l.currency}>
                  <td>{l.currency}</td>
                  <td className="num">{fmt(l.native)}</td>
                  <td className="num">{l.currency === 'TRY' ? '—' : fmt(l.rate, 4)}</td>
                  <td className="num">{fmt(l.base)}</td>
                </tr>
              ))}
              <tr className="sum-row">
                <td colSpan={3}>
                  <b>Toplam (TRY)</b>
                </td>
                <td className="num">
                  <b>{fmt(fxBy.root.reduce((s, l) => s + l.base, 0))}</b>
                </td>
              </tr>
            </tbody>
          </table>
          <p className="muted" style={{ marginTop: 4 }}>
            Ort. kur = tutarın aylara dağılımına göre ağırlıklandırılmış aylık kur; kur tablosunda olmayan ayda ilk/son tanımlı kur (yoksa sabit kur) kullanılır. WBS satırlarının üzerine gelince o satırın dökümü görünür.
          </p>
        </details>
      )}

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

      <ApprovalSummary />

      {hasPhases && (
        <div data-testid="phase-breakdown">
          <h3>Faz kırılımı{filterText ? ` (${filterText})` : ''}</h3>
          <table className="grid" style={{ maxWidth: 640 }}>
            <thead>
              <tr>
                <th>Faz</th>
                <th>PB</th>
                <th className="num">İşçilik</th>
                <th className="num">Masraf</th>
                <th className="num">Toplam</th>
              </tr>
            </thead>
            <tbody>
              {phaseRows.flatMap((r) =>
                r.totals.map((t, i) => (
                  <tr key={r.phase + t.currency} data-phase={r.phase} data-cur={t.currency}>
                    <td>{i === 0 ? r.label : ''}</td>
                    <td>{t.currency}</td>
                    <td className="num">{fmtZ(t.labor)}</td>
                    <td className="num">{fmtZ(t.expense)}</td>
                    <td className="num"><b>{fmtZ(t.planned)}</b></td>
                  </tr>
                )),
              )}
              {tables.map((t) => (
                <tr key={'sum' + t.currency} className="sum-row" data-cur={t.currency}>
                  <td>Toplam</td>
                  <td>{t.currency}</td>
                  <td className="num">{fmtZ(t.total.labor)}</td>
                  <td className="num">{fmtZ(t.total.expense)}</td>
                  <td className="num"><b>{fmtZ(t.total.planned)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tables.map((t) => {
        const shown = visibleCostRows(t.rows, view, phaseActive);
        return (
        <div key={t.currency}>
          <h3>WBS bazında roll-up ({t.currency}{filterText ? ' · ' + filterText : ''})</h3>
          {native && (
            <p className="muted" style={{ margin: '0 0 4px' }}>
              Bu tablo yalnızca <b>{t.currency}</b> cinsinden girilen kalemleri gösterir (çevrilmemiş). Diğer para birimleri kendi tablolarındadır; hepsinin TRY karşılığı için “TRY göster”i seçin.
            </p>
          )}
          {(view.q || phaseActive) && (
            <p className="muted" style={{ margin: '0 0 4px' }}>
              {shown.length}/{t.rows.length} WBS satırı gösteriliyor{phaseActive ? ' (seçili fazlarda tutarı olmayanlar gizlendi)' : ''}.{' '}
              {view.q && <button className="link-btn" onClick={() => setView({ ...view, q: undefined })}>Metin süzgecini temizle</button>}
            </p>
          )}
          <table className="grid" data-cur={t.currency}>
            <thead>
              <tr>
                <th>
                  WBS
                  <HeadFilter label="WBS / Tanım" active={!!view.q}>
                    <input className="flt-text" autoFocus placeholder="WBS kodu veya tanım içerir…" aria-label="WBS veya tanım içerir" value={view.q ?? ''} onChange={(e) => setView({ ...view, q: e.target.value || undefined })} />
                    <button className="btn ghost" disabled={!view.q} onClick={() => setView({ ...view, q: undefined })}>Temizle</button>
                  </HeadFilter>
                </th>
                <th>
                  Tanım
                  <HeadFilter label="Tanım" active={!!view.q}>
                    <input className="flt-text" placeholder="WBS kodu veya tanım içerir…" aria-label="Tanım içerir" value={view.q ?? ''} onChange={(e) => setView({ ...view, q: e.target.value || undefined })} />
                    <button className="btn ghost" disabled={!view.q} onClick={() => setView({ ...view, q: undefined })}>Temizle</button>
                  </HeadFilter>
                </th>
                {hasPhases && (
                  <th>
                    Faz
                    <HeadFilter label="Faz" active={phaseActive}>
                      {allPhases.map((v) => (
                        <label key={v || '_none'} className="flt-one">
                          <input type="checkbox" checked={phSel ? phSel.has(v) : true} onChange={(e) => togglePhase(v, e.target.checked)} /> {phaseLabel(v)}
                        </label>
                      ))}
                      <button className="btn ghost" disabled={!phaseActive} onClick={() => setView({ ...view, phases: undefined })}>Tümünü seç</button>
                    </HeadFilter>
                  </th>
                )}
                <th className="num">İşçilik</th>
                <th className="num">Masraf</th>
                <th className="num">Toplam plan</th>
                <th className="num">Aylara dağıtılan</th>
                <th className="num">Fark</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const d = r.monthly - r.planned;
                const det = native ? [] : (fxBy.rows.get(r.id) ?? []);
                const tip = det.length ? `Kur dökümü:\n${det.map((l) => fxLineText(l, t.currency)).join('\n')}` : undefined;
                const fz = [...(fxBy.phases.get(r.id) ?? [])].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'tr', { numeric: true })));
                return (
                  <tr key={r.id} className={r.depth === 0 ? 'wbs-row' : ''}>
                    <td style={{ paddingLeft: 6 + r.depth * 14 }}>{r.code}</td>
                    <td>{r.name}</td>
                    {hasPhases && <td className="phase-cell" data-testid="wbs-phases">{fz.map(phaseLabel).join(', ')}</td>}
                    <td className="num" title={tip}>{fmtZ(r.labor)}</td>
                    <td className="num" title={tip}>{fmtZ(r.expense)}</td>
                    <td className="num" title={tip}>
                      <b>{fmtZ(r.planned)}</b>
                      {det.some((l) => l.currency !== t.currency) && <span className="muted" aria-label="Kur dökümü var"> ⓘ</span>}
                    </td>
                    <td className="num">{fmtZ(r.monthly)}</td>
                    <td className={`num ${Math.abs(d) > 0.01 ? 'warn' : ''}`}>{Math.abs(d) > 0.01 ? fmt(d) : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        );
      })}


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

      {tables.map((t) => {
        const maxMonth = Math.max(1, ...t.total.months);
        return (
          <div key={t.currency} data-cur={t.currency}>
            <h3>Aylık maliyet ({t.currency}{filterText ? ' · ' + filterText : ''})</h3>
            <div className="chart">
              {months.map((m, i) => (
                <div key={m} className="bar-col" title={`${monthLabel(m)}: işçilik ${fmt(t.laborMonths[i])}, masraf ${fmt(t.expenseMonths[i])} ${t.currency}`}>
                  <div className="bar-stack">
                    <div style={{ height: `${(t.expenseMonths[i] / maxMonth) * 100}%`, background: 'var(--expense)' }} />
                    <div style={{ height: `${(t.laborMonths[i] / maxMonth) * 100}%`, background: 'var(--labor)' }} />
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
                  {visibleCostRows(t.rows, view, phaseActive).map((r) => (
                    <tr key={r.id} className={r.depth === 0 ? 'wbs-row' : ''}>
                      <td className="sticky" style={{ paddingLeft: 6 + r.depth * 14 }}>
                        {r.code ? `${r.code} ` : ''}
                        {r.name}
                      </td>
                      {r.months.map((v, i) => (
                        <td key={i} className="num">
                          {fmtZ(v)}
                        </td>
                      ))}
                      <td className="num">
                        <b>{fmtZ(r.months.reduce((a, b) => a + b, 0))}</b>
                      </td>
                    </tr>
                  ))}
                  <tr className="sum-row">
                    <td className="sticky">İşçilik</td>
                    {t.laborMonths.map((v, i) => (
                      <td key={i} className="num">
                        {fmtZ(v)}
                      </td>
                    ))}
                    <td className="num">{fmtZ(t.laborMonths.reduce((a, b) => a + b, 0))}</td>
                  </tr>
                  <tr className="sum-row">
                    <td className="sticky">Masraf</td>
                    {t.expenseMonths.map((v, i) => (
                      <td key={i} className="num">
                        {fmtZ(v)}
                      </td>
                    ))}
                    <td className="num">{fmtZ(t.expenseMonths.reduce((a, b) => a + b, 0))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}
