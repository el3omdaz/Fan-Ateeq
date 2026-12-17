import { useEffect, useMemo, useRef, useState } from 'react';
import { api, mediaSrc } from '../api.js';
import { useStore } from '../store.jsx';
import { Toggle } from '../components/ui.jsx';
import { renderSubtitle, FRAME_WIDTH } from '../subtitles.js';
import NewProduction from '../director/NewProduction.jsx';
import Storyboard from '../director/Storyboard.jsx';
import ShotCard from '../director/ShotCard.jsx';
import ShotChat from '../director/ShotChat.jsx';
import { PROVIDER_NAME, RefThumb, STATUS, specOf, usd } from '../director/shared.jsx';

// مراحل الإنتاج: الخطة ← الستوري بورد ← التصوير ← المونتاج
function Stepper({ p, done, finalCut }) {
  const total = p.shots.length;
  const info = p.boardInfo || { ready: 0, pending: 0 };
  const cutting = finalCut && !['completed', 'failed'].includes(finalCut.status);
  const steps = [
    { t: 'الخطة', d: `${total} مشاهد`, ok: true },
    { t: 'الستوري بورد', d: `${info.ready}/${total} لوحة`, ok: info.pending === 0, on: p.running && p.stage === 'board' },
    { t: 'التصوير', d: `${done}/${total} مشهد`, ok: done === total, on: p.running && p.stage === 'shoot' },
    { t: 'المونتاج', d: finalCut?.status === 'completed' ? 'الإعلان جاهز' : cutting ? 'يُجمَّع…' : done === total ? 'اضغط «اجمع الإعلان»' : 'بعد التصوير', ok: finalCut?.status === 'completed', on: cutting },
  ];
  const cur = steps.findIndex((s) => !s.ok);
  return (
    <div className="stepper">
      {steps.map((s, k) => (
        <div key={s.t} className={`step ${s.ok ? 'ok' : ''} ${k === cur ? 'cur' : ''}`}>
          <i>{s.on ? <span className="spinner" style={{ width: 12, height: 12 }} /> : s.ok ? '✓' : k + 1}</i>
          <span><b>{s.t}</b><small>{s.d}</small></span>
        </div>
      ))}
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
  const [tab, setTab] = useState('board');
  const [chatId, setChatId] = useState(null);
  const [acting, setActing] = useState('');
  // أحدث نسخة من الإنتاج وعدّاد التعديلات: الحفظ لا يستبدل ما كتبه المستخدم أثناء وصول الرد
  const pRef = useRef(null);
  const dirtyRef = useRef(false);
  const editRev = useRef(0);
  // آخر ما طُلب تنفيذه: boards (الستوري بورد كله) · board (لوحة واحدة) · shoot (التصوير) · shot (مشهد واحد)
  const runKind = useRef('boards');
  pRef.current = p;
  dirtyRef.current = dirty;

  const loadList = () => api.get('/api/productions').then(setList).catch((e) => toast(e.message, 'err'));
  useEffect(() => { loadList(); }, []);
  useEffect(() => { if (preset?.productionId) setPid(preset.productionId); }, [preset?.at]);
  useEffect(() => {
    setChatId(null);
    setTab('board');
    if (!pid) return setP(null);
    api.get(`/api/productions/${pid}`).then((x) => { setP(x); setDirty(false); }).catch((e) => toast(e.message, 'err'));
  }, [pid]);

  // ما انتهى إليه التنفيذ (رسم الستوري بورد أو التصوير)
  const announce = (x) => {
    const one = runKind.current === 'board' || runKind.current === 'shot';
    runKind.current = 'boards';
    if (x.stage === 'board') {
      if (x.status === 'paused') toast('⏹ توقف رسم اللوحات — اضغط الزر لاستكماله', 'info');
      else if (x.error) toast(x.error, 'err');
      else toast(one ? '🖼️ اللوحة الجديدة جاهزة — راجعها' : '🖼️ الستوري بورد جاهز — راجع اللوحات ثم ابدأ التصوير', 'ok');
    } else if (x.status === 'paused') toast('⏹ توقف التصوير — اضغط «استكمل التصوير» للمتابعة من حيث توقف', 'info');
    else if (x.status === 'failed') toast(x.error || 'توقف التنفيذ', 'err');
    else if (one) toast('✓ اكتمل تنفيذ المشهد', 'ok');
    else if (x.status === 'ready') toast('✓ كل المشاهد جاهزة — اضغط «اجمع الإعلان»', 'ok');
    else toast('✓ اكتمل التنفيذ', 'ok');
  };
  // ردّ من نافذة المشهد (محادثة أو تنفيذ مقترح): قد يبدأ رسم لوحة أو إعادة تصوير مشهد
  const fromShot = (x) => {
    if (x.executed === 'board') runKind.current = 'board';
    if (x.executed === 'shoot') runKind.current = 'shot';
    setP(x);
  };

  // متابعة التنفيذ
  useEffect(() => {
    if (!p?.running) return;
    const t = setInterval(() => {
      api.get(`/api/productions/${p.id}`).then((x) => { setP(x); if (!x.running) { loadLibrary(); announce(x); } }).catch(() => {});
      loadLibrary();
    }, 3000);
    return () => clearInterval(t);
  }, [p?.running, p?.id]);

  // حفظ التعديلات: تُرسل مواصفات المشاهد فقط (الحالة واللوحات والنسخ والمحادثة يملكها الخادم)
  const save = async () => {
    const cur = pRef.current;
    const rev = editRev.current;
    const x = await api.put(`/api/productions/${cur.id}`, { title: cur.title, shots: cur.shots.map(specOf), endcard: cur.endcard, music: cur.music, gates: cur.gates });
    if (editRev.current === rev) {
      setP(x);
      setDirty(false);
    }
  };
  useEffect(() => {
    if (!dirty || !p || p.running) return;
    const t = setTimeout(() => save().catch((e) => toast(e.message, 'err')), 700);
    return () => clearTimeout(t);
  }, [p, dirty]);

  const edit = (patch) => { editRev.current++; setP((x) => ({ ...x, ...patch })); setDirty(true); };
  const flush = async () => { if (dirtyRef.current) await save(); };
  const act = async (name, fn) => {
    setActing(name);
    try {
      await flush();
      await fn();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setActing('');
    }
  };

  const start = () => act('start', async () => {
    const x = await api.post(`/api/productions/${p.id}/start`);
    runKind.current = x.notice === 'board' ? 'boards' : 'shoot';
    setP(x);
    if (x.notice === 'board') {
      setTab('board');
      toast('🖼️ المخرج يرسم لوحات الستوري بورد أولاً — راجعها ثم اضغط «ابدأ التصوير»', 'info');
    } else if (x.notice === 'done') toast('كل المشاهد مصوَّرة — لتعديل مشهد افتحه واضغط «ناقش المخرج»', 'info');
    else toast('🎬 بدأ التصوير — المشاهد تُنفذ بالترتيب، تقدر تتابعها هنا', 'ok');
  });
  const stop = () => act('stop', async () => {
    setP(await api.post(`/api/productions/${p.id}/stop`));
    toast('⏹ يتوقف بعد الخطوة الجارية — ما أُرسل للمزوّد يكتمل ويُحفظ، ولا يُدفع ثمنه مرتين عند الاستكمال', 'info');
  });
  const drawBoards = () => act('board', async () => {
    runKind.current = 'boards';
    setP(await api.post(`/api/productions/${p.id}/board`));
    setTab('board');
  });
  const drawOne = (s) => act(`board:${s.id}`, async () => {
    runKind.current = 'board';
    setP(await api.post(`/api/productions/${p.id}/board`, { shotId: s.id }));
  });
  const shoot = (s, fresh) => act(`shoot:${s.id}`, async () => {
    const x = await api.post(`/api/productions/${p.id}/shots/${s.id}/rerun`, { fresh });
    runKind.current = x.notice === 'board' ? 'board' : 'shot';
    setP(x);
    if (x.notice === 'board') toast('🖼️ تُرسم لوحة البداية أولاً — راجعها ثم اضغط «صوّر المشهد»', 'info');
  });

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
    if (!confirm('حذف هذا الإنتاج؟ الفيديوهات واللوحات تبقى في المكتبة.')) return;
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
            <p>اكتب فكرتك (وارفع صورك المرقّمة إن وجدت) — المخرج يقسمها لمشاهد ويرسم لها ستوري بورد تراجعه، ثم يصوّر كل مشهد ويحافظ على الاستمرارية ويجمع الإعلان. وأي مشهد لا يعجبك: ناقشه فيه ويعيد تنفيذه.</p>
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
              <span className="row">
                <span className={`badge ${x.running ? 'accent' : STATUS[x.status]?.c || ''}`}>{x.running ? (x.stage === 'board' ? 'يرسم الستوري بورد…' : 'يُصوَّر الآن…') : STATUS[x.status]?.t || x.status}</span>
                <span className="faint">{x.done}/{x.shots} مشاهد{x.boards != null && x.done < x.shots ? ` · ${x.boards}/${x.shots} لوحة` : ''}</span>
              </span>
            </button>
          ))}
        </div>
        {creating && <NewProduction onClose={() => setCreating(false)} onCreated={(x) => { setCreating(false); loadList(); setPid(x.id); toast(x.running ? '✨ الخطة جاهزة — المخرج يرسم الستوري بورد الآن' : '✨ الخطة جاهزة — راجعها ثم ارسم الستوري بورد', 'ok'); }} />}
      </div>
    );

  const total = p.shots.length;
  const done = p.shots.filter((s) => s.state?.status === 'done').length;
  const locked = !!p.running;
  const info = p.boardInfo || { missing: 0, pending: 0 };
  const gate = p.gates?.board !== false;
  const needBoards = gate && info.missing > 0;
  const resuming = done > 0 || p.status === 'failed' || (p.status === 'paused' && p.stage !== 'board');
  const chatIndex = chatId ? p.shots.findIndex((s) => s.id === chatId) : -1;
  const statusText = p.running ? (p.stage === 'board' ? 'يرسم الستوري بورد…' : 'يُصوَّر الآن…') : STATUS[p.status]?.t || p.status;

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <button className="btn ghost sm" onClick={() => { setPid(null); loadList(); }}>→ كل الإنتاجات</button>
          <input className="input" value={p.title} disabled={locked} onChange={(e) => edit({ title: e.target.value })} style={{ fontSize: 22, fontWeight: 700, background: 'none', border: 0, padding: '4px 0' }} />
          <span className="faint">{p.logline}</span>
        </div>
        <div className="stack" style={{ gap: 8, justifyItems: 'end' }}>
          <span className={`badge ${p.running ? 'accent' : STATUS[p.status]?.c || ''}`}>{statusText} · {done}/{total}</span>
          <div className="row">
            {locked && <span className="row faint"><span className="spinner" /> {p.stopping ? 'يتوقف بعد الخطوة الجارية…' : p.stage === 'board' ? 'يرسم اللوحات…' : 'يُصوَّر…'}</span>}
            {locked && <button className="btn" onClick={stop} disabled={p.stopping || acting === 'stop'}>⏹ إيقاف</button>}
            {!locked && done < total && needBoards && (
              <button className="btn primary" onClick={drawBoards} disabled={!!acting}>🖼️ {p.status === 'paused' && p.stage === 'board' ? 'استكمل رسم الستوري بورد' : 'ارسم الستوري بورد'}{p.estimate?.boards ? ` ≈ ${usd(p.estimate.boards)}` : ''}</button>
            )}
            {!locked && done < total && !needBoards && (
              <button className="btn primary" onClick={start} disabled={!!acting}>{resuming ? '▶ استكمل التصوير' : '🎬 ابدأ التصوير'}{p.estimate?.remaining ? ` ≈ ${usd(p.estimate.remaining)}` : ''}</button>
            )}
            <button className={`btn ${done === total && !locked ? 'primary' : ''}`} onClick={assemble} disabled={assembling || done === 0}>{assembling ? <span className="spinner" /> : '🎞️ اجمع الإعلان'}</button>
            {!locked && <button className="btn ghost sm danger" onClick={remove}>حذف</button>}
          </div>
        </div>
      </div>

      <Stepper p={p} done={done} finalCut={finalCut} />
      {p.error && !p.running && <div className="badge err" style={{ whiteSpace: 'normal', padding: '6px 10px', marginBottom: 14 }}>{p.error}</div>}

      <div className="card row" style={{ marginBottom: 14, gap: 16 }}>
        <span>💰 التكلفة التقريبية: <b>{usd(p.estimate?.total)}</b>{p.estimate?.remaining > 0 && p.estimate.remaining < p.estimate.total && <span className="faint"> · المتبقي {usd(p.estimate.remaining)}</span>}</span>
        <span className="faint">{p.aspect} · {p.quality === 'high' ? '1080p' : '720p'} · {total} مشاهد · ~{p.shots.reduce((t, s) => t + s.duration, 0)} ث</span>
        {p.estimate?.noProvider && <span className="badge err">⚠️ لا يوجد مزوّد متاح الآن لبعض المشاهد — تحقق من المفاتيح والرصيد في الإعدادات</span>}
        {Object.keys(p.estimate?.byProvider || {}).length > 0 && <span className="faint">{Object.entries(p.estimate.byProvider).map(([k, v]) => `${PROVIDER_NAME[k] || k} ${usd(v)}`).join(' · ')}</span>}
        <span className="faint grow">{p.estimate?.lipsync ? '👄 مزامنة الشفاه مفعّلة للحوار' : '🔈 الحوار كتعليق صوتي (مزامنة الشفاه تحتاج رابطاً عاماً للصوت — أضف مفتاح kie.ai)'}</span>
        <span title="لا يبدأ تصوير أي مشهد من لوحة لم ترها — عند النقص تُرسم اللوحات أولاً"><Toggle checked={gate} onChange={(v) => !locked && edit({ gates: { board: v } })} label="اعتماد الستوري بورد قبل التصوير" /></span>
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

      <div className="tabs" style={{ marginBottom: 14 }}>
        <button type="button" className={`tab ${tab === 'board' ? 'active' : ''}`} onClick={() => setTab('board')}>🖼️ الستوري بورد</button>
        <button type="button" className={`tab ${tab === 'shots' ? 'active' : ''}`} onClick={() => setTab('shots')}>📋 تفاصيل المشاهد</button>
      </div>

      <div className="stack">
        {tab === 'board' ? (
          <Storyboard p={p} locked={locked} onOpen={(s) => setChatId(s.id)} onDraw={drawOne} onDrawMissing={drawBoards} />
        ) : (
          p.shots.map((s, i) => (
            <ShotCard key={s.id} p={p} s={s} i={i} locked={locked} onShoot={shoot} onChat={(x) => setChatId(x.id)} onDraw={drawOne} onChange={(ns) => { const shots = p.shots.slice(); shots[i] = ns; edit({ shots }); }} />
          ))
        )}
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

      {chatIndex >= 0 && (
        <ShotChat
          p={p}
          s={p.shots[chatIndex]}
          i={chatIndex}
          locked={locked}
          flush={flush}
          onClose={() => setChatId(null)}
          onProduction={fromShot}
          onShoot={shoot}
          onDraw={drawOne}
        />
      )}
    </div>
  );
}
