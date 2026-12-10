import { useMemo, useRef, useState } from 'react';
import { useStore, validateProject } from '../store';
import { Btn, Modal } from './ui';
import { emptyProject, importFromXlsx } from '../lib/excel';
import { importMsdpi, type MsImportReport } from '../lib/msproject';
import { carryApproval } from '../lib/approval';
import { PLACEHOLDER_RESOURCE } from '../lib/wages';
import { computeSchedule } from '../lib/schedule';
import { rootNode } from '../lib/tree';
import { formatDateTR } from '../lib/dates';
import { hashFor } from '../lib/projects';
import type { Project, TaskNode } from '../types';

function stats(p: Project) {
  const tasks = p.nodes.filter((n): n is TaskNode => n.kind === 'task');
  const work = p.laborLines.reduce((a, l) => a + l.workHours, 0);
  const root = rootNode(p);
  const span = root ? computeSchedule(p).get(root.id) : undefined;
  return {
    tasks: tasks.length,
    deps: p.dependencies.length,
    resources: p.resources.filter((r) => r.id !== PLACEHOLDER_RESOURCE).length,
    work,
    unapproved: tasks.filter((t) => t.budgetApproved === false).length,
    start: span?.start,
    end: span?.end,
  };
}

const nf = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });

export function ProjectsView() {
  const s = useStore();
  const { projects, currentId, switchProject, addProject, duplicateProject, renameProject, deleteProject, getProject, setTab, notify } = s;
  const [report, setReport] = useState<{ file: string; r: MsImportReport; carriedFrom?: string } | null>(null);
  const [mppHelp, setMppHelp] = useState(false);
  const [name, setName] = useState('');
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const rows = useMemo(
    () => projects.map((m) => ({ meta: m, st: (() => { const p = getProject(m.id); return p ? stats(p) : null; })() })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projects, currentId, s.project],
  );

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const lower = f.name.toLowerCase();
    try {
      if (lower.endsWith('.mpp')) {
        setMppHelp(true);
        return;
      }
      if (lower.endsWith('.xml')) {
        const res = importMsdpi(await f.text(), f.name);
        let imported = res.project;
        let carriedFrom = '';
        if (res.report.unapprovedSource === 'none') {
          for (const m of projects) {
            const old = getProject(m.id);
            if (!old || old.source?.kind !== 'msproject' || old.source.title !== imported.source?.title) continue;
            const c = carryApproval(imported, old);
            if (c.carried) {
              imported = c.project;
              res.report.unapproved = c.carried;
              carriedFrom = `${old.name} (${c.carried} görev)`;
              break;
            }
          }
        }
        addProject(imported);
        setReport({ file: f.name, r: res.report, carriedFrom });
        notify(`"${res.project.name}" yeni proje olarak eklendi.`);
        setTab('plan');
        return;
      }
      if (/\.xlsx?$/.test(lower)) {
        const res = importFromXlsx(await f.arrayBuffer(), f.name.replace(/\.xlsx?$/i, ''));
        addProject(res.project);
        notify(`"${f.name}" yeni proje olarak eklendi.${res.warnings.length ? ` ${res.warnings.length} uyarı var.` : ''}`);
        setTab('plan');
        return;
      }
      if (lower.endsWith('.json')) {
        addProject(validateProject(JSON.parse(await f.text())));
        notify(`"${f.name}" yeni proje olarak eklendi.`);
        setTab('plan');
        return;
      }
      notify('Desteklenen dosyalar: MS Project XML (.xml), Excel (.xlsx), proje dosyası (.json). .mpp için yönergeye bakın.');
      setMppHelp(/mpp/.test(lower));
    } catch (e) {
      notify(`İçe aktarılamadı: ${(e as Error).message}`);
    }
  };

  return (
    <div className="page">
      <h2>Projeler</h2>
      <p className="lead">Birden fazla proje tutabilirsiniz; her proje ayrı otomatik kaydedilir. Projeyi açmak için adına tıklayın ya da üstteki proje listesini kullanın. Bir projeye doğrudan bağlantı: adres çubuğuna <code>#proje=Proje Adı</code> eklenir.</p>

      <div className="proj-list">
        <table className="grid">
          <thead>
            <tr>
              <th>Proje</th>
              <th className="num">Görev</th>
              <th className="num">Bağımlılık</th>
              <th className="num">Kaynak</th>
              <th className="num">Work (saat)</th>
              <th className="num">Onaysız</th>
              <th>Başlangıç – Bitiş</th>
              <th>İşlem</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ meta, st }) => (
              <tr key={meta.id} className={meta.id === currentId ? 'cur-proj' : ''} data-proj={meta.id}>
                <td>
                  <button className="link-btn" onClick={() => (switchProject(meta.id), setTab('plan'))} title="Projeyi aç">
                    {meta.name}
                  </button>
                  {meta.id === currentId && <span className="badge ts-new" style={{ marginLeft: 6 }}>açık</span>}
                </td>
                <td className="num">{st?.tasks ?? '–'}</td>
                <td className="num">{st?.deps ?? '–'}</td>
                <td className="num">{st?.resources ?? '–'}</td>
                <td className="num">{st ? nf.format(st.work) : '–'}</td>
                <td className="num">{st?.unapproved ? <span className="badge unapproved">{st.unapproved}</span> : '–'}</td>
                <td>{st?.start && st?.end ? `${formatDateTR(st.start)} – ${formatDateTR(st.end)}` : '–'}</td>
                <td className="row-gap">
                  <Btn onClick={() => (switchProject(meta.id), setTab('plan'))}>Aç</Btn>
                  <Btn onClick={() => duplicateProject(meta.id)}>Çoğalt</Btn>
                  <Btn
                    onClick={() => {
                      const n = window.prompt('Yeni proje adı', meta.name);
                      if (n && n.trim()) renameProject(meta.id, n);
                    }}
                  >
                    Yeniden adlandır
                  </Btn>
                  <Btn
                    onClick={() => {
                      const url = `${location.href.split('#')[0]}${hashFor(meta.name)}`;
                      navigator.clipboard?.writeText(url).then(() => notify('Bağlantı panoya kopyalandı.'), () => notify(url));
                    }}
                    title="Bu projeyi doğrudan açan adres"
                  >
                    Bağlantı
                  </Btn>
                  <Btn
                    kind="danger"
                    disabled={projects.length <= 1}
                    onClick={() => {
                      if (window.confirm(`"${meta.name}" projesi kalıcı olarak silinecek. Önce yedek almak için Dosya sekmesinden JSON kaydedebilirsiniz. Silinsin mi?`)) deleteProject(meta.id);
                    }}
                  >
                    Sil
                  </Btn>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="cards">
        <div className="card">
          <h3 style={{ marginTop: 0 }}>İçe aktar</h3>
          <div
            className={`dropzone ${drag ? 'over' : ''}`}
            onDragOver={(e) => (e.preventDefault(), setDrag(true))}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              onFile(e.dataTransfer.files?.[0]);
            }}
            onClick={() => fileRef.current?.click()}
            role="button"
            tabIndex={0}
          >
            Dosyayı buraya sürükleyin ya da tıklayıp seçin
            <div className="muted">MS Project XML (.xml) · Excel PS tablosu (.xlsx) · proje dosyası (.json) · .mpp için aşağıya bakın</div>
          </div>
          <input ref={fileRef} type="file" hidden accept=".xml,.xlsx,.xls,.json,.mpp" onChange={(e) => (onFile(e.target.files?.[0]), (e.target.value = ''))} />
          <p className="muted">İçe aktarılan dosya <b>yeni bir proje</b> olarak eklenir; açık projenizin yerini almaz.</p>
          <Btn onClick={() => setMppHelp(true)}>.mpp dosyası nasıl yüklenir?</Btn>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Yeni boş proje</h3>
          <div className="row-gap">
            <input type="text" placeholder="Proje adı" value={name} onChange={(e) => setName(e.target.value)} style={{ width: 240 }} />
            <Btn
              kind="primary"
              onClick={() => {
                const p = emptyProject(name.trim() || 'Yeni proje', '1000');
                addProject({
                  ...p,
                  laborTypes: [
                    { id: 'lt1', code: 'P1', name: 'Kıdemli', hourlyRate: 3000, currency: 'TRY' },
                    { id: 'lt2', code: 'P2', name: 'Orta', hourlyRate: 2500, currency: 'TRY' },
                    { id: 'lt3', code: 'P3', name: 'Yeni', hourlyRate: 2000, currency: 'TRY' },
                  ],
                });
                setName('');
                setTab('plan');
                notify('Boş proje oluşturuldu.');
              }}
            >
              Oluştur
            </Btn>
          </div>
        </div>
      </div>

      {report && (
        <div className="card" style={{ marginTop: 12 }}>
          <h3 style={{ marginTop: 0 }}>İçe aktarma özeti — {report.file}</h3>
          <ReportBody r={report.r} />
          {report.carriedFrom && <p className="muted">Bu dosyada turuncu (onaysız) işareti yok; aynı projenin mevcut kaydından (<b>{report.carriedFrom}</b>) görev numarası + ad eşleşmesiyle aktarıldı.</p>}
        </div>
      )}

      {mppHelp && (
        <Modal title=".mpp (MS Project) dosyası nasıl yüklenir?" onClose={() => setMppHelp(false)} width={640} footer={<Btn onClick={() => setMppHelp(false)}>Kapat</Btn>}>
          <p>.mpp ikili bir biçimdir; tarayıcı doğrudan okuyamaz. İki kolay yol var:</p>
          <ol>
            <li>
              <b>MS Project'ten XML kaydedin:</b> Dosya → Farklı Kaydet → tür olarak <b>"XML Biçimi (*.xml)"</b>. Çıkan .xml dosyasını buraya sürükleyin.
            </li>
            <li>
              <b>Paketteki dönüştürücü:</b> <code>ps-planner\tools\mpp\mpp-donustur.bat</code> dosyasının üzerine .mpp dosyanızı sürükleyip bırakın (ilk çalıştırmada Java ve MPXJ'i bir kez indirir). Yanında oluşan .xml dosyasını buraya yükleyin. Bu yöntemde MS Project'te <b>turuncu çubukla işaretlenmiş görevler</b> otomatik "Bütçe onaysız" olarak aktarılır.
            </li>
          </ol>
          <p className="muted">Turuncu bilgisini elle taşımak isterseniz MS Project'te bir "Bayrak1" alanına (takma ad: <b>Bütçe Onaysız</b>) onaysız görevler için Evet yazın; XML'de bu alan otomatik okunur. Sonradan uygulamada da görevleri toplu işaretleyebilirsiniz.</p>
        </Modal>
      )}
    </div>
  );
}

