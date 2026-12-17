import { useEffect, useState } from 'react';
import { api, mediaSrc } from '../api.js';
import { useStore } from '../store.jsx';
import { FileInput, MediaPreview, Modal } from '../components/ui.jsx';

const STYLES = ['سينمائي واقعي', 'أنمي ياباني', 'كرتون ثلاثي الأبعاد (بيكسار)', 'رسم زيتي عتيق', 'كوميكس', 'وثائقي'];

function useItem(id) {
  const { library } = useStore();
  return id ? library.find((i) => i.id === id) : null;
}

function Slot({ label, itemId, empty }) {
  const item = useItem(itemId);
  const { setViewing } = useStore();
  const out = item?.outputs?.[0];
  return (
    <div className="asset-slot" onClick={() => item && setViewing(item)} style={{ cursor: item ? 'pointer' : 'default' }}>
      <span className="lbl">{label}</span>
      {!item && <span>{empty}</span>}
      {item && (item.status === 'processing' || item.status === 'pending') && <span className="row"><span className="spinner" /> جاري…</span>}
      {item?.status === 'failed' && <span style={{ color: 'var(--err)' }}>⚠️ {item.error?.slice(0, 80)}</span>}
      {item?.status === 'completed' && out && (out.type === 'audio' ? <audio src={mediaSrc(out)} controls onClick={(e) => e.stopPropagation()} /> : <MediaPreview output={out} />)}
    </div>
  );
}

function CharacterCard({ c, project, onChange, act }) {
  const item = useItem(c.itemId);
  const { setViewing } = useStore();
  const busy = item && ['processing', 'pending'].includes(item.status);
  const img = c.imageUrl || (item?.status === 'completed' ? mediaSrc(item.outputs[0]) : null);
  return (
    <div className="char">
      <div className="pic" onClick={() => item && setViewing(item)}>
        {busy ? <span className="spinner" /> : img ? <img src={img} alt="" /> : '👤'}
      </div>
      <div className="body">
        <input className="input" value={c.name} onChange={(e) => onChange({ ...c, name: e.target.value })} style={{ fontWeight: 600, padding: '6px 9px' }} />
        <textarea className="textarea" rows={3} style={{ minHeight: 70, fontSize: 13 }} value={c.description} onChange={(e) => onChange({ ...c, description: e.target.value })} />
        <button className="btn sm" disabled={busy} onClick={() => act(`characters/${c.id}/image`)}>{img ? '↻ صورة جديدة' : '🎨 ولّد الشخصية'}</button>
        <details>
          <summary className="faint" style={{ cursor: 'pointer' }}>أو ارفع صورة</summary>
          <FileInput accept="image" value={c.imageUrl || ''} onChange={(v) => onChange({ ...c, imageUrl: v })} />
        </details>
        <details>
          <summary className="faint" style={{ cursor: 'pointer' }}>🎙️ صوت الشخصية {c.voiceUrl ? '✓' : ''}</summary>
          <p className="faint" style={{ margin: '4px 0' }}>عينة صوت (≤30 ثانية) لتتكلم الشخصية بها. بدونها يُختار صوت يناسب صورتها.</p>
          <FileInput accept="audio" value={c.voiceUrl || ''} onChange={(v) => onChange({ ...c, voiceUrl: v })} />
        </details>
      </div>
    </div>
  );
}

