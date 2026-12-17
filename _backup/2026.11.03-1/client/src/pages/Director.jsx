import { useEffect, useMemo, useState } from 'react';
import { api, mediaSrc } from '../api.js';
import { useStore } from '../store.jsx';
import { FileInput, MediaPreview, Modal, Toggle } from '../components/ui.jsx';
import { renderSubtitle, FRAME_WIDTH } from '../subtitles.js';

const STATUS = {
  planned: { t: 'الخطة جاهزة', c: 'info' },
  running: { t: 'يُصوَّر الآن…', c: 'accent' },
  ready: { t: 'كل المشاهد جاهزة', c: 'free' },
  failed: { t: 'توقف بسبب خطأ', c: 'err' },
  paused: { t: 'متوقف — اضغط استكمل', c: 'err' },
};
const SHOT_STATUS = { pending: 'بالانتظار', running: 'جارٍ', done: 'جاهز', failed: 'فشل' };
const usd = (n) => `$${Number(n || 0).toFixed(2)}`;

function NewProduction({ onClose, onCreated }) {
  const { toast, settings } = useStore();
  const [f, setF] = useState({ brief: '', refs: [], aspect: '16:9', duration: 20, quality: 'standard', dialect: 'سعودية/خليجية', voiceGender: 'female' });
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!settings?.openrouterKey) return toast('أضف مفتاح OpenRouter أولاً (المخرج يستخدمه للتخطيط والصوت)', 'err');
    if (!f.brief.trim()) return toast('اكتب فكرة الإعلان', 'err');
    setBusy(true);
    try {
      onCreated(await api.post('/api/productions', f));
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="🎬 إنتاج جديد" size="sm" onClose={onClose}>
      <div className="stack">
        <div className="field">
          <label>الفكرة بكلامك<span className="req">*</span></label>
          <textarea className="textarea" rows={7} value={f.brief} onChange={(e) => setF({ ...f, brief: e.target.value })} placeholder="مثال: بنت قاعدة تتكلم عن العطر، وبنت اللوحة تمد يدها وتبوق العطر… وفي الأخير تلتفت للكاميرا وتقول «شلووون؟»" />
        </div>
        <div className="field">
          <label>صورك المرجعية (اختياري — رقّمها 1، 2، 3… بترتيب القصة)</label>
          <FileInput accept="image" multiple max={10} value={f.refs} onChange={(v) => setF({ ...f, refs: v })} />
          <span className="help">المخرج يرى صورك ويقرر أي صورة تكون بداية أو نهاية كل مشهد.</span>
        </div>
        <div className="grid-2">
          <div className="field">
            <label>المقاس</label>
            <div className="chips">{[['16:9', 'عرضي'], ['9:16', 'طولي (ريلز)'], ['1:1', 'مربع']].map(([v, l]) => <button key={v} type="button" className={`chip ${f.aspect === v ? 'active' : ''}`} onClick={() => setF({ ...f, aspect: v })}>{l}</button>)}</div>
          </div>
          <div className="field">
            <label>الجودة</label>
            <div className="chips">{[['standard', '720p'], ['high', '1080p']].map(([v, l]) => <button key={v} type="button" className={`chip ${f.quality === v ? 'active' : ''}`} onClick={() => setF({ ...f, quality: v })}>{l}</button>)}</div>
          </div>
        </div>
        <div className="field"><label>المدة المطلوبة تقريباً: {f.duration} ثانية</label><input type="range" min={10} max={60} step={5} value={f.duration} onChange={(e) => setF({ ...f, duration: Number(e.target.value) })} style={{ accentColor: 'var(--accent)' }} /></div>
        <div className="grid-2">
          <div className="field"><label>لهجة الحوار</label><input className="input" value={f.dialect} onChange={(e) => setF({ ...f, dialect: e.target.value })} /></div>
          <div className="field">
            <label>صوت الراوي الافتراضي</label>
            <div className="chips">{[['female', 'أنثى'], ['male', 'ذكر']].map(([v, l]) => <button key={v} type="button" className={`chip ${f.voiceGender === v ? 'active' : ''}`} onClick={() => setF({ ...f, voiceGender: v })}>{l}</button>)}</div>
          </div>
        </div>
        <button className="btn primary lg" onClick={create} disabled={busy}>{busy ? <><span className="spinner" /> المخرج يدرس صورك ويقسم المشاهد… (حتى دقيقة)</> : '✨ خطّط الإعلان'}</button>
      </div>
    </Modal>
  );
}

