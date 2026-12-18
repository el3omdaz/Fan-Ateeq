import Collections from './pages/Collections.jsx';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStore } from './store.jsx';
import appVersion from '../../version.json';
import { Toasts, Viewer } from './components/ui.jsx';
import Chat from './pages/Chat.jsx';
import Studio from './pages/Studio.jsx';
import Templates from './pages/Templates.jsx';
import Series from './pages/Series.jsx';
import Library from './pages/Library.jsx';
import Settings from './pages/Settings.jsx';
import Brands from './pages/Brands.jsx';
import Costs from './pages/Costs.jsx';
import Calendar from './pages/Calendar.jsx';
import Montage from './pages/Montage.jsx';

const Director = lazy(() => import('./pages/Director.jsx'));
const Sites = lazy(() => import('./pages/Sites.jsx'));

const NAV = [
  { id: 'chat', ico: '💬', label: 'المساعد الذكي' },
  { id: 'director', ico: '🎬', label: 'المخرج الذكي' },
  { id: 'image', ico: '🖼️', label: 'الصور' },
  { id: 'video', ico: '📹', label: 'الفيديو' },
  { id: 'audio', ico: '🎵', label: 'الأغاني والصوت' },
  { id: 'lipsync', ico: '👄', label: 'مزامنة الشفاه' },
  { id: 'tools', ico: '🧰', label: 'أدوات إضافية' },
  { sep: true },
  { id: 'templates', ico: '📣', label: 'قوالب الإعلانات' },
  { id: 'calendar', ico: '📅', label: 'تقويم المحتوى' },
  { id: 'series', ico: '🎞️', label: 'استوديو المسلسلات' },
  { id: 'montage', ico: '✂️', label: 'المونتاج' },
  { id: 'sites', ico: '🌐', label: 'بناء المواقع' },
  { id: 'collections', ico: '📁', label: 'مكتباتي' },
  { id: 'library', ico: '📚', label: 'المكتبة' },
  { sep: true },
  { id: 'brands', ico: '🏷️', label: 'العلامات التجارية' },
  { id: 'costs', ico: '💰', label: 'التكاليف' },
  { id: 'settings', ico: '⚙️', label: 'الإعدادات' },
];

const STUDIO_PAGES = ['image', 'video', 'audio', 'lipsync', 'tools'];
const PAGES = NAV.filter((n) => n.id).map((n) => n.id);

