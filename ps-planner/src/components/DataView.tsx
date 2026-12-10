import { useRef, useState } from 'react';
import { useStore, validateProject } from '../store';
import { emptyProject, exportToXlsx, importFromXlsx } from '../lib/excel';
import { loadSampleProject } from '../sample/sample';
import { currentProjectStart, shiftProject } from '../lib/shift';
import { formatDateTR } from '../lib/dates';
import { Btn, downloadBlob, safeFileName } from './ui';
import { CURRENCIES } from '../types';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function DataView() {
  const { project, replaceProject, notify, update, setTab } = useStore();
  const [warnings, setWarnings] = useState<string[]>([]);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const xlsxRef = useRef<HTMLInputElement>(null);
  const jsonRef = useRef<HTMLInputElement>(null);
  const guard = () => window.confirm('Açık projenin yerini yeni proje alacak. Önce kaydetmediyseniz değişiklikleriniz kaybolur (Geri al ile dönebilirsiniz). Devam edilsin mi?');

  const onXlsx = async (f: File | undefined) => {
    if (!f) return;
    try {
      const res = importFromXlsx(await f.arrayBuffer(), f.name.replace(/\.xlsx?$/i, ''));
      if (!guard()) return;
      replaceProject(res.project);
      setWarnings(res.warnings);
      notify(`"${f.name}" içe aktarıldı.${res.warnings.length ? ` ${res.warnings.length} uyarı var.` : ''}`);
      setTab('plan');
    } catch (e) {
      notify(`Excel okunamadı: ${(e as Error).message}`);
    }
  };
  const onJson = async (f: File | undefined) => {
    if (!f) return;
    try {
      const p = validateProject(JSON.parse(await f.text()));
      if (!guard()) return;
      replaceProject(p);
      setWarnings([]);
      notify(`"${f.name}" açıldı.`);
      setTab('plan');
    } catch (e) {
      notify(`Dosya açılamadı: ${(e as Error).message}`);
    }
  };

  return (
    <div className="page">
      <h2>Dosya / Excel</h2>
      <p className="lead">Verileriniz yalnızca bu bilgisayardaki tarayıcıda saklanır ve her değişiklikte otomatik kaydedilir. Yedek almak veya başkasına göndermek için aşağıdaki dosya seçeneklerini kullanın.</p>

      <div className="cards">
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Excel (SAP PS tablosu)</h3>
          <p className="muted">Ekteki "PS-Tasarım.xlsx" ile aynı sütun düzeni: WBS | Tanımı | Malzeme Tanımı | Taks Tipi | Task Süre | ÖB | Work | ÖB | Masraf Çeşidi | İşçilik Türü | Para Birimi | Miktar | ÖB | Birim Fiyat | aylık sütunlar.</p>
          <div className="row-gap">
            <Btn kind="primary" onClick={() => downloadBlob(exportToXlsx(project), `${safeFileName(project.name)}.xlsx`, XLSX_MIME)}>
              ⬇ Excel'e aktar
            </Btn>
            <Btn onClick={() => xlsxRef.current?.click()}>⬆ Excel'den içe aktar…</Btn>
            <input ref={xlsxRef} type="file" accept=".xlsx,.xls" hidden onChange={(e) => (onXlsx(e.target.files?.[0]), (e.target.value = ''))} />
          </div>
          <p className="muted">Dışa aktarılan dosyada ayrıca "Plan" (tarih/süre/ilerleme), "Bağımlılıklar", "İşçilik Türleri", "Kaynaklar", "Masraf Çeşitleri" ve "Ayarlar" sayfaları (timesheet kaydı varsa ayrıca "Timesheet" ve "Timesheet Ayarları") bulunur; böylece dosya tam bir gidiş-dönüş yapabilir. İçe aktarmada bu sayfalar yoksa (ör. SAP'tan gelen dosya) tarihler aylık dağılımdan tahmin edilir.</p>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>MS Project (.xml / .mpp)</h3>
          <p className="muted">MS Project dosyaları <b>Projeler</b> sekmesinden yeni bir proje olarak içe aktarılır (MS Project'te Dosya → Farklı Kaydet → XML ya da paketteki <code>mpp-donustur.bat</code> ile .mpp → XML).</p>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Proje dosyası (JSON)</h3>
          <p className="muted">Projenin tamamını (tüm ayarlarıyla) tek dosyaya kaydeder; yedekleme ve taşıma için en güvenli yoldur.</p>
          <div className="row-gap">
            <Btn kind="primary" onClick={() => downloadBlob(JSON.stringify(project, null, 1), `${safeFileName(project.name)}.psplan.json`, 'application/json')}>
              ⬇ Projeyi kaydet (.json)
            </Btn>
            <Btn onClick={() => jsonRef.current?.click()}>⬆ Proje aç…</Btn>
            <input ref={jsonRef} type="file" accept=".json,application/json" hidden onChange={(e) => (onJson(e.target.files?.[0]), (e.target.value = ''))} />
          </div>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Yeni proje / örnek</h3>
          <div className="row-gap" style={{ marginBottom: 8 }}>
            <input type="text" placeholder="Proje kodu" value={newCode} onChange={(e) => setNewCode(e.target.value)} style={{ width: 120 }} />
            <input type="text" placeholder="Proje adı" value={newName} onChange={(e) => setNewName(e.target.value)} style={{ width: 260 }} />
            <Btn
              onClick={() => {
                if (!guard()) return;
                const p = emptyProject(newName.trim() || 'Yeni proje', newCode.trim() || '1000');
                replaceProject({
                  ...p,
                  laborTypes: [
                    { id: 'lt1', code: 'P1', name: 'Kıdemli', hourlyRate: 3000, currency: 'TRY' },
                    { id: 'lt2', code: 'P2', name: 'Orta', hourlyRate: 2500, currency: 'TRY' },
                    { id: 'lt3', code: 'P3', name: 'Yeni', hourlyRate: 2000, currency: 'TRY' },
                  ],
                });
                setWarnings([]);
                setTab('plan');
                notify('Boş proje oluşturuldu. Soldan "+ WBS" ve "+ İşçilik task\'ı" ile başlayın.');
              }}
            >
              Boş proje oluştur
            </Btn>
          </div>
          <Btn
            onClick={() => {
              if (!guard()) return;
              const r = loadSampleProject();
              replaceProject(r.project);
              setWarnings(r.warnings);
              setTab('plan');
            }}
          >
            Örnek projeyi yükle (PS-Tasarım.xlsx)
          </Btn>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Proje ayarları</h3>
          <div className="form-grid">
            <label>Proje kodu</label>
            <input type="text" defaultValue={project.code} key={`c${project.code}`} onBlur={(e) => e.target.value !== project.code && update((p) => ({ ...p, code: e.target.value }))} />
            <label>Proje adı</label>
            <input
              type="text"
              defaultValue={project.name}
              key={`n${project.name}`}
              onBlur={(e) =>
                e.target.value !== project.name &&
                update((p) => ({
                  ...p,
                  name: e.target.value,
                  nodes: p.nodes.map((n) => (n.parentId === null ? { ...n, name: e.target.value } : n)),
                }))
              }
            />
            <label>Proje başlangıcı</label>
            <div>
              <input
                type="date"
                value={currentProjectStart(project)}
                key={`s${currentProjectStart(project)}`}
                title="Değiştirince tüm task tarihleri, aylık dağılımlar ve timesheet kayıtları aynı farkla kayar"
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v || v === currentProjectStart(project)) return;
                  if (!window.confirm(`Proje başlangıcı ${formatDateTR(currentProjectStart(project))} → ${formatDateTR(v)} olacak; tüm tarihler, aylık dağılımlar ve timesheet kayıtları aynı farkla kaydırılır (süreler, bağımlılıklar ve tutarlar aynen kalır). Geri al ile dönebilirsiniz. Devam edilsin mi?`)) {
                    e.target.value = currentProjectStart(project);
                    return;
                  }
                  update((p) => shiftProject(p, v));
                  notify(`Proje başlangıcı ${formatDateTR(v)} olarak ayarlandı; tüm tarihler kaydırıldı.`);
                }}
              />
              <span className="muted" style={{ marginLeft: 8 }}>tüm tarihleri ve aylık dağılımları kaydırır</span>
            </div>
            <label>Takvim</label>
            <select value={project.calendar} onChange={(e) => update((p) => ({ ...p, calendar: e.target.value as 'work5' | 'cal7' }))}>
              <option value="work5">İş günü (Pzt–Cum)</option>
              <option value="cal7">Takvim günü (7 gün)</option>
            </select>
            <label>Ana para birimi</label>
            <select value={project.baseCurrency} disabled title="Maliyet özeti sekmesinden değiştirin">
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {warnings.length > 0 && (
        <>
          <h3>İçe aktarma uyarıları ({warnings.length})</h3>
          <ul className="warn-list">
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
