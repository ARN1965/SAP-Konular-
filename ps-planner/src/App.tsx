import { useEffect } from 'react';
import { Btn } from './components/ui';
import { useStore, type Tab } from './store';
import { PlanView } from './components/PlanView';
import { ResourcesView } from './components/ResourcesView';
import { ExpensesView } from './components/ExpensesView';
import { TimesheetView } from './components/TimesheetView';
import { CostView } from './components/CostView';
import { RevenueView } from './components/RevenueView';
import { PsTableView } from './components/PsTableView';
import { DataView } from './components/DataView';
import { ProjectsView } from './components/ProjectsView';

const TABS: { id: Tab; label: string }[] = [
  { id: 'projeler', label: 'Projeler' },
  { id: 'plan', label: 'Plan (WBS + Gantt)' },
  { id: 'kaynak', label: 'Kaynaklar' },
  { id: 'masraf', label: 'Masraflar' },
  { id: 'timesheet', label: 'Timesheet' },
  { id: 'maliyet', label: 'Maliyet özeti' },
  { id: 'gelir', label: 'Gelirler' },
  { id: 'pstablo', label: 'PS tablosu' },
  { id: 'dosya', label: 'Dosya / Excel' },
];

export function App() {
  const s = useStore();
  const focus = s.focus && s.tab === 'plan';
  const { setFocus, notify } = s;
  useEffect(() => {
    const onErr = (e: ErrorEvent) => notify(`Beklenmeyen hata: ${e.message}. İşlem yapılamadı; sorun sürerse sayfayı yenileyin (verileriniz otomatik kaydedilir).`);
    const onRej = (e: PromiseRejectionEvent) => notify(`Beklenmeyen hata: ${String((e.reason as Error)?.message ?? e.reason)}`);
    window.addEventListener('error', onErr);
    window.addEventListener('unhandledrejection', onRej);
    return () => {
      window.removeEventListener('error', onErr);
      window.removeEventListener('unhandledrejection', onRej);
    };
  }, [notify]);
  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key === 'Escape' && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA' && !document.querySelector('.modal, .popover')) setFocus(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus, setFocus]);
  const saved = s.savedAt ? new Date(s.savedAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : null;
  return (
    <div className="app">
      {!focus && (
        <>
          <div className="topbar">
            <span className="brand">PS Planlayıcı</span>
            <select className="proj-select" aria-label="Proje seç" value={s.currentId} onChange={(e) => s.switchProject(e.target.value)} title="Proje seç">
              {s.projects.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <span className="spacer" />
            <span className="muted build-stamp" title="Bu sayfanın hangi sürümden derlendiğini gösterir; güncel dosyayı açtığınızdan emin olmak için kullanın">
              {typeof __BUILD__ === 'string' ? __BUILD__ : ''}
            </span>
            <span className="saved">{saved ? `Otomatik kaydedildi ${saved}` : ''}</span>
            <Btn onClick={s.undo} disabled={!s.canUndo} title="Geri al (Ctrl+Z)">
              ↶ Geri al
            </Btn>
            <Btn onClick={s.redo} disabled={!s.canRedo} title="Yinele (Ctrl+Y)">
              ↷ Yinele
            </Btn>
          </div>
          <div className="tabs" role="tablist">
            {TABS.map((t) => (
              <button key={t.id} role="tab" className={`tab ${s.tab === t.id ? 'active' : ''}`} onClick={() => s.setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="main">
        {s.tab === 'projeler' && <ProjectsView />}
        {s.tab === 'plan' && <PlanView />}
        {s.tab === 'kaynak' && <ResourcesView />}
        {s.tab === 'masraf' && <ExpensesView />}
        {s.tab === 'timesheet' && <TimesheetView />}
        {s.tab === 'maliyet' && <CostView />}
        {s.tab === 'gelir' && <RevenueView />}
        {s.tab === 'pstablo' && <PsTableView />}
        {s.tab === 'dosya' && <DataView />}
      </div>
      {s.toast && (
        <div className="toast" role="status">
          <span>{s.toast}</span>
          <button onClick={() => s.notify('')} aria-label="Kapat">
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
