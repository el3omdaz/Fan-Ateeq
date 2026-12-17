import { useState } from 'react';
import { api } from '../api.js';
import { useStore } from '../store.jsx';
import { FileInput, Modal, Toggle } from '../components/ui.jsx';
import BriefChat from './BriefChat.jsx';

export default function NewProduction({ onClose, onCreated }) {
  const { toast, settings } = useStore();
  const [f, setF] = useState({ brief: '', refs: [], aspect: '16:9', duration: 20, quality: 'standard', dialect: 'سعودية/خليجية', voiceGender: 'female', storyboard: true });
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('idea');
  const check = () => {
    if (!settings?.openrouterKey) return toast('أضف مفتاح OpenRouter أولاً (المخرج يستخدمه للتخطيط والصوت)', 'err');
    if (!f.brief.trim()) return toast('اكتب فكرة الإعلان', 'err');
    return true;
  };
  const create = async (confirmed) => {
    if (!check()) return;
    setBusy(true);
    try {
      const brief = confirmed ? `${confirmed}\n\n— كلام العميل الأصلي:\n${f.brief.trim()}` : f.brief;
      onCreated(await api.post('/api/productions', { ...f, brief }));
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={step === 'idea' ? '🎬 إنتاج جديد' : '🎬 المخرج يستوضح طلبك'} size="sm" onClose={busy ? () => {} : onClose}>
      {step === 'brief' ? <BriefChat form={f} busy={busy} onBack={() => setStep('idea')} onApprove={create} /> : (
      <div className="stack">
        <div className="field">
          <label>الفكرة بكلامك<span className="req">*</span></label>
          <textarea className="textarea" rows={7} value={f.brief} onChange={(e) => setF({ ...f, brief: e.target.value })} placeholder="مثال: بنت قاعدة تتكلم عن العطر، وبنت اللوحة تمد يدها وتبوق العطر… وفي الأخير تلتفت للكاميرا وتقول «شلووون؟»" />
        </div>
        <div className="field">
          <label>صورك المرجعية (اختياري — رقّمها 1، 2، 3… بترتيب القصة)</label>
          <FileInput accept="image" multiple max={10} value={f.refs} onChange={(v) => setF({ ...f, refs: v })} />
          <span className="help">المخرج يرى صورك ويقرر أي صورة تكون بداية أو نهاية كل مشهد، ويرسم باقي لوحات الستوري بورد بنفس الشخصيات والمنتج.</span>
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
        <div className="field">
          <Toggle checked={f.storyboard} onChange={(v) => setF({ ...f, storyboard: v })} label="🖼️ ارسم الستوري بورد مباشرة بعد الخطة" />
          <span className="help">لوحة لكل مشهد تراجعها وتعدّلها قبل تصوير أي فيديو. اللوحات صور فقط (≈ $0.05 للوحة المرسومة)، والفيديو لا يبدأ إلا بضغطتك.</span>
        </div>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button className="btn ghost sm" onClick={() => create()} disabled={busy} title="تخطيط فوري دون أسئلة — المخرج يفترض التفاصيل الناقصة">{busy ? <><span className="spinner" /> يخطط…</> : 'خطّط مباشرة بدون نقاش'}</button>
          <button className="btn primary lg" onClick={() => check() && setStep('brief')} disabled={busy}>💬 ناقش المخرج أولاً</button>
        </div>
        <span className="help">المخرج يقرأ فكرتك وصورك ويسألك عن أي تفصيل ناقص (الشخصية، المنتج، النهاية، الحوار…) ثم يعرض لك «فهمي للطلب» لتعتمده قبل التخطيط — ما يُصرف شي في هذه المرحلة غير نص المحادثة.</span>
      </div>
      )}
    </Modal>
  );
}
