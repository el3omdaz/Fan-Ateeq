import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

const LABELS = { story: 'القصة', characters: 'الشخصيات', product: 'المنتج / العلامة', setting: 'المكان والأجواء', tone: 'النبرة والإيقاع', dialogue: 'الحوار', ending: 'الخاتمة', avoid: 'ممنوع / تجنّب' };

function Understood({ u }) {
  const rows = Object.entries(LABELS).filter(([k]) => u?.[k]);
  if (!rows.length) return null;
  return (
    <div className="proposal">
      <b>🧠 فهمي للطلب</b>
      {rows.map(([k, l]) => (
        <div key={k} className="prow"><span className="faint">{l}</span><span className="v">{u[k]}</span></div>
      ))}
    </div>
  );
}

// نقاش المخرج مع العميل قبل التخطيط: يسأل عن الناقص ثم يعرض «فهمي للطلب» ليعتمده العميل
export default function BriefChat({ form, onApprove, onBack, busy }) {
  const [msgs, setMsgs] = useState([{ role: 'user', text: form.brief.trim() }]);
  const [turn, setTurn] = useState(null);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const end = useRef(null);
  const opts = { aspect: form.aspect, duration: form.duration, quality: form.quality, dialect: form.dialect };

  const ask = async (next) => {
    setLoading(true);
    setError('');
    try {
      const r = await api.post('/api/productions/brief', { messages: next, refs: form.refs, opts });
      setTurn(r);
      setMsgs([...next, { role: 'assistant', text: r.reply }]);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { ask(msgs); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs.length, loading]);

  const send = (t) => {
    const v = (t ?? text).trim();
    if (!v || loading) return;
    setText('');
    const next = [...msgs, { role: 'user', text: v }];
    setMsgs(next);
    ask(next);
  };

  return (
    <div className="stack">
      <div className="dchat" style={{ height: 'min(56vh, 520px)' }}>
        <div className="dchat-scroll">
          {msgs.map((m, k) => (
            <div key={k} className={`dmsg ${m.role}`}>
              {m.role === 'assistant' && <span className="av">🎬</span>}
              <div className="dbody"><div className="dbubble">{m.text}</div></div>
            </div>
          ))}
          {loading && <div className="dmsg assistant"><span className="av">🎬</span><div className="dbody"><div className="dbubble"><span className="typing"><i /><i /><i /></span></div></div></div>}
          {!loading && turn?.questions?.map((q, k) => (
            <div key={k} className="proposal">
              <b>{q.q}</b>
              {q.options.length > 0 && <div className="chips">{q.options.map((o) => <button key={o} type="button" className="chip" onClick={() => send(`${q.q} ${o}`)}>{o}</button>)}</div>}
            </div>
          ))}
          {!loading && turn && <Understood u={turn.understood} />}
          {error && <div className="badge err" style={{ whiteSpace: 'normal' }}>{error}</div>}
          <div ref={end} />
        </div>
        {!turn?.ready && (
          <div className="dchat-composer">
            <textarea rows={2} value={text} disabled={loading} placeholder="جاوب المخرج بكلامك… (Enter للإرسال)" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
            <button className="btn primary" onClick={() => send()} disabled={loading || !text.trim()}>إرسال</button>
          </div>
        )}
      </div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <button className="btn ghost sm" onClick={onBack} disabled={busy}>→ رجوع للفكرة</button>
        <div className="row">
          {!turn?.ready && turn && <button className="btn" onClick={() => send('ما عندي إضافات، خطّط بما فهمته وافترض الباقي.')} disabled={loading || busy}>كفاية أسئلة — خطّط</button>}
          <button className="btn primary lg" onClick={() => onApprove(turn.brief)} disabled={!turn?.ready || busy}>
            {busy ? <><span className="spinner" /> المخرج يقسم المشاهد… (حتى دقيقة)</> : '✅ اعتمد فهمك وخطّط'}
          </button>
        </div>
      </div>
    </div>
  );
}
