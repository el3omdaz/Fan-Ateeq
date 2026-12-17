import { useEffect, useMemo, useState } from 'react';
import { api, mediaSrc } from '../api.js';
import { useStore } from '../store.jsx';
import { MediaPreview, Modal, Tile, Toggle } from '../components/ui.jsx';

const PLATFORMS = [
  { id: 'instagram', ic: '📸', label: 'انستقرام' },
  { id: 'tiktok', ic: '🎵', label: 'تيك توك' },
  { id: 'snapchat', ic: '👻', label: 'سناب شات' },
  { id: 'x', ic: '✖️', label: 'X' },
  { id: 'facebook', ic: '📘', label: 'فيسبوك' },
  { id: 'linkedin', ic: '💼', label: 'لينكدإن' },
  { id: 'youtube', ic: '▶️', label: 'يوتيوب' },
];
const FORMATS = [
  { id: 'post', label: 'بوست', ratio: '4:5' },
  { id: 'carousel', label: 'كاروسيل', ratio: '4:5' },
  { id: 'story', label: 'ستوري', ratio: '9:16' },
  { id: 'reel', label: 'ريلز', ratio: '9:16' },
];
const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const pIcon = (id) => PLATFORMS.find((p) => p.id === id)?.ic || '📣';
const nextMonth = () => {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const monthLabel = (m) => new Date(`${m}-01T12:00:00`).toLocaleDateString('ar', { month: 'long', year: 'numeric' });

function NewCalendar({ onClose, onCreated }) {
  const { toast, settings } = useStore();
  const [f, setF] = useState({ month: nextMonth(), count: 12, platforms: ['instagram', 'tiktok'], videoShare: 30, goals: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const brand = settings?.brands?.find((b) => b.id === settings.activeBrandId);
  const togglePlatform = (id) => setF((x) => ({ ...x, platforms: x.platforms.includes(id) ? x.platforms.filter((p) => p !== id) : [...x.platforms, id] }));

  const create = async () => {
    if (!settings?.openrouterKey) return toast('أضف مفتاح OpenRouter أولاً', 'err');
    if (!f.platforms.length) return toast('اختر منصة واحدة على الأقل', 'err');
    setBusy(true);
    try {
      onCreated(await api.post('/api/calendars', f));
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="تقويم محتوى جديد" size="sm" onClose={onClose}>
      <div className="stack">
        <div className="faint">للعلامة: <b>{brand?.name || 'بدون علامة — أضف علامتك من صفحة العلامات لنتائج أدق'}</b></div>
        <div className="grid-2">
          <div className="field"><label>الشهر</label><input className="input" type="month" value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} /></div>
          <div className="field"><label>عدد المنشورات: {f.count}</label><input type="range" min={4} max={31} value={f.count} onChange={(e) => setF({ ...f, count: Number(e.target.value) })} style={{ accentColor: 'var(--accent)' }} /></div>
        </div>
        <div className="field">
          <label>المنصات</label>
          <div className="chips">{PLATFORMS.map((p) => <button key={p.id} type="button" className={`chip ${f.platforms.includes(p.id) ? 'active' : ''}`} onClick={() => togglePlatform(p.id)}>{p.ic} {p.label}</button>)}</div>
        </div>
        <div className="field"><label>نسبة الفيديو: {f.videoShare}%</label><input type="range" min={0} max={100} step={10} value={f.videoShare} onChange={(e) => setF({ ...f, videoShare: Number(e.target.value) })} style={{ accentColor: 'var(--accent)' }} /></div>
        <div className="field"><label>الأهداف والعروض</label><textarea className="textarea" rows={3} value={f.goals} onChange={(e) => setF({ ...f, goals: e.target.value })} placeholder="مثال: زيادة الطلبات من التطبيق، عرض 1+1 على القهوة الباردة، إطلاق منيو الشتاء" /></div>
        <div className="field"><label>ملاحظات (اختياري)</label><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="مناسبات، أيام ممنوعة، أسلوب معين…" /></div>
        <button className="btn primary lg" onClick={create} disabled={busy}>{busy ? <><span className="spinner" /> يكتب الخطة… (قد يستغرق دقيقة)</> : '✨ اكتب خطة الشهر'}</button>
      </div>
    </Modal>
  );
}

function ItemEditor({ cal, item, onChange, onDelete, onClose, onGenerate, busy }) {
  const { library, toast, setViewing } = useStore();
  const asset = item.itemId ? library.find((i) => i.id === item.itemId) : null;
  const set = (k) => (e) => onChange({ ...item, [k]: e.target.value });
  const copy = (t) => navigator.clipboard.writeText(t).then(() => toast('تم النسخ', 'ok'));
  return (
    <Modal title={`${pIcon(item.platform)} ${item.title || 'منشور'}`} onClose={onClose}>
      <div className="viewer" style={{ gridTemplateColumns: 'minmax(0, 1fr) 320px' }}>
        <div className="stack">
          <div className="grid-2">
            <div className="field"><label>العنوان</label><input className="input" value={item.title} onChange={set('title')} /></div>
            <div className="field"><label>التاريخ</label><input className="input" type="date" min={`${cal.month}-01`} max={`${cal.month}-31`} value={item.date} onChange={set('date')} /></div>
          </div>
          <div className="row">
            <select className="select" style={{ width: 160 }} value={item.platform} onChange={set('platform')}>{PLATFORMS.map((p) => <option key={p.id} value={p.id}>{p.ic} {p.label}</option>)}</select>
            <select className="select" style={{ width: 140 }} value={item.format} onChange={(e) => onChange({ ...item, format: e.target.value, aspect_ratio: FORMATS.find((x) => x.id === e.target.value)?.ratio || item.aspect_ratio })}>{FORMATS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
            <div className="chips">
              {['image', 'video'].map((m) => <button key={m} type="button" className={`chip ${item.media === m ? 'active' : ''}`} onClick={() => onChange({ ...item, media: m })}>{m === 'image' ? '🖼️ صورة' : '🎬 فيديو'}</button>)}
            </div>
          </div>
          <div className="field"><label>الفكرة</label><input className="input" value={item.idea} onChange={set('idea')} /></div>
          <div className="field">
            <label>الكابشن <button type="button" className="btn ghost sm" onClick={() => copy(`${item.caption}\n\n${item.hashtags}`)}>نسخ مع الهاشتاقات</button></label>
            <textarea className="textarea" rows={6} value={item.caption} onChange={set('caption')} />
          </div>
          <div className="field"><label>الهاشتاقات</label><input className="input" value={item.hashtags} onChange={set('hashtags')} /></div>
          <div className="field"><label>وصف التصميم للنموذج (إنجليزي)</label><textarea className="textarea" rows={4} dir="ltr" value={item.prompt} onChange={set('prompt')} /></div>
        </div>
        <div className="viewer-side">
          <div className="viewer-media" style={{ minHeight: 220 }}>
            {asset ? (asset.status === 'completed' && asset.outputs?.[0] ? <MediaPreview output={asset.outputs[0]} controls /> : <Tile item={asset} compact onOpen={setViewing} />) : <span className="faint">لم يُولَّد بعد</span>}
          </div>
          <button className="btn primary" onClick={() => onGenerate(item)} disabled={busy}>{busy ? <span className="spinner" /> : item.itemId ? '↻ أعد التوليد' : `✨ ولّد ${item.media === 'video' ? 'الفيديو' : 'الصورة'}`}</button>
          {asset?.status === 'completed' && <a className="btn" href={mediaSrc(asset.outputs[0])} download target="_blank" rel="noreferrer">⬇ تنزيل</a>}
          <Toggle checked={item.status === 'published'} onChange={(v) => onChange({ ...item, status: v ? 'published' : item.itemId ? 'generated' : 'draft' })} label="تم النشر" />
          <button className="btn ghost sm danger" onClick={() => onDelete(item)}>حذف المنشور</button>
        </div>
      </div>
    </Modal>
  );
}

export default function Calendar() {
  const { toast, settings, library, loadLibrary } = useStore();
  const [list, setList] = useState([]);
  const [cid, setCid] = useState(null);
  const [cal, setCal] = useState(null);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [withLogo, setWithLogo] = useState(false);
  const brand = settings?.brands?.find((b) => b.id === (cal?.brandId || settings.activeBrandId));

  const loadList = () => api.get('/api/calendars').then(setList).catch((e) => toast(e.message, 'err'));
  useEffect(() => { loadList(); }, []);
  useEffect(() => {
    if (!cid) return setCal(null);
    api.get(`/api/calendars/${cid}`).then((c) => { setCal(c); setDirty(false); }).catch((e) => toast(e.message, 'err'));
  }, [cid]);

  // حفظ تلقائي للتعديلات
  useEffect(() => {
    if (!dirty || !cal) return;
    const t = setTimeout(() => api.put(`/api/calendars/${cal.id}`, { title: cal.title, items: cal.items }).then(() => setDirty(false)).catch((e) => toast(e.message, 'err')), 700);
    return () => clearTimeout(t);
  }, [cal, dirty]);

  const edit = (c) => { setCal(c); setDirty(true); };
  const editItem = (it) => edit({ ...cal, items: cal.items.map((x) => (x.id === it.id ? it : x)) });

  const flush = async () => {
    if (dirty) await api.put(`/api/calendars/${cal.id}`, { title: cal.title, items: cal.items });
  };

  const generate = async (it) => {
    setBusy(it.id);
    try {
      await flush();
      const c = await api.post(`/api/calendars/${cal.id}/items/${it.id}/generate`, { withLogo });
      setCal(c);
      setDirty(false);
      loadLibrary();
      toast('بدأ التوليد', 'ok');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const generateAll = async (media) => {
    const pending = cal.items.filter((i) => !i.itemId && (media !== 'image' || i.media === 'image'));
    if (!pending.length) return toast('كل المنشورات مولَّدة بالفعل', 'info');
    if (!confirm(`سيتم توليد ${pending.length} ${media === 'image' ? 'صورة' : 'منشوراً'} — التكلفة تُحسب من رصيدك. متابعة؟`)) return;
    setBusy('all');
    try {
      await flush();
      const r = await api.post(`/api/calendars/${cal.id}/generate-all`, { media, withLogo });
      setCal(r.calendar);
      setDirty(false);
      loadLibrary();
      toast(`بدأ توليد ${r.started} منشور${r.errors.length ? ` — ${r.errors.length} أخطاء` : ''}`, r.errors.length ? 'err' : 'ok');
      if (r.errors.length) toast(r.errors[0], 'err');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const exportCsv = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['التاريخ', 'المنصة', 'النوع', 'العنوان', 'الكابشن', 'الهاشتاقات', 'الملف', 'الحالة']];
    for (const it of cal.items) {
      const a = it.itemId ? library.find((x) => x.id === it.itemId) : null;
      const file = a?.outputs?.[0] ? new URL(mediaSrc(a.outputs[0]), location.origin).href : '';
      rows.push([it.date, it.platform, it.format, it.title, it.caption, it.hashtags, file, it.status]);
    }
    const blob = new Blob(['﻿' + rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${cal.title || 'calendar'}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const remove = async () => {
    if (!confirm('حذف التقويم؟ الصور والفيديوهات تبقى في المكتبة.')) return;
    await api.del(`/api/calendars/${cal.id}`);
    setCid(null);
    loadList();
  };

  const grid = useMemo(() => {
    if (!cal) return [];
    const [y, m] = cal.month.split('-').map(Number);
    const first = new Date(y, m - 1, 1).getDay();
    const days = new Date(y, m, 0).getDate();
    const cells = Array.from({ length: first }, () => null);
    for (let d = 1; d <= days; d++) {
      const key = `${cal.month}-${String(d).padStart(2, '0')}`;
      cells.push({ d, key, items: cal.items.filter((i) => i.date === key) });
    }
    return cells;
  }, [cal]);

  if (!cal)
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1>تقويم المحتوى</h1>
            <p>خطة شهر كاملة بالكابشن والهاشتاقات ووصف التصميم، ثم توليد الصور والفيديوهات بضغطة.</p>
          </div>
          <button className="btn primary lg" onClick={() => setCreating(true)}>+ تقويم جديد</button>
        </div>
        {!list.length && <div className="empty card"><div className="big">📅</div>ابدأ أول خطة شهرية لعلامتك التجارية.</div>}
        <div className="tpl-grid">
          {list.map((c) => (
            <button key={c.id} className="tpl" onClick={() => setCid(c.id)}>
              <span className="ic">📅</span>
              <b>{c.title}</b>
              <span className="faint">{monthLabel(c.month)}{c.brandName ? ` · ${c.brandName}` : ''}</span>
              <div className="meter"><i style={{ width: `${c.count ? (c.generated / c.count) * 100 : 0}%` }} /></div>
              <span className="faint">{c.generated} / {c.count} مولَّد</span>
            </button>
          ))}
        </div>
        {creating && <NewCalendar onClose={() => setCreating(false)} onCreated={(c) => { setCreating(false); loadList(); setCid(c.id); }} />}
      </div>
    );

  const open = cal.items.find((i) => i.id === openId);
  const thumb = (it) => {
    const a = it.itemId ? library.find((x) => x.id === it.itemId) : null;
    if (!a) return null;
    if (a.status === 'completed' && a.outputs?.[0]) return <MediaPreview output={a.outputs[0]} />;
    if (a.status === 'failed') return <span title={a.error}>⚠️</span>;
    return <span className="spinner" />;
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <button className="btn ghost sm" onClick={() => { setCid(null); loadList(); }}>→ كل التقاويم</button>
          <input className="input" value={cal.title} onChange={(e) => edit({ ...cal, title: e.target.value })} style={{ fontSize: 22, fontWeight: 700, background: 'none', border: 0, padding: '4px 0' }} />
          <span className="faint">{monthLabel(cal.month)}{brand ? ` · ${brand.name}` : ''} · {cal.items.length} منشور · {dirty ? 'يحفظ…' : 'محفوظ ✓'}</span>
        </div>
        <div className="row">
          {brand?.logoLocal && <Toggle checked={withLogo} onChange={setWithLogo} label="ضع الشعار في الصور" />}
          <button className="btn" onClick={() => generateAll('image')} disabled={!!busy}>{busy === 'all' ? <span className="spinner" /> : '🖼️ ولّد كل الصور'}</button>
          <button className="btn" onClick={() => generateAll('all')} disabled={!!busy}>✨ ولّد الكل</button>
          <button className="btn" onClick={exportCsv}>⬇ CSV</button>
          <button className="btn ghost sm danger" onClick={remove}>حذف</button>
        </div>
      </div>

      <div className="cal-grid">
        {WEEKDAYS.map((w) => <div key={w} className="cal-head">{w}</div>)}
        {grid.map((cell, i) =>
          cell ? (
            <div key={cell.key} className="cal-cell">
              <span className="cal-day">{cell.d}</span>
              {cell.items.map((it) => (
                <button key={it.id} className={`cal-item ${it.status}`} onClick={() => setOpenId(it.id)} title={it.idea}>
                  <span className="cal-thumb">{thumb(it) || (it.media === 'video' ? '🎬' : '🖼️')}</span>
                  <span className="cal-text">{pIcon(it.platform)} {it.title}</span>
                </button>
              ))}
            </div>
          ) : (
            <div key={`e${i}`} className="cal-cell empty-cell" />
          )
        )}
      </div>

      <div className="cal-agenda stack">
        {cal.items.map((it) => (
          <button key={it.id} className={`cal-row ${it.status}`} onClick={() => setOpenId(it.id)}>
            <span className="cal-thumb big">{thumb(it) || (it.media === 'video' ? '🎬' : '🖼️')}</span>
            <span className="grow" style={{ textAlign: 'start' }}>
              <b>{it.date} · {pIcon(it.platform)} {it.title}</b>
              <span className="faint" style={{ display: 'block' }}>{it.idea}</span>
            </span>
            <span className="badge">{FORMATS.find((x) => x.id === it.format)?.label || it.format}</span>
            {it.status === 'published' && <span className="badge free">منشور</span>}
          </button>
        ))}
      </div>

      {open && (
        <ItemEditor
          cal={cal}
          item={open}
          busy={busy === open.id}
          onChange={editItem}
          onGenerate={generate}
          onClose={() => setOpenId(null)}
          onDelete={(it) => { setOpenId(null); edit({ ...cal, items: cal.items.filter((x) => x.id !== it.id) }); }}
        />
      )}
    </div>
  );
}
