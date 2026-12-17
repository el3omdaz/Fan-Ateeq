import { useMemo, useState } from 'react';
import { api } from '../api.js';
import { useStore } from '../store.jsx';
import { Modal } from '../components/ui.jsx';

// التصاميم المرسومة قبل البرمجة: اختر واحداً يُبرمج، أو اطلب غيرها، أو ابرمجه بتصميم الذكاء مباشرة
export default function Mockups({ site, onSite }) {
  const { toast } = useStore();
  const [note, setNote] = useState('');
  const [acting, setActing] = useState('');
  const [view, setView] = useState(null);
  const busy = site.busy;
  const rounds = useMemo(() => {
    const by = new Map();
    for (const m of site.mockups || []) by.set(m.round || 1, [...(by.get(m.round || 1) || []), m]);
    return [...by].sort((a, b) => b[0] - a[0]);
  }, [site.mockups]);

  const act = async (name, fn, done) => {
    setActing(name);
    try {
      onSite(await fn());
      setNote('');
      if (done) toast(done, 'ok');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setActing('');
    }
  };
  const choose = (m) => act(`c:${m?.id || ''}`, () => api.post(`/api/sites/${site.id}/choose`, { mockupId: m?.id, text: note }), m ? `✓ يبرمج تصميم «${m.name}» الآن` : '⚡ يبرمج الموقع بتصميمه هو');
  const more = () => act('more', () => api.post(`/api/sites/${site.id}/mockups`, { text: note, count: 3 }), '🎨 يرسم تصاميم جديدة');

  return (
    <div className="site-mockups">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h3 style={{ margin: 0 }}>🎨 اختر اتجاه التصميم</h3>
          <span className="faint">صور مقترحة للصفحة الرئيسية — المبرمج ينقل التصميم المختار لموقع حقيقي متجاوب ويصلح أي نص مشوّه في الصورة.</span>
        </div>
      </div>
      {rounds.map(([round, list]) => (
        <div key={round} className="stack" style={{ gap: 8 }}>
          {rounds.length > 1 && <span className="faint">الدفعة {round}</span>}
          <div className="mock-grid">
            {list.map((m) => (
              <div key={m.id} className={`mock-card ${site.chosenMockup?.id === m.id ? 'chosen' : ''}`}>
                <button type="button" className="mock-img" onClick={() => m.src && m.status === 'completed' && setView(m)} title="اضغط للتكبير">
                  {m.status === 'completed' && m.src ? (
                    <img src={m.src} alt={m.name} loading="lazy" />
                  ) : m.status === 'failed' || m.status === 'missing' ? (
                    <span className="faint">✕ {m.error || 'فشل الرسم'}</span>
                  ) : (
                    <span className="stack" style={{ justifyItems: 'center', gap: 6 }}>
                      <span className="spinner" style={{ width: 24, height: 24 }} />
                      <span className="faint">يرسم{m.progress ? ` ${m.progress}%` : '…'}</span>
                    </span>
                  )}
                </button>
                <div className="mock-body">
                  <b>{m.name}</b>
                  {m.style && <span className="faint">{m.style}</span>}
                  <button className="btn primary sm" disabled={busy || !!acting || m.status !== 'completed'} onClick={() => choose(m)}>
                    {acting === `c:${m.id}` ? <span className="spinner" /> : '✓ اختر هذا وابرمجه'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
      <div className="card stack" style={{ gap: 10 }}>
        <div className="field">
          <label>ملاحظاتك (اختياري) — تُرسل مع اختيارك أو مع طلب تصاميم جديدة</label>
          <textarea className="textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثال: أبي الثاني بس بخلفية فاتحة وخط أكبر، وزر واتساب ثابت" />
        </div>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button className="btn" onClick={more} disabled={busy || !!acting}>{acting === 'more' ? <span className="spinner" /> : '🎨 ارسم تصاميم غيرها'}</button>
          <button className="btn ghost" onClick={() => choose(null)} disabled={busy || !!acting}>{acting === 'c:' ? <span className="spinner" /> : '⚡ ابرمجه بدون تصميم مرسوم'}</button>
        </div>
      </div>
      {view && (
        <Modal title={`🎨 ${view.name}`} onClose={() => setView(null)} actions={<button className="btn primary sm" disabled={busy || !!acting} onClick={() => { setView(null); choose(view); }}>✓ اختر هذا وابرمجه</button>}>
          <img src={view.src} alt={view.name} style={{ width: '100%', borderRadius: 10, display: 'block' }} />
        </Modal>
      )}
    </div>
  );
}
