import { Fragment, useRef, useState } from 'react';
import { api, sortByNumber } from '../api.js';
import { useStore } from '../store.jsx';
import { Modal, Toggle } from '../components/ui.jsx';
import { countAr, fileToDataUrl, imagesOf, saveLocal, sliceDesign } from './shared.js';

const designs = (n) => countAr(n, 'تصميماً واحداً', 'تصميمين', 'تصاميم');

const MAX_REFS = 12;
const MAX_ASSETS = 10;

// منطقة إفلات صور (سحب وإفلات، لصق، أو اختيار من الجهاز)
function Drop({ onFiles, busy, disabled, multiple = true, children, hint }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  return (
    <div
      className={`dropzone ${over ? 'over' : ''}`}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      onClick={() => { if (!disabled) input.current?.click(); }}
      onKeyDown={(e) => {
        if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          input.current?.click();
        }
      }}
      onDragOver={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) onFiles(e.dataTransfer.files); }}
      onPaste={(e) => { if (!disabled) onFiles(e.clipboardData.files); }}
    >
      {busy ? <span className="row" style={{ justifyContent: 'center' }}><span className="spinner" /> يجهّز الصور…</span> : children}
      {hint && <div className="faint" style={{ marginTop: 4 }}>{hint}</div>}
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" multiple={multiple} disabled={disabled} hidden onClick={(e) => e.stopPropagation()} onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

// البرمجة تمر عبر OpenRouter (أغلى) بدل kie.ai: السبب وفرق السعر، ومتى يُجرَّب kie.ai من جديد
// (لنماذج Claude فقط؛ النماذج الأخرى تمر عبر OpenRouter دائماً بسعرها المعروض)
export function RouteNote({ route, cost }) {
  if (route?.provider !== 'openrouter' || route.direct) return null;
  const mins = route.retryAt ? Math.max(1, Math.ceil((route.retryAt - Date.now()) / 60000)) : 0;
  return (
    <div className="board-warn site-route">
      ⚠️ البرمجة تمر الآن عبر OpenRouter ({route.why}) — أغلى من kie.ai بحوالي <bdi dir="ltr">{route.factor}×</bdi>
      {cost?.[1] ? <>: {cost[0]} ≈ <bdi dir="ltr">${cost[1]}</bdi>.</> : '، والأسعار هنا محسوبة على ذلك.'}
      {mins > 0 && ` يرجع يجرّب kie.ai بعد ${countAr(mins, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}.`}
    </div>
  );
}

// مجموعات النماذج بالترتيب الذي تأتي به من الخادم
export const MODEL_GROUPS = { Claude: 'Claude — عبر kie.ai (الأرخص لـ Claude)', OpenAI: 'OpenAI — عبر OpenRouter', Gemini: 'Google Gemini — عبر OpenRouter', 'أخرى': 'نماذج أخرى — عبر OpenRouter' };
export const groupsOf = (models) => [...new Set(models.map((m) => m.group || 'Claude'))];

export function ModelPicker({ models, value, onChange }) {
  return (
    <>
      <RouteNote route={models.find((m) => m.route?.provider === 'openrouter' && !m.route.direct)?.route} />
      <div className="site-models">
        {groupsOf(models).map((g) => (
          <Fragment key={g}>
            <div className="site-model-group">{MODEL_GROUPS[g] || g}</div>
            {models.filter((m) => (m.group || 'Claude') === g).map((m) => (
              <button key={m.id} type="button" className={`site-model ${value === m.id ? 'active' : ''}`} onClick={() => onChange(m.id)}>
                <span className="row" style={{ gap: 8 }}><b>{m.name}</b><span className="badge accent">{m.badge}</span></span>
                <span className="faint">{m.features}</span>
                <span className="site-model-cost">موقع جديد ≈ <bdi dir="ltr">${m.newUsd}</bdi> · كل تعديل ≈ <bdi dir="ltr">${m.editUsd}</bdi></span>
                {m.route?.provider === 'openrouter' && !m.route.direct && (
                  <span className="faint">عبر kie.ai: <bdi dir="ltr">${m.route.kieNewUsd}</bdi> · <bdi dir="ltr">${m.route.kieEditUsd}</bdi></span>
                )}
              </button>
            ))}
          </Fragment>
        ))}
      </div>
      <p className="faint" style={{ margin: 0 }}>الأسعار تقريبية. النماذج غير Claude تُخصم من رصيدك في OpenRouter، وكلها تقرأ صور تصاميمك.</p>
    </>
  );
}

