import { useEffect, useRef, useState } from 'react';
import { api, mediaTypeOf, sortByNumber, uploadFile } from '../api.js';
import { useStore } from '../store.jsx';
import { Gallery, MediaPreview, Modal, Toggle } from '../components/ui.jsx';
import { renderSubtitle } from '../subtitles.js';

const SIZES = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080], '4:5': [1080, 1350] };

function Picker({ type, multi, onPick, onClose }) {
  const { library } = useStore();
  const [sel, setSel] = useState([]);
  const items = library.filter((i) => i.status === 'completed' && i.outputs?.some((o) => (type === 'audio' ? o.type === 'audio' : o.type === 'video' || o.type === 'image')));
  const toggle = (it) => (multi ? setSel((s) => (s.includes(it.id) ? s.filter((x) => x !== it.id) : [...s, it.id])) : onPick([it]));
  return (
    <Modal title={type === 'audio' ? 'اختر الموسيقى' : 'اختر المقاطع والصور (بالترتيب)'} onClose={onClose} actions={multi && <button className="btn primary sm" disabled={!sel.length} onClick={() => onPick(sel.map((id) => items.find((i) => i.id === id)))}>إضافة {sel.length || ''}</button>}>
      {!items.length && <div className="empty">لا توجد ملفات مناسبة في المكتبة بعد.</div>}
      <div className="gallery" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
        {items.map((it) => {
          const o = it.outputs.find((x) => (type === 'audio' ? x.type === 'audio' : x.type !== 'audio')) || it.outputs[0];
          const n = sel.indexOf(it.id);
          return (
            <div key={it.id} className={`tile pick ${n >= 0 ? 'picked' : ''}`} onClick={() => toggle(it)} style={{ cursor: 'pointer' }}>
              <div className="media">{type === 'audio' ? <div className="audio-art">🎵</div> : <MediaPreview output={o} />}{n >= 0 && <span className="count">{n + 1}</span>}</div>
              <div className="info"><div className="p" style={{ minHeight: 0 }}>{it.title || it.prompt?.slice(0, 50) || it.modelName}</div></div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

// مقطع من ملف مرفوع من الجهاز (محفوظ محلياً فقط)
const clipFromLocal = (local, type, name) => ({ key: Math.random().toString(36).slice(2), local, type, name, text: '', duration: 3, trimStart: '', trimEnd: '' });

const clipFrom = (it, text = '') => {
  const idx = Math.max(0, it.outputs.findIndex((o) => o.type === 'video'));
  const o = it.outputs[idx] || it.outputs[0];
  return { key: Math.random().toString(36).slice(2), itemId: it.id, output: idx, type: o.type, text, duration: 3, trimStart: '', trimEnd: '' };
};

// المسودة تُحفظ في المتصفح حتى لا يضيع الخط الزمني عند التنقل بين الصفحات
const DRAFT_KEY = 'montage-draft';
function loadDraft() {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY)) || {};
  } catch {
    return {};
  }
}

export default function Montage({ preset }) {
  const { library, settings, toast, loadLibrary } = useStore();
  const [draft] = useState(loadDraft);
  const [clips, setClips] = useState(draft.clips || []);
  const [title, setTitle] = useState(draft.title || 'مونتاج جديد');
  const [aspect, setAspect] = useState(draft.aspect || '9:16');
  const [fit, setFit] = useState(draft.fit || 'cover');
  const [transition, setTransition] = useState(draft.transition || 'fade');
  const [keepAudio, setKeepAudio] = useState(draft.keepAudio ?? true);
  const [fadeInOut, setFadeInOut] = useState(draft.fadeInOut ?? true);
  const [music, setMusic] = useState(draft.music || null);
  const [volume, setVolume] = useState(draft.volume ?? 0.3);
  const [logo, setLogo] = useState(!!draft.logo);
  const [logoPosition, setLogoPosition] = useState(draft.logoPosition || 'tr');
  const [picking, setPicking] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [seriesId, setSeriesId] = useState(draft.seriesId || null);
  const [uploading, setUploading] = useState(0);
  const fileRef = useRef(null);
  const musicRef = useRef(null);

  // رفع مقاطع وصور من الجهاز بالترتيب حسب الأرقام في أسمائها
  const uploadClips = async (fileList) => {
    const files = sortByNumber([...fileList]).filter((f) => ['image', 'video'].includes(mediaTypeOf(f)));
    if (!files.length) return toast('اختر صوراً أو فيديوهات (png/jpg/webp/mp4)', 'err');
    setUploading(files.length);
    const added = [];
    for (const f of files) {
      try {
        const r = await uploadFile(f, { localOnly: true });
        added.push(clipFromLocal(r.local, mediaTypeOf(f), f.name));
      } catch (e) {
        toast(`${f.name}: ${e.message}`, 'err');
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (added.length) {
      setClips((c) => [...c, ...added]);
      toast(`أُضيف ${added.length} بالترتيب: ${added.map((a) => a.name).join('، ').slice(0, 120)}`, 'ok');
    }
  };

  const uploadMusic = async (file) => {
    if (!file) return;
    if (mediaTypeOf(file) !== 'audio') return toast('اختر ملف صوت mp3 أو wav', 'err');
    setUploading(1);
    try {
      const r = await uploadFile(file, { localOnly: true });
      setMusic({ local: r.local, title: file.name });
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setUploading(0);
    }
  };
  const brand = settings?.brands?.find((b) => b.id === settings.activeBrandId);

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ clips, title, aspect, fit, transition, keepAudio, fadeInOut, music, volume, logo, logoPosition, seriesId }));
    } catch {
      /* التخزين غير متاح */
    }
  }, [clips, title, aspect, fit, transition, keepAudio, fadeInOut, music, volume, logo, logoPosition, seriesId]);

  useEffect(() => {
    api.get('/api/montage/status').then(setStatus).catch(() => setStatus({ available: false }));
  }, []);

  // إعداد مسبق من استوديو المسلسلات أو العارض
  useEffect(() => {
    if (!preset?.clips?.length) return;
    const next = preset.clips.map((c) => {
      const it = library.find((x) => x.id === c.itemId);
      return it ? clipFrom(it, c.text || '') : null;
    }).filter(Boolean);
    if (!next.length) return;
    if (preset.append) {
      setClips((c) => [...c, ...next]);
      toast(`أُضيف ${next.length} إلى الخط الزمني`, 'ok');
      return;
    }
    setClips(next);
    if (preset.title) setTitle(preset.title);
    if (preset.aspect) setAspect(preset.aspect);
    setSeriesId(preset.seriesId || null);
  }, [preset?.at]);

  const add = (items) => {
    setPicking('');
    setClips((c) => [...c, ...items.map((it) => clipFrom(it))]);
  };
  const update = (key, patch) => setClips((c) => c.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const move = (i, d) => setClips((c) => {
    const n = c.slice();
    const j = i + d;
    if (j < 0 || j >= n.length) return c;
    [n[i], n[j]] = [n[j], n[i]];
    return n;
  });

  const make = async () => {
    if (!clips.length) return toast('أضف مقطعاً أو صورة واحدة على الأقل', 'err');
    setBusy(true);
    try {
      const [W] = SIZES[aspect];
      const payload = [];
      for (const c of clips) {
        const subtitlePng = c.text?.trim() ? await renderSubtitle(c.text.trim(), W) : undefined;
        payload.push({ itemId: c.itemId, local: c.local, output: c.output, type: c.type, text: c.text, duration: c.duration, trimStart: c.trimStart, trimEnd: c.trimEnd, subtitlePng });
      }
      await api.post('/api/montage', { title, aspect, fit, transition, keepAudio, fadeInOut, logo, logoPosition, seriesId, clips: payload, music: music ? { itemId: music.id, local: music.local, volume } : null });
      toast('بدأ المونتاج — ستجد الفيديو في الأسفل وفي المكتبة', 'ok');
      loadLibrary();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const recent = library.filter((i) => i.source === 'montage').slice(0, 12);
  const itemOf = (c) => library.find((x) => x.id === c.itemId);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>المونتاج</h1>
          <p>اجمع المقاطع والصور في فيديو واحد مع ترجمة عربية وموسيقى وشعار علامتك — يعمل على جهازك مجاناً.</p>
        </div>
        {status && !status.available && <span className="badge err">ffmpeg غير متوفر — شغّل npm install</span>}
      </div>

      <div className="studio">
        <div className="studio-form stack">
          <div className="card stack">
            <div className="field"><label>اسم الفيديو</label><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
            <div className="field">
              <label>المقاس</label>
              <div className="chips">{[['9:16', 'ريلز / ستوري'], ['16:9', 'يوتيوب'], ['1:1', 'مربع'], ['4:5', 'بوست']].map(([v, l]) => <button key={v} className={`chip ${aspect === v ? 'active' : ''}`} onClick={() => setAspect(v)}>{l} ({v})</button>)}</div>
            </div>
            <div className="field">
              <label>المقاطع ذات المقاس المختلف</label>
              <div className="chips">
                <button className={`chip ${fit === 'cover' ? 'active' : ''}`} onClick={() => setFit('cover')}>قص لملء الشاشة</button>
                <button className={`chip ${fit === 'blur' ? 'active' : ''}`} onClick={() => setFit('blur')}>كامل مع خلفية ضبابية</button>
              </div>
            </div>
            <div className="field">
              <label>الانتقال بين المقاطع</label>
              <div className="chips">
                <button className={`chip ${transition === 'cut' ? 'active' : ''}`} onClick={() => setTransition('cut')}>قطع مباشر</button>
                <button className={`chip ${transition === 'fade' ? 'active' : ''}`} onClick={() => setTransition('fade')}>تلاشي ناعم</button>
              </div>
            </div>
            <Toggle checked={keepAudio} onChange={setKeepAudio} label="الإبقاء على صوت المقاطع (الحوار)" />
            <Toggle checked={fadeInOut} onChange={setFadeInOut} label="ظهور واختفاء تدريجي للفيديو" />
          </div>

          <div className="card stack">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0 }}>🎵 الموسيقى</h3>
              <div className="row">
                <button className="btn sm" onClick={() => setPicking('audio')}>{music ? 'تغيير' : 'من المكتبة'}</button>
                <button className="btn sm" onClick={() => musicRef.current?.click()}>⬆ من الجهاز</button>
                <input ref={musicRef} type="file" accept="audio/mpeg,audio/wav,.mp3,.wav" hidden onChange={(e) => { uploadMusic(e.target.files[0]); e.target.value = ''; }} />
              </div>
            </div>
            {music ? (
              <>
                <div className="row"><span className="grow faint">{music.title || music.prompt?.slice(0, 60)}</span><button className="btn ghost sm" onClick={() => setMusic(null)}>✕</button></div>
                <div className="field"><label>مستوى الموسيقى: {Math.round(volume * 100)}%</label><input type="range" min={0.05} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} style={{ accentColor: 'var(--accent)' }} /></div>
              </>
            ) : <span className="faint">بدون موسيقى خلفية — ولّد أغنية أو موسيقى من صفحة الصوت.</span>}
          </div>

          <div className="card stack">
            <h3 style={{ margin: 0 }}>🏷️ الشعار</h3>
            {brand?.logoLocal ? (
              <>
                <Toggle checked={logo} onChange={setLogo} label={`إضافة شعار «${brand.name}»`} />
                {logo && (
                  <div className="chips">{[['tr', 'أعلى يمين'], ['tl', 'أعلى يسار'], ['br', 'أسفل يمين'], ['bl', 'أسفل يسار']].map(([v, l]) => <button key={v} className={`chip ${logoPosition === v ? 'active' : ''}`} onClick={() => setLogoPosition(v)}>{l}</button>)}</div>
                )}
              </>
            ) : <span className="faint">أضف شعاراً للعلامة النشطة من صفحة «العلامات التجارية» لتفعيل هذا الخيار.</span>}
          </div>

          <button className="btn primary lg" onClick={make} disabled={busy || !clips.length || (status && !status.available)}>
            {busy ? <><span className="spinner" /> يجهّز…</> : `✂️ اصنع الفيديو (${clips.length} مقطع)`}
          </button>
        </div>

        <div className="stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h3 style={{ margin: 0 }}>الخط الزمني</h3>
            <div className="row">
              {clips.length > 0 && <button className="btn ghost sm" onClick={() => { if (confirm('تفريغ الخط الزمني؟')) { setClips([]); setSeriesId(null); } }}>تفريغ</button>}
              <button className="btn" onClick={() => fileRef.current?.click()} disabled={!!uploading}>{uploading ? <><span className="spinner" /> {uploading}</> : '⬆ رفع من الجهاز'}</button>
              <input ref={fileRef} type="file" multiple accept="image/png,image/jpeg,image/webp,video/mp4" hidden onChange={(e) => { uploadClips(e.target.files); e.target.value = ''; }} />
              <button className="btn" onClick={() => setPicking('visual')}>+ من المكتبة</button>
            </div>
          </div>
          {!clips.length && (
            <div className="empty card" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); uploadClips(e.dataTransfer.files); }}>
              <div className="big">🎞️</div>
              اسحب ملفاتك المرقّمة هنا (1، 2، 3…) وستُرتَّب تلقائياً، أو أضف من المكتبة.<br />من استوديو المسلسلات اضغط «مونتاج الحلقة» لتجهيزها تلقائياً.
            </div>
          )}
          {clips.map((c, i) => {
            const it = itemOf(c);
            const o = c.local ? { type: c.type, local: c.local } : it?.outputs?.[c.output];
            return (
              <div key={c.key} className="clip-row">
                <div className="clip-num">{i + 1}</div>
                <div className="clip-media">{o ? <MediaPreview output={o} /> : '⚠️'}</div>
                <div className="stack grow" style={{ gap: 8 }}>
                  {c.name && <span className="faint" dir="ltr" style={{ textAlign: 'start' }}>📄 {c.name}</span>}
                  <textarea className="textarea" rows={2} style={{ minHeight: 54 }} value={c.text} onChange={(e) => update(c.key, { text: e.target.value })} placeholder="ترجمة / نص يظهر على هذا المقطع (اختياري)" />
                  <div className="row">
                    {c.type === 'image' ? (
                      <label className="row faint">المدة <input className="input" type="number" min={1} max={20} dir="ltr" style={{ width: 70, padding: '5px 8px' }} value={c.duration} onChange={(e) => update(c.key, { duration: Number(e.target.value) })} /> ث</label>
                    ) : (
                      <>
                        <label className="row faint">من <input className="input" type="number" min={0} step={0.5} dir="ltr" style={{ width: 70, padding: '5px 8px' }} value={c.trimStart} placeholder="0" onChange={(e) => update(c.key, { trimStart: e.target.value })} /></label>
                        <label className="row faint">إلى <input className="input" type="number" min={0} step={0.5} dir="ltr" style={{ width: 70, padding: '5px 8px' }} value={c.trimEnd} placeholder="النهاية" onChange={(e) => update(c.key, { trimEnd: e.target.value })} /></label>
                      </>
                    )}
                    <span className="grow" />
                    <button className="btn ghost sm" onClick={() => move(i, -1)} disabled={i === 0} title="تقديم">▲</button>
                    <button className="btn ghost sm" onClick={() => move(i, 1)} disabled={i === clips.length - 1} title="تأخير">▼</button>
                    <button className="btn ghost sm danger" onClick={() => setClips((x) => x.filter((y) => y.key !== c.key))}>حذف</button>
                  </div>
                </div>
              </div>
            );
          })}

          {recent.length > 0 && (
            <>
              <h3 style={{ margin: '14px 0 0' }}>آخر المونتاجات</h3>
              <Gallery items={recent} />
            </>
          )}
        </div>
      </div>

      {picking && <Picker type={picking === 'audio' ? 'audio' : 'visual'} multi={picking !== 'audio'} onClose={() => setPicking('')} onPick={(items) => (picking === 'audio' ? (setMusic(items[0]), setPicking('')) : add(items))} />}
    </div>
  );
}