function Scene({ s, i, project, onChange, act }) {
  const chars = project.characters || [];
  return (
    <div className="scene">
      <div className="num">{i + 1}</div>
      <div className="stack" style={{ gap: 10 }}>
        <div className="grid-2">
          <div className="field">
            <label>وصف المشهد (اللقطة)</label>
            <textarea className="textarea" rows={3} value={s.description} onChange={(e) => onChange({ ...s, description: e.target.value })} />
          </div>
          <div className="field">
            <label>الحوار</label>
            <div className="row">
              <select className="select" style={{ width: 160 }} value={s.speaker || ''} onChange={(e) => onChange({ ...s, speaker: e.target.value })}>
                <option value="">بدون متكلم</option>
                {chars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <textarea className="textarea" rows={2} style={{ minHeight: 60 }} value={s.dialogue || ''} onChange={(e) => onChange({ ...s, dialogue: e.target.value })} placeholder="الجملة التي تقولها الشخصية" />
          </div>
        </div>
        <div className="field">
          <label>حركة الكاميرا والأحداث (للفيديو)</label>
          <input className="input" value={s.motion || ''} onChange={(e) => onChange({ ...s, motion: e.target.value })} placeholder="مثال: الكاميرا تقترب ببطء، الشخصية تلتفت وتبتسم" />
        </div>
        <div className="row">
          <button className="btn sm" onClick={() => act(`scenes/${s.id}/image`)}>🖼️ ولّد اللقطة</button>
          <button className="btn sm" onClick={() => act(`scenes/${s.id}/video`)} disabled={!s.imageItemId}>🎬 حرّكها لفيديو</button>
          <button className="btn sm" onClick={() => act(`scenes/${s.id}/voice`)} disabled={!s.dialogue?.trim()}>🗣️ صوت الحوار</button>
          <button className="btn sm" onClick={() => act(`scenes/${s.id}/lipsync`)} disabled={!s.videoItemId || !s.audioItemId}>👄 مزامنة الشفاه</button>
          <span className="grow" />
          <button className="btn ghost sm danger" onClick={() => onChange(null)}>حذف المشهد</button>
        </div>
        <div className="scene-assets" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
          <Slot label="اللقطة" itemId={s.imageItemId} empty="لم تُولَّد بعد" />
          <Slot label="الفيديو" itemId={s.videoItemId} empty="ولّد اللقطة أولاً" />
          <Slot label="الصوت" itemId={s.audioItemId} empty="اكتب حواراً" />
          <Slot label="النهائي" itemId={s.lipsyncItemId} empty="فيديو + صوت" />
        </div>
      </div>
    </div>
  );
}

export default function Series() {
  const { toast, loadLibrary, settings, library } = useStore();
  const [projects, setProjects] = useState([]);
  const [pid, setPid] = useState(null);
  const [project, setProject] = useState(null);
  const [epIdx, setEpIdx] = useState(0);
  const [creating, setCreating] = useState(false);
  const [newP, setNewP] = useState({ title: '', idea: '', style: STYLES[0], scenes: 6 });
  const [busy, setBusy] = useState('');
  const [dirty, setDirty] = useState(false);

  const loadList = () => api.get('/api/series').then(setProjects).catch((e) => toast(e.message, 'err'));
  useEffect(() => { loadList(); }, []);
  useEffect(() => {
    if (!pid) return setProject(null);
    api.get(`/api/series/${pid}`).then((p) => { setProject(p); setEpIdx(0); setDirty(false); }).catch((e) => toast(e.message, 'err'));
  }, [pid]);

  // حفظ تلقائي بعد التعديل
  useEffect(() => {
    if (!dirty || !project) return;
    const t = setTimeout(() => {
      api.put(`/api/series/${project.id}`, project).then(() => setDirty(false)).catch((e) => toast(e.message, 'err'));
    }, 700);
    return () => clearTimeout(t);
  }, [project, dirty]);

  const edit = (p) => { setProject(p); setDirty(true); };

  const create = async () => {
    if (!settings?.openrouterKey) return toast('أضف مفتاح OpenRouter أولاً', 'err');
    setBusy('create');
    try {
      const p = await api.post('/api/series', newP);
      setCreating(false);
      setNewP({ title: '', idea: '', style: STYLES[0], scenes: 6 });
      await loadList();
      setPid(p.id);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  // تنفيذ إجراء على الخادم (توليد صورة/فيديو/صوت) بعد حفظ آخر التعديلات
  const act = async (path) => {
    try {
      if (dirty) await api.put(`/api/series/${project.id}`, project);
      const p = await api.post(`/api/series/${project.id}/${path}`, { episode: epIdx });
      setProject(p);
      setDirty(false);
      loadLibrary();
      toast('بدأ التوليد', 'ok');
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  const writeEpisode = async () => {
    setBusy('episode');
    try {
      if (dirty) await api.put(`/api/series/${project.id}`, project);
      const p = await api.post(`/api/series/${project.id}/episodes`, {});
      setProject(p);
      setEpIdx(p.episodes.length - 1);
      setDirty(false);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const removeProject = async () => {
    if (!confirm('حذف المسلسل بالكامل؟ (الملفات تبقى في المكتبة)')) return;
    await api.del(`/api/series/${project.id}`);
    setPid(null);
    loadList();
  };

  if (!project)
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1>استوديو المسلسلات</h1>
            <p>من الفكرة إلى الحلقة: سيناريو، شخصيات ثابتة الملامح، لقطات، فيديو، حوار صوتي ومزامنة شفاه.</p>
          </div>
          <button className="btn primary lg" onClick={() => setCreating(true)}>+ مسلسل جديد</button>
        </div>
        {!projects.length && <div className="empty card"><div className="big">🎞️</div>ابدأ أول مسلسل — اكتب الفكرة والمساعد يكتب الشخصيات والمشاهد.</div>}
        <div className="tpl-grid">
          {projects.map((p) => (
            <button key={p.id} className="tpl" onClick={() => setPid(p.id)}>
              <span className="ic">🎞️</span>
              <b>{p.title}</b>
              <span className="faint">{p.logline}</span>
              <span className="row"><span className="badge">{p.characters} شخصيات</span><span className="badge">{p.episodes} حلقات</span><span className="badge">{p.style}</span></span>
            </button>
          ))}
        </div>
        {creating && (
          <Modal title="مسلسل جديد" size="sm" onClose={() => setCreating(false)}>
            <div className="stack">
              <div className="field"><label>اسم المسلسل</label><input className="input" value={newP.title} onChange={(e) => setNewP({ ...newP, title: e.target.value })} placeholder="اختياري — المساعد يقترح اسماً" /></div>
              <div className="field"><label>الفكرة<span className="req">*</span></label><textarea className="textarea" value={newP.idea} onChange={(e) => setNewP({ ...newP, idea: e.target.value })} placeholder="مثال: كوميديا عن ثلاثة إخوة يفتحون مطعم شعبي في جدة القديمة" /></div>
              <div className="field">
                <label>الأسلوب البصري</label>
                <div className="chips">{STYLES.map((s) => <button key={s} type="button" className={`chip ${newP.style === s ? 'active' : ''}`} onClick={() => setNewP({ ...newP, style: s })}>{s}</button>)}</div>
                <input className="input" value={newP.style} onChange={(e) => setNewP({ ...newP, style: e.target.value })} />
              </div>
              <div className="field"><label>عدد مشاهد الحلقة الأولى</label><input className="input" type="number" min={2} max={15} value={newP.scenes} onChange={(e) => setNewP({ ...newP, scenes: Number(e.target.value) })} /></div>
              <button className="btn primary lg" onClick={create} disabled={busy === 'create' || !newP.idea.trim()}>
                {busy === 'create' ? <><span className="spinner" /> يكتب السيناريو…</> : '✨ اكتب المسلسل'}
              </button>
            </div>
          </Modal>
        )}
      </div>
    );

  const ep = project.episodes[epIdx];

  // تجهيز مونتاج الحلقة: أفضل نسخة مكتملة لكل مشهد (النهائي ← الفيديو ← اللقطة) مع الحوار كترجمة
  const montageEpisode = () => {
    const done = (id) => id && library.find((i) => i.id === id && i.status === 'completed');
    const clips = ep.scenes
      .map((s) => {
        const it = done(s.lipsyncItemId) || done(s.videoItemId) || done(s.imageItemId);
        return it ? { itemId: it.id, text: s.dialogue || '' } : null;
      })
      .filter(Boolean);
    if (!clips.length) return toast('لا توجد مشاهد مكتملة بعد — ولّد اللقطات أو الفيديوهات أولاً', 'err');
    if (clips.length < ep.scenes.length) toast(`${ep.scenes.length - clips.length} مشاهد بدون ملفات مكتملة لن تدخل المونتاج`, 'info');
    window.dispatchEvent(new CustomEvent('go', { detail: { page: 'montage', preset: { clips, title: `${project.title} · الحلقة ${epIdx + 1}`, aspect: project.aspect || '16:9', seriesId: project.id } } }));
  };

  const setEp = (e) => {
    const episodes = project.episodes.slice();
    episodes[epIdx] = e;
    edit({ ...project, episodes });
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <button className="btn ghost sm" onClick={() => setPid(null)}>→ كل المسلسلات</button>
          <input className="input" value={project.title} onChange={(e) => edit({ ...project, title: e.target.value })} style={{ fontSize: 22, fontWeight: 700, background: 'none', border: 0, padding: '4px 0' }} />
          <input className="input" value={project.logline} onChange={(e) => edit({ ...project, logline: e.target.value })} style={{ background: 'none', border: 0, padding: 0, color: 'var(--text-2)' }} />
        </div>
        <div className="row">
          <span className="faint">{dirty ? 'يحفظ…' : 'محفوظ ✓'}</span>
          <button className="btn sm danger" onClick={removeProject}>حذف</button>
        </div>
      </div>

      <div className="card stack" style={{ marginBottom: 18 }}>
        <div className="field">
          <label>الأسلوب البصري (يُضاف لكل لقطة لتوحيد الشكل)</label>
          <input className="input" value={project.style} onChange={(e) => edit({ ...project, style: e.target.value })} />
        </div>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>الشخصيات</h3>
          <button className="btn sm" onClick={() => edit({ ...project, characters: [...project.characters, { id: Math.random().toString(36).slice(2, 9), name: 'شخصية جديدة', description: '' }] })}>+ شخصية</button>
        </div>
        <p className="faint" style={{ margin: 0 }}>ولّد صورة مرجعية لكل شخصية أولاً — تُستخدم في كل اللقطات للحفاظ على نفس الملامح.</p>
        <div className="char-grid">
          {project.characters.map((c, i) => (
            <CharacterCard key={c.id} c={c} project={project} act={act} onChange={(nc) => {
              const characters = project.characters.slice();
              characters[i] = nc;
              edit({ ...project, characters });
            }} />
          ))}
        </div>
      </div>

      <div className="row" style={{ marginBottom: 14 }}>
        <div className="tabs grow">
          {project.episodes.map((e, i) => (
            <button key={e.id} className={`tab ${i === epIdx ? 'active' : ''}`} onClick={() => setEpIdx(i)}>الحلقة {i + 1}</button>
          ))}
        </div>
        {ep && <button className="btn" onClick={montageEpisode}>✂️ مونتاج الحلقة</button>}
        <button className="btn" onClick={writeEpisode} disabled={busy === 'episode'}>{busy === 'episode' ? <><span className="spinner" /> يكتب…</> : '✨ اكتب الحلقة التالية'}</button>
      </div>

      {ep && (
        <div className="stack">
          <div className="card">
            <input className="input" value={ep.title} onChange={(e) => setEp({ ...ep, title: e.target.value })} style={{ fontWeight: 600, fontSize: 17 }} />
            <textarea className="textarea" style={{ marginTop: 8, minHeight: 60 }} value={ep.summary || ''} onChange={(e) => setEp({ ...ep, summary: e.target.value })} placeholder="ملخص الحلقة" />
          </div>
          {ep.scenes.map((s, i) => (
            <Scene key={s.id} s={s} i={i} project={project} act={act} onChange={(ns) => {
              const scenes = ep.scenes.slice();
              if (ns) scenes[i] = ns;
              else scenes.splice(i, 1);
              setEp({ ...ep, scenes });
            }} />
          ))}
          <button className="btn" onClick={() => setEp({ ...ep, scenes: [...ep.scenes, { id: Math.random().toString(36).slice(2, 9), description: '', dialogue: '', motion: '' }] })}>+ مشهد</button>
        </div>
      )}
    </div>
  );
}
