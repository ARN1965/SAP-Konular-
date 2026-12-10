import { useMemo, useState } from 'react';
import { Modal } from './ui';
import { usePref } from './resize';
import { DEFAULT_PDF_COLS, DEFAULT_PDF_OPTIONS, PDF_COLS, buildPlanPdf, summarizePlan, type PdfColKey, type PdfPlanInput, type PdfPlanOptions } from '../lib/planPdf';

type Stored = Omit<PdfPlanOptions, 'title' | 'version' | 'note'>;

export function PdfDialog(props: {
  project: PdfPlanInput['project'];
  rows: PdfPlanInput['rows'];
  cost: PdfPlanInput['cost'];
  note?: string;
  zoom: 'day' | 'week' | 'month';
  onClose: () => void;
  notify: (m: string) => void;
}) {
  const [stored, setStored] = usePref<Partial<Stored>>('plan-pdf-opts', {});
  const [title, setTitle] = useState(props.project.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // Eski kayıtlı seçimlerde Tutar sütunu yoktur; amtMode henüz kaydedilmemişse bir kez eklenir.
  const storedCols = stored.cols?.length ? (stored.amtMode === undefined ? PDF_COLS.map((c) => c.key).filter((c) => c === 'amt' || stored.cols!.includes(c)) : stored.cols) : DEFAULT_PDF_COLS;
  const o: Stored = { ...DEFAULT_PDF_OPTIONS, ...stored, cols: storedCols };
  const set = (p: Partial<Stored>) => setStored({ ...stored, cols: o.cols, amtMode: o.amtMode, ...p });
  const version = typeof __BUILD__ === 'string' ? __BUILD__ : undefined;

  const options: PdfPlanOptions = { ...o, title, version, note: props.note };
  const input: PdfPlanInput = { project: props.project, rows: props.rows, cost: props.cost, options };
  const sum = useMemo(() => {
    try {
      return summarizePlan(input);
    } catch (e) {
      console.error('PDF özeti hesaplanamadı', e);
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.project, props.rows, props.cost, stored, title, props.note]);

  const toggleCol = (k: PdfColKey) => {
    const has = o.cols.includes(k);
    const next = PDF_COLS.map((c) => c.key).filter((c) => (c === k ? !has : o.cols.includes(c)));
    set({ cols: next });
  };

  const download = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await buildPlanPdf(input);
      const url = URL.createObjectURL(new Blob([r.bytes as BlobPart], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = r.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      props.notify(`PDF indirildi: ${r.filename} (${r.pages} sayfa, ${r.sizeLabel}, ${(r.bytes.length / 1024).toFixed(0)} KB)`);
      props.onClose();
    } catch (e) {
      console.error('PDF oluşturulamadı', e);
      setErr(`PDF oluşturulamadı: ${(e as Error)?.message ?? e}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Planı PDF olarak indir (WBS + Gantt)"
      width={640}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>
            Vazgeç
          </button>
          <button className="btn primary" data-testid="pdf-download" onClick={download} disabled={busy || !sum}>
            {busy ? 'Hazırlanıyor…' : '⬇ PDF indir'}
          </button>
        </>
      }
    >
      <div className="pdf-dlg">
        <div className="pdf-row">
          <label>Başlık</label>
          <input className="inp" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="pdf-row">
          <label>Yerleşim</label>
          <div className="pdf-opts">
            <label className="chk">
              <input type="radio" name="pdfmode" checked={o.mode === 'one'} onChange={() => set({ mode: 'one' })} /> Tek sayfaya sığdır (tüm satırlar + tüm zaman aralığı)
            </label>
            <label className="chk">
              <input type="radio" name="pdfmode" checked={o.mode === 'multi'} onChange={() => set({ mode: 'multi' })} /> Çok sayfaya böl (gerçek boyut; satırlar kesilmez, başlık her sayfada tekrarlanır)
            </label>
          </div>
        </div>
        <div className="pdf-row">
          <label>Sayfa</label>
          <div className="pdf-opts inline">
            <select className="inp" value={o.pageSize} onChange={(e) => set({ pageSize: e.target.value as Stored['pageSize'] })} aria-label="Sayfa boyutu">
              <option value="auto">Otomatik boyut</option>
              <option value="A4">A4</option>
              <option value="A3">A3</option>
              <option value="A2">A2</option>
              <option value="A1">A1</option>
            </select>
            <select className="inp" value={o.orientation} onChange={(e) => set({ orientation: e.target.value as Stored['orientation'] })} aria-label="Yön">
              <option value="auto">Otomatik yön</option>
              <option value="landscape">Yatay</option>
              <option value="portrait">Dikey</option>
            </select>
            <select className="inp" value={o.zoom} onChange={(e) => set({ zoom: e.target.value as Stored['zoom'] })} aria-label="Zaman ölçeği">
              <option value="auto">Zaman ölçeği: otomatik</option>
              <option value="day">Gün</option>
              <option value="week">Hafta</option>
              <option value="month">Ay</option>
            </select>
          </div>
        </div>
        <div className="pdf-row">
          <label>Sütunlar</label>
          <div className="pdf-opts inline wrap">
            {PDF_COLS.map((c) => (
              <label key={c.key} className="chk">
                <input type="checkbox" checked={c.fixed || o.cols.includes(c.key)} disabled={c.fixed} onChange={() => toggleCol(c.key)} /> {c.label}
              </label>
            ))}
          </div>
        </div>
        <div className="pdf-row">
          <label>Bütçe tutarı</label>
          <div className="pdf-opts inline wrap">
            <select className="inp" data-testid="pdf-amt-mode" value={o.amtMode} onChange={(e) => set({ amtMode: e.target.value as Stored['amtMode'] })} aria-label="Bütçe tutarı para birimi">
              <option value="planned">Planlanan para biriminde (USD, EUR, TRY… toplanmaz)</option>
              <option value="base">{props.project.baseCurrency} karşılığı (kurla çevrilmiş)</option>
            </select>
            <span className="muted">«Bütçe tutarı» sütunu seçiliyse işçilik ve masraf satırlarında gösterilir.</span>
          </div>
        </div>
        <div className="pdf-row">
          <label>Gantt</label>
          <div className="pdf-opts inline wrap">
            <label className="chk">
              <input type="checkbox" checked={o.arrows} onChange={(e) => set({ arrows: e.target.checked })} /> Bağımlılık okları
            </label>
            <label className="chk">
              <input type="checkbox" checked={o.unapprovedColors} onChange={(e) => set({ unapprovedColors: e.target.checked })} /> Onaysız (turuncu) renkler
            </label>
          </div>
        </div>
        <div className="pdf-row">
          <label>Tarih aralığı</label>
          <div className="pdf-opts inline">
            <input type="date" className="inp" value={o.rangeFrom ?? ''} onChange={(e) => set({ rangeFrom: e.target.value || undefined })} aria-label="Başlangıç" />
            <span>→</span>
            <input type="date" className="inp" value={o.rangeTo ?? ''} onChange={(e) => set({ rangeTo: e.target.value || undefined })} aria-label="Bitiş" />
            <span className="muted">boş = tüm proje</span>
          </div>
        </div>
        <div className="pdf-sum" data-testid="pdf-summary">
          {sum ? (
            <>
              <b>{props.rows.length}</b> satır · <b>{sum.pages}</b> sayfa · <b>{sum.sizeLabel}</b> · yazı ≈ <b>{sum.fontPt.toFixed(1).replace('.', ',')} pt</b>
              {props.note && <div className="muted">Şu anki görünüm filtresi uygulanır: {props.note}</div>}
              <div className="muted">Mevcut filtreler ve "Alt satırlar" görünümü PDF'e aynen yansır.</div>
              {sum.warnings.map((w, i) => (
                <div key={i} className="pdf-warn">
                  ⚠ {w}
                </div>
              ))}
            </>
          ) : (
            'Özet hesaplanamadı.'
          )}
          {err && <div className="pdf-warn">{err}</div>}
        </div>
      </div>
    </Modal>
  );
}
