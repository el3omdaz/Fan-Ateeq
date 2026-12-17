// بطاقة تفاصيل المشهد: كل ما يملكه المستخدم من مواصفاته (البداية والنهاية والمدة والحوار ووصف اللوحة والحركة)
import { useState } from 'react';
import { useStore } from '../store.jsx';
import { PROVIDER_NAME, RefThumb, ShotBadge, STALE_TEXT, framePrompt, usd } from './shared.jsx';

export default function ShotCard({ p, s, i, locked, onChange, onShoot, onChat, onDraw }) {
  const { library, setViewing } = useStore();
  const [open, setOpen] = useState(false);
  const st = s.state || { status: 'pending' };
  const b = s.boardView || {};
  const final = st.finalItemId && library.find((x) => x.id === st.finalItemId);
  const refOpts = p.refs.map((r, k) => ({ v: `ref:${k + 1}`, l: `صورتك ${k + 1}` }));
  const startVal = s.start.from === 'ref' ? `ref:${s.start.index}` : s.start.from;
  const endVal = s.end ? `ref:${s.end.index}` : 'none';
  const setStart = (v) => onChange({ ...s, start: v.startsWith('ref:') ? { from: 'ref', index: Number(v.slice(4)) } : v === 'previous' ? { from: 'previous' } : { from: 'generate', prompt: framePrompt(s) } });
  const setEnd = (v) => onChange({ ...s, end: v === 'none' ? null : { from: 'ref', index: Number(v.slice(4)) } });
  // وصف اللوحة يُحفظ في frame، ووصف صورة البداية القديم يتبعه
  const setFrame = (v) => onChange({ ...s, frame: v, start: s.start.from === 'generate' ? { from: 'generate', prompt: v } : s.start });
  const est = p.estimate?.perShot?.[i];
  const estVia = PROVIDER_NAME[p.estimate?.perShotProvider?.[i]];
  const versions = s.versions?.length || 0;
  const chats = (s.chat || []).filter((m) => m.role === 'user').length;
  return (
    <div className={`shot ${st.status}`}>
      <div className="shot-num">{i + 1}</div>
      <div className="stack" style={{ gap: 10, minWidth: 0 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <input className="input shot-title" value={s.title} disabled={locked} onChange={(e) => onChange({ ...s, title: e.target.value })} />
          <ShotBadge s={s} />
        </div>
        <textarea className="textarea" rows={2} style={{ minHeight: 52 }} value={s.summary} disabled={locked} onChange={(e) => onChange({ ...s, summary: e.target.value })} />
        <div className="row shot-frames">
          <label className="row faint">البداية
            <select className="select sm-select" value={startVal} disabled={locked} onChange={(e) => setStart(e.target.value)}>
              {refOpts.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
              {i > 0 && <option value="previous">آخر لقطة من المشهد السابق</option>}
              <option value="generate">لوحة الستوري بورد (تُرسم)</option>
            </select>
          </label>
          {s.start.from === 'ref' ? <RefThumb value={p.refs[s.start.index - 1]?.value} n={s.start.index} /> : b.src && <RefThumb value={b.src} />}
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
        <button type="button" className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={() => setOpen(!open)}>{open ? '▲ إخفاء' : '▼ الكاميرا ووصف اللوحة والحركة للنموذج'}</button>
        {open && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="field">
              <label>🎥 حركة الكاميرا (للستوري بورد)</label>
              <input className="input" value={s.camera || ''} disabled={locked} placeholder="مثال: لقطة متوسطة، اقتراب بطيء" onChange={(e) => onChange({ ...s, camera: e.target.value })} />
            </div>
            {s.start.from !== 'ref' && (
              <div className="field">
                <label>🖼️ وصف اللوحة — اللقطة الأولى (إنجليزي)</label>
                <textarea className="textarea" rows={3} dir="ltr" value={framePrompt(s)} disabled={locked} onChange={(e) => setFrame(e.target.value)} />
              </div>
            )}
            <div className="field">
              <label>🎬 وصف الحركة للنموذج (إنجليزي)</label>
              <textarea className="textarea" rows={5} dir="ltr" value={s.prompt} disabled={locked} onChange={(e) => onChange({ ...s, prompt: e.target.value })} />
            </div>
          </div>
        )}
        {st.error && <div className="badge err" style={{ whiteSpace: 'normal', padding: '6px 10px' }}>{st.error}</div>}
        {s.stale && <div className="board-warn">{STALE_TEXT[s.stale]}</div>}
        {b.stale && <div className="board-warn">✏️ وصف اللوحة تغيّر بعد رسمها — أعد رسمها قبل التصوير</div>}
        {st.note && <div className="faint">ℹ️ {st.note}</div>}
        {st.route && <div className="faint shot-route">🔀 {st.route}</div>}
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="row faint" style={{ gap: 8 }}>
            {est != null ? `≈ ${usd(est)}${estVia ? ` عبر ${estVia}` : ''}` : ''}{st.lipsynced ? ' · 👄 متزامن' : ''}{versions ? ` · 🗂️ ${versions} نسخ سابقة` : ''}
            <select className="select sm-select" value={s.provider || 'auto'} disabled={locked} title="المزوّد لهذا المشهد" onChange={(e) => onChange({ ...s, provider: e.target.value })}>
              <option value="auto">🔀 تلقائي (kie.ai أولاً)</option>
              <option value="kie">kie.ai لهذا المشهد</option>
              <option value="piapi">PiAPI لهذا المشهد</option>
            </select>
          </span>
          <span className="row">
            <button type="button" className="btn sm" onClick={() => onChat(s)}>💬 ناقش المخرج{chats ? ` (${chats})` : ''}</button>
            {!locked && s.start.from !== 'ref' && <button type="button" className="btn sm ghost" onClick={() => onDraw(s)}>{b.status === 'none' || b.status === 'failed' ? '🖌️ ارسم اللوحة' : '↻ لوحة جديدة'}</button>}
            {!locked && st.status === 'done' && <button type="button" className="btn sm" onClick={() => onShoot(s, true)}>↻ أعد هذا المشهد</button>}
            {!locked && st.status !== 'done' && <button type="button" className="btn sm" onClick={() => onShoot(s, false)}>{st.status === 'failed' ? '↻ أعد المحاولة' : '🎬 صوّر هذا المشهد'}</button>}
          </span>
        </div>
      </div>
      <div className="shot-result" onClick={() => (final ? setViewing(final) : onChat(s))}>
        {s.finalSrc ? <video src={s.finalSrc} muted loop playsInline preload="metadata" onMouseEnter={(e) => e.currentTarget.play().catch(() => {})} onMouseLeave={(e) => e.currentTarget.pause()} /> : st.status === 'running' ? <span className="spinner" /> : b.src ? <img src={b.src} alt="" className="shot-board" /> : <span className="faint">🎞️</span>}
      </div>
    </div>
  );
}