export default function App({ onLogout }) {
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  async function logout() {
    setLoggingOut(true); setLogoutError(false);
    try { await onLogout(); } catch { setLogoutError(true); setLoggingOut(false); }
  }
  const { settings, active, activateBrand } = useStore();
  const [page, setPage] = useState(() => (PAGES.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'chat'));
  const [preset, setPreset] = useState(null);
  const [outdated, setOutdated] = useState(false);
  const [sandbox, setSandbox] = useState(false);

  // الخادم يعمل بإصدار أقدم من الواجهة (لم يُعَد تشغيل التطبيق بعد التحديث)
  useEffect(() => {
    fetch('/api/version')
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => {
        setOutdated(!v || v.version !== appVersion.version);
        setSandbox(!!v?.sandbox);
      })
      .catch(() => {});
  }, []);

  const pageRef = useRef(page);
  useEffect(() => {
    pageRef.current = page;
    if (location.hash.slice(1) !== page) location.hash = page;
  }, [page]);

  useEffect(() => {
    // التنقل بأزرار المتصفح يلغي أي تعبئة مسبقة قديمة
    const onHash = () => {
      const h = location.hash.slice(1);
      if (PAGES.includes(h) && h !== pageRef.current) {
        setPreset(null);
        setPage(h);
      }
    };
    // «استخدم كمدخل» من العارض ينقل للاستوديو المناسب مع تعبئة الحقول
    const onUse = (e) => {
      const map = { video: 'video', edit: 'image', tools: 'tools', lipsync: 'lipsync', 'lipsync-audio': 'lipsync' };
      setPreset({ ...e.detail, at: Date.now() });
      setPage(map[e.detail.target] || 'image');
    };
    // تنقّل برمجي مع إعداد مسبق (من القوالب والمسلسلات)
    const onGo = (e) => {
      setPreset(e.detail.preset ? { ...e.detail.preset, at: Date.now() } : null);
      setPage(e.detail.page);
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('use-asset', onUse);
    window.addEventListener('go', onGo);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('use-asset', onUse);
      window.removeEventListener('go', onGo);
    };
  }, []);

  const missing = settings ? [!settings.piapiKey && !settings.kieKey && 'kie.ai أو PiAPI', !settings.openrouterKey && 'OpenRouter'].filter(Boolean) : [];

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo">🎬</div>
          <div>
            <b>الفن العتيق</b>
            <small>استوديو الذكاء الاصطناعي</small>
          </div>
        </div>
        {settings && (
          <div className="brand-switch">
            {settings.brands?.length ? (
              <select
                className="select"
                value={settings.activeBrandId || settings.brands[0].id}
                onChange={(e) => (e.target.value === '__manage' ? setPage('brands') : activateBrand(e.target.value))}
                title="العلامة التجارية النشطة"
              >
                {settings.brands.map((b) => <option key={b.id} value={b.id}>🏷️ {b.name}</option>)}
                <option value="__manage">⚙️ إدارة العلامات…</option>
              </select>
            ) : (
              <button className="btn sm block" onClick={() => setPage('brands')}>＋ أضف علامتك التجارية</button>
            )}
          </div>
        )}
        {NAV.map((n, i) =>
          n.sep ? (
            <div key={i} className="nav-sep" />
          ) : (
            <button key={n.id} className={`nav-item ${page === n.id ? 'active' : ''}`} onClick={() => { setPreset(null); setPage(n.id); }}>
              <span className="ico">{n.ico}</span>
              {n.label}
              {n.id === 'library' && active.length > 0 && <span className="count">{active.length}</span>}
            </button>
          )
        )}
        {settings && (
          <div className="sidebar-foot">
            <span><i className={`dot ${settings.kieKey ? 'ok' : 'off'}`} />kie.ai</span>
            <span><i className={`dot ${settings.piapiKey ? 'ok' : 'off'}`} />PiAPI</span>
            <span><i className={`dot ${settings.openrouterKey ? 'ok' : 'off'}`} />OpenRouter {settings.freeMode && <span className="badge free">مجاني</span>}</span>
          </div>
        )}
      </aside>
      <main className="main">
        {onLogout && <header className="account-bar">
          <span className="account-title">الفن العتيق</span>
          {logoutError && <span role="alert">تعذر تسجيل الخروج، حاول مرة أخرى</span>}
          <button type="button" className="btn sm account-logout" disabled={loggingOut} onClick={logout}>{loggingOut ? 'جارٍ تسجيل الخروج…' : 'تسجيل الخروج'}</button>
        </header>}
        {sandbox && <div className="sandbox-banner">🧪 <b>وضع التجربة</b> — مزوّدون وهميون وبيانات معزولة: لا يُصرف أي رصيد، والنتائج صور وفيديوهات اختبارية وليست من نماذج حقيقية.</div>}
        {outdated && (
          <div className="update-banner">
            <b>⚠️ تم تحديث التطبيق لكن الخادم ما زال يعمل بالنسخة القديمة.</b>
            <span>أغلق نافذة التطبيق السوداء ثم افتح <b>تشغيل.bat</b> من جديد — بدون ذلك قد تظهر أخطاء مثل رفض رفع الملفات.</span>
          </div>
        )}
        {missing.length > 0 && page !== 'settings' && (
          <div className="row" style={{ background: 'rgba(224,166,75,.12)', borderBottom: '1px solid var(--line)', padding: '8px 20px', fontSize: 14 }}>
            <span className="grow">🔑 أضف مفتاح {missing.join(' و ')} لتفعيل كل الميزات.</span>
            <button className="btn sm primary" onClick={() => setPage('settings')}>افتح الإعدادات</button>
          </div>
        )}
        {page === 'chat' && <Chat />}
        {STUDIO_PAGES.includes(page) && <Studio key={page} category={page} preset={preset} />}
        {page === 'templates' && <Templates />}
        {page === 'calendar' && <Calendar />}
        {page === 'series' && <Series />}
        {page === 'montage' && <Montage preset={preset} />}
        <Suspense fallback={<div className="empty" role="status"><span className="spinner" /> جارٍ تحميل القسم…</div>}>
          {page === 'director' && <Director preset={preset} />}
          {page === 'sites' && <Sites preset={preset} />}
        </Suspense>
        {page === 'collections' && <Collections />}
        {page === 'library' && <Library />}
        {page === 'brands' && <Brands />}
        {page === 'costs' && <Costs />}
        {page === 'settings' && <Settings />}
      </main>
      <Viewer />
      <Toasts />
    </div>
  );
}