function RefThumb({ value, n }) {
  if (!value) return <span className="faint">—</span>;
  return (
    <span className="ref-thumb">
      <img src={value} alt="" />
      {n && <i>{n}</i>}
    </span>
  );
}

const PROVIDER_NAME = { kie: 'kie.ai', piapi: 'PiAPI' };

function ShotCard({ p, s, i, locked, onChange, onRerun }) {
  const { library, setViewing } = useStore();
  const [open, setOpen] = useState(false);
  const st = s.state || { status: 'pending' };
  const final = st.finalItemId && library.find((x) => x.id === st.finalItemId);
  const busyItem = [st.lipsyncItemId, st.videoItemId, st.stillItemId].map((id) => id && library.find((x) => x.id === id)).find(Boolean);
  const refOpts = p.refs.map((r, k) => ({ v: `ref:${k + 1}`, l: `صورتك ${k + 1}` }));
  const startVal = s.start.from === 'ref' ? `ref:${s.start.index}` : s.start.from;
  const endVal = s.end ? `ref:${s.end.index}` : 'none';
  const setStart = (v) => onChange({ ...s, start: v.startsWith('ref:') ? { from: 'ref', index: Number(v.slice(4)) } : v === 'previous' ? { from: 'previous' } : { from: 'generate', prompt: s.start.prompt || s.prompt } });
  const setEnd = (v) => onChange({ ...s, end: v === 'none' ? null : { from: 'ref', index: Number(v.slice(4)) } });
  const est = p.estimate?.perShot?.[i];
  const estVia = PROVIDER_NAME[p.estimate?.perShotProvider?.[i]];
  return (
    <div className={`shot ${st.status}`}>
      <div className="shot-num">{i + 1}</div>
      <div className="stack" style={{ gap: 10, minWidth: 0 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <input className="input shot-title" value={s.title} disabled={locked} onChange={(e) => onChange({ ...s, title: e.target.value })} />
          <span className={`badge ${st.status === 'done' ? 'free' : st.status === 'failed' ? 'err' : st.status === 'running' ? 'accent' : ''}`}>
            {st.status === 'running' && <span className="spinner" style={{ width: 10, height: 10 }} />} {SHOT_STATUS[st.status]}{st.step ? ` · ${st.step}` : ''}
          </span>
        </div>
        <textarea className="textarea" rows={2} style={{ minHeight: 52 }} value={s.summary} disabled={locked} onChange={(e) => onChange({ ...s, summary: e.target.value })} />
        <div className="row shot-frames">
          <label className="row faint">البداية
            <select className="select sm-select" value={startVal} disabled={locked} onChange={(e) => setStart(e.target.value)}>
              {refOpts.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
              {i > 0 && <option value="previous">آخر لقطة من المشهد السابق</option>}
              <option value="generate">تُولَّد صورة جديدة</option>
            </select>
          </label>
          {s.start.from === 'ref' && <RefThumb value={p.refs[s.start.index - 1]?.value} n={s.start.index} />}
          <label className="row faint">النهاية
            <select className="select sm-select" value={endVal} disabled={locked} onChange={(e) => setEnd(e.target.value)}>
              <option value="none">حرة</option>
              {refOpts.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
            </select>
          </label>
          {s.end && <RefThumb value={p.refs[s.end.index - 1]?.value} n={s.end.index} />}
          <label className="row faint">المدة <input className="input" type="number" min={3} max={15} dir="ltr" style={{ width: 64, padding: '5px 8px' }} value={s.duration} disabled={locked} onChange={(e) => onChange({ ...s, duration: Number(e.target.value) })} /> ث</label>
          <div className="chips">
            {[['action', '🎬 حركة'], ['talking', '🗣️ كلام للكاميرا']].map(([v, l]) => <button key={v} type="button" disabled={locked} className={`chip ${s.kind === v ? 'active' : ''}`} onClick={() => onChange({ ...s, kind: v })}>{l}</button>)}
          </div>
        </div>
        <div className="grid-2">
          <div className="field">
            <label>الحوار المنطوق (اختياري)</label>
            <input className="input" value={s.dialogue?.text || ''} disabled={locked} placeholder="بدون كلام" onChange={(e) => onChange({ ...s, dialogue: e.target.value ? { speaker: s.dialogue?.speaker || p.cast?.[0]?.name || '', voice: s.dialogue?.voice || 'shimmer', direction: s.dialogue?.direction || '', text: e.target.value } : null })} />
          </div>
          <div className="field">
            <label>إحساس الصوت (لا يُقرأ)</label>
            <input className="input" dir="auto" value={s.dialogue?.direction || ''} disabled={locked || !s.dialogue} placeholder="دهشة، حماس…" onChange={(e) => onChange({ ...s, dialogue: { ...s.dialogue, direction: e.target.value } })} />
          </div>
        </div>
        <button type="button" className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={() => setOpen(!open)}>{open ? '▲ إخفاء' : '▼ وصف الحركة للنموذج (إنجليزي)'}</button>
        {open && <textarea className="textarea" rows={5} dir="ltr" value={s.prompt} disabled={locked} onChange={(e) => onChange({ ...s, prompt: e.target.value })} />}
        {st.error && <div className="badge err" style={{ whiteSpace: 'normal', padding: '6px 10px' }}>{st.error}</div>}
        {st.note && <div className="faint">ℹ️ {st.note}</div>}
        {st.route && <div className="faint shot-route">🔀 {st.route}</div>}
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="row faint" style={{ gap: 8 }}>
            {est != null ? `≈ ${usd(est)}${estVia ? ` عبر ${estVia}` : ''}` : ''}{st.lipsynced ? ' · 👄 متزامن' : ''}
            <select className="select sm-select" value={s.provider || 'auto'} disabled={locked} title="المزوّد لهذا المشهد" onChange={(e) => onChange({ ...s, provider: e.target.value })}>
              <option value="auto">🔀 تلقائي (kie.ai أولاً)</option>
              <option value="kie">kie.ai لهذا المشهد</option>
              <option value="piapi">PiAPI لهذا المشهد</option>
            </select>
          </span>
          {!locked && (st.status === 'done' || st.status === 'failed') && <button className="btn sm" onClick={onRerun}>↻ أعد هذا المشهد</button>}
        </div>
      </div>
      <div className="shot-result" onClick={() => (final || busyItem) && setViewing(final || busyItem)}>
        {final?.status === 'completed' ? <MediaPreview output={final.outputs.find((o) => o.type === 'video') || final.outputs[0]} /> : busyItem && busyItem.status === 'processing' ? <span className="spinner" /> : <span className="faint">🎞️</span>}
      </div>
    </div>
  );
}

export default function Director({ preset }) {
  const { toast, library, loadLibrary, settings } = useStore();
  const [list, setList] = useState([]);
  const [pid, setPid] = useState(null);
  const [p, setP] = useState(null);
  const [creating, setCreating] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [subs, setSubs] = useState(true);
  const [assembling, setAssembling] = useState(false);

  const loadList = () => api.get('/api/productions').then(setList).catch((e) => toast(e.message, 'err'));
  useEffect(() => { loadList(); }, []);
  useEffect(() => { if (preset?.productionId) setPid(preset.productionId); }, [preset?.at]);
  useEffect(() => {
    if (!pid) return setP(null);
    api.get(`/api/productions/${pid}`).then((x) => { setP(x); setDirty(false); }).catch((e) => toast(e.message, 'err'));
  }, [pid]);

  // متابعة التنفيذ
  useEffect(() => {
    if (!p?.running) return;
    const t = setInterval(() => {
      api.get(`/api/productions/${p.id}`).then((x) => { setP(x); if (!x.running) { loadLibrary(); toast(x.status === 'ready' ? '✓ كل المشاهد جاهزة — اضغط «اجمع الإعلان»' : x.error || 'توقف التنفيذ', x.status === 'ready' ? 'ok' : 'err'); } }).catch(() => {});
      loadLibrary();
    }, 3000);
    return () => clearInterval(t);
  }, [p?.running, p?.id]);

  // حفظ التعديلات تلقائياً
  useEffect(() => {
    if (!dirty || !p || p.running) return;
    const t = setTimeout(() => api.put(`/api/productions/${p.id}`, { title: p.title, shots: p.shots, endcard: p.endcard, music: p.music }).then((x) => { setP(x); setDirty(false); }).catch((e) => toast(e.message, 'err')), 700);
    return () => clearTimeout(t);
  }, [p, dirty]);

  const edit = (patch) => { setP((x) => ({ ...x, ...patch })); setDirty(true); };
  const flush = async () => { if (dirty) { const x = await api.put(`/api/productions/${p.id}`, { title: p.title, shots: p.shots, endcard: p.endcard, music: p.music }); setP(x); setDirty(false); } };

  const start = async () => {
    try {
      await flush();
      setP(await api.post(`/api/productions/${p.id}/start`));
      toast('🎬 بدأ التصوير — المشاهد تُنفذ بالترتيب، تقدر تتابعها هنا', 'ok');
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const rerun = async (s) => {
    try {
      await flush();
      setP(await api.post(`/api/productions/${p.id}/shots/${s.id}/rerun`));
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  const montages = useMemo(() => (p ? library.filter((it) => it.source === 'montage' && it.meta?.productionId === p.id) : []), [library, p?.id]);
  const finalCut = montages[0];

  const assemble = async () => {
    setAssembling(true);
    try {
      const a = await api.get(`/api/productions/${p.id}/assembly`);
      if (!a.clips.some((c) => c.itemId)) throw new Error('لا توجد مشاهد جاهزة بعد');
      const W = FRAME_WIDTH[a.aspect] || 1920;
      const clips = [];
      for (const c of a.clips) clips.push({ ...c, subtitlePng: subs && c.text?.trim() ? await renderSubtitle(c.text.trim(), W) : undefined });
      const brand = settings?.brands?.find((b) => b.id === settings.activeBrandId);
      await api.post('/api/montage', { title: a.title, aspect: a.aspect, fit: 'cover', transition: 'cut', keepAudio: true, fadeInOut: true, logo: !!brand?.logoLocal, logoPosition: 'tr', music: a.music, clips, productionId: p.id });
      toast(a.missing ? `بدأ المونتاج — ${a.missing} مشاهد غير جاهزة لم تدخل` : '🎞️ بدأ المونتاج النهائي', 'ok');
      loadLibrary();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setAssembling(false);
    }
  };

  const remove = async () => {
    if (!confirm('حذف هذا الإنتاج؟ الفيديوهات تبقى في المكتبة.')) return;
    await api.del(`/api/productions/${p.id}`);
    setPid(null);
    loadList();
  };

  if (!p)
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1>🎬 المخرج الذكي</h1>
            <p>اكتب فكرتك (وارفع صورك المرقّمة إن وجدت) — المخرج يقسمها لمشاهد، يكتب الحوار، يصوّر كل مشهد ويحافظ على الاستمرارية، ثم يجمع الإعلان كاملاً.</p>
          </div>
          <button className="btn primary lg" onClick={() => setCreating(true)}>+ إنتاج جديد</button>
        </div>
        {!list.length && <div className="empty card"><div className="big">🎬</div>ابدأ أول إنتاج: اكتب القصة كما تتخيلها، والمخرج يتكفل بالباقي.<br />يمكنك أيضاً طلبها من «المساعد الذكي» مباشرة.</div>}
        <div className="tpl-grid">
          {list.map((x) => (
            <button key={x.id} className="tpl" onClick={() => setPid(x.id)}>
              {x.cover ? <img className="prod-cover" src={x.cover} alt="" /> : <span className="ic">🎬</span>}
              <b>{x.title}</b>
              <span className="faint">{x.logline}</span>
              <div className="meter"><i style={{ width: `${x.shots ? (x.done / x.shots) * 100 : 0}%` }} /></div>
              <span className="row"><span className={`badge ${STATUS[x.status]?.c || ''}`}>{STATUS[x.status]?.t || x.status}</span><span className="faint">{x.done}/{x.shots} مشاهد</span></span>
            </button>
          ))}
        </div>
        {creating && <NewProduction onClose={() => setCreating(false)} onCreated={(x) => { setCreating(false); loadList(); setPid(x.id); toast('✨ الخطة جاهزة — راجعها ثم اضغط «ابدأ التصوير»', 'ok'); }} />}
      </div>
    );

  const done = p.shots.filter((s) => s.state?.status === 'done').length;
  const locked = !!p.running;
  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <button className="btn ghost sm" onClick={() => { setPid(null); loadList(); }}>→ كل الإنتاجات</button>
          <input className="input" value={p.title} disabled={locked} onChange={(e) => edit({ title: e.target.value })} style={{ fontSize: 22, fontWeight: 700, background: 'none', border: 0, padding: '4px 0' }} />
          <span className="faint">{p.logline}</span>
        </div>
        <div className="stack" style={{ gap: 8, justifyItems: 'end' }}>
          <span className={`badge ${STATUS[p.status]?.c || ''}`}>{STATUS[p.status]?.t || p.status}{p.running ? '' : ''} · {done}/{p.shots.length}</span>
          <div className="row">
            {!locked && <button className="btn primary" onClick={start}>{done > 0 && done < p.shots.length ? '▶ استكمل التصوير' : done === p.shots.length ? '↻ صوّر من جديد' : '🎬 ابدأ التصوير'}</button>}
            {locked && <span className="row faint"><span className="spinner" /> يُصوَّر…</span>}
            <button className="btn" onClick={assemble} disabled={assembling || done === 0}>{assembling ? <span className="spinner" /> : '🎞️ اجمع الإعلان'}</button>
            {!locked && <button className="btn ghost sm danger" onClick={remove}>حذف</button>}
          </div>
        </div>
      </div>

      <div className="card row" style={{ marginBottom: 14, gap: 16 }}>
        <span>💰 التكلفة التقريبية: <b>{usd(p.estimate?.total)}</b></span>
        <span className="faint">{p.aspect} · {p.quality === 'high' ? '1080p' : '720p'} · {p.shots.length} مشاهد · ~{p.shots.reduce((t, s) => t + s.duration, 0)} ث</span>
        {p.estimate?.noProvider && <span className="badge err">⚠️ لا يوجد مزوّد متاح الآن لبعض المشاهد — تحقق من المفاتيح والرصيد في الإعدادات</span>}
        {Object.keys(p.estimate?.byProvider || {}).length > 0 && <span className="faint">{Object.entries(p.estimate.byProvider).map(([k, v]) => `${PROVIDER_NAME[k] || k} ${usd(v)}`).join(' · ')}</span>}
        <span className="faint grow">{p.estimate?.lipsync ? '👄 مزامنة الشفاه مفعّلة للحوار' : '🔈 الحوار كتعليق صوتي (مزامنة الشفاه تحتاج رابطاً عاماً للصوت — أضف مفتاح kie.ai)'}</span>
        <Toggle checked={subs} onChange={setSubs} label="ترجمة على الشاشة" />
      </div>

      {p.refs.length > 0 && (
        <div className="row" style={{ marginBottom: 14, gap: 8 }}>
          <span className="faint">صورك:</span>
          {p.refs.map((r, k) => <RefThumb key={k} value={r.value} n={k + 1} />)}
        </div>
      )}

      {finalCut && (
        <div className="card stack" style={{ marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>🎞️ الإعلان النهائي</h3>
          {finalCut.status === 'completed' ? (
            <video className="final-video" src={mediaSrc(finalCut.outputs[0])} controls />
          ) : finalCut.status === 'failed' ? (
            <span className="badge err" style={{ whiteSpace: 'normal' }}>{finalCut.error}</span>
          ) : (
            <span className="row faint"><span className="spinner" /> يجمع المشاهد… {finalCut.progress ? `${finalCut.progress}%` : ''}</span>
          )}
        </div>
      )}

      <div className="stack">
        {p.shots.map((s, i) => (
          <ShotCard key={s.id} p={p} s={s} i={i} locked={locked} onRerun={() => rerun(s)} onChange={(ns) => { const shots = p.shots.slice(); shots[i] = ns; edit({ shots }); }} />
        ))}
        <div className="card grid-2">
          <div className="field">
            <label>🏁 الخاتمة (صورة العلامة)</label>
            <select className="select" value={p.endcard?.index || ''} disabled={locked} onChange={(e) => edit({ endcard: e.target.value ? { index: Number(e.target.value), text: p.endcard?.text || '' } : null })}>
              <option value="">بدون خاتمة</option>
              {p.refs.map((r, k) => <option key={k} value={k + 1}>صورتك {k + 1}</option>)}
            </select>
            {p.endcard && <input className="input" value={p.endcard.text || ''} disabled={locked} placeholder="نص الخاتمة" onChange={(e) => edit({ endcard: { ...p.endcard, text: e.target.value } })} />}
          </div>
          <div className="field">
            <label>🎵 الموسيقى الخلفية (إنجليزي)</label>
            <input className="input" dir="ltr" value={p.music || ''} disabled={locked} placeholder="بدون موسيقى" onChange={(e) => edit({ music: e.target.value || null })} />
          </div>
        </div>
      </div>
    </div>
  );
}
