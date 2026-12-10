import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { uid, rootNode } from '../lib/tree';
import { computeLoad, effectiveRate } from '../lib/calc';
import { CURRENCIES } from '../types';
import { fromDayNum, isWorkday, monthShort, toDayNum } from '../lib/dates';
import { Btn, NumCell, SelectCell, TextCell, fmt } from './ui';
import { PLACEHOLDER_RESOURCE, applyBulkRate, workByResource } from '../lib/wages';

interface Bucket {
  label: string;
  sub: string;
  from: number;
  to: number;
}

function makeBuckets(min: number, max: number, mode: 'week' | 'month'): Bucket[] {
  const out: Bucket[] = [];
  if (mode === 'month') {
    const d0 = new Date(min * 86400000);
    let y = d0.getUTCFullYear();
    let m = d0.getUTCMonth();
    for (;;) {
      const from = Math.round(Date.UTC(y, m, 1) / 86400000);
      const to = Math.round(Date.UTC(y, m + 1, 1) / 86400000) - 1;
      out.push({ label: monthShort(m + 1), sub: String(y), from, to });
      if (to >= max) break;
      m++;
      if (m > 11) {
        m = 0;
        y++;
      }
    }
  } else {
    let from = min - ((((min + 3) % 7) + 7) % 7);
    while (from <= max) {
      out.push({ label: fromDayNum(from).slice(8) + '.' + fromDayNum(from).slice(5, 7), sub: fromDayNum(from).slice(0, 4), from, to: from + 6 });
      from += 7;
    }
  }
  return out;
}

