import { useState } from 'react';
import { api, uploadFile } from '../api.js';
import { useStore } from '../store.jsx';
import { Modal } from '../components/ui.jsx';

const EMPTY = { name: '', description: '', audience: '', colors: '', tone: 'احترافي وجذاب', language: 'العربية (لهجة سعودية)', handles: '', logoUrl: '', logoLocal: '' };

function BrandForm({ initial, onClose, onSaved }) {
  const { toast } = useStore();
  const [f, setF] = useState({ ...EMPTY, ...initial });
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const uploadLogo = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const r = await uploadFile(file, { localOnly: true });
      setF((x) => ({ ...x, logoUrl: r.url, logoLocal: r.local }));
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    if (!f.name.trim()) return toast('اكتب اسم العلامة', 'err');
    setBusy(true);
    try {
      if (initial?.id) await api.put(`/api/brands/${initial.id}`, f);
      else await api.post('/api/brands', f);
      onSaved();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={initial?.id ? `تعديل: ${initial.name}` : 'علامة تجارية جديدة'} size="sm" onClose={onClose}>
      <div className="stack">
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <label className="brand-logo-pick" title="شعار العلامة (PNG شفاف أفضل)">
            {uploading ? <span className="spinner" /> : f.logoLocal ? <img src={f.logoLocal} alt="" /> : <span>＋ الشعار</span>}
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { uploadLogo(e.target.files[0]); e.target.value = ''; }} />
          </label>
          <div className="field grow">
            <label>اسم العلامة<span className="req">*</span></label>
            <input className="input" value={f.name} onChange={set('name')} placeholder="مثال: مقهى الحارة" />
            {f.logoLocal && <button type="button" className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={() => setF({ ...f, logoUrl: '', logoLocal: '' })}>إزالة الشعار</button>}
          </div>
        </div>
        <div className="field"><label>النشاط والمنتجات</label><textarea className="textarea" rows={3} value={f.description} onChange={set('description')} placeholder="ماذا تبيع؟ ما الذي يميزك؟ أهم المنتجات والعروض" /></div>
        <div className="field"><label>الجمهور المستهدف</label><input className="input" value={f.audience} onChange={set('audience')} placeholder="مثال: شباب 18–30 في الرياض محبين للقهوة المختصة" /></div>
        <div className="grid-2">
          <div className="field"><label>ألوان الهوية</label><input className="input" value={f.colors} onChange={set('colors')} placeholder="بني #6B4226، كريمي، ذهبي" /></div>
          <div className="field"><label>النبرة</label><input className="input" value={f.tone} onChange={set('tone')} placeholder="ودود، فخم، مرح…" /></div>
          <div className="field"><label>لغة/لهجة المحتوى</label><input className="input" value={f.language} onChange={set('language')} /></div>
          <div className="field"><label>حسابات التواصل</label><input className="input" dir="ltr" value={f.handles} onChange={set('handles')} placeholder="@brand" /></div>
        </div>
        <button className="btn primary lg" onClick={save} disabled={busy || uploading}>{busy ? <span className="spinner" /> : 'حفظ'}</button>
      </div>
    </Modal>
  );
}

export default function Brands() {
  const { settings, loadSettings, toast, activateBrand } = useStore();
  const [editing, setEditing] = useState(null);
  const brands = settings?.brands || [];

  const remove = async (b) => {
    if (!confirm(`حذف العلامة «${b.name}»؟ أعمالها تبقى في المكتبة.`)) return;
    try {
      await api.del(`/api/brands/${b.id}`);
      await loadSettings();
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>العلامات التجارية</h1>
          <p>لكل عميل أو مشروع هويته: المساعد يكتب بنبرته، والقوالب والتقويم والمونتاج تستخدم ألوانه وشعاره.</p>
        </div>
        <button className="btn primary lg" onClick={() => setEditing({})}>+ علامة جديدة</button>
      </div>
      {!brands.length && (
        <div className="empty card">
          <div className="big">🏷️</div>
          أضف علامتك التجارية الأولى — اسمها ووصفها وألوانها وشعارها — حتى يطلع كل المحتوى بنفس الهوية.
        </div>
      )}
      <div className="tpl-grid">
        {brands.map((b) => {
          const active = b.id === settings.activeBrandId;
          return (
            <div key={b.id} className={`tpl brand-card ${active ? 'active' : ''}`}>
              <div className="row">
                <div className="brand-avatar">{b.logoLocal ? <img src={b.logoLocal} alt="" /> : b.name.slice(0, 1)}</div>
                <div className="grow">
                  <b>{b.name}</b>
                  <div className="faint">{b.tone}{b.language ? ` · ${b.language}` : ''}</div>
                </div>
                {active && <span className="badge accent">نشطة</span>}
              </div>
              {b.description && <span className="faint" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{b.description}</span>}
              {b.colors && <span className="faint">🎨 {b.colors}</span>}
              <div className="row">
                {!active && <button className="btn sm primary" onClick={() => activateBrand(b.id)}>اجعلها النشطة</button>}
                <button className="btn sm" onClick={() => setEditing(b)}>تعديل</button>
                <button className="btn sm ghost danger" onClick={() => remove(b)}>حذف</button>
              </div>
            </div>
          );
        })}
      </div>
      {editing && <BrandForm initial={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await loadSettings(); toast('تم الحفظ', 'ok'); }} />}
    </div>
  );
}
