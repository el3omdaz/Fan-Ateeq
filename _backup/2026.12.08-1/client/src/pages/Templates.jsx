import { useState } from 'react';
import { api } from '../api.js';
import { useStore } from '../store.jsx';
import { FileInput, Modal } from '../components/ui.jsx';

const FORMATS = [
  { id: '9:16', label: 'ستوري / ريلز / تيك توك (9:16)' },
  { id: '4:5', label: 'بوست انستقرام (4:5)' },
  { id: '1:1', label: 'مربع (1:1)' },
  { id: '16:9', label: 'يوتيوب / شاشة عرض (16:9)' },
  { id: '3:4', label: 'بوستر (3:4)' },
];

// prefer: معرفات عائلات النماذج بالترتيب المفضل (يُختار أول متوفر)
export const TEMPLATES = [
  { id: 'product-hero', ic: '🧴', cat: 'image', title: 'صورة منتج احترافية', d: 'منتجك في مشهد فاخر بإضاءة استوديو — ارفع صورة المنتج.', withImage: true, prefer: ['nano-banana', 'gpt-image', 'seedream', 'flux-kontext', 'flux'] },
  { id: 'offer-post', ic: '🏷️', cat: 'image', title: 'بوست عرض وخصم', d: 'تصميم عرض جذاب مع نص بارز (خصم، سعر، مدة).', prefer: ['gpt-image', 'nano-banana', 'seedream', 'qwen-image', 'midjourney'] },
  { id: 'food', ic: '🍔', cat: 'image', title: 'تصوير أكل شهي', d: 'لقطة طعام سينمائية تفتح النفس للمطاعم والكافيهات.', withImage: true, prefer: ['nano-banana', 'seedream', 'midjourney', 'flux'] },
  { id: 'model-wear', ic: '👗', cat: 'image', title: 'موديل يرتدي منتجك', d: 'عارض/عارضة أزياء يلبسون منتجك (ملابس، ساعات، عبايات).', withImage: true, prefer: ['nano-banana', 'gpt-image', 'seedream', 'flux-kontext'] },
  { id: 'occasion', ic: '🌙', cat: 'image', title: 'تهنئة مناسبة', d: 'رمضان، العيد، اليوم الوطني… بهوية علامتك.', prefer: ['midjourney', 'gpt-image', 'nano-banana', 'seedream'] },
  { id: 'real-estate', ic: '🏡', cat: 'image', title: 'إعلان عقاري', d: 'واجهات وتصاميم داخلية فاخرة لمشاريعك العقارية.', withImage: true, prefer: ['nano-banana', 'midjourney', 'seedream', 'flux'] },
  { id: 'product-video', ic: '🎥', cat: 'video', title: 'فيديو منتج يدور', d: 'حركة كاميرا سينمائية حول منتجك من صورته.', withImage: true, prefer: ['kling', 'veo', 'seedance', 'hailuo', 'wan'] },
  { id: 'ugc', ic: '🤳', cat: 'video', title: 'فيديو UGC / مؤثر', d: 'شخص يتكلم للكاميرا عن منتجك بأسلوب سوشال ميديا.', prefer: ['veo', 'sora', 'kling', 'seedance'] },
  { id: 'cinematic-ad', ic: '🎞️', cat: 'video', title: 'إعلان سينمائي', d: 'لقطة إعلانية سينمائية قصيرة بجودة عالية.', prefer: ['veo', 'kling', 'sora', 'seedance', 'hailuo'] },
  { id: 'jingle', ic: '🎶', cat: 'audio', title: 'جنقل إعلاني', d: 'أغنية قصيرة باسم علامتك تعلق في الذاكرة.', prefer: ['suno', 'udio', 'music'] },
  { id: 'bg-music', ic: '🎼', cat: 'audio', title: 'موسيقى خلفية', d: 'موسيقى بدون كلام تناسب جو إعلانك.', prefer: ['suno', 'udio', 'ace-step', 'music'] },
  { id: 'voiceover', ic: '🎙️', cat: 'audio', title: 'تعليق صوتي', d: 'صوت معلق يقرأ نص إعلانك.', prefer: ['tts'] },
];

export function pickFamily(families, cat, prefer = []) {
  const inCat = families.filter((f) => f.category === cat);
  for (const p of prefer) {
    const hit = inCat.find((f) => f.id === p || f.id.startsWith(p));
    if (hit) return hit;
  }
  return inCat[0];
}