/** Toplu ücret girişi: ücretler bir kez girilince kaynağa bağlı tüm Work satırlarına (ve maliyete) yansır. */
function BulkWagePanel() {
  const { project, update } = useStore();
  const [rate, setRate] = useState<number | undefined>(undefined);
  const [scope, setScope] = useState<'zero' | 'all'>('zero');
  const work = useMemo(() => workByResource(project), [project]);
  const real = project.resources.filter((r) => r.id !== PLACEHOLDER_RESOURCE);
  const zero = real.filter((r) => effectiveRate(project, r).rate <= 0);
  if (!real.length) return null;
  return (
    <>
      <h3>Toplu ücret girişi</h3>
      <p className="muted">
        Saatlik ücret kaynak bazında girilir ve o kaynağa atanmış tüm Work satırlarına yansır. Şu an ücreti girilmemiş kaynak: <b>{zero.length}</b> / {real.length}.
      </p>
      <div className="row-gap">
        <label>
          Saatlik ücret{' '}
          <span style={{ display: 'inline-block', width: 110 }}>
            <NumCell value={rate} min={0} onCommit={(v) => setRate(v)} />
          </span>
        </label>
        <SelectCell
          value={scope}
          options={[
            { value: 'zero', label: 'Yalnız ücreti girilmemişlere' },
            { value: 'all', label: 'Tüm kaynaklara' },
          ]}
          onChange={(v) => setScope(v as 'zero' | 'all')}
        />
        <Btn kind="primary" disabled={!rate} onClick={() => update((p) => applyBulkRate(p, { rate: rate ?? 0, onlyZero: scope === 'zero' }))}>
          Uygula
        </Btn>
      </div>
      <table className="grid" style={{ marginTop: 8 }}>
        <thead>
          <tr>
            <th>Kaynak</th>
            <th className="num">Work (saat)</th>
            <th className="num">Satır</th>
            <th className="num">Saatlik ücret</th>
            <th className="num">Tutar</th>
          </tr>
        </thead>
        <tbody>
          {real.map((r) => {
            const w = work.get(r.id);
            const er = effectiveRate(project, r).rate;
            return (
              <tr key={r.id}>
                <td>{r.name}</td>
                <td className="num">{fmt(w?.hours ?? 0, 1)}</td>
                <td className="num">{w?.lines ?? 0}</td>
                <td style={{ width: 130 }}>
                  <NumCell value={er || undefined} min={0} onCommit={(v) => update((p) => applyBulkRate(p, { rate: v, resourceIds: [r.id] }))} />
                </td>
                <td className="num">{fmt((w?.hours ?? 0) * er)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

export function ResourcesView() {
  const { project, cost, update, select, setTab } = useStore();
  const [mode, setMode] = useState<'week' | 'month'>('month');
  const root = rootNode(project)!;
  const load = useMemo(() => computeLoad(project, cost.schedule), [project, cost.schedule]);
  const sp = cost.schedule.get(root.id);
  const buckets = useMemo(() => (sp ? makeBuckets(toDayNum(sp.start), toDayNum(sp.end), mode) : []), [sp, mode]);

  const usedType = (id: string) => project.resources.some((r) => r.laborTypeId === id);
  const usedRes = (id: string) => project.laborLines.filter((l) => l.resourceId === id).length;

  return (
    <div className="page">
      <h2>Kaynaklar (Personel)</h2>
      <p className="lead">İşçilik türlerini (P1/P2/P3 …) ve saatlik ücretlerini tanımlayın, sonra personeli bu türlere bağlayın. Task'lara kaynak atamasını Plan sekmesindeki detay panelinden yaparsınız.</p>

      <h3>İşçilik türleri</h3>
      <table className="grid">
        <thead>
          <tr>
            <th>Kod</th>
            <th>Ad</th>
            <th className="num">Saatlik ücret</th>
            <th>Para birimi</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {project.laborTypes.map((t) => (
            <tr key={t.id}>
              <td style={{ width: 90 }}>
                <TextCell value={t.code} onCommit={(v) => update((p) => ({ ...p, laborTypes: p.laborTypes.map((x) => (x.id === t.id ? { ...x, code: v } : x)) }))} />
              </td>
              <td style={{ width: 220 }}>
                <TextCell value={t.name} onCommit={(v) => update((p) => ({ ...p, laborTypes: p.laborTypes.map((x) => (x.id === t.id ? { ...x, name: v } : x)) }))} />
              </td>
              <td style={{ width: 120 }}>
                <NumCell value={t.hourlyRate} min={0} onCommit={(v) => update((p) => ({ ...p, laborTypes: p.laborTypes.map((x) => (x.id === t.id ? { ...x, hourlyRate: v } : x)) }))} />
              </td>
              <td style={{ width: 90 }}>
                <SelectCell value={t.currency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(v) => update((p) => ({ ...p, laborTypes: p.laborTypes.map((x) => (x.id === t.id ? { ...x, currency: v } : x)) }))} />
              </td>
              <td>
                <Btn kind="ghost" disabled={usedType(t.id)} title={usedType(t.id) ? 'Personele bağlı: önce personeli başka türe alın' : 'Sil'} onClick={() => update((p) => ({ ...p, laborTypes: p.laborTypes.filter((x) => x.id !== t.id) }))}>
                  🗑
                </Btn>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ marginTop: 6 }}>
        <Btn onClick={() => update((p) => ({ ...p, laborTypes: [...p.laborTypes, { id: uid('lt'), code: `P${p.laborTypes.length + 1}`, name: 'Yeni işçilik türü', hourlyRate: 0, currency: p.baseCurrency }] }))}>+ İşçilik türü ekle</Btn>
      </div>

      <BulkWagePanel />

      <h3>Personel</h3>
      <table className="grid">
        <thead>
          <tr>
            <th>Ad</th>
            <th>İşçilik türü</th>
            <th className="num">Özel saatlik ücret</th>
            <th className="num">Geçerli ücret</th>
            <th className="num">Günlük kapasite (saat)</th>
            <th className="num">Atanan toplam work (saat)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {project.resources.map((r) => {
            const er = effectiveRate(project, r);
            return (
              <tr key={r.id}>
                <td style={{ width: 200 }}>
                  <TextCell value={r.name} onCommit={(v) => update((p) => ({ ...p, resources: p.resources.map((x) => (x.id === r.id ? { ...x, name: v } : x)) }))} />
                </td>
                <td style={{ width: 200 }}>
                  <SelectCell value={r.laborTypeId} options={project.laborTypes.map((t) => ({ value: t.id, label: `${t.code} – ${t.name}` }))} onChange={(v) => update((p) => ({ ...p, resources: p.resources.map((x) => (x.id === r.id ? { ...x, laborTypeId: v } : x)) }))} />
                </td>
                <td style={{ width: 130 }}>
                  <NumCell
                    value={r.rateOverride}
                    min={0}
                    title="Boş bırakırsanız işçilik türünün ücreti kullanılır"
                    onCommit={(v) => update((p) => ({ ...p, resources: p.resources.map((x) => (x.id === r.id ? { ...x, rateOverride: v || undefined } : x)) }))}
                  />
                </td>
                <td className="num">
                  {fmt(er.rate)} {er.currency}
                </td>
                <td style={{ width: 130 }}>
                  <NumCell value={r.hoursPerDay} min={0} max={24} onCommit={(v) => update((p) => ({ ...p, resources: p.resources.map((x) => (x.id === r.id ? { ...x, hoursPerDay: v } : x)) }))} />
                </td>
                <td className="num">{fmt(load.get(r.id)?.totalHours ?? 0)}</td>
                <td>
                  <Btn
                    kind="ghost"
                    title="Sil"
                    onClick={() => {
                      const n = usedRes(r.id);
                      if (n && !window.confirm(`${r.name} için ${n} atama satırı var; personelle birlikte silinecek. Devam edilsin mi?`)) return;
                      update((p) => ({ ...p, resources: p.resources.filter((x) => x.id !== r.id), laborLines: p.laborLines.filter((l) => l.resourceId !== r.id) }));
                    }}
                  >
                    🗑
                  </Btn>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div style={{ marginTop: 6 }}>
        <Btn
          kind="primary"
          onClick={() =>
            update((p) => ({
              ...p,
              resources: [...p.resources, { id: uid('r'), name: `Personel${p.resources.length + 1}`, laborTypeId: p.laborTypes[0]?.id ?? '', hoursPerDay: 8 }],
            }))
          }
        >
          + Personel ekle
        </Btn>
      </div>

      <h3>
        Kaynak yükü{' '}
        <span className="seg" style={{ marginLeft: 8 }}>
          <Btn active={mode === 'month'} onClick={() => setMode('month')}>
            Aylık
          </Btn>
          <Btn active={mode === 'week'} onClick={() => setMode('week')}>
            Haftalık
          </Btn>
        </span>
      </h3>
      <p className="muted">
        Atanan work saatleri, task'ın iş günlerine eşit yayılır. Hücre: planlanan saat (kapasiteye oranı). <span className="legend" style={{ background: '#fecaca' }}>Kırmızı</span> = aşırı yükleme (&gt; %100),{' '}
        <span className="legend" style={{ background: '#fde68a' }}>sarı</span> = %85–100.
      </p>
      {project.resources.length === 0 || !buckets.length ? (
        <p className="muted">Gösterilecek yük yok.</p>
      ) : (
        <div className="load-wrap">
          <table className="grid load">
            <thead>
              <tr>
                <th className="sticky" style={{ minWidth: 170 }}>
                  Personel
                </th>
                {buckets.map((b) => (
                  <th key={b.from} className="num" title={`${fromDayNum(b.from)} – ${fromDayNum(b.to)}`}>
                    {b.label}
                    <div className="sub">{b.sub}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {project.resources.map((r) => {
                const rl = load.get(r.id)!;
                return (
                  <tr key={r.id}>
                    <td className="sticky">{r.name}</td>
                    {buckets.map((b) => {
                      let hours = 0;
                      let cap = 0;
                      for (let n = b.from; n <= b.to; n++) {
                        hours += rl.days.get(n) ?? 0;
                        if (isWorkday(n, project.calendar)) cap += r.hoursPerDay;
                      }
                      const ratio = cap ? hours / cap : hours ? 9 : 0;
                      const bg = !hours ? undefined : ratio > 1.0001 ? '#fecaca' : ratio >= 0.85 ? '#fde68a' : `rgba(59,130,246,${0.1 + ratio * 0.35})`;
                      return (
                        <td key={b.from} className="num load-cell" style={{ background: bg }} title={`${fmt(hours)} saat / kapasite ${fmt(cap)} saat`}>
                          {hours ? (
                            <>
                              {fmt(hours, 0)}
                              <span className="sub"> {Math.round(ratio * 100)}%</span>
                            </>
                          ) : (
                            ''
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted" style={{ marginTop: 8 }}>
        <button
          className="link"
          onClick={() => {
            select(root.id);
            setTab('plan');
          }}
        >
          Plan sekmesine git
        </button>
      </p>
    </div>
  );
}
