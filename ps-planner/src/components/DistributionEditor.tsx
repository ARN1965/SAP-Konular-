import { useMemo, useState } from 'react';
import type { CurveKind, Distribution, YearMonth } from '../types';
import { CURVE_LABEL, curveWeights, distributeLine, percentsOf, distributionMonths, evenSplit } from '../lib/calc';
import { paymentSummary } from '../lib/expenses';
import { addMonths, monthLabel, monthsBetween, ymOf } from '../lib/dates';
import { useStore } from '../store';
import { Btn, Modal, NumCell, fmt } from './ui';

interface Props {
  title: string;
  planned: number;
  /** Yalnız masraf satırları: miktar × birim fiyat. Periyodik (abonelik) dağıtımda her ödemenin tutarı. */
  payment?: number;
  currency: string;
  ownerId: string;
  distribution: Distribution;
  onSave: (d: Distribution) => void;
  onClose: () => void;
}

const EVERY_PRESETS = [1, 3, 6, 12];

export function DistributionEditor(props: Props) {
  const { project, cost } = useStore();
  const { planned, currency, ownerId, payment } = props;
  const canPeriodic = payment !== undefined;
  const current = useMemo(
    () => distributeLine(project, props.distribution, ownerId, props.distribution.mode === 'periodic' ? (payment ?? planned) : planned, cost.schedule),
    [project, props.distribution, ownerId, planned, payment, cost.schedule],
  );
  const curMonths = Object.keys(current).sort();
  const defStart = curMonths[0] ?? ymOf(project.startDate);
  const defEnd = curMonths[curMonths.length - 1] ?? defStart;

  const [mode, setMode] = useState<Distribution['mode']>(props.distribution.mode);
  const rangeOf = props.distribution.mode === 'even' || (props.distribution.mode === 'curve' && props.distribution.start && props.distribution.end) ? props.distribution : undefined;
  const [start, setStart] = useState<YearMonth>(rangeOf?.start ?? defStart);
  const [end, setEnd] = useState<YearMonth>(rangeOf?.end ?? defEnd);
  const curDist = props.distribution.mode === 'curve' ? props.distribution : undefined;
  const perDist = props.distribution.mode === 'periodic' ? props.distribution : undefined;
  const [every, setEvery] = useState<number>(perDist?.every ?? 12);
  const [followStart, setFollowStart] = useState<boolean>(perDist ? !perDist.start : true);
  const [payStart, setPayStart] = useState<YearMonth>(perDist?.start ?? defStart);
  const [countMode, setCountMode] = useState<'end' | 'n'>(perDist?.count !== undefined ? 'n' : 'end');
  const [count, setCount] = useState<number>(perDist?.count ?? 1);
  const [curve, setCurve] = useState<CurveKind>(curDist?.curve ?? 'bell');
  const [ownRange, setOwnRange] = useState<boolean>(!!(curDist?.start && curDist?.end));
  const [weights, setWeights] = useState<Record<YearMonth, number>>(curDist?.weights ? { ...curDist.weights } : {});
  const [manual, setManual] = useState<Record<YearMonth, number>>(props.distribution.mode === 'manual' ? { ...props.distribution.values } : { ...current });

  const endFix = end < start ? start : end;
  const draft: Distribution =
    mode === 'task'
      ? { mode: 'task' }
      : mode === 'periodic'
        ? { mode: 'periodic', every: Math.max(1, Math.round(every) || 1), ...(followStart ? {} : { start: payStart }), ...(countMode === 'n' ? { count: Math.max(1, Math.round(count) || 1) } : {}) }
        : mode === 'even'
          ? { mode: 'even', start, end: endFix }
          : mode === 'curve'
            ? { mode: 'curve', curve, ...(ownRange ? { start, end: endFix } : {}), ...(curve === 'custom' ? { weights } : {}) }
            : { mode: 'manual', values: manual };
  const curveMonths = mode === 'curve' ? distributionMonths(project, draft, ownerId, cost.schedule) : [];
  const weightSum = curveMonths.reduce((a, m) => a + (weights[m] ?? 0), 0);
  const result = distributeLine(project, draft, ownerId, mode === 'periodic' ? (payment ?? planned) : planned, cost.schedule);
  const total = Object.values(result).reduce((a, b) => a + b, 0);
  const diff = mode === 'periodic' ? 0 : Math.round((total - planned) * 100) / 100;
  const payMonths = Object.keys(result).length;

  const manualMonths = monthsBetween(start, endFix);

  const seedWeights = (kind: Exclude<CurveKind, 'custom'>) => {
    const parts = percentsOf(curveWeights(kind, curveMonths.length));
    setWeights(Object.fromEntries(curveMonths.map((m, i) => [m, parts[i]])));
  };
  const normalizeWeights = () => {
    const parts = percentsOf(curveMonths.map((m) => weights[m] ?? 0));
    setWeights(Object.fromEntries(curveMonths.map((m, i) => [m, parts[i]])));
  };
  const fillEven = () => {
    const parts = evenSplit(planned, manualMonths.length);
    setManual(Object.fromEntries(manualMonths.map((m, i) => [m, parts[i]])));
  };

  return (
    <Modal
      title={props.title}
      onClose={props.onClose}
      width={620}
      footer={
        <>
          <Btn onClick={props.onClose}>Vazgeç</Btn>
          <Btn
            kind="primary"
            onClick={() => {
              if (mode === 'manual') {
                const values: Record<YearMonth, number> = {};
                for (const [k, v] of Object.entries(manual)) if (v) values[k] = v;
                props.onSave({ mode: 'manual', values });
              } else props.onSave(draft);
              props.onClose();
            }}
          >
            Uygula
          </Btn>
        </>
      }
    >
      <p className="muted">
        {mode === 'periodic' && payment !== undefined ? (
          <>Her ödeme (miktar × birim fiyat): <b>{fmt(payment)} {currency}</b></>
        ) : (
          <>Planlanan tutar: <b>{fmt(planned)} {currency}</b></>
        )}
      </p>
      <div className="radio-col">
        <label>
          <input type="radio" checked={mode === 'task'} onChange={() => setMode('task')} /> Task tarihlerine göre otomatik (eşit)
        </label>
        <label>
          <input type="radio" checked={mode === 'even'} onChange={() => setMode('even')} /> Seçtiğim aylara eşit dağıt
        </label>
        <label>
          <input type="radio" checked={mode === 'curve'} onChange={() => setMode('curve')} /> Eğri ile dağıt (ön/arka yüklü, çan, S, özel yüzdeler)
        </label>
        {canPeriodic && (
          <label>
            <input type="radio" checked={mode === 'periodic'} onChange={() => setMode('periodic')} /> Periyodik / yinelenen ödeme (abonelik, yıllık lisans…)
          </label>
        )}
        <label>
          <input type="radio" checked={mode === 'manual'} onChange={() => setMode('manual')} /> Aylık tutarları elle gireceğim
        </label>
      </div>
      {mode === 'periodic' && (
        <div className="periodic-box" data-testid="periodic-box">
          <div className="row-gap" style={{ margin: '8px 0' }}>
            <label>
              Her{' '}
              <select
                value={EVERY_PRESETS.includes(every) ? String(every) : 'x'}
                onChange={(e) => setEvery(e.target.value === 'x' ? (EVERY_PRESETS.includes(every) ? 2 : every) : Number(e.target.value))}
                aria-label="Ödeme periyodu"
              >
                {EVERY_PRESETS.map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? 'ay' : n === 12 ? '12 ayda (yıllık)' : `${n} ayda`}
                  </option>
                ))}
                <option value="x">Başka…</option>
              </select>
            </label>
            {!EVERY_PRESETS.includes(every) && (
              <label>
                <input type="number" min={1} max={120} value={every} style={{ width: 60 }} onChange={(e) => setEvery(Math.max(1, Math.round(Number(e.target.value) || 1)))} aria-label="Ödeme periyodu (ay)" /> ayda bir
              </label>
            )}
            <Btn onClick={() => { setCountMode('n'); setCount(1); }}>Tek seferlik</Btn>
          </div>
          <div className="row-gap" style={{ margin: '8px 0' }}>
            <label>
              <input type="checkbox" checked={followStart} onChange={(e) => setFollowStart(e.target.checked)} /> İlk ödeme task/WBS başlangıç ayında (tarih değişince izler)
            </label>
            {!followStart && (
              <label>
                İlk ödeme ayı <input type="month" value={payStart} onChange={(e) => e.target.value && setPayStart(e.target.value)} />
              </label>
            )}
          </div>
          <div className="row-gap" style={{ margin: '8px 0' }}>
            <label>
              <input type="radio" checked={countMode === 'end'} onChange={() => setCountMode('end')} /> Task/WBS bitişine kadar
            </label>
            <label>
              <input type="radio" checked={countMode === 'n'} onChange={() => setCountMode('n')} /> Sabit ödeme sayısı
            </label>
            {countMode === 'n' && <input type="number" min={1} max={600} value={count} style={{ width: 60 }} onChange={(e) => setCount(Math.max(1, Math.round(Number(e.target.value) || 1)))} aria-label="Ödeme sayısı" />}
          </div>
          <p className="periodic-sum" data-testid="periodic-sum">
            <b>{paymentSummary(payment ?? 0, payMonths, currency, fmt)}</b>
          </p>
        </div>
      )}
      {mode === 'curve' && (
        <div className="row-gap" style={{ margin: '8px 0' }}>
          <label>
            Eğri{' '}
            <select value={curve} onChange={(e) => setCurve(e.target.value as CurveKind)}>
              {(Object.keys(CURVE_LABEL) as CurveKind[]).map((k) => (
                <option key={k} value={k}>
                  {CURVE_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input type="checkbox" checked={!ownRange} onChange={(e) => setOwnRange(!e.target.checked)} /> Task/WBS tarih aralığını izle
          </label>
        </div>
      )}
      {(mode === 'even' || mode === 'manual' || (mode === 'curve' && ownRange)) && (
        <div className="row-gap" style={{ margin: '8px 0' }}>
          <label>
            İlk ay <input type="month" value={start} onChange={(e) => e.target.value && setStart(e.target.value)} />
          </label>
          <label>
            Son ay <input type="month" value={end} onChange={(e) => e.target.value && setEnd(e.target.value)} />
          </label>
          {mode === 'manual' && <Btn onClick={fillEven}>Seçili aralığa eşit doldur</Btn>}
          {mode === 'manual' && <Btn onClick={() => setManual({})}>Temizle</Btn>}
        </div>
      )}
      {mode === 'curve' && curve === 'custom' && (
        <div className="dist-grid" style={{ marginBottom: 6 }}>
          {curveMonths.map((m) => (
            <div key={m} className="dist-item">
              <span>{monthLabel(m)} %</span>
              <NumCell value={weights[m] ?? 0} decimals={2} onCommit={(v) => setWeights((x) => ({ ...x, [m]: v }))} />
            </div>
          ))}
        </div>
      )}
      {mode === 'curve' && curve === 'custom' && (
        <div className="row-gap" style={{ margin: '4px 0 8px' }}>
          <span className={Math.abs(weightSum - 100) > 0.005 ? 'warn' : 'muted'}>Yüzde toplamı: <b>{fmt(weightSum)}%</b>{Math.abs(weightSum - 100) > 0.005 && ' (100 olmalı — aksi halde oranlanır)'}</span>
          <Btn onClick={normalizeWeights}>%100'e oranla</Btn>
          <Btn onClick={() => seedWeights('bell')}>Çandan doldur</Btn>
          <Btn onClick={() => seedWeights('s')}>S'den doldur</Btn>
          <Btn onClick={() => seedWeights('front')}>Ön yüklüden doldur</Btn>
          <Btn onClick={() => seedWeights('back')}>Arka yüklüden doldur</Btn>
        </div>
      )}
      <div className="dist-grid">
        {mode === 'manual'
          ? manualMonths.map((m) => (
              <div key={m} className="dist-item">
                <span>{monthLabel(m)}</span>
                <NumCell value={manual[m] ?? 0} onCommit={(v) => setManual((x) => ({ ...x, [m]: v }))} />
              </div>
            ))
          : Object.keys(result)
              .sort()
              .map((m) => (
                <div key={m} className="dist-item">
                  <span>{monthLabel(m)}</span>
                  <span className="num">{fmt(result[m])}</span>
                </div>
              ))}
      </div>
      {mode === 'manual' && Object.keys(manual).some((m) => !manualMonths.includes(m) && manual[m]) && (
        <p className="warn">Not: seçili ay aralığı dışında kalan tutarlar da korunur ({Object.keys(manual).filter((m) => !manualMonths.includes(m) && manual[m]).map(monthLabel).join(', ')}).</p>
      )}
      <p className={Math.abs(diff) > 0.01 ? 'warn' : 'muted'}>
        Dağıtılan toplam: <b>{fmt(total)} {currency}</b>
        {Math.abs(diff) > 0.01 && ` — plan tutarından ${fmt(Math.abs(diff))} ${diff > 0 ? 'fazla' : 'eksik'}`}
      </p>
      {mode === 'manual' && (
        <Btn onClick={() => setEnd(addMonths(end < start ? start : end, 1))} className="ghost">
          + Ay ekle
        </Btn>
      )}
    </Modal>
  );
}
