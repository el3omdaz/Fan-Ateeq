import { useState } from 'react';
import { api } from '../api.js';
import { Modal } from '../components/ui.jsx';
import { useStore } from '../store.jsx';
import { fileToDataUrl, imagesOf, saveLocal } from './shared.js';

const fields = [
  ['reference', 'صورة التصميم', 'ارفع لقطة توضح ألوان المتجر وتوزيع الواجهة.'],
  ['logo', 'الشعار', 'استخدم ملف الشعار الأصلي.'],
  ['hero', 'صورة الواجهة', 'اختيارية. ارفع صورة المنتج أو الخلفية بدون نصوص الصفحة.'],
];

function StoreArtwork({ design, logo, hero, onClick, selected }) {
  const [, r, g, b] = design.background.match(/^#(..)(..)(..)$/) || [];
  const light = [r, g, b].every(Boolean) && (parseInt(r, 16) * .299 + parseInt(g, 16) * .587 + parseInt(b, 16) * .114) > 145;
  const colors = { '--sample-bg': design.background, '--sample-accent': design.accent, '--sample-ink': light ? '#171a17' : '#fff5e4' };
  return (
    <button type="button" className="store-look" onClick={onClick} aria-pressed={selected}>
      <span className={`store-mini store-mini-${design.style}${hero ? ' has-art' : ''}`} style={colors}>
        <span className="store-mini-top">
          <img alt="" src={logo} />
          <span>التصنيفات <i /> العروض</span>
        </span>
        <span className="store-mini-hero">
          {hero && <img alt="" src={hero} />}
          <span className="store-mini-copy">
            <b dir="auto">{design.headline}</b>
            <span>{design.cta}</span>
          </span>
        </span>
        <span className="store-mini-products">المنتجات <i /><i /><i /></span>
      </span>
      <span className="store-look-label"><b>{design.label}</b><span className="faint">{design.detail}</span></span>
    </button>
  );
}

export default function NewManagedStore({ onClose, onCreated }) {
  const { settings, toast } = useStore();
  const [title, setTitle] = useState('');
  const [media, setMedia] = useState({});
  const [analyze, setAnalyze] = useState(true);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState('classic');
  const [busy, setBusy] = useState('');
  const hasAI = !!(settings?.kieKey || settings?.openrouterKey);
  const locked = !!busy;
  const ready = title.trim() && media.reference && media.logo;

  const replace = async (id, fileList) => {
    if (!fileList?.length || locked) return;
    const [file] = imagesOf(fileList);
    if (!file) return toast('اختر PNG أو JPG أو WebP', 'err');
    if (file.size > 25 * 1024 * 1024) return toast('حجم الصورة يتجاوز 25 ميغابايت', 'err');
    setBusy(id);
    try {
      const value = await saveLocal(await fileToDataUrl(file), file.name);
      setMedia((previous) => ({ ...previous, [id]: { value, name: file.name } }));
      setResult(null);
    } catch (error) {
      toast(error.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const generate = async () => {
    setBusy('variants');
    try {
      const result = await api.post('/api/sites/store-designs', {
        title, reference: media.reference.value, logo: media.logo.value, hero: media.hero?.value, analyze: analyze && hasAI,
      });
      setResult(result);
      setSelected(result.variants[0].style);
    } catch (error) {
      toast(error.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const create = async () => {
    setBusy('create');
    try {
      const site = await api.post('/api/sites/managed-store', {
        title, reference: media.reference.value, logo: media.logo.value, hero: result.hero, design: result.variants.find((v) => v.style === selected),
      });
      onCreated(site);
    } catch (error) {
      toast(error.message, 'err');
    } finally {
      setBusy('');
    }
  };

  return (
    <Modal title="متجر قابل للتخصيص" size="lg" onClose={locked ? () => {} : onClose}>
      <div className="stack">
        {result ? (
          <>
            <h3>اختر توزيع الواجهة</h3>
            <div className="store-looks">
              {result.variants.map((variant) => (
                <StoreArtwork key={variant.style} design={variant} logo={media.logo.value} hero={result.hero}
                  selected={selected === variant.style} onClick={() => { if (!locked) setSelected(variant.style); }} />
              ))}
            </div>
            {result.notice && <p className="help">{result.notice}</p>}
            <div className="row store-wizard-actions">
              <button type="button" className="btn" onClick={() => setResult(null)} disabled={locked}>تغيير الملفات</button>
              <button type="button" className="btn primary" onClick={create} disabled={locked}>
                {busy === 'create' ? 'جارٍ تجهيز المتجر…' : 'أنشئ المتجر'}
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="field">
              اسم المتجر
              <input className="input" value={title} maxLength={60} onChange={(event) => setTitle(event.target.value)} disabled={locked} />
            </label>
            <div className="store-files">
              {fields.map(([id, label, hint]) => (
                <div key={id} className="stack store-file">
                  <label className="field">
                    <span>{label}{id !== 'hero' && <span className="req">*</span>}</span>
                    {media[id] && <img className="store-upload-preview" src={media[id].value} alt="" />}
                    <input type="file" className="input" accept="image/png,image/jpeg,image/webp" disabled={locked}
                      onChange={(event) => { void replace(id, event.target.files); event.target.value = ''; }} />
                    <span className="help">{busy === id ? 'جارٍ حفظ الصورة…' : media[id]?.name || hint}</span>
                  </label>
                  {media[id] && <button className="btn ghost sm" disabled={locked} onClick={() => setMedia({ ...media, [id]: null })}>إزالة</button>}
                </div>
              ))}
            </div>
            {hasAI && (
              <label className="row">
                <input type="checkbox" checked={analyze} disabled={locked} onChange={(event) => setAnalyze(event.target.checked)} />
                تحليل ألوان التصميم ونصه واستخراج صورة الواجهة بالذكاء الاصطناعي
              </label>
            )}
            <div className="row store-wizard-actions">
              {hasAI && analyze && <span className="help">التحليل يرسل صورة التصميم إلى مزوّد النموذج المحدد في الإعدادات.</span>}
              <button type="button" className="btn primary" disabled={locked || !ready} onClick={generate}>
                {busy === 'variants' ? 'جارٍ تحضير الأشكال…' : 'اعرض الأشكال'}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
