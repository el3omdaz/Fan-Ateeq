import { useEffect, useMemo, useRef, useState } from 'react';
import { api, publicUrlOf } from '../api.js';
import { useStore } from '../store.jsx';
import DynamicForm, { defaultsOf, missingRequired } from '../components/DynamicForm.jsx';
import { Gallery } from '../components/ui.jsx';
import LibrarySidebar from "../components/LibrarySidebar.jsx";
import RefDrop, { CapacityBadges, acceptsLocal, familyCapacity, distribute } from '../components/RefDrop.jsx';

const TITLES = {
  image: { t: 'توليد الصور', d: 'بوستات، منتجات، شخصيات، تعديل صور — من كل النماذج في مكان واحد.' },
  video: { t: 'توليد الفيديو', d: 'من نص أو صورة إلى فيديو سينمائي للإعلانات والمسلسلات.' },
  audio: { t: 'الأغاني والصوت', d: 'أغاني كاملة، موسيقى خلفية، مؤثرات صوتية وتعليق صوتي.' },
  lipsync: { t: 'مزامنة الشفاه', d: 'اجعل الشخصية تتكلم أو تغني بصوتك أو بصوت مولَّد.' },
  tools: { t: 'أدوات إضافية', d: 'تكبير الدقة، إزالة الخلفية، تبديل الوجه، تجربة الملابس، مجسمات 3D والمزيد.' },
};

// اختيار أفضل وضع يقبل نوع الملف القادم من «استخدم كمدخل»
function findModeFor(families, type, target) {
  for (const fam of families) {
    for (const mode of fam.modes) {
      const fields = mode.fields || [];
      const f = fields.find((x) => x.type === type || (type === 'image' && x.type === 'images'));
      if (!f) continue;
      if (target === 'edit' && !/edit|img2img|تعديل/i.test(`${mode.id} ${mode.label} ${mode.task_type}`)) continue;
      return { fam, mode, field: f };
    }
  }
  for (const fam of families) for (const mode of fam.modes) {
    const f = (mode.fields || []).find((x) => x.type === type || (type === 'image' && x.type === 'images'));
    if (f) return { fam, mode, field: f };
  }
  return null;
}

