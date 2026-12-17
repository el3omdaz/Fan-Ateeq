import { useEffect, useMemo, useRef, useState } from 'react';
import { api, timeAgo } from '../api.js';
import { useStore } from '../store.jsx';
import { countAr, fmtSize, rawUrl } from './shared.js';

const firstFile = (files) => (files.find((f) => f.path === 'public/index.html') || files.find((f) => f.path === 'server.js') || files[0])?.path || null;
const order = (a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path);

// ملفات الموقع: قراءة وتعديل يدوي (كل حفظ نسخة جديدة، بلا تكلفة)
export function CodeView({ site, locked, onSite }) {
  const { toast } = useStore();
  const files = useMemo(() => [...(site.files || [])].sort(order), [site.files]);
  const [sel, setSel] = useState(() => firstFile(files));
  const [content, setContent] = useState('');
  const [orig, setOrig] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const dirty = orig != null && content !== orig;
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const exists = files.some((f) => f.path === sel);

  useEffect(() => {
    if (!sel || dirtyRef.current) return;
    if (!site.files.some((f) => f.path === sel)) {
      setContent('');
      setOrig('');
      return;
    }
    let live = true;
    setLoading(true);
    api
      .get(`/api/sites/${site.id}/file?path=${encodeURIComponent(sel)}`)
      .then((r) => { if (live) { setContent(r.content); setOrig(r.content); } })
      .catch((e) => toast(e.message, 'err'))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [sel, site.id, site.version]);

  const open = (p) => {
    if (p === sel) return;
    if (dirty && !confirm('عندك تعديلات غير محفوظة على هذا الملف — تتجاهلها؟')) return;
    setOrig(null);
    setContent('');
    setSel(p);
  };
  const create = () => {
    const p = prompt('مسار الملف الجديد (بأحرف إنجليزية)، مثلاً: public/about.html');
    if (p?.trim()) open(p.trim().replace(/^\/+/, ''));
  };
  const save = async () => {
    if (!sel || !dirty || saving) return;
    setSaving(true);
    try {
      const x = await api.put(`/api/sites/${site.id}/file`, { path: sel, content });
      setOrig(content);
      onSite(x);
      toast(`✓ حُفظ — النسخة ${x.version}`, 'ok');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };
  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save();
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      const el = e.currentTarget;
      const { selectionStart: a, selectionEnd: b } = el;
      const next = `${content.slice(0, a)}  ${content.slice(b)}`;
      setContent(next);
      requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = a + 2; });
    }
  };

  return (
    <div className="site-code">
      <div className="site-files">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <b>الملفات ({files.length})</b>
          <button className="btn ghost sm" onClick={create} disabled={locked} title="ملف جديد">＋</button>
        </div>
        {files.map((f) => {
          const i = f.path.lastIndexOf('/');
          return (
            <button key={f.path} className={`site-file ${f.path === sel ? 'active' : ''}`} onClick={() => open(f.path)} title={f.path}>
              <span dir="ltr"><span className="faint">{i >= 0 ? f.path.slice(0, i + 1) : ''}</span>{f.path.slice(i + 1)}</span>
              <small>{fmtSize(f.size)}</small>
            </button>
          );
        })}
        {sel && !exists && <div className="site-file active"><span dir="ltr">{sel}</span><small>جديد</small></div>}
        {site.binaries?.length > 0 && (
          <>
            <b style={{ marginTop: 10 }}>الصور ({site.binaries.length})</b>
            <div className="site-bins">
              {site.binaries.map((b) => (
                <a key={b.path} href={rawUrl(site.id, b.path, site.updatedAt)} target="_blank" rel="noreferrer" title={`${b.path} · ${fmtSize(b.size)}`}>
                  {/\.(png|jpe?g|webp)$/i.test(b.path) ? <img src={rawUrl(site.id, b.path, site.updatedAt)} alt="" loading="lazy" /> : <span>📦</span>}
                </a>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="site-editor">
        <div className="row site-editor-bar">
          <code dir="ltr" className="grow">{sel || '—'}</code>
          {loading && <span className="spinner" />}
          {dirty && <span className="badge accent">تعديل غير محفوظ</span>}
          <button className="btn sm primary" onClick={save} disabled={!dirty || saving || locked} title="Ctrl+S">
            {saving ? <span className="spinner" /> : '💾 احفظ'}
          </button>
        </div>
        <textarea
          className="site-textarea"
          dir="ltr"
          spellCheck={false}
          wrap="off"
          value={content}
          readOnly={locked || !sel}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={onKey}
          placeholder={sel ? '' : 'اختر ملفاً'}
        />
        {locked && <div className="dchat-lock">التعديل اليدوي متاح بعد انتهاء الطلب الجاري.</div>}
      </div>
    </div>
  );
}

// النسخ: كل بناء أو تعديل نسخة، والاسترجاع ينشئ نسخة جديدة فلا يضيع شيء
export function Versions({ site, locked, onSite }) {
  const { toast } = useStore();
  const [acting, setActing] = useState(0);
  const restore = async (n) => {
    if (!confirm(`ترجّع الموقع لما كان عليه في النسخة ${n}؟\nتُحفظ كنسخة جديدة، وتقدر ترجع للحالية في أي وقت.`)) return;
    setActing(n);
    try {
      const x = await api.post(`/api/sites/${site.id}/restore`, { n });
      onSite(x);
      toast(`↩️ رجع الموقع للنسخة ${n}`, 'ok');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setActing(0);
    }
  };
  const list = [...(site.versions || [])].reverse();
  if (!list.length) return <div className="empty">لا توجد نسخ بعد.</div>;
  return (
    <div className="site-versions">
      {list.map((v) => (
        <div key={v.n} className={`site-ver ${v.n === site.version ? 'cur' : ''}`}>
          <b>#{v.n}</b>
          <span className="grow site-ver-note">{v.note}</span>
          <span className="faint">{timeAgo(v.at)} · {countAr(v.files, 'ملف واحد', 'ملفان', 'ملفات', 'ملفاً')}</span>
          {v.n === site.version ? (
            <span className="badge free">الحالية</span>
          ) : (
            <button className="btn sm" disabled={locked || !!acting} onClick={() => restore(v.n)}>
              {acting === v.n ? <span className="spinner" /> : '↩️ رجّعها'}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// سجل خادم الموقع
export function Logs({ site, onFix }) {
  const box = useRef(null);
  const logs = site.run?.logs || [];
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [logs.length, logs[logs.length - 1]?.t]);
  const errors = logs.some((l) => l.k === 'err');
  return (
    <div className="site-logs-wrap">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="faint">مخرجات خادم الموقع (console.log والأخطاء) — آخر 150 سطراً.</span>
        {onFix && (errors || site.run?.status === 'crashed') && (
          <button className="btn sm primary" onClick={onFix} disabled={site.busy}>🐞 أرسلها للذكاء يصلّحها</button>
        )}
      </div>
      <div className="site-logs" dir="ltr" ref={box}>
        {logs.length ? logs.map((l, i) => (
          <div key={i} className={`site-log ${l.k}`}>
            <time>{new Date(l.t).toLocaleTimeString('en-GB')}</time>
            <span>{l.s}</span>
          </div>
        )) : <div className="faint">لا يوجد شيء بعد.</div>}
      </div>
    </div>
  );
}
