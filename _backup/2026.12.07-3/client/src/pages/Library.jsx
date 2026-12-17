import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useStore } from '../store.jsx';
import { Gallery, MediaPreview } from '../components/ui.jsx';

const FILTERS = [
  { id: 'all', label: 'الكل' },
  { id: 'image', label: '🖼️ صور' },
  { id: 'video', label: '🎬 فيديو' },
  { id: 'audio', label: '🎵 صوت' },
  { id: 'model', label: '🧊 3D' },
  { id: 'fav', label: '★ المفضلة' },
  { id: 'active', label: '⏳ جارية' },
  { id: 'failed', label: '⚠️ فاشلة' },
  { id: 'uploads', label: '📎 ملفاتي المرفوعة' },
];

const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)}MB` : `${Math.ceil(b / 1024)}KB`);

// الملفات التي رفعتها كمراجع — محفوظة على جهازك في data/uploads
function Uploads({ q }) {
  const { toast } = useStore();
  const [list, setList] = useState(null);
  const load = () => api.get('/api/uploads').then(setList).catch((e) => toast(e.message, 'err'));
  useEffect(() => { load(); }, []);
  if (!list) return <span className="spinner" />;
  const s = q.trim().toLowerCase();
  const shown = list.filter((u) => !s || u.name.toLowerCase().includes(s));
  const remove = async (u) => {
    if (!confirm(`حذف «${u.name}» من جهازك؟`)) return;
    await api.del(`/api/uploads?local=${encodeURIComponent(u.local)}`);
    load();
  };
  return (
    <>
      <p className="faint" style={{ marginTop: 0 }}>📁 محفوظة على جهازك داخل مجلد التطبيق: <code dir="ltr">data\uploads</code> — يمكنك اختيارها كمراجع من زر «📚 من المكتبة / مرفوعاتي» في أي حقل ملف.</p>
      {!shown.length && <div className="empty"><div className="big">📎</div>لا توجد ملفات مرفوعة</div>}
      <div className="gallery">
        {shown.map((u) => (
          <div className="tile" key={u.local}>
            <div className="media"><MediaPreview output={{ type: u.type, local: u.local }} controls={u.type === 'audio'} /></div>
            <div className="info">
              <div className="p" style={{ minHeight: 0 }} dir="ltr">{u.name}</div>
              <div className="meta">
                <span>{size(u.size)} · {new Date(u.at).toLocaleDateString('ar')}</span>
                <span className="row" style={{ gap: 4 }}>
                  <a className="btn ghost sm" href={u.local} target="_blank" rel="noreferrer">فتح</a>
                  <button className="btn ghost sm danger" onClick={() => remove(u)}>حذف</button>
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

export default function Library() {
  const { library, settings } = useStore();
  const [filter, setFilter] = useState('all');
  const [brandId, setBrandId] = useState('all');
  const [q, setQ] = useState('');
  const brands = settings?.brands || [];

  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return library.filter((it) => {
      if (filter === 'fav' && !it.favorite) return false;
      if (filter === 'active' && !['processing', 'pending'].includes(it.status)) return false;
      if (filter === 'failed' && it.status !== 'failed') return false;
      if (['image', 'video', 'audio', 'model'].includes(filter) && it.outputs?.[0]?.type !== filter) return false;
      if (brandId !== 'all' && (it.meta?.brandId || '') !== brandId) return false;
      if (s && !`${it.prompt} ${it.title} ${it.model} ${it.modelName}`.toLowerCase().includes(s)) return false;
      return true;
    });
  }, [library, filter, q, brandId]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>المكتبة</h1>
          <p>كل ما ولّدته محفوظ على جهازك ({library.length} عنصر) — اضغط على أي عنصر لعرضه وإعادة استخدامه.</p>
        </div>
        <div className="row">
          {brands.length > 0 && (
            <select className="select" style={{ width: 190 }} value={brandId} onChange={(e) => setBrandId(e.target.value)}>
              <option value="all">كل العلامات</option>
              {brands.map((b) => <option key={b.id} value={b.id}>🏷️ {b.name}</option>)}
              <option value="">بدون علامة</option>
            </select>
          )}
          <div className="search" style={{ width: 260 }}>
            <input className="input" placeholder="ابحث في البرومبتات…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
      </div>
      <div className="chips" style={{ marginBottom: 18 }}>
        {FILTERS.map((f) => (
          <button key={f.id} className={`chip ${filter === f.id ? 'active' : ''}`} onClick={() => setFilter(f.id)}>{f.label}</button>
        ))}
      </div>
      {filter === 'uploads' ? <Uploads q={q} /> : <Gallery items={items} empty={<div className="empty"><div className="big">📚</div>لا توجد عناصر هنا بعد</div>} />}
    </div>
  );
}
