import { useMemo, useState } from 'react';
import { addTimesheetTask, dayHoursOf, defaultMonthFor, fillSuggestions, suggestPlan } from '../lib/timesheet';
import { useStore } from '../store';
import { addMonths, formatDateTR, fromDayNum, lastOfMonth, firstOfMonth, monthLabel, todayISO, toDayNum, weekday, ymOf } from '../lib/dates';
import { flatten, getNode } from '../lib/tree';
import {
  computeActuals,
  entriesOf,
  isHoliday,
  isLocked,
  limitOf,
  monthRows,
  outsideSpan,
  overrun,
  ownerRate,
  pasteHours,
  setHours,
  setLocked,
  setNote,
  toggleHoliday,
  type MonthRow,
} from '../lib/timesheet';
import { exportTimesheetXlsx } from '../lib/excel';
import { nodePath } from './shared';
import { useGridNav } from './gridNav';
import { Btn, DateCell, Empty, Modal, NumCell, SelectCell, TextCell, downloadBlob, fmt, parseNum, safeFileName } from './ui';

const DAY_NAMES = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const fmtH = (v: number) => (v ? String(Math.round(v * 100) / 100).replace('.', ',') : '');

/** Saat hücresi: boş = 0; Excel gibi yazılıp Enter/Tab ile onaylanır. */
function HourCell(props: { value: number; suggest?: number; onDismiss?: () => void; disabled?: boolean; className?: string; title?: string; ownerId: string; date: string; onCommit: (v: number) => void }) {
  const [v, setV] = useState(fmtH(props.value));
  const [focused, setFocused] = useState(false);
  if (!focused && v !== fmtH(props.value)) setV(fmtH(props.value));
  const commit = () => {
    setFocused(false);
    const t = v.trim();
    const n = t === '' ? 0 : parseNum(t);
    if (n === undefined || n < 0) {
      setV(fmtH(props.value));
      return;
    }
    if (n !== props.value) props.onCommit(n);
    else {
      setV(fmtH(props.value));
      if (n === 0 && props.suggest && t !== '') props.onDismiss?.();
    }
  };
  return (
    <input
      className={`cell num ${props.suggest && !v ? 'ts-sug ' : ''}${props.className ?? ''}`}
      value={v}
      placeholder={props.suggest && !props.disabled ? fmtH(props.suggest) : undefined}
      disabled={props.disabled}
      title={props.title}
      inputMode="decimal"
      data-owner={props.ownerId}
      data-date={props.date}
      onFocus={(e) => {
        setFocused(true);
        e.target.select();
      }}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setV(fmtH(props.value));
          setFocused(false);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/** Timesheet: personelin planlandığı WBS+task'lara günlük saat girişi; yönetici ay özeti ve CATS aktarımı. */
export function TimesheetView() {
  const { project, cost, update, notify, undo, redo } = useStore();
  const [mode, setMode] = useState<'entry' | 'manager'>('entry');
  const [resPick, setResPick] = useState('');
  const [monthPick, setMonthPick] = useState('');
  const [extra, setExtra] = useState<string[]>([]);
  const [addPick, setAddPick] = useState('');
  const [sel, setSel] = useState<{ ownerId: string; date: string } | null>(null);
  const [showSug, setShowSug] = useState(true);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [newTask, setNewTask] = useState<{ wbsId: string; newWbs: boolean; wbsName: string; name: string; start: string; end: string } | null>(null);

  const actuals = useMemo(() => computeActuals(project), [project]);
  const tree = useMemo(() => flatten(project, true), [project]);
  const resources = project.resources;
  const resourceId = resources.some((r) => r.id === resPick) ? resPick : (resources[0]?.id ?? '');
  const resource = resources.find((r) => r.id === resourceId);
  const defaultMonth = (() => {
    const own = resourceId ? defaultMonthFor(project, cost.schedule, resourceId, todayISO()) : null;
    if (own) return own;
    const t = ymOf(todayISO());
    return cost.months.includes(t) || !cost.months.length ? t : cost.months[0];
  })();
  const ym = /^\d{4}-\d{2}$/.test(monthPick) ? monthPick : defaultMonth;
  const limit = limitOf(project);
  const days = useMemo(() => {
    const a = toDayNum(firstOfMonth(ym));
    const b = toDayNum(lastOfMonth(ym));
    return Array.from({ length: b - a + 1 }, (_, i) => fromDayNum(a + i));
  }, [ym]);

  const rows = useMemo(
    () => (resourceId ? monthRows(project, cost, actuals, resourceId, ym, extra.filter((k) => k.startsWith(`${resourceId}|`)).map((k) => k.split('|')[1])) : []),
    [project, cost, actuals, resourceId, ym, extra],
  );
  const locked = !!resourceId && isLocked(project, resourceId, ym);
  const hoursMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of entriesOf(project)) if (e.resourceId === resourceId) m.set(`${e.ownerId}|${e.date}`, e.hours);
    return m;
  }, [project, resourceId]);

  const dayHours = dayHoursOf(project);
  const sugResult = useMemo(() => {
    if (!resourceId || !showSug || locked) return null;
    return suggestPlan(project, cost.schedule, resourceId, ym, { skip: new Set(dismissed) });
  }, [project, cost.schedule, resourceId, ym, showSug, locked, dismissed]);
  const suggestions = sugResult?.hours ?? new Map<string, number>();
  const shortfall = [...(sugResult?.shortfall ?? new Map<string, number>())].filter(([id]) => rows.some((r) => r.ownerId === id));
  const suggestedTotal = [...suggestions.values()].reduce((a, b) => a + b, 0);

  const { tbodyRef, tableProps } = useGridNav({
    rowCount: rows.length,
    nCols: days.length,
    undo,
    redo,
    onPasteGrid: (grid, pos) => {
      const r = pasteHours(project, rows.map((x) => ({ resourceId, ownerId: x.ownerId })), days, grid, pos.r, pos.c);
      update(() => r.project);
      notify(
        `${r.applied} hücre yapıştırıldı.` +
          (r.invalid ? ` ${r.invalid} geçersiz değer atlandı.` : '') +
          (r.locked ? ` ${r.locked} hücre kilitli ayda olduğu için atlandı.` : '') +
          (r.outside ? ` ${r.outside} hücre tablo dışında kaldı.` : ''),
      );
    },
  });

  const commit = (ownerId: string, date: string, v: number) => {
    if (isLocked(project, resourceId, ymOf(date))) return notify('Bu ay gönderilmiş/kilitli: önce "Kilidi aç" deyin.');
    update((p) => setHours(p, resourceId, ownerId, date, v));
    if (v > 0 && outsideSpan(cost.schedule, ownerId, date)) notify(`Uyarı: ${formatDateTR(date)} tarihi bu task'ın planlanan tarih aralığı dışında.`);
    if (v > limit) notify(`Uyarı: tek bir gün için ${v} saat girdiniz (günlük limit ${limit}).`);
  };

  const dayTotal = (d: string) => actuals.byResDay.get(`${resourceId}|${d}`) ?? 0;
  const monthTotal = days.reduce((a, d) => a + dayTotal(d), 0);
  const monthCost = rows.reduce((a, r) => a + r.actualMonth * ownerRate(project, resourceId, r.ownerId).rate, 0);
  const plannedMonth = rows.reduce((a, r) => a + r.plannedMonth, 0);
  const cur = resource ? ownerRate(project, resource.id, rows[0]?.ownerId ?? '').currency : project.baseCurrency;
  const totalCost = rows.reduce((a, r) => a + r.cost, 0);

  const fillPlan = () => {
    const hasReal = rows.some((r) => !r.offPlan && days.some((d) => hoursMap.has(`${r.ownerId}|${d}`)));
    let overwrite = false;
    if (hasReal) overwrite = window.confirm('Bu ayda planlı satırlarda girilmiş saatler var.\nTamam = mevcut girişlerin ÜZERİNE YAZ (plana göre yeniden doldur)\nİptal = yalnızca boş günleri doldur');
    const r = fillSuggestions(project, cost.schedule, resourceId, ym, { skip: new Set(dismissed), overwrite });
    update(() => r.project);
    setDismissed([]);
    notify(
      r.applied
        ? `Plana göre ${r.applied} gün dolduruldu (günlük ${dayHours} sa).${r.replaced ? ` ${r.replaced} mevcut giriş değiştirildi.` : ''}`
        : 'Doldurulacak öneri yok (plan saati bitmiş, tatil/hafta sonu veya gün dolu).',
    );
  };
  const openNewTask = () => {
    const f = firstOfMonth(ym);
    setNewTask({ wbsId: tree.find((r) => r.node.kind === 'wbs' && r.node.parentId !== null)?.node.id ?? tree[0]?.node.id ?? '', newWbs: false, wbsName: '', name: '', start: f, end: fromDayNum(toDayNum(f) + 4) });
  };
  const saveNewTask = () => {
    if (!newTask) return;
    const res = addTimesheetTask(project, {
      resourceId,
      wbsId: newTask.wbsId,
      newWbsName: newTask.newWbs ? newTask.wbsName : undefined,
      parentWbsId: newTask.wbsId,
      taskName: newTask.name,
      start: newTask.start,
      end: newTask.end,
    });
    if ('error' in res) return notify(res.error);
    update(() => res.project);
    setNewTask(null);
    setMonthPick(ymOf(newTask.start));
    notify(`${newTask.newWbs ? 'Yeni WBS ve task' : 'Yeni task'} plana eklendi ve ${resource?.name} personeline atandı (plan: ${fmtH(res.workHours)} sa). Plan, Gantt, PS tablosu ve Maliyet ekranlarında görünür.`);
  };
  const goMonth = (n: number) => setMonthPick(addMonths(ym, n));
  const addOffPlan = () => {
    if (!addPick || !resourceId) return;
    if (rows.some((r) => r.ownerId === addPick)) return notify('Bu task zaten listede.');
    setExtra((x) => [...x, `${resourceId}|${addPick}`]);
    setAddPick('');
    notify('Plan dışı task eklendi: satır "Plan dışı" olarak işaretlenir.');
  };
  const selEntry = sel ? entriesOf(project).find((e) => e.resourceId === resourceId && e.ownerId === sel.ownerId && e.date === sel.date) : undefined;
  const lockAction = (rid: string, to: boolean) => {
    update((p) => setLocked(p, rid, ym, to));
    const nm = resources.find((r) => r.id === rid)?.name ?? '';
    notify(to ? `${nm} — ${monthLabel(ym)} timesheet'i gönderildi ve kilitlendi.` : `${nm} — ${monthLabel(ym)} kilidi açıldı.`);
  };
  const doExport = (month: boolean, rid?: string) => {
    const filter = { ...(month ? { month: ym } : {}), ...(rid ? { resourceId: rid } : {}) };
    downloadBlob(exportTimesheetXlsx(project, filter), `${safeFileName(project.name || 'proje')}-timesheet${month ? `-${ym}` : ''}.xlsx`, XLSX_MIME);
  };

  if (!resources.length)
    return (
      <div className="page" style={{ maxWidth: 'none' }}>
        <h2>Timesheet</h2>
        <Empty>Timesheet için önce Kaynaklar sekmesinden personel ekleyin ve Plan'da task'lara atayın.</Empty>
      </div>
    );

  const toolbar = (
    <div className="toolbar" style={{ marginBottom: 8 }}>
      <div className="seg" role="group" aria-label="Görünüm">
        <Btn kind={mode === 'entry' ? 'primary' : undefined} onClick={() => setMode('entry')}>
          Personel girişi
        </Btn>
        <Btn kind={mode === 'manager' ? 'primary' : undefined} onClick={() => setMode('manager')}>
          Yönetici özeti
        </Btn>
      </div>
      <span className="sep" />
      {mode === 'entry' && (
        <>
          <span>Personel:</span>
          <div style={{ width: 170 }}>
            <SelectCell value={resourceId} options={resources.map((r) => ({ value: r.id, label: r.name }))} onChange={setResPick} />
          </div>
        </>
      )}
      <span>Ay:</span>
      <Btn onClick={() => goMonth(-1)} title="Önceki ay">
        ◀
      </Btn>
      <input type="month" className="cell" style={{ width: 140 }} value={ym} onChange={(e) => e.target.value && setMonthPick(e.target.value)} aria-label="Ay" />
      <Btn onClick={() => goMonth(1)} title="Sonraki ay">
        ▶
      </Btn>
      <span className="sep" />
      <span title="Bir günlük toplam saat bunu aşarsa kırmızı uyarı verilir">Günlük limit:</span>
      <div style={{ width: 56 }}>
        <NumCell value={limit} min={1} max={24} onCommit={(v) => update((p) => ({ ...p, timesheetLimit: v }))} />
      </div>
    </div>
  );

  if (mode === 'manager') {
    const resRows = resources.map((r) => {
      const rs = monthRows(project, cost, actuals, r.id, ym);
      const sum = (f: (x: MonthRow) => number) => rs.reduce((a, x) => a + f(x), 0);
      return { r, rs, planM: sum((x) => x.plannedMonth), actM: sum((x) => x.actualMonth), planT: sum((x) => x.plannedTotal), actT: sum((x) => x.actualTotal), cost: sum((x) => x.cost) };
    });
    const grand = resRows.reduce((a, x) => ({ planM: a.planM + x.planM, actM: a.actM + x.actM, planT: a.planT + x.planT, actT: a.actT + x.actT }), { planM: 0, actM: 0, planT: 0, actT: 0 });
    return (
      <div className="page ps-page" style={{ maxWidth: 'none' }}>
        <h2>Timesheet — yönetici özeti</h2>
        <p className="lead">
          {monthLabel(ym)} ayı için personel × task matrisi: planlanan ve gerçekleşen saatler. Aylık gönderimleri buradan kilitleyebilir veya kilidi açabilirsiniz.
        </p>
        {toolbar}
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <Btn onClick={() => doExport(true)} title="Seçili ayın tüm personel kayıtları: Personel, WBS, Task, Tarih, Saat (SAP CATS'e yüklemeye uygun düz liste)">
            ⬇ Bu ayı Excel'e aktar (CATS)
          </Btn>
          <Btn onClick={() => doExport(false)}>⬇ Tüm timesheet'i aktar</Btn>
        </div>
        <div className="load-wrap" style={{ height: 'calc(100vh - 340px)', minHeight: 220 }}>
          <table className="grid pstable tstable">
            <thead>
              <tr>
                <th>Personel / WBS · Task</th>
                <th className="num">Plan (ay)</th>
                <th className="num">Gerçekleşen (ay)</th>
                <th className="num">Plan (toplam)</th>
                <th className="num">Gerçekleşen (toplam)</th>
                <th className="num">%</th>
                <th className="num">Gerçekleşen maliyet</th>
                <th>Durum</th>
              </tr>
            </thead>
            <tbody>
              {resRows.map(({ r, rs, planM, actM, planT, actT, cost: c }) => {
                const lk = isLocked(project, r.id, ym);
                const cu = ownerRate(project, r.id, '').currency;
                return [
                  <tr key={r.id} className="sum-row">
                    <td>{r.name}</td>
                    <td className="num">{fmtH(planM) || '0'}</td>
                    <td className="num">{fmtH(actM) || '0'}</td>
                    <td className="num">{fmtH(planT) || '0'}</td>
                    <td className="num">{fmtH(actT) || '0'}</td>
                    <td className="num">{planT ? `%${fmt((actT / planT) * 100, 0)}` : ''}</td>
                    <td className="num">
                      {fmt(c)} {cu}
                    </td>
                    <td>
                      {lk ? <span className="badge ts-locked">🔒 Gönderildi</span> : <span className="muted">Açık</span>}{' '}
                      {lk ? (
                        <Btn kind="ghost" onClick={() => lockAction(r.id, false)}>
                          Kilidi aç
                        </Btn>
                      ) : (
                        <Btn kind="ghost" onClick={() => lockAction(r.id, true)}>
                          Gönder/Kilitle
                        </Btn>
                      )}
                      <Btn kind="ghost" onClick={() => { setResPick(r.id); setMode('entry'); }}>
                        Aç
                      </Btn>
                    </td>
                  </tr>,
                  ...rs.map((x) => (
                    <tr key={`${r.id}|${x.ownerId}`} className="line-row">
                      <td style={{ paddingLeft: 22 }}>
                        {nodePath(project, x.ownerId)} {x.offPlan && <span className="badge ts-off">Plan dışı</span>}
                      </td>
                      <td className="num">{fmtH(x.plannedMonth)}</td>
                      <td className="num">{fmtH(x.actualMonth)}</td>
                      <td className="num">{fmtH(x.plannedTotal)}</td>
                      <td className="num">{fmtH(x.actualTotal)}</td>
                      <td className="num">{x.plannedTotal ? `%${fmt((x.actualTotal / x.plannedTotal) * 100, 0)}` : ''}</td>
                      <td className="num">{x.cost ? `${fmt(x.cost)} ${x.currency}` : ''}</td>
                      <td>{overrun(x.actualTotal, x.plannedTotal) && x.plannedTotal > 0 ? <span className="warn">⚠ Plan aşıldı</span> : ''}</td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
            <tfoot>
              <tr className="sum-row">
                <td>Toplam (tüm personel)</td>
                <td className="num">{fmtH(grand.planM) || '0'}</td>
                <td className="num">{fmtH(grand.actM) || '0'}</td>
                <td className="num">{fmtH(grand.planT) || '0'}</td>
                <td className="num">{fmtH(grand.actT) || '0'}</td>
                <td className="num">{grand.planT ? `%${fmt((grand.actT / grand.planT) * 100, 0)}` : ''}</td>
                <td />
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    );
  }

  const addOptions = tree.map((r) => ({ value: r.node.id, label: `${'\u2003'.repeat(r.depth)}${nodePath(project, r.node.id)}` }));

  return (
    <div className="page ps-page" style={{ maxWidth: 'none' }}>
      <h2>Timesheet</h2>
      <p className="lead">
        Personeli ve ayı seçin; planlandığı WBS/task satırlarına her gün için <b>harcanan saati</b> girin (Enter/Tab/ok tuşları, Excel'den çok hücreli yapıştırma). Gün başlığına tıklayarak o günü <b>resmi tatil</b> olarak işaretleyebilirsiniz. Ayı
        bitirince <b>Gönder/Kilitle</b> deyin.
      </p>
      {toolbar}
      <div className="toolbar" style={{ marginBottom: 8 }}>
        {locked ? (
          <>
            <span className="badge ts-locked">🔒 {monthLabel(ym)} gönderildi — salt okunur</span>
            <Btn onClick={() => lockAction(resourceId, false)}>Kilidi aç</Btn>
          </>
        ) : (
          <Btn kind="primary" onClick={() => lockAction(resourceId, true)} title="Ayı onaya gönderir; kilitli ayda giriş yapılamaz">
            Ayı gönder/kilitle
          </Btn>
        )}
        <span className="sep" />
        <span>Plan dışı iş:</span>
        <div style={{ width: 280 }}>
          <SelectCell value={addPick} options={addOptions} onChange={setAddPick} placeholder="— task seçin —" />
        </div>
        <Btn disabled={!addPick || locked} onClick={addOffPlan}>
          + Plan dışı task ekle
        </Btn>
        <span className="sep" />
        <span title="Plana göre doldur ve soluk öneriler bu günlük saatle hesaplanır">Saat/gün:</span>
        <div style={{ width: 56 }}>
          <NumCell value={dayHours} min={1} max={24} onCommit={(v) => update((p) => ({ ...p, timesheetDayHours: v }))} />
        </div>
        <Btn kind="primary" disabled={locked} onClick={fillPlan} title="Planlı task'ların tarih aralığındaki iş günlerine (hafta sonu/tatil hariç) günlük saat yazar; plan saati bitince durur">
          Plana göre doldur ({fmtH(dayHours)} sa/gün)
        </Btn>
        <Btn
          onClick={() => {
            setShowSug((s) => !s);
            setDismissed([]);
          }}
          title="Soluk (kaydedilmemiş) önerileri gizle/göster"
        >
          {showSug ? 'Önerileri temizle' : 'Önerileri göster'}
        </Btn>
        <span className="sep" />
        <Btn disabled={locked} onClick={openNewTask} title="Planda olmayan yeni bir WBS ve/veya task oluşturur, bu personele atar">
          + Yeni WBS / task
        </Btn>
        <span className="sep" />
        <Btn onClick={() => doExport(true, resourceId)} title="Bu personelin bu ayki kayıtları (CATS düz listesi)">
          ⬇ Excel'e aktar
        </Btn>
      </div>

      <div className="kpis" style={{ margin: '4px 0 8px' }}>
        <div className="kpi">
          <div className="v">{fmtH(monthTotal) || '0'} sa</div>
          <div className="l">{monthLabel(ym)} toplamı (planlanan {fmtH(plannedMonth) || '0'} sa)</div>
        </div>
        {suggestedTotal > 0 && (
          <div className="kpi">
            <div className="v ts-sug-text">{fmtH(suggestedTotal)} sa</div>
            <div className="l">Öneri (soluk hücreler, henüz kaydedilmedi; toplamlara dahil değil)</div>
          </div>
        )}
        <div className="kpi">
          <div className="v">
            {fmt(monthCost)} {cur}
          </div>
          <div className="l">Bu ay gerçekleşen maliyet (saat × saatlik ücret)</div>
        </div>
        <div className="kpi">
          <div className="v">
            {fmt(totalCost)} {cur}
          </div>
          <div className="l">Toplam gerçekleşen maliyet</div>
        </div>
      </div>

      {shortfall.length > 0 && (
        <div className="warn" style={{ margin: '8px 0', padding: '6px 10px', background: '#fff7e0', border: '1px solid #f0d890', borderRadius: 6 }}>
          ⚠ Task bitiş tarihine kadar plan saati tamamlanamıyor:{' '}
          {shortfall.map(([id, h]) => `${nodePath(project, id)} (kalan ${fmtH(h)} sa)`).join('; ')}
        </div>
      )}

      {rows.length === 0 ? (
        <Empty>
          {resource?.name} için bu ayda planlı task yok. Kaynağı Plan ekranında bir task'a atayın ya da yukarıdan "Plan dışı task ekle" deyin.
        </Empty>
      ) : (
        <div className="load-wrap" style={{ height: 'calc(100vh - 470px)', minHeight: 200 }}>
          <table className="grid pstable tstable" {...tableProps} onFocus={(e) => {
            const t = e.target as HTMLElement;
            if (t.dataset.owner) setSel({ ownerId: t.dataset.owner, date: t.dataset.date! });
          }}>
            <thead>
              <tr>
                <th className="sticky ts-first">WBS / Task</th>
                {days.map((d) => {
                  const n = toDayNum(d);
                  const wk = weekday(n) === 0 || weekday(n) === 6;
                  const hol = isHoliday(project, d);
                  return (
                    <th
                      key={d}
                      className={`num ts-day ${wk ? 'ts-wk' : ''} ${hol ? 'ts-hol' : ''}`}
                      title={`${formatDateTR(d)}${hol ? ' — resmi tatil (kaldırmak için tıklayın)' : ' — resmi tatil işaretlemek için tıklayın'}`}
                      onClick={() => update((p) => toggleHoliday(p, d))}
                      style={{ cursor: 'pointer' }}
                    >
                      {Number(d.slice(8))}
                      <div className="sub">{DAY_NAMES[weekday(n)]}</div>
                    </th>
                  );
                })}
                <th className="num">Ay toplamı</th>
                <th className="num">Plan (ay)</th>
                <th className="num">Plan (toplam)</th>
                <th className="num">Gerçekl. (toplam)</th>
                <th className="num">Kalan</th>
                <th className="num">%</th>
              </tr>
            </thead>
            <tbody ref={tbodyRef}>
              {rows.map((r) => {
                const rowTotal = days.reduce((a, d) => a + (hoursMap.get(`${r.ownerId}|${d}`) ?? 0), 0);
                const over = overrun(r.actualTotal, r.plannedTotal) && r.plannedTotal > 0;
                return (
                  <tr key={r.ownerId} className="line-row" data-owner-row={r.ownerId}>
                    <td className="sticky ts-first" title={nodePath(project, r.ownerId)}>
                      <span className="ts-name">{nodePath(project, r.ownerId)}</span>{' '}
                      {r.offPlan && (
                        <span className="badge ts-off" title="Bu personele bu task'ta işçilik planlanmamış">
                          Plan dışı
                        </span>
                      )}
                      {(getNode(project, r.ownerId) as { fromTimesheet?: boolean } | undefined)?.fromTimesheet && (
                        <span className="badge ts-new" title="Bu task Timesheet ekranından plana eklendi">
                          Timesheet'ten eklendi
                        </span>
                      )}
                    </td>
                    {days.map((d) => {
                      const n = toDayNum(d);
                      const wk = weekday(n) === 0 || weekday(n) === 6;
                      const v = hoursMap.get(`${r.ownerId}|${d}`) ?? 0;
                      const out = v > 0 && outsideSpan(cost.schedule, r.ownerId, d);
                      return (
                        <td key={d} className={`num ts-c ${wk ? 'ts-wk' : ''} ${isHoliday(project, d) ? 'ts-hol' : ''} ${out ? 'ts-out' : ''}`}>
                          <HourCell
                            value={v}
                            suggest={v === 0 ? suggestions.get(`${r.ownerId}|${d}`) : undefined}
                            onDismiss={() => setDismissed((x) => [...x, `${r.ownerId}|${d}`])}
                            disabled={locked}
                            ownerId={r.ownerId}
                            date={d}
                            title={out ? "Uyarı: task'ın planlanan tarih aralığı dışında" : undefined}
                            onCommit={(x) => commit(r.ownerId, d, x)}
                          />
                        </td>
                      );
                    })}
                    <td className="num ts-sum">{fmtH(rowTotal) || '0'}</td>
                    <td className="num muted">{fmtH(r.plannedMonth)}</td>
                    <td className="num muted">{fmtH(r.plannedTotal)}</td>
                    <td className={`num ${over ? 'warn' : ''}`} title={over ? 'Gerçekleşen saat plana göre %10’dan fazla aştı' : undefined}>
                      {over ? '⚠ ' : ''}
                      {fmtH(r.actualTotal) || '0'}
                    </td>
                    <td className="num muted">{r.plannedTotal ? fmtH(Math.max(0, r.plannedTotal - r.actualTotal)) || '0' : ''}</td>
                    <td className="num">{r.plannedTotal ? `%${fmt((r.actualTotal / r.plannedTotal) * 100, 0)}` : ''}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="sum-row">
                <td className="sticky ts-first">Gün toplamı</td>
                {days.map((d) => {
                  const t = dayTotal(d);
                  const cls = t > limit ? 'ts-over' : t > (resource?.hoursPerDay ?? 8) ? 'ts-high' : '';
                  return (
                    <td key={d} className={`num ${cls}`} title={t > limit ? `Günlük limit (${limit} sa) aşıldı` : t > (resource?.hoursPerDay ?? 8) ? `Günlük kapasite (${resource?.hoursPerDay} sa) aşıldı` : undefined}>
                      {fmtH(t)}
                    </td>
                  );
                })}
                <td className="num">{fmtH(monthTotal) || '0'}</td>
                <td className="num">{fmtH(plannedMonth)}</td>
                <td colSpan={4} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <div className="toolbar" style={{ marginTop: 8 }}>
        <span className="muted">
          Not{sel ? ` (${nodePath(project, sel.ownerId)} · ${formatDateTR(sel.date)})` : ''}:
        </span>
        <div style={{ width: 360 }}>
          <TextCell
            key={`${sel?.ownerId}|${sel?.date}|${selEntry?.note ?? ''}`}
            value={selEntry?.note ?? ''}
            disabled={!selEntry || locked}
            placeholder={selEntry ? 'Bu güne ait not' : 'Önce bir hücreye saat girip seçin'}
            onCommit={(v) => sel && update((p) => setNote(p, resourceId, sel.ownerId, sel.date, v.trim()))}
          />
        </div>
        <span className="sep" />
        <span className="muted">
          <span className="legend ts-wk">&nbsp;</span> hafta sonu <span className="legend ts-hol">&nbsp;</span> tatil <span className="legend ts-out">&nbsp;</span> plan tarihi dışı <span className="legend ts-high">&nbsp;</span> kapasite aşımı{' '}
          <span className="legend ts-over">&nbsp;</span> günlük limit aşımı <i className="ts-sug-text">soluk italik = öneri (kaydedilmedi)</i>
        </span>
      </div>
      {newTask && (
        <Modal
          title="Yeni WBS / task (Timesheet'ten)"
          onClose={() => setNewTask(null)}
          width={520}
          footer={
            <>
              <Btn onClick={() => setNewTask(null)}>Vazgeç</Btn>
              <Btn kind="primary" onClick={saveNewTask}>
                Ekle
              </Btn>
            </>
          }
        >
          <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: 8, alignItems: 'center' }}>
            <span>{newTask.newWbs ? 'Üst WBS' : 'WBS'}</span>
            <SelectCell value={newTask.wbsId} options={tree.filter((r) => r.node.kind === 'wbs').map((r) => ({ value: r.node.id, label: `${'\u2003'.repeat(r.depth)}${nodePath(project, r.node.id)}` }))} onChange={(v) => setNewTask({ ...newTask, wbsId: v })} />
            <span />
            <label>
              <input type="checkbox" checked={newTask.newWbs} onChange={(e) => setNewTask({ ...newTask, newWbs: e.target.checked })} /> Yeni WBS oluştur (seçili WBS'in altına; kod otomatik)
            </label>
            {newTask.newWbs && (
              <>
                <span>Yeni WBS adı</span>
                <TextCell value={newTask.wbsName} placeholder="WBS adı" onCommit={(v) => setNewTask((s) => s && { ...s, wbsName: v })} />
              </>
            )}
            <span>Task adı</span>
            <TextCell value={newTask.name} placeholder="Task adı" onCommit={(v) => setNewTask((s) => s && { ...s, name: v })} />
            <span>Başlangıç</span>
            <DateCell value={newTask.start} onCommit={(v) => setNewTask((s) => s && { ...s, start: v, end: s.end < v ? v : s.end })} />
            <span>Bitiş</span>
            <DateCell value={newTask.end} onCommit={(v) => setNewTask((s) => s && { ...s, end: v })} />
          </div>
          <p className="muted" style={{ marginTop: 10 }}>
            Task tipi İşçilik; {resource?.name} personeline atanır, plan saati = iş günü × {fmtH(dayHours)} sa. Task planın tek veri modeline eklenir (Plan, Gantt, PS tablosu, Maliyet) ve bu ekranda hemen girilebilir satır olarak gelir.
          </p>
        </Modal>
      )}
    </div>
  );
}