export default function Studio({ category, preset }) {
  const { catalog, library, loadLibrary, toast, settings } = useStore();
  const families = useMemo(() => catalog.families?.filter((f) => f.category === category) || [], [catalog, category]);
  const [famId, setFamId] = useState(null);
  const [modeId, setModeId] = useState(null);
  const [values, setValues] = useState({});
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [count, setCount] = useState(1);
  const [route, setRoute] = useState(null);
  const [provider, setProvider] = useState('auto');
  const pending = useRef(null);

  const fam = families.find((f) => f.id === famId) || families[0];
  const mode = fam?.modes.find((m) => m.id === modeId) || fam?.modes[0];

  // إعادة ضبط القيم عند تغيير النموذج مع الإبقاء على البرومبت
  useEffect(() => {
    if (!mode) return;
    setProvider('auto');
    setValues((old) => {
      const next = defaultsOf(mode);
      if (old.prompt && 'prompt' in next) next.prompt = old.prompt;
      if (pending.current) {
        Object.assign(next, pending.current);
        pending.current = null;
      }
      return next;
    });
  }, [mode?.id, fam?.id]);

  // تطبيق قيم على وضع معيّن: إن تغيّر الوضع تُطبَّق بعد إعادة الضبط، وإلا مباشرة
  const applyTo = (f, m, vals) => {
    if (f.id === fam?.id && m.id === mode?.id) {
      setValues((v) => ({ ...v, ...vals }));
    } else {
      pending.current = vals;
      setFamId(f.id);
      setModeId(m.id);
    }
  };

  // تعبئة مسبقة من العارض/القوالب
  useEffect(() => {
    if (!preset || !families.length) return;
    (async () => {
      if (preset.familyId) {
        const f = families.find((x) => x.id === preset.familyId);
        if (f) {
          const m = f.modes.find((x) => x.id === preset.modeId) || f.modes[0];
          applyTo(f, m, preset.values || {});
          return;
        }
      }
      if (preset.values && !preset.output) {
        setValues((v) => ({ ...v, ...preset.values }));
        return;
      }
      if (!preset.output) return;
      const type = preset.target === 'lipsync-audio' ? 'audio' : preset.output.type;
      const hit = findModeFor(families, type, preset.target);
      if (!hit) return;
      try {
        const url = await publicUrlOf(preset.output);
        applyTo(hit.fam, hit.mode, { [hit.field.key]: hit.field.type === 'images' ? [url] : url });
        toast('تمت إضافة الملف كمدخل', 'ok');
      } catch (e) {
        toast(e.message, 'err');
      }
    })();
  }, [preset?.at, families.length]);

  // معاينة المزوّد والتكلفة كلما تغيّرت الإعدادات
  useEffect(() => {
    if (!fam || !mode || (fam.provider === 'openrouter' && fam.id !== 'muse-video-2') || mode.provider === 'openrouter-tts') return setRoute(null);
    const t = setTimeout(() => {
      api.post('/api/route', { familyId: fam.id, modeId: mode.id, values, provider }).then(setRoute).catch(() => setRoute(null));
    }, 350);
    return () => clearTimeout(t);
  }, [fam?.id, mode?.id, values, provider]);

  const shown = families.filter((f) => !q || `${f.name} ${f.desc}`.toLowerCase().includes(q.toLowerCase()));
  const recent = library.filter((i) => i.meta?.category === category).slice(0, 40);

  const addRefs = (assets) => {
    if (!mode) return;
    const {next,overflow}=distribute(mode,values,assets.map(a=>({t:a.type,url:a.local||a.url})));
    setValues(v=>({...v,...next}));
    if(overflow) toast(`${overflow} مراجع لا تتسع لها حقول النموذج الحالي؛ اختر وضعاً مناسباً`,"err");
    if(assets.length>overflow) toast("تمت إضافة المراجع دون تغيير البرومبت","ok");
  };
  const enhance = async () => {
    if (!values.prompt?.trim()) return toast('اكتب فكرة أولاً', 'err');
    setEnhancing(true);
    try {
      const r = await api.post('/api/prompt/enhance', { prompt: values.prompt, category, model: fam.name, mode: mode.label });
      setValues((v) => ({ ...v, prompt: r.prompt }));
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setEnhancing(false);
    }
  };

  const previewOptions = (mode?.fields||[]).find(f=>f.key==='resolution')?.options||[];
  const previewRes=previewOptions.map(o=>typeof o==='object'?o.value:o).filter(v=>Number.parseInt(v)>=360&&Number.parseInt(v)<=2160).sort((a,b)=>parseInt(a)-parseInt(b));
  const submit = async () => {
    const miss = missingRequired(mode, values);
    if (miss.length) return toast(`أكمل الحقول المطلوبة: ${miss.map((f) => f.label).join('، ')}`, 'err');
    if(category==='video' && !confirm(`إرسال ${count} طلب فيديو مدفوع؟ التكلفة التقديرية: ${route?.options?.find(o=>o.provider===route.chosen)?.usd!=null?'$'+(route.options.find(o=>o.provider===route.chosen).usd*count).toFixed(3):'غير متاحة'}`))return;
    setBusy(true);
    try {
      for (let i = 0; i < count; i++) {
        await api.post('/api/generate', { familyId: fam.id, modeId: mode.id, values, provider });
      }
      toast(count > 1 ? `أُرسلت ${count} مهام` : 'بدأ التوليد — ستظهر النتيجة هنا', 'ok');
      loadLibrary();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };

  if (!catalog.families) return <div className="page"><span className="spinner" /></div>;
  const title = TITLES[category];
  const viaOpenrouter = fam?.provider === 'openrouter' || mode?.provider === 'openrouter-tts';
  const needKey = viaOpenrouter ? !settings?.openrouterKey : fam?.provider === 'kie' ? !settings?.kieKey : !settings?.piapiKey && !settings?.kieKey;
  const chosenOpt = route?.options?.find((o) => o.provider === route.chosen);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{title.t}</h1>
          <p>{title.d}</p>
        </div>
      </div>
      <div className="studio with-quick-library">
        <LibrarySidebar onPick={addRefs} disabled={!mode||busy}/>
        <div className="studio-form stack">
          <div className="card stack">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0 }}>النموذج</h3>
              <span className="faint">{families.length} عائلة</span>
            </div>
            {families.length > 8 && (
              <div className="search"><input className="input" placeholder="ابحث عن نموذج…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            )}
            <div className="model-grid">
              {shown.map((f) => (
                <button key={f.id} className={`model-card ${f.id === fam?.id ? 'active' : ''}`} onClick={() => { setFamId(f.id); setModeId(null); }}>
                  <div className="row" style={{ justifyContent: 'space-between', gap: 4 }}>
                    <b>{f.name}</b>
                    {f.badge && <span className={`badge ${f.badge === 'مجاني' ? 'free' : 'accent'}`}>{f.badge}</span>}
                  </div>
                  <small>{f.desc}</small>
                  <span className="row" style={{ gap: 6 }}>
                    <CapacityBadges cap={familyCapacity(f)} />
                    {settings?.uploadBlocked && !settings?.kieKey && acceptsLocal(f) && <span className="badge free" title="يقبل ملفات جهازك مباشرة">💾</span>}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {fam && mode && (
            <div className="card stack">
              {fam.modes.length > 1 && (
                <div className="tabs">
                  {fam.modes.map((m) => (
                    <button key={m.id} className={`tab ${m.id === mode.id ? 'active' : ''}`} onClick={() => setModeId(m.id)}>{m.label}</button>
                  ))}
                </div>
              )}
              {mode.note && <div className="faint">ℹ️ {mode.note}</div>}
              <RefDrop fam={fam} mode={mode} values={values} onApply={(m, next) => applyTo(fam, m, m.id === mode.id ? next : { prompt: values.prompt, ...next })} />
              {category==='video'&&<div className="card stack"><b>معاينة اقتصادية</b><button className="btn" disabled={!previewRes.length} onClick={()=>setValues(v=>({...v,resolution:previewRes[0]}))}>اختيار أقل دقة مدعومة {previewRes[0]||''}</button><small>{previewRes.length?'راجع السعر قبل التوليد، ثم اعتمد الفيديو من عارض النتائج لرفع دقته.':'هذا الوضع لا يعرض خيار دقة منخفضة.'}</small><small>Muse Video (Meta): غير متاح حتى توثيق مزود API.</small></div>}
              <DynamicForm
                mode={mode}
                values={values}
                onChange={setValues}
                extra={
                  <button type="button" className="btn ghost sm" style={{ marginInlineStart: 'auto' }} onClick={enhance} disabled={enhancing}>
                    {enhancing ? <span className="spinner" /> : '✨ حسّن البرومبت'}
                  </button>
                }
              />
              <div className="row">
                <button className="btn primary lg grow" onClick={submit} disabled={busy || needKey}>
                  {busy ? <span className="spinner" /> : needKey ? '🔑 أضف المفتاح من الإعدادات' : `توليد${count > 1 ? ` ×${count}` : ''}`}
                </button>
                <select className="select" style={{ width: 80 }} value={count} onChange={(e) => setCount(Number(e.target.value))} title="عدد المحاولات">
                  {[1, 2, 3, 4].map((n) => <option key={n} value={n}>×{n}</option>)}
                </select>
              </div>
              {route?.options?.length > 0 ? (
                <div className="route-line">
                  <span>🔀 {chosenOpt ? <>عبر <b>{chosenOpt.name}</b>{chosenOpt.usd != null && <> ≈ <b>${chosenOpt.usd}</b></>} — {route.reason}</> : <>لا يوجد مزوّد متاح — {route.reason}</>}</span>
                  <span className="chips">
                    {['auto', ...route.options.map((o) => o.provider)].map((pv) => {
                      const o = route.options.find((x) => x.provider === pv);
                      return (
                        <button key={pv} type="button" className={`chip ${provider === pv ? 'active' : ''}`} disabled={!!o && !o.ok} title={o ? o.notes.join('، ') : 'kie.ai أولاً، و PiAPI عند الحاجة أو الفشل'} onClick={() => setProvider(pv)}>
                          {pv === 'auto' ? 'تلقائي' : `${o.name}${o.usd != null ? ` $${o.usd}` : ''}`}
                        </button>
                      );
                    })}
                  </span>
                </div>
              ) : (
                mode.price && <div className="faint">💰 التكلفة التقريبية: {mode.price}</div>
              )}
            </div>
          )}
        </div>

        <div>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>أحدث النتائج</h3>
          </div>
          <Gallery
            items={recent}
            empty={
              <div className="empty card">
                <div className="big">✨</div>
                اختر نموذجاً واكتب وصفك ثم اضغط «توليد».
                <br />
                النتائج تُحفظ تلقائياً في المكتبة.
              </div>
            }
          />
        </div>
      </div>
    </div>
  );
}
