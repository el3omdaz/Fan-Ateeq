import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useStore } from '../store.jsx';
import { Toggle } from '../components/ui.jsx';

const ROLE_TITLES = {
  t2i: '🖼️ صور من نص',
  edit: '✏️ تعديل ودمج الصور (ثبات الشخصيات)',
  t2v: '🎬 فيديو من نص',
  i2v: '🎞️ صورة إلى فيديو',
  music: '🎵 أغاني وموسيقى',
  tts: '🗣️ تعليق صوتي',
  lipsync: '👄 مزامنة الشفاه',
};

export default function Settings() {
  const { settings, loadSettings, toast, catalog } = useStore();
  const [piapiKey, setPiapiKey] = useState('');
  const [openrouterKey, setOpenrouterKey] = useState('');
  const [kieKey, setKieKey] = useState('');
  const [form, setForm] = useState(null);
  const [models, setModels] = useState([]);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState('');

  useEffect(() => {
    if (settings) setForm({ chatModel: settings.chatModel, freeMode: settings.freeMode, freeChatModel: settings.freeChatModel, roles: settings.roles || {}, serviceMode: settings.serviceMode || 'public', rehostImages: settings.rehostImages !== false, chatProvider: settings.chatProvider === 'openrouter' ? 'openrouter' : 'auto', providerMode: ['auto', 'cheapest', 'piapi'].includes(settings.providerMode) ? settings.providerMode : 'auto' });
  }, [settings]);

  useEffect(() => {
    api.get('/api/openrouter/models').then(setModels).catch(() => {});
  }, []);

  const chatModels = useMemo(() => models.filter((m) => m.output.includes('text') && m.tools && !m.id.endsWith(':batch')).sort((a, b) => a.name.localeCompare(b.name)), [models]);
  const freeModels = chatModels.filter((m) => m.free);

  if (!form) return <div className="page"><span className="spinner" /></div>;

  const save = async () => {
    setSaving(true);
    try {
      const body = { ...form };
      if (piapiKey.trim()) body.piapiKey = piapiKey.trim();
      if (openrouterKey.trim()) body.openrouterKey = openrouterKey.trim();
      if (kieKey.trim()) body.kieKey = kieKey.trim();
      await api.put('/api/settings', body);
      setPiapiKey('');
      setOpenrouterKey('');
      setKieKey('');
      await loadSettings();
      toast('تم حفظ الإعدادات', 'ok');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const test = async (which) => {
    setTesting(which);
    try {
      const r = await api.post(`/api/test/${which}`);
      toast(r.message, 'ok');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setTesting('');
    }
  };

  const viaKie = !!settings.kieKey && form.chatProvider !== 'openrouter' && !form.freeMode;
  const price = (m) => (m.free ? 'مجاني' : viaKie && m.kie ? `$${m.kie.in} / $${m.kie.out} لكل مليون عبر kie.ai` : `$${m.promptPrice.toFixed(2)} / $${m.completionPrice.toFixed(2)} لكل مليون`);
  const current = chatModels.find((m) => m.id === form.chatModel);
  const chatHint = form.freeMode
    ? 'الوضع المجاني يستخدم نماذج OpenRouter المجانية.'
    : form.chatProvider === 'openrouter'
      ? 'كل المحادثة عبر OpenRouter.'
      : !current?.kie
        ? 'النموذج المختار غير متوفر في kie.ai فيمر عبر OpenRouter — نماذج Claude متوفرة في kie.ai بأسعار أقل.'
        : !settings.kieKey
          ? `أضف مفتاح kie.ai ليمر ${current.name} عبره بـ $${current.kie.in} / $${current.kie.out} بدل $${current.promptPrice.toFixed(2)} / $${current.completionPrice.toFixed(2)} لكل مليون.`
          : `${current.name} عبر kie.ai بـ $${current.kie.in} / $${current.kie.out} بدل $${current.promptPrice.toFixed(2)} / $${current.completionPrice.toFixed(2)} لكل مليون (أوفر ${Math.round((1 - current.kie.out / current.completionPrice) * 100)}%)، ويرجع لـ OpenRouter تلقائياً إن تعذّر kie.ai.`;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>الإعدادات</h1>
          <p>المفاتيح تُحفظ على جهازك فقط داخل مجلد data ولا تُرسل لأي مكان غير المزوّد نفسه.</p>
        </div>
        <button className="btn primary lg" onClick={save} disabled={saving}>{saving ? <span className="spinner" /> : 'حفظ'}</button>
      </div>

      <div className="grid-2">
        <div className="card stack">
          <h3>🔑 مفاتيح API</h3>
          <div className="field">
            <label>مفتاح PiAPI {settings.piapiKey ? <span className="badge free">مضبوط {settings.piapiKey}</span> : <span className="badge err">غير مضبوط</span>}</label>
            <input className="input" dir="ltr" type="password" autoComplete="off" placeholder={settings.piapiKey ? 'اتركه فارغاً للإبقاء على الحالي' : 'الصق المفتاح هنا'} value={piapiKey} onChange={(e) => setPiapiKey(e.target.value)} />
            <div className="row">
              <span className="help grow">من لوحة piapi.ai ← API Keys</span>
              <button className="btn sm" onClick={() => test('piapi')} disabled={!settings.piapiKey || testing}>{testing === 'piapi' ? <span className="spinner" /> : 'اختبار'}</button>
            </div>
          </div>
          <div className="field">
            <label>مفتاح OpenRouter {settings.openrouterKey ? <span className="badge free">مضبوط {settings.openrouterKey}</span> : <span className="badge err">غير مضبوط</span>}</label>
            <input className="input" dir="ltr" type="password" autoComplete="off" placeholder={settings.openrouterKey ? 'اتركه فارغاً للإبقاء على الحالي' : 'sk-or-...'} value={openrouterKey} onChange={(e) => setOpenrouterKey(e.target.value)} />
            <div className="row">
              <span className="help grow">من openrouter.ai ← Keys</span>
              <button className="btn sm" onClick={() => test('openrouter')} disabled={!settings.openrouterKey || testing}>{testing === 'openrouter' ? <span className="spinner" /> : 'اختبار'}</button>
            </div>
          </div>
          <div className="field">
            <label>مفتاح kie.ai {settings.kieKey ? <span className="badge free">مضبوط {settings.kieKey}</span> : <span className="badge">اختياري</span>}</label>
            <input className="input" dir="ltr" type="password" autoComplete="off" placeholder={settings.kieKey ? 'اتركه فارغاً للإبقاء على الحالي' : 'من kie.ai ← API Key'} value={kieKey} onChange={(e) => setKieKey(e.target.value)} />
            <div className="row">
              <span className="help grow">مزوّد ثانٍ أرخص لكثير من نماذج الفيديو، ويرفع ملفاتك مجاناً.</span>
              <button className="btn sm" onClick={() => test('kie')} disabled={!settings.kieKey || testing}>{testing === 'kie' ? <span className="spinner" /> : 'اختبار'}</button>
            </div>
          </div>
          <div className="field">
            <label>🔀 اختيار المزوّد لكل طلب</label>
            <select className="select" value={form.providerMode} onChange={(e) => setForm({ ...form, providerMode: e.target.value })}>
              <option value="auto">تلقائي — kie.ai أولاً (الأرخص)، و PiAPI عند الحاجة أو الفشل</option>
              <option value="cheapest">الأرخص لكل طلب بالضبط (مقارنة السعر في كل مرة)</option>
              <option value="piapi">PiAPI أولاً (kie.ai عند الحاجة أو الفشل)</option>
            </select>
            <span className="help">يُستخدم PiAPI تلقائياً إذا كان النموذج أو الإعداد غير متوفر في kie.ai، أو نفد الرصيد، أو فشلت المهمة — ويظهر مع كل نتيجة أين نُفّذت ولماذا.</span>
          </div>
          <div className="field">
            <label>طريقة الدفع في PiAPI</label>
            <select className="select" value={form.serviceMode} onChange={(e) => setForm({ ...form, serviceMode: e.target.value })}>
              <option value="public">الدفع حسب الاستخدام من رصيد PiAPI (موصى به)</option>
              <option value="private">حساباتي المربوطة (Host-your-account)</option>
              <option value="auto">حسب إعداد مساحة العمل في PiAPI</option>
            </select>
          </div>
          {settings.uploadBlocked && !settings.kieKey && <div className="badge err" style={{ whiteSpace: 'normal', padding: '6px 10px' }}>خطتك في PiAPI لا تسمح برفع الملفات (تحتاج Creator بـ $15/شهر). أضف مفتاح kie.ai ليرفع ملفاتك مجاناً لكل النماذج، أو تُرسل مباشرة للنماذج التي عليها 💾.</div>}
          {settings.uploadBlocked && settings.kieKey && <div className="badge free" style={{ whiteSpace: 'normal', padding: '6px 10px' }}>ملفاتك تُرفع مجاناً عبر kie.ai وتصل لكل النماذج (حتى نماذج PiAPI التي تحتاج روابط).</div>}
          <Toggle checked={form.rehostImages} onChange={(v) => setForm({ ...form, rehostImages: v })} label="استضافة صوري تلقائياً للنماذج التي تحتاج روابط (Seedance، Kling…)" />
          <span className="help" style={{ marginTop: -8 }}>عند منع الرفع: تمر الصورة بأداة التكبير ×2 في PiAPI لتحصل على رابط عام (≈ $0.004 للصورة، صالح 3 أيام). للصور فقط.</span>
        </div>

        <div className="card stack">
          <h3>🧠 عقل المحادثة</h3>
          <div className="field">
            <label>مزوّد المحادثة</label>
            <select className="select" value={form.chatProvider} onChange={(e) => setForm({ ...form, chatProvider: e.target.value })}>
              <option value="auto">تلقائي — نماذج Claude عبر kie.ai (أرخص 40–70%)، والباقي عبر OpenRouter</option>
              <option value="openrouter">OpenRouter دائماً</option>
            </select>
            <span className="help">{chatHint} الصوت العربي والنماذج المجانية تبقى عبر OpenRouter.</span>
          </div>
          <Toggle checked={form.freeMode} onChange={(v) => setForm({ ...form, freeMode: v })} label="الوضع المجاني (استخدم نماذج مجانية فقط للمحادثة)" />
          {!form.freeMode ? (
            <div className="field">
              <label>النموذج الافتراضي ({chatModels.length} نموذج يدعم الأدوات)</label>
              <select className="select" value={form.chatModel} onChange={(e) => setForm({ ...form, chatModel: e.target.value })}>
                {!chatModels.some((m) => m.id === form.chatModel) && <option value={form.chatModel}>{form.chatModel}</option>}
                {chatModels.map((m) => (
                  <option key={m.id} value={m.id}>{m.name} — {price(m)}</option>
                ))}
              </select>
              <span className="help">ننصح بـ Claude Sonnet أو Opus أو GPT-5 أو Gemini Pro لأفضل كتابة عربية وتخطيط إعلانات.</span>
            </div>
          ) : (
            <div className="field">
              <label>النموذج المجاني ({freeModels.length} متاح)</label>
              <select className="select" value={form.freeChatModel} onChange={(e) => setForm({ ...form, freeChatModel: e.target.value })}>
                {!freeModels.some((m) => m.id === form.freeChatModel) && <option value={form.freeChatModel}>{form.freeChatModel}</option>}
                {freeModels.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
              <span className="help">النماذج المجانية لها حدود استخدام يومية وقد تكون أبطأ. «openrouter/free» يختار تلقائياً.</span>
            </div>
          )}
        </div>

        <div className="card stack" style={{ gridColumn: '1 / -1' }}>
          <h3>🎛️ النماذج الافتراضية للمساعد والمسلسلات</h3>
          <p className="faint" style={{ margin: 0 }}>عندما يولّد المساعد أو استوديو المسلسلات شيئاً بدون تحديد نموذج، يستخدم اختيارك هنا (أو الأفضل تلقائياً).</p>
          <div className="grid-2">
            {Object.entries(ROLE_TITLES).map(([role, title]) => {
              const opts = (catalog.families || []).flatMap((f) =>
                f.modes.filter((m) => (m.roles || []).includes(role)).map((m) => ({ value: `${f.id}/${m.id}`, label: f.modes.length > 1 ? `${f.name} · ${m.label}` : f.name }))
              );
              return (
                <div className="field" key={role}>
                  <label>{title}</label>
                  <select className="select" value={form.roles?.[role] || ''} onChange={(e) => setForm({ ...form, roles: { ...(form.roles || {}), [role]: e.target.value } })}>
                    <option value="">تلقائي (الأفضل)</option>
                    {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
        </div>

        <div className="card row" style={{ gridColumn: '1 / -1' }}>
          <span style={{ fontSize: 26 }}>🏷️</span>
          <div className="grow">
            <b>العلامة التجارية النشطة: {settings.brands?.find((b) => b.id === settings.activeBrandId)?.name || 'لا توجد'}</b>
            <div className="faint">الهوية (الاسم، الوصف، الألوان، النبرة، الشعار) صارت لكل علامة على حدة — بدّل بينها من القائمة الجانبية.</div>
          </div>
          <button className="btn" onClick={() => (location.hash = 'brands')}>إدارة العلامات</button>
        </div>
      </div>
    </div>
  );
}
