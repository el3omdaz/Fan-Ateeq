import { useEffect, useRef, useState } from 'react';
import { api, isLocalPath, mediaSrc, sortByNumber, timeAgo, uploadRef } from '../api.js';
import { useStore } from '../store.jsx';

export function Modal({ title, onClose, children, size, actions }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${size || ''}`}>
        <div className="modal-head">
          <h3>{title}</h3>
          <div className="row">
            {actions}
            <button className="btn ghost sm" onClick={onClose} aria-label="إغلاق">✕</button>
          </div>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, label }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      {label && <span>{label}</span>}
    </label>
  );
}

export function Toasts() {
  const { toasts } = useStore();
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>
      ))}
    </div>
  );
}

const KIND_ICON = { image: '🖼️', video: '🎬', audio: '🎵', model: '🧊', text: '📝' };
const KIND_LABEL = { image: 'صورة', video: 'فيديو', audio: 'صوت', model: 'مجسم 3D', text: 'نص' };

export function MediaPreview({ output, controls = false, autoPlayHover = true }) {
  const ref = useRef(null);
  if (!output) return null;
  const src = mediaSrc(output);
  if (output.type === 'image') return <img src={src} alt="" loading="lazy" />;
  if (output.type === 'video')
    return (
      <video
        ref={ref}
        src={src}
        muted={!controls}
        loop
        playsInline
        controls={controls}
        preload="metadata"
        onMouseEnter={() => autoPlayHover && !controls && ref.current?.play().catch(() => {})}
        onMouseLeave={() => autoPlayHover && !controls && ref.current?.pause()}
      />
    );
  if (output.type === 'audio') return controls ? <audio src={src} controls /> : <div className="audio-art">🎵</div>;
  return <div className="audio-art">{KIND_ICON[output.type] || '📄'}</div>;
}

export function Tile({ item, onOpen, compact }) {
  const first = item.outputs?.[0];
  const busy = item.status === 'processing' || item.status === 'pending';
  return (
    <div className="tile">
      <div className={`media ${busy ? 'shimmer' : ''}`} onClick={() => onOpen?.(item)}>
        {item.status === 'completed' && first && <MediaPreview output={first} />}
        {busy && (
          <div className="state">
            <span className="spinner" />
            <span>جاري التوليد…</span>
            {typeof item.progress === 'number' && item.progress > 0 && (
              <div className="progress"><i style={{ width: `${Math.min(100, item.progress)}%` }} /></div>
            )}
          </div>
        )}
        {item.status === 'failed' && (
          <div className="state">
            <span style={{ fontSize: 26 }}>⚠️</span>
            <span style={{ color: 'var(--err)' }}>{(item.error || 'فشل').slice(0, 140)}</span>
          </div>
        )}
        {item.outputs?.length > 1 && <span className="count">{item.outputs.length}</span>}
        {first && <span className="kind">{KIND_ICON[first.type]} {KIND_LABEL[first.type] || ''}</span>}
      </div>
      {!compact && (
        <div className="info">
          <div className="p">{item.title ? <b>{item.title} · </b> : null}{item.prompt || '—'}</div>
          <div className="meta">
            <span>{item.modelName || item.model}{PROVIDER_NAME[item.source] && <i className="prov"> · {PROVIDER_NAME[item.source]}</i>}</span>
            <span>{item.favorite ? '★ ' : ''}{timeAgo(item.createdAt)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function Gallery({ items, empty }) {
  const { setViewing } = useStore();
  if (!items.length) return empty || null;
  return (
    <div className="gallery">
      {items.map((it) => (
        <Tile key={it.id} item={it} onOpen={setViewing} />
      ))}
    </div>
  );
}

// بدائل لطلب فشل بسبب رفض الوجوه الواقعية: نفس الصور والوصف في نموذج يقبلها
function Alternatives({ item, onGo }) {
  const refs = item.values?.image_urls || [];
  if (!['seedance', 'seedream'].includes(item.familyId) || !refs.length) return null;
  const go = (page, familyId, modeId, values) => {
    window.dispatchEvent(new CustomEvent('go', { detail: { page, preset: { familyId, modeId, values } } }));
    onGo();
  };
  const prompt = item.values?.prompt || item.prompt || '';
  if (item.familyId === 'seedream') {
    return (
      <div className="stack" style={{ gap: 6 }}>
        <span className="faint">جرّب نفس الصور في نموذج يقبل الوجوه الواقعية:</span>
        <button className="btn" onClick={() => go('image', 'gpt-image', 'edit', { prompt, images: refs.slice(0, 16) })}>🖼️ GPT Image · تعديل / دمج</button>
        <button className="btn" onClick={() => go('image', 'nano-banana', 'nb2', { prompt, image_urls: refs.slice(0, 14) })}>🖼️ Nano Banana 2</button>
      </div>
    );
  }
  const ratio = ['16:9', '9:16', '1:1', '21:9'].includes(item.values?.aspect_ratio) ? item.values.aspect_ratio : '16:9';
  // وسوم Seedance (@image1) ← وسوم Kling (@image_1)
  const klingPrompt = prompt.replace(/@image(\d+)/g, '@image_$1').replace(/@video(\d+)/g, '@video_$1');
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="faint">جرّب نفس الصور والوصف في Kling (يقبل الوجوه الواقعية):</span>
      {refs.length >= 2 && (
        <button className="btn primary" onClick={() => go('video', 'kling', 'sequence', { prompt, frames: refs.slice(0, 10), duration: Math.min(30, Math.max(5, refs.length * 2)), aspect_ratio: ratio, mode: 'std' })}>
          🎬 Kling · تسلسل صور ({Math.min(refs.length, 10)} لقطات بالترتيب)
        </button>
      )}
      <button className="btn" onClick={() => go('video', 'kling', 'omni', { version: '3.0', prompt: klingPrompt, images: refs.slice(0, 7), duration_a: 10, aspect_ratio: ratio, resolution: '720p' })}>🎬 Kling · Omni (مراجع)</button>
      <button className="btn" onClick={() => go('video', 'kling', 'i2v', { version: '3.0', prompt, image_url: refs[0], image_tail_url: refs.length > 1 ? refs[refs.length - 1] : '', duration_a: 10, aspect_ratio: ratio })}>🎬 Kling · بداية ونهاية</button>
    </div>
  );
}

const PROVIDER_NAME = { kie: 'kie.ai', piapi: 'PiAPI' };

// عارض العنصر الكامل مع الإجراءات
export function Viewer() {
  const { viewing, setViewing, library, loadLibrary, toast } = useStore();
  const [idx, setIdx] = useState(0);
  const [height,setHeight]=useState(1080);
  const [working,setWorking]=useState(false);
  const item = viewing ? library.find((i) => i.id === viewing.id) || viewing : null;
  useEffect(() => setIdx(0), [viewing?.id]);
  if (!item) return null;
  const out = item.outputs?.[idx];
  const close = () => setViewing(null);

  const fav = async () => {
    await api.put(`/api/library/${item.id}`, { favorite: !item.favorite });
    loadLibrary();
  };
  const remove = async () => {
    if (!confirm('حذف هذا العنصر من المكتبة؟')) return;
    await api.del(`/api/library/${item.id}`);
    close();
    loadLibrary();
  };
  const retry = async (provider) => {
    try {
      await api.post(`/api/library/${item.id}/retry`, provider ? { provider } : {});
      toast(provider ? `أُعيد إرسال المهمة عبر ${PROVIDER_NAME[provider]}` : 'أُعيد إرسال المهمة', 'ok');
      loadLibrary();
      close();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const copy = (t) => navigator.clipboard.writeText(t).then(() => toast('تم النسخ', 'ok'));
  const useAs = (target) => {
    window.dispatchEvent(new CustomEvent('use-asset', { detail: { output: out, item, target } }));
    close();
  };

  return (
    <Modal title={item.title || item.modelName || item.model} onClose={close}>
      <div className="viewer">
        <div>
          <div className="viewer-media">
            {item.status === 'completed' && out ? <MediaPreview output={out} controls /> : <Tile item={item} compact />}
          </div>
          {item.outputs?.length > 1 && (
            <div className="strip">
              {item.outputs.map((o, i) => (
                <button key={i} className={i === idx ? 'active' : ''} onClick={() => setIdx(i)}>
                  <MediaPreview output={o} autoPlayHover={false} />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="viewer-side">
          <div className="row">
            <span className="badge accent">{item.modelName || item.model}</span>
            {item.taskType && <span className="badge">{item.taskType}</span>}
            <span className={`badge ${item.status === 'failed' ? 'err' : item.status === 'completed' ? 'free' : 'info'}`}>
              {{ completed: 'مكتمل', failed: 'فشل', processing: 'جارٍ', pending: 'بالانتظار' }[item.status]}
            </span>
          </div>
          {item.prompt && (
            <div className="field">
              <label>البرومبت <button className="btn ghost sm" onClick={() => copy(item.prompt)}>نسخ</button></label>
              <pre>{item.prompt}</pre>
            </div>
          )}
          {item.text && (
            <div className="field">
              <label>نص مرافق</label>
              <pre>{item.text}</pre>
            </div>
          )}
          {item.error && <div className="badge err" style={{ whiteSpace: 'normal' }}>{item.error}</div>}
          {item.route && PROVIDER_NAME[item.source] && (
            <div className="route-line">
              {item.status === 'failed' && item.attempts?.length > 1 ? (
                <span>🔀 جُرّب عند {item.attempts.map((a) => PROVIDER_NAME[a.provider] || a.provider).join(' ثم ')} ولم ينجح — السبب في الأعلى</span>
              ) : (
                <>
                  <span>🔀 عبر <b>{PROVIDER_NAME[item.source]}</b>{item.route.usd != null && <> ≈ <b>${Math.round(item.route.usd * 1000) / 1000}</b></>} — {item.route.reason}</span>
                  {item.attempts?.length > 0 && <span className="faint">محاولات سابقة: {item.attempts.map((a) => `${PROVIDER_NAME[a.provider] || a.provider}: ${a.error}`).join(' · ')}</span>}
                </>
              )}
            </div>
          )}
          {out && (
            <div className="stack" style={{ gap: 8 }}>
              {['image','video'].includes(out.type)&&<button className="btn" onClick={async()=>{try{const cs=await api.get('/api/collections');const label=c=>{const names=[c.name];let p=c.parentId;while(p){const x=cs.find(y=>y.id===p);if(!x)break;names.unshift(x.name);p=x.parentId;}return names.join(' / ')};const name=prompt('اختر رقم المكتبة أو اكتب اسم مكتبة جديدة:\n'+cs.map((c,i)=>(i+1)+' — '+label(c)).join('\n'));if(!name?.trim())return;const c=cs[Number(name)-1]||cs.find(x=>label(x)===name.trim())||await api.post('/api/collections',{name});await api.put('/api/collections/'+c.id,{output:out,title:item.title||item.prompt||item.modelName});toast('تم الحفظ','ok')}catch(e){toast(e.message,'err')}}}>📁 حفظ في مكتباتي</button>}
              {out.type==='video'&&<div className="stack"><label>اعتماد الفيديو ورفع دقة النسخة الأصلية (بدون إعادة توليد)</label><select className="select" value={height} onChange={e=>setHeight(+e.target.value)}>{[720,1080,1440,2160].map(h=><option key={h} value={h}>{h}p</option>)}</select><button className="btn" disabled={working} onClick={async()=>{setWorking(true);try{await api.post('/api/upscale',{id:item.id,index:idx,height});toast('بدأ رفع الدقة — النتيجة في المكتبة','ok');loadLibrary();close()}catch(e){toast(e.message,'err')}finally{setWorking(false)}}}>اعتماد ورفع الدقة</button><small>تكبير تقليدي دون رسوم API؛ لا يستعيد التفاصيل المفقودة.</small></div>}
              <a className="btn primary" href={mediaSrc(out)} download target="_blank" rel="noreferrer">⬇ تنزيل</a>
              {out.type === 'image' && (
                <>
                  <button className="btn" onClick={() => useAs('video')}>🎬 حوّلها إلى فيديو</button>
                  <button className="btn" onClick={() => useAs('edit')}>✏️ عدّل الصورة</button>
                  <button className="btn" onClick={() => useAs('tools')}>🧰 أدوات (تكبير/إزالة خلفية…)</button>
                </>
              )}
              {out.type === 'video' && <button className="btn" onClick={() => useAs('lipsync')}>👄 مزامنة شفاه</button>}
              {(out.type === 'video' || out.type === 'image') && (
                <button className="btn" onClick={() => { window.dispatchEvent(new CustomEvent('go', { detail: { page: 'montage', preset: { clips: [{ itemId: item.id }], append: true } } })); close(); }}>✂️ أضف للمونتاج</button>
              )}
              {out.type === 'audio' && <button className="btn" onClick={() => useAs('lipsync-audio')}>👄 استخدمه لمزامنة الشفاه</button>}
            </div>
          )}
          {item.status === 'failed' && <Alternatives item={item} onGo={close} />}
          <div className="row">
            <button className="btn sm" onClick={fav}>{item.favorite ? '★ مفضّل' : '☆ مفضّلة'}</button>
            {item.status === 'failed' && ['piapi', 'kie', 'montage', 'openrouter'].includes(item.source) && <button className="btn sm" onClick={() => retry()}>↻ إعادة المحاولة</button>}
            {item.status === 'failed' && item.route?.options?.filter((o) => o.provider !== item.source && o.ok).map((o) => (
              <button key={o.provider} className="btn sm" onClick={() => retry(o.provider)}>↻ جرّب عبر {PROVIDER_NAME[o.provider]}</button>
            ))}
            <button className="btn sm danger" onClick={remove}>حذف</button>
          </div>
          <div className="faint">
            {new Date(item.createdAt).toLocaleString('ar')}
            {item.cost > 0 && <> · التكلفة: <b>${item.cost < 1 ? item.cost.toFixed(3) : item.cost.toFixed(2)}</b></>}
          </div>
        </div>
      </div>
    </Modal>
  );
}

export const ACCEPT_MIME = { image: 'image/png,image/jpeg,image/webp', video: 'video/mp4', audio: 'audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav' };

// اختيار ملفات: رفع من الجهاز أو سحب وإفلات أو من المكتبة.
// الملفات المتعددة تُرتَّب حسب الأرقام في أسمائها (1، 2، 3 … 10) ويمكن تعديل ترتيبها بالأسهم.
export function FileInput({ accept = 'image', multiple, value, onChange, max = 10, refTag }) {
  const { toast, library } = useStore();
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(0);
  const [picking, setPicking] = useState(false);
  const inputRef = useRef(null);
  const list = Array.isArray(value) ? value : value ? [value] : [];
  const mime = ACCEPT_MIME[accept] || '*/*';

  const emit = (arr) => onChange(multiple ? arr.slice(0, max) : arr[arr.length - 1] || '');
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const next = list.slice();
    [next[i], next[j]] = [next[j], next[i]];
    emit(next);
  };
  const add = async (files) => {
    const room = multiple ? Math.max(0, max - list.length) : 1;
    const sorted = sortByNumber(files);
    if (multiple && sorted.length > room) toast(`الحد الأقصى ${max} — أُضيف أول ${room} حسب الترتيب`, 'info');
    const arr = sorted.slice(0, room);
    if (!arr.length) return;
    setBusy((b) => b + arr.length);
    const urls = [];
    for (const f of arr) {
      try {
        urls.push(await uploadRef(f, toast));
      } catch (e) {
        toast(e.message, 'err');
      } finally {
        setBusy((b) => b - 1);
      }
    }
    if (urls.length) emit(multiple ? [...list, ...urls] : urls);
  };

  const pick = (o) => {
    setPicking(false);
    const url = o.url || o.local;
    emit(multiple ? [...list, url] : [url]);
  };

  // ملفاتي المرفوعة سابقاً (محفوظة على الجهاز)
  const [pickTab, setPickTab] = useState('library');
  const [uploads, setUploads] = useState([]);
  const [collections,setCollections]=useState([]);
  const [collectionId,setCollectionId]=useState('');
  const openPicker = () => {
    setPicking(true);
    api.get("/api/collections").then(setCollections).catch(()=>{});
    api.get('/api/uploads').then((u) => setUploads(u.filter((x) => x.type === accept))).catch(() => {});
  };

  const candidates = library.flatMap((it) => (it.status === 'completed' ? it.outputs.filter((o) => o.type === accept).map((o) => ({ o, it })) : [])).slice(0, 80);

  return (
    <div>
      <div
        className={`dropzone ${over ? 'over' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
        onPaste={(e) => add(e.clipboardData.files)}
      >
        {busy ? <span className="row" style={{ justifyContent: 'center' }}><span className="spinner" /> جاري الرفع…</span> : <>اسحب الملف هنا أو اضغط للاختيار{multiple ? ` (حتى ${max})` : ''}</>}
        <input ref={inputRef} type="file" accept={mime} multiple={multiple} hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </div>
      <div className="row" style={{ marginTop: 6, justifyContent: 'space-between' }}>
        <button type="button" className="btn ghost sm" onClick={openPicker}>📚 من المكتبة / مرفوعاتي</button>
        <input
          className="input"
          dir="ltr"
          placeholder="أو الصق رابطاً https://"
          style={{ flex: 1, padding: '5px 10px', fontSize: 12.5 }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              const v = e.currentTarget.value.trim();
              if (/^https?:\/\//.test(v)) { emit(multiple ? [...list, v] : [v]); e.currentTarget.value = ''; }
            }
          }}
        />
      </div>
      {list.length > 0 && (
        <div className="thumbs">
          {list.map((u, i) => (
            <div className="thumb" key={u + i}>
              {accept === 'image' ? <img src={u} alt="" /> : accept === 'video' ? <video src={u} muted /> : <span>🎵</span>}
              {multiple && <span className="order" title="الترتيب">{i + 1}</span>}
              {isLocalPath(u) && <span className="local" title="محفوظ على جهازك — يُرسل مباشرة للنماذج التي تقبل الملفات">💾</span>}
              {refTag && <span className="tag" dir="ltr">{refTag.replace('{n}', i + 1)}</span>}
              <button type="button" className="x" onClick={() => emit(list.filter((_, j) => j !== i))} aria-label="حذف">✕</button>
              {multiple && list.length > 1 && (
                <div className="reorder">
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0} title="تقديم">▶</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === list.length - 1} title="تأخير">◀</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {picking && (
        <Modal title="اختر ملفاً" onClose={() => setPicking(false)}>
          <div className="tabs" style={{ marginBottom: 12 }}><button type="button" className="tab" onClick={()=>setPickTab("collections")}>📁 مكتباتي</button>
            <button type="button" className={`tab ${pickTab === 'library' ? 'active' : ''}`} onClick={() => setPickTab('library')}>📚 نتائج المكتبة ({candidates.length})</button>
            <button type="button" className={`tab ${pickTab === 'uploads' ? 'active' : ''}`} onClick={() => setPickTab('uploads')}>📎 ملفاتي المرفوعة ({uploads.length})</button>
          </div>
          {pickTab==='collections'&&<><select className="select" value={collectionId} onChange={e=>setCollectionId(e.target.value)}><option value="">اختر مكتبة</option>{collections.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><div className="gallery">{(collections.find(c=>c.id===collectionId)?.assets||[]).filter(a=>a.type===accept).map(a=><button type="button" className="tile" key={a.id} onClick={()=>pick(a)}><MediaPreview output={a}/>{a.title}</button>)}</div></>}
          {pickTab === 'library' && !candidates.length && <div className="empty">لا توجد نتائج من هذا النوع بعد</div>}
          {pickTab === 'uploads' && !uploads.length && <div className="empty">لم ترفع ملفات من هذا النوع بعد</div>}
          <div className="gallery" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
            {pickTab === 'library' && candidates.map(({ o, it }, i) => (
              <div className="tile" key={i} onClick={() => pick(o)} style={{ cursor: 'pointer' }}>
                <div className="media"><MediaPreview output={o} /></div>
                <div className="info"><div className="p" style={{ minHeight: 0 }}>{it.prompt?.slice(0, 50)}</div></div>
              </div>
            ))}
            {pickTab === 'uploads' && uploads.map((u) => (
              <div className="tile" key={u.local} onClick={() => pick({ local: u.local })} style={{ cursor: 'pointer' }}>
                <div className="media"><MediaPreview output={{ type: u.type, local: u.local }} /></div>
                <div className="info"><div className="p" style={{ minHeight: 0 }} dir="ltr">{u.name}</div></div>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
