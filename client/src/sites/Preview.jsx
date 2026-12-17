import { useState } from 'react';
import { useStore } from '../store.jsx';
import { RUN_STATUS, siteUrl } from './shared.js';

const DEVICES = [
  ['desktop', 'كمبيوتر'],
  ['tablet', 'تابلت'],
  ['mobile', 'جوال'],
];

const cleanPath = (p) => {
  const s = String(p || '').trim().replace(/^https?:\/\/[^/]+/i, '');
  return s.startsWith('/') ? s : `/${s}`;
};

export default function Preview({ site, acting, onRun, onStop, onFix }) {
  const { toast } = useStore();
  const run = site.run || { status: 'stopped' };
  const [device, setDevice] = useState('desktop');
  const [path, setPath] = useState('/');
  const [draft, setDraft] = useState('/');
  const [nonce, setNonce] = useState(0);
  const go = (p) => {
    const c = cleanPath(p);
    setPath(c);
    setDraft(c);
    setNonce((n) => n + 1);
  };
  // يُعاد تحميل الإطار بعد كل نسخة جديدة، أو اكتمال صورة، أو إعادة تشغيل الخادم
  const doneImages = (site.images || []).filter((i) => i.status === 'done').length;
  const frameKey = `${site.version}|${doneImages}|${run.startedAt}|${run.port}|${nonce}`;
  const url = run.status === 'running' ? siteUrl(run, path) : '';
  const copy = async (t) => {
    try {
      await navigator.clipboard.writeText(t);
      toast('📋 نُسخت كلمة المرور', 'ok');
    } catch {
      toast(t, 'info');
    }
  };
  const lastErr = [...(run.logs || [])].reverse().find((l) => l.k === 'err');

  return (
    <div className="site-preview">
      <div className="site-bar">
        <span className={`badge ${run.status === 'running' ? 'free' : run.status === 'crashed' ? 'err' : run.status === 'starting' ? 'accent' : ''}`}>
          {RUN_STATUS[run.status] || run.status}
          {run.kind === 'static' && run.status === 'running' ? ' (واجهة فقط)' : ''}
        </span>
        <div className="chips">
          {DEVICES.map(([id, label]) => (
            <button key={id} type="button" className={`chip ${device === id ? 'active' : ''}`} onClick={() => setDevice(id)} title={`عرض ${label}`}>
              {label}
            </button>
          ))}
        </div>
        <form className="site-path" onSubmit={(e) => { e.preventDefault(); go(draft); }}>
          <span dir="ltr" className="faint">localhost:{run.port || '—'}</span>
          <input className="input" dir="ltr" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="مسار الصفحة" />
        </form>
        <button className="btn sm" onClick={() => setNonce((n) => n + 1)} disabled={!url} title="تحديث المعاينة">⟳</button>
        {url && <a className="btn sm" href={url} target="_blank" rel="noreferrer" title="افتح في تبويب جديد">↗ افتح</a>}
        <button className={`btn sm ${site.mode === 'managed' ? 'primary' : ''}`} onClick={() => go('/admin')} disabled={!url} title="لوحة التحكم (إن كان للموقع لوحة)">
          {site.mode === 'managed' ? 'لوحة الإدارة' : '🔐 /admin'}
        </button>
        <button type="button" className="badge site-pass" onClick={() => copy(site.adminPassword)} title="كلمة مرور لوحة التحكم أثناء المعاينة — اضغط للنسخ">
          🔑 {site.adminPassword}
        </button>
        {run.status === 'running' ? (
          <>
            <button className="btn sm" onClick={onRun} disabled={!!acting} title="إعادة تشغيل الخادم">↻</button>
            <button className="btn sm" onClick={onStop} disabled={!!acting} title="إيقاف الخادم">⏹</button>
          </>
        ) : (
          <button className="btn sm primary" onClick={onRun} disabled={!!acting || run.status === 'starting'}>
            {acting === 'run' ? <span className="spinner" /> : '▶ شغّل'}
          </button>
        )}
      </div>
      <div className={`site-stage ${device}`}>
        {url ? (
          <iframe
            key={frameKey}
            src={url}
            className="site-frame"
            title="معاينة الموقع"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
          />
        ) : (
          <div className="site-off">
            {run.status === 'crashed' ? (
              <>
                <div className="big">🐞</div>
                <b>الخادم متعطل</b>
                <span className="faint">{run.error}</span>
                {lastErr && <code className="site-errline" dir="ltr">{lastErr.s}</code>}
                <span className="row">
                  {onFix && <button className="btn primary" onClick={onFix} disabled={site.busy}>🐞 صلّح الأخطاء</button>}
                  <button className="btn" onClick={onRun} disabled={!!acting}>↻ جرّب التشغيل مرة ثانية</button>
                </span>
              </>
            ) : run.status === 'starting' || acting === 'run' ? (
              <>
                <span className="spinner" style={{ width: 28, height: 28 }} />
                <span className="faint">يشغّل الموقع…</span>
              </>
            ) : (
              <>
                <div className="big">🌐</div>
                <span className="faint">الموقع متوقف</span>
                <button className="btn primary" onClick={onRun} disabled={!!acting}>▶ شغّل الموقع</button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