export function ReportBody({ r }: { r: MsImportReport }) {
  return (
    <>
      <ul className="warn-list" style={{ listStyle: 'none', paddingLeft: 0 }}>
        <li>
          <b>{r.tasks}</b> görev (task), <b>{r.summaries}</b> özet görev (WBS), <b>{r.milestones}</b> milestone
        </li>
        <li>
          <b>{r.links}</b> bağımlılık — FS {r.linksByType.FS}, SS {r.linksByType.SS}, FF {r.linksByType.FF}, SF {r.linksByType.SF}
          {r.skippedLinks ? ` (${r.skippedLinks} özet görev bağlantısı atlandı)` : ''}
        </li>
        <li>
          <b>{r.resources}</b> kaynak, <b>{r.assignments}</b> atama; toplam Work <b>{nf.format(r.totalWork)}</b> saat
          {r.unassignedHours ? ` (bunun ${nf.format(r.unassignedHours)} saati kaynak atanmamış — "Atanmamış (kaynak yok)")` : ''}
        </li>
        <li>
          Bütçesi onaylanmayan (turuncu) görev: <b>{r.unapproved}</b> {r.unapprovedSource === 'none' ? '(dosyada işaret alanı yok; Plan ekranından toplu işaretleyebilirsiniz)' : ''}
        </li>
      </ul>
      {r.warnings.length > 0 && (
        <details>
          <summary>{r.warnings.length} uyarı</summary>
          <ul className="warn-list">{r.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </details>
      )}
    </>
  );
}