export default function NewSite({ models, initialMode = 'design', onClose, onCreated }) {
  const { toast, settings } = useStore();
  const brand = settings?.brands?.find((b) => b.id === settings.activeBrandId) || null;
  const [f, setF] = useState({ mode: initialMode, brief: '', title: '', model: models.defaultModel, aiImages: true, conversionImages: false, useBrand: false, drawFirst: false, mockups: 3 });
  const [home, setHome] = useState(null);
  const [pages, setPages] = useState([]);
  const [assets, setAssets] = useState([]);
  const [preparing, setPreparing] = useState('');
  const [busy, setBusy] = useState(false);
  const uploading = useRef(false);
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const used = pages.reduce((t, p) => t + p.parts.length, home?.parts.length || 0);
  const converting = f.mode === 'images';
  const aiImages = converting ? f.conversionImages : f.aiImages;
  const locked = busy || !!preparing;
  const Settings = converting ? 'details' : 'div';
  const imageKey = settings?.kieKey || settings?.piapiKey;

  // كل تصميم = صفحة؛ الطويل يُقطَّع لأجزاء (حد 12 صورة للنموذج)
  const addDesigns = async (files, isHome = false) => {
    if (uploading.current || busy) return;
    const list = sortByNumber(imagesOf(files));
    if (!list.length) return toast('الصور بصيغة PNG أو JPG أو WEBP', 'err');
    if (isHome && list.length !== 1) return toast('اختر صورة واحدة لتصميم الصفحة الرئيسية', 'err');
    uploading.current = true;
    setPreparing(isHome ? 'home' : 'designs');
    try {
      let room = MAX_REFS - used + (isHome ? home?.parts.length || 0 : 0);
      for (const file of list) {
        const shots = await sliceDesign(file);
        if (shots.length > room) {
          toast(`تعذّر إضافة «${file.name}». المتبقي ${room} من ${MAX_REFS} صورة أو جزء.`, 'info');
          if (!room) break;
          continue;
        }
        const base = file.name.replace(/\.[^.]+$/, '');
        const parts = [];
        for (let k = 0; k < shots.length; k++) parts.push(await saveLocal(shots[k], `design-${k + 1}.jpg`));
        const page = { id: parts[0], name: base.slice(0, 40), parts };
        if (isHome) setHome(page);
        else setPages((items) => [...items, page]);
        room -= parts.length;
      }
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      uploading.current = false;
      setPreparing('');
    }
  };

  const addAssets = async (files) => {
    if (uploading.current || busy) return;
    const list = sortByNumber(imagesOf(files)).slice(0, MAX_ASSETS - assets.length);
    if (!list.length) return;
    uploading.current = true;
    setPreparing('assets');
    try {
      for (const file of list) {
        if (file.size > 25 * 1048576) throw new Error(`«${file.name}» أكبر من 25MB`);
        const local = await saveLocal(await fileToDataUrl(file), file.name);
        setAssets((a) => [...a, local].slice(0, MAX_ASSETS));
      }
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      uploading.current = false;
      setPreparing('');
    }
  };

  const movePage = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= pages.length) return;
    const next = pages.slice();
    [next[i], next[j]] = [next[j], next[i]];
    setPages(next);
  };

  const submit = async () => {
    if (!settings?.kieKey && !settings?.openrouterKey) return toast('أضف مفتاح kie.ai أو OpenRouter من الإعدادات أولاً — بهما يُكتب الكود', 'err');
    const picked = models.models.find((m) => m.id === f.model);
    if (picked?.route?.direct && !settings?.openrouterKey) return toast(`${picked.name} يعمل عبر OpenRouter فقط — أضف مفتاح OpenRouter من الإعدادات، أو اختر نموذج Claude`, 'err');
    if (f.mode === 'design' && !f.brief.trim()) return toast('اكتب وصف الموقع', 'err');
    if (converting && !home) return toast('أرفق تصميم الصفحة الرئيسية أولاً', 'err');
    const drawFirst = f.mode === 'design' && f.drawFirst;
    if ((drawFirst || aiImages) && !imageKey) return toast(`${drawFirst ? 'رسم التصاميم' : 'صور الموقع المولّدة'} تحتاج مفتاح kie.ai أو PiAPI — أضفه أو أطفئ الخيار`, 'err');
    setBusy(true);
    try {
      const refs = converting ? [home, ...pages].flatMap((p, i) => {
        const label = i === 0 ? 'Homepage (/)' : `Subpage ${i}: ${p.name.trim() || `صفحة ${i}`}`;
        return p.parts.map((value, k) => ({
          value,
          label: p.parts.length > 1 ? `${label} (part ${k + 1} of ${p.parts.length})` : label,
        }));
      }) : [];
      const x = await api.post('/api/sites', {
        mode: f.mode,
        brief: converting ? '' : f.brief,
        title: converting ? '' : f.title,
        refs,
        assets,
        model: f.model,
        aiImages,
        useBrand: f.useBrand && !!brand,
        drawFirst,
        mockups: f.mockups,
      });
      onCreated(x);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={converting ? 'تحويل تصميم إلى موقع' : '🌐 موقع جديد'} size="md" onClose={locked ? () => {} : onClose}>
      <div className="stack">
        <div className="tabs">
          <button type="button" className={`tab ${!converting ? 'active' : ''}`} disabled={locked} onClick={() => set({ mode: 'design' })}>✨ صمّم لي الموقع</button>
          <button type="button" className={`tab ${converting ? 'active' : ''}`} disabled={locked} onClick={() => set({ mode: 'images' })}>🖼️ تحويل تصميم إلى موقع</button>
        </div>

        {converting && (
          <>
            <div className="field">
              <label>تصميم الصفحة الرئيسية<span className="req">*</span></label>
              <Drop onFiles={(files) => addDesigns(files, true)} busy={preparing === 'home'} disabled={locked} multiple={false}>
                {home ? 'اسحب صورة ثانية أو اضغط لاستبدال تصميم الرئيسية' : 'اسحب صورة تصميم الرئيسية أو اضغط للاختيار'}
              </Drop>
              {home && (
                <div className="row">
                  <div className="site-page-thumbs">
                    {home.parts.map((value, k) => <img key={value} src={value} alt={`تصميم الرئيسية — جزء ${k + 1}`} />)}
                  </div>
                  <span className="faint">{home.name}</span>
                  <button type="button" className="btn ghost sm danger" disabled={locked} onClick={() => setHome(null)}>إزالة</button>
                </div>
              )}
            </div>
            <div className="field">
              <label>تصاميم الشاشات الفرعية (اختياري)</label>
              <Drop onFiles={addDesigns} busy={preparing === 'designs'} disabled={locked || !home} hint={home ? 'ارفع صورة لكل صفحة. يُستخدم اسم الملف تلقائياً وتقدر تعدّله.' : 'ارفع تصميم الرئيسية أولاً.'}>
                أضف تصاميم الأقسام ({used}/{MAX_REFS})
              </Drop>
              {pages.length > 0 && (
                <div className="site-pages">
                  {pages.map((p, i) => (
                    <div key={p.id} className="site-page-item">
                      <div className="site-page-thumbs">
                        {p.parts.map((v, k) => <img key={v} src={v} alt="" title={p.parts.length > 1 ? `جزء ${k + 1} من ${p.parts.length}` : ''} />)}
                      </div>
                      <input className="input" dir="auto" value={p.name} maxLength={40} disabled={locked} aria-label={`اسم الشاشة الفرعية ${i + 1}`} placeholder="اسم القسم (مثلاً: المتجر)" onChange={(e) => setPages(pages.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x)))} />
                      <span className="faint">{p.parts.length > 1 ? `${p.parts.length} أجزاء` : 'صورة واحدة'}</span>
                      <span className="row" style={{ gap: 2 }}>
                        <button type="button" className="btn ghost sm" disabled={locked || i === 0} onClick={() => movePage(i, -1)} aria-label="قبل">↑</button>
                        <button type="button" className="btn ghost sm" disabled={locked || i === pages.length - 1} onClick={() => movePage(i, 1)} aria-label="بعد">↓</button>
                        <button type="button" className="btn ghost sm danger" disabled={locked} onClick={() => setPages(pages.filter((x) => x.id !== p.id))} aria-label="إزالة">✕</button>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {!converting && (
          <div className="field">
            <label>وصف الموقع<span className="req">*</span></label>
            <textarea
              className="textarea"
              rows={6}
              value={f.brief}
              onChange={(e) => set({ brief: e.target.value })}
              placeholder="مثال: موقع لمطعم مشويات في الرياض: صفحة رئيسية فخمة، منيو بالأسعار، حجز طاولة يوصلني في لوحة تحكم، صفحة تواصل مع خريطة وواتساب. الألوان داكنة مع ذهبي."
            />
            <span className="help">اكتب نوع النشاط، الصفحات، وأي وظيفة تبيها تشتغل فعلياً (حجوزات، طلبات، تسجيل، رسائل…) — الذكاء يبني لها الخادم وقاعدة البيانات ولوحة تحكم.</span>
          </div>
        )}

        <Settings className="site-build-settings">
          {converting && <summary>إعدادات التحويل (اختياري)</summary>}
          <div className="stack">
            <div className="field">
              <label>صورك اللي تبيها في الموقع (اختياري — شعار، منتجات، فريق العمل…)</label>
              <Drop onFiles={addAssets} busy={preparing === 'assets'} disabled={locked}>اسحب الصور هنا أو اضغط للاختيار ({assets.length}/{MAX_ASSETS})</Drop>
              {assets.length > 0 && (
                <div className="site-thumbs">
                  {assets.map((v, k) => (
                    <span key={v} className="ref-thumb">
                      <img src={v} alt="" />
                      <i>{k + 1}</i>
                      <button type="button" className="site-thumb-x" disabled={locked} onClick={() => setAssets(assets.filter((x) => x !== v))} aria-label="إزالة">✕</button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="field">
              <label>النموذج اللي يبرمج الموقع</label>
              <ModelPicker models={models.models} value={f.model} onChange={(model) => set({ model })} />
            </div>

            <div className="stack site-opts">
              <div className="field">
                <Toggle checked={aiImages} onChange={(enabled) => set(converting ? { conversionImages: enabled } : { aiImages: enabled })} label="📸 صور حقيقية مولّدة للموقع" />
                <span className="help">{converting ? 'فعّله إذا تبي توليد صور بديلة للعناصر اللي ما لها ملف أصلي. كل صورة مولّدة لها تكلفة.' : 'يولّد حتى 8 صور (الواجهة، المنتجات، الخدمات…) بنموذج الصور في الاستوديو وتنحط في مكانها تلقائياً — كل صورة بسعر صورة عادية. بدونها يستخدم رسومات وأيقونات بالكود.'}</span>
              </div>
              {f.mode === 'design' && (
                <div className="field">
                  <Toggle checked={f.drawFirst} onChange={(drawFirst) => set({ drawFirst })} label="🎨 ارسم تصاميم أولاً أختار منها" />
                  <span className="help">يرسم اتجاهات مختلفة للصفحة الرئيسية كصور (كل تصميم بسعر صورة)، تختار اللي يعجبك ثم يبرمجه — أو يبرمج مباشرة بتصميمه هو لو أطفأت الخيار.</span>
                  {f.drawFirst && (
                    <div className="chips">
                      {[2, 3, 4].map((n) => <button key={n} type="button" className={`chip ${f.mockups === n ? 'active' : ''}`} onClick={() => set({ mockups: n })}>{designs(n)}</button>)}
                    </div>
                  )}
                </div>
              )}
              {brand && (
                <div className="field">
                  <Toggle checked={f.useBrand} onChange={(useBrand) => set({ useBrand })} label={`🏷️ موقع لعلامة «${brand.name}»`} />
                  <span className="help">يستخدم اسمها ووصفها وألوانها ونبرتها{brand.logoLocal ? ' وشعارها' : ''} من صفحة العلامات التجارية.</span>
                </div>
              )}
            </div>

            {!converting && (
              <div className="field">
                <label>اسم الموقع في الاستوديو (اختياري)</label>
                <input className="input" value={f.title} maxLength={60} onChange={(e) => set({ title: e.target.value })} placeholder="يُؤخذ من أول سطر في الوصف" />
              </div>
            )}
          </div>
        </Settings>

        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="faint">التكلفة تظهر في صفحة الموقع وفي «التكاليف».</span>
          <button className="btn primary lg" onClick={submit} disabled={locked || (converting && !home)}>
            {busy ? <><span className="spinner" /> يبدأ…</> : converting ? 'حوّل' : f.drawFirst ? `🎨 ارسم ${designs(f.mockups)}` : '🚀 ابنِ الموقع'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