export default function Templates() {
  const { catalog, toast, settings } = useStore();
  const [tpl, setTpl] = useState(null);
  const [form, setForm] = useState({ product: '', details: '', format: '9:16', image: '' });
  const [busy, setBusy] = useState(false);

  const open = (t) => {
    setTpl(t);
    setForm({ product: settings?.brand?.name || '', details: '', format: t.cat === 'audio' ? '' : t.cat === 'video' ? '9:16' : '4:5', image: '' });
  };

  const go = async () => {
    if (!settings?.openrouterKey) return toast('أضف مفتاح OpenRouter لكتابة البرومبت تلقائياً', 'err');
    const fam = pickFamily(catalog.families || [], tpl.cat, tpl.prefer);
    if (!fam) return toast('لا يوجد نموذج متاح لهذا القالب', 'err');
    setBusy(true);
    try {
      const r = await api.post('/api/prompt/template', { template: tpl.title, desc: tpl.d, category: tpl.cat, model: fam.name, ...form });
      // اختيار الوضع المناسب: مع صورة ← وضع يقبل صورة
      const mode = (form.image && fam.modes.find((m) => (m.fields || []).some((f) => f.type === 'image' || f.type === 'images'))) || fam.modes[0];
      const values = { ...(r.values || {}), prompt: r.prompt };
      const imgField = (mode.fields || []).find((f) => f.type === 'image' || f.type === 'images');
      if (form.image && imgField) values[imgField.key] = imgField.type === 'images' ? [form.image] : form.image;
      const ratioField = (mode.fields || []).find((f) => /aspect|ratio/i.test(f.key));
      if (ratioField && form.format) {
        const opts = (ratioField.options || []).map((o) => (typeof o === 'object' ? o.value : o));
        if (!opts.length || opts.includes(form.format)) values[ratioField.key] = form.format;
      }
      for (const k of ['lyrics', 'title', 'tags', 'style', 'text'])
        if (r[k] && (mode.fields || []).some((f) => f.key === k)) values[k] = r[k];
      window.dispatchEvent(new CustomEvent('go', { detail: { page: tpl.cat, preset: { familyId: fam.id, modeId: mode.id, values } } }));
      toast('جهّزنا البرومبت — راجعه واضغط توليد', 'ok');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const groups = [
    { cat: 'image', t: '🖼️ بوستات وصور' },
    { cat: 'video', t: '🎬 فيديوهات' },
    { cat: 'audio', t: '🎵 صوت وموسيقى' },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>قوالب الإعلانات</h1>
          <p>اختر قالباً، اكتب اسم منتجك وتفاصيله، والمساعد يكتب البرومبت الاحترافي ويختار النموذج المناسب.</p>
        </div>
      </div>
      {groups.map((g) => (
        <div key={g.cat} style={{ marginBottom: 26 }}>
          <h3 style={{ margin: '0 0 12px' }}>{g.t}</h3>
          <div className="tpl-grid">
            {TEMPLATES.filter((t) => t.cat === g.cat).map((t) => (
              <button key={t.id} className="tpl" onClick={() => open(t)}>
                <span className="ic">{t.ic}</span>
                <b>{t.title}</b>
                <span className="faint">{t.d}</span>
              </button>
            ))}
          </div>
        </div>
      ))}

      {tpl && (
        <Modal title={`${tpl.ic} ${tpl.title}`} size="sm" onClose={() => setTpl(null)}>
          <div className="stack">
            <div className="field">
              <label>اسم المنتج / العلامة</label>
              <input className="input" value={form.product} onChange={(e) => setForm({ ...form, product: e.target.value })} placeholder="مثال: عطر ليالي العود" />
            </div>
            <div className="field">
              <label>التفاصيل والفكرة</label>
              <textarea className="textarea" value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} placeholder={tpl.cat === 'audio' ? 'الجو، اللهجة، المدة، الرسالة…' : 'الألوان، الجو، النص المكتوب على التصميم، العرض…'} />
            </div>
            {tpl.cat !== 'audio' && (
              <div className="field">
                <label>المقاس</label>
                <div className="chips">
                  {FORMATS.map((f) => (
                    <button key={f.id} type="button" className={`chip ${form.format === f.id ? 'active' : ''}`} onClick={() => setForm({ ...form, format: f.id })}>{f.label}</button>
                  ))}
                </div>
              </div>
            )}
            {tpl.withImage && (
              <div className="field">
                <label>صورة المنتج (اختياري لكن يُنصح بها)</label>
                <FileInput accept="image" value={form.image} onChange={(v) => setForm({ ...form, image: v })} />
              </div>
            )}
            <button className="btn primary lg" onClick={go} disabled={busy || !form.product.trim()}>
              {busy ? <><span className="spinner" /> يكتب البرومبت…</> : '✨ جهّز البرومبت وافتح الاستوديو'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
