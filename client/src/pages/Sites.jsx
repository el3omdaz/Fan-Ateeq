import { useEffect, useRef, useState } from 'react';
import { api, timeAgo } from '../api.js';
import { useStore } from '../store.jsx';
import { Toggle } from '../components/ui.jsx';
import NewSite, { MODEL_GROUPS, groupsOf } from '../sites/NewSite.jsx';
import NewManagedStore from '../sites/NewManagedStore.jsx';
import SiteChat from '../sites/SiteChat.jsx';
import Preview from '../sites/Preview.jsx';
import Mockups from '../sites/Mockups.jsx';
import { CodeView, Logs, Versions } from '../sites/CodeView.jsx';
import { usd } from '../sites/shared.js';

const OPEN_KEY = 'sites.open';
const TABS = [
  ['preview', '👁️ المعاينة'],
  ['code', '🧾 الكود'],
  ['versions', '🕘 النسخ'],
  ['logs', '📟 السجل'],
];

function stageText(x) {
  if (x.busy) return ['accent', x.stage === 'site' ? 'يعدّله الآن…' : x.stage === 'mockups' ? 'يرسم التصاميم…' : 'يبنيه الآن…'];
  if (x.stage === 'site') return x.running ? ['free', '● يعمل'] : ['', 'متوقف'];
  if (x.stage === 'mockups') return ['info', 'بانتظار اختيار التصميم'];
  return ['err', 'لم يكتمل البناء'];
}

export default function Sites({ preset }) {
  const { toast, loadLibrary } = useStore();
  const [list, setList] = useState(null);
  const [models, setModels] = useState(null);
  const [sid, setSid] = useState(() => preset?.siteId || sessionStorage.getItem(OPEN_KEY) || null);
  // فتح موقع بعينه (من بطاقة المساعد الذكي)
  useEffect(() => {
    if (preset?.siteId) setSid(preset.siteId);
  }, [preset?.at]);
  const [site, setSite] = useState(null);
  const [creating, setCreating] = useState(null);
  const [tab, setTab] = useState('preview');
  const [acting, setActing] = useState('');
  const wasBusy = useRef(false);
  const seen = useRef('');

  const loadList = () => api.get('/api/sites').then(setList).catch((e) => toast(e.message, 'err'));
  // النماذج بأسعار المسار الحالي (kie.ai أو OpenRouter الأغلى) — تُحدَّث عند فتح موقع أو إنشائه وبعد كل طلب
  const loadModels = () => api.get('/api/sites/models').then(setModels).catch((e) => toast(e.message, 'err'));
  useEffect(() => {
    loadList();
    loadModels();
  }, []);
  // انتهاء التوقف المؤقت لـ kie.ai: تحديث الأسعار والتنبيه
  useEffect(() => {
    const at = Math.max(0, ...(models?.models || []).map((m) => m.route?.retryAt || 0));
    if (!at) return;
    const t = setTimeout(loadModels, Math.max(1000, at - Date.now() + 1500));
    return () => clearTimeout(t);
  }, [models]);

  // ما انتهى إليه الطلب الجاري
  const finished = (x) => {
    loadLibrary().catch(() => {});
    loadModels();
    const m = x.messages[x.messages.length - 1];
    if (!m || m.role !== 'assistant') return;
    if (m.error) toast(m.stopped ? '⏹ أُوقف الطلب — لم يتغير شيء' : `⚠️ ${m.error}`, m.stopped ? 'info' : 'err');
    else if (m.kind === 'mockups') toast('🎨 التصاميم ترتسم الآن — اختر اللي يعجبك', 'info');
    else if (m.version === 1) {
      toast('✓ الموقع جاهز ويعمل — جرّبه في المعاينة', 'ok');
      setTab('preview');
    } else if (m.version) toast(`✓ تم — النسخة ${m.version}`, 'ok');
    else toast('💬 وصل الرد', 'info');
  };
  const take = (x) => {
    if (!x?.id) return;
    setSite((cur) => (cur && cur.id !== x.id ? cur : x));
    if (wasBusy.current && !x.busy) finished(x);
    wasBusy.current = !!x.busy;
  };

  useEffect(() => {
    if (sid) sessionStorage.setItem(OPEN_KEY, sid);
    else sessionStorage.removeItem(OPEN_KEY);
    setTab('preview');
    seen.current = '';
    if (!sid) {
      setSite(null);
      return;
    }
    loadModels();
    api
      .get(`/api/sites/${sid}`)
      .then((x) => {
        wasBusy.current = !!x.busy;
        setSite(x);
      })
      .catch(() => setSid(null));
  }, [sid]);

  // متابعة: أسرع أثناء الكتابة، ثم أثناء توليد الصور والتصاميم
  const pendingMedia = !!site && ((site.images || []).some((i) => i.status === 'pending') || (site.mockups || []).some((m) => !['completed', 'failed', 'missing'].includes(m.status)));
  useEffect(() => {
    if (!site?.id) return;
    const id = site.id;
    const t = setTimeout(() => {
      api
        .get(`/api/sites/${id}`)
        .then(take)
        .catch(() => setSite((cur) => (cur?.id === id ? { ...cur } : cur)));
    }, site.busy ? 1200 : pendingMedia ? 2500 : 6000);
    return () => clearTimeout(t);
  }, [site]);

  const act = async (name, fn, okMsg) => {
    setActing(name);
    try {
      const x = await fn();
      take(x);
      if (okMsg) toast(okMsg, 'ok');
      return x;
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setActing('');
    }
  };
  const run = () => act('run', () => api.post(`/api/sites/${site.id}/run`));
  const stopRun = () => act('stop', () => api.post(`/api/sites/${site.id}/run/stop`));
  const fix = () => act('fix', () => api.post(`/api/sites/${site.id}/message`, { fix: true }));
  const update = (patch, okMsg) => act('update', () => api.put(`/api/sites/${site.id}`, patch), okMsg);
  const openFolder = () => act('open', () => api.post(`/api/sites/${site.id}/open`), '📂 فُتح مجلد المشروع');
  const remove = async () => {
    if (!confirm(`حذف «${site.title}» نهائياً؟\nيُحذف الكود ونسخه وبياناته من الجهاز (الصور المولّدة تبقى في المكتبة). نزّل نسخة ZIP قبل الحذف إن كنت تحتاجه.`)) return;
    try {
      await api.del(`/api/sites/${site.id}`);
      setSid(null);
      loadList();
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  // فتح موقع مبني ومتوقف (بعد إعادة تشغيل الاستوديو مثلاً) يشغّله للمعاينة
  useEffect(() => {
    if (!site || site.busy || seen.current === site.id) return;
    seen.current = site.id;
    if (site.version > 0 && site.run?.status === 'stopped') run();
  }, [site?.id, site?.busy]);

  if (!site)
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1>🌐 بناء المواقع</h1>
            <p>صف موقعك أو ارفع صور تصاميمه — النموذج اللي تختاره (Claude أو Codex أو Gemini…) يبرمج الواجهة والخادم وقاعدة البيانات ولوحة التحكم، ويشتغل هنا مباشرة للمعاينة، وتعدّله بالمحادثة. وفي الأخير نزّله ZIP وارفعه على أي استضافة Node.js.</p>
          </div>
          <div className="row site-create-actions">
            <button className="btn lg" onClick={() => { loadModels(); setCreating('design'); }} disabled={!models}>+ موقع جديد</button>
            <button className="btn lg" onClick={() => { loadModels(); setCreating('images'); }} disabled={!models}>تحويل تصميم إلى موقع</button>
            <button className="btn primary lg" onClick={() => setCreating('managed')}>متجر قابل للتخصيص</button>
          </div>
        </div>
        {list && !list.length && (
          <div className="empty card">
            <div className="big">🌐</div>
            ابدأ أول موقع: اكتب فكرته ويصممه لك (أو يرسم لك تصاميم تختار منها)،
            <br />
            أو ارفع صور التصاميم من Figma أو أي مصدر ويبرمجها كما هي — واجهة وباك اند.
          </div>
        )}
        {!list && <div className="empty"><span className="spinner" /></div>}
        <div className="tpl-grid">
          {(list || []).map((x) => {
            const [cls, label] = stageText(x);
            return (
              <button key={x.id} className="tpl site-card" onClick={() => setSid(x.id)}>
                {x.cover ? <img className="prod-cover" src={x.cover} alt="" loading="lazy" /> : <span className="site-cover-empty">🌐</span>}
                <b>{x.title}</b>
                <span className="row">
                  <span className={`badge ${cls}`}>{label}</span>
                  {x.version > 0 && <span className="faint">النسخة {x.version}</span>}
                  <span className="faint">{timeAgo(x.updatedAt)}</span>
                </span>
              </button>
            );
          })}
        </div>
        {creating === 'managed' && (
          <NewManagedStore
            onClose={() => setCreating(null)}
            onCreated={(x) => {
              setCreating(null);
              toast('تم إنشاء المتجر. افتح لوحة الإدارة لإضافة المحتوى.', 'ok');
              setSid(x.id);
            }}
          />
        )}
        {creating && creating !== 'managed' && models && (
          <NewSite
            models={models}
            initialMode={creating}
            onClose={() => setCreating(null)}
            onCreated={(x) => {
              setCreating(null);
              toast(x.job?.kind === 'mockups' ? '🎨 يكتب اتجاهات التصميم ثم يرسمها' : '🚀 بدأ بناء الموقع — تابع الملفات وهي تنكتب', 'ok');
              setSid(x.id);
            }}
          />
        )}
      </div>
    );

  const built = site.version > 0;
  const crashed = site.run?.status === 'crashed';
  const managed = site.mode === 'managed';
  return (
    <div className="page site-page">
      <div className="site-head">
        <button className="btn ghost sm" onClick={() => { setSid(null); loadList(); }}>→ كل المواقع</button>
        <input
          key={`${site.id}:${site.title}`}
          className="input site-title"
          defaultValue={site.title}
          maxLength={80}
          aria-label="اسم الموقع"
          onBlur={(e) => {
            const t = e.target.value.trim();
            if (t && t !== site.title) update({ title: t });
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <span className="badge">{built ? `النسخة ${site.version}` : 'لم يُبنَ بعد'}</span>
        <span className="badge accent" title="كل ما صُرف على هذا الموقع: كتابة الكود والصور والتصاميم">💰 {usd(site.cost)}</span>
        <span className="grow" />
        {!managed && models && (
          <select className="select site-model-select" value={site.model} onChange={(e) => update({ model: e.target.value }, '✓ الطلبات القادمة بالنموذج الجديد')} title="النموذج اللي يبرمج الطلبات القادمة">
            {groupsOf(models.models).map((g) => (
              <optgroup key={g} label={MODEL_GROUPS[g] || g}>
                {models.models.filter((m) => (m.group || 'Claude') === g).map((m) => <option key={m.id} value={m.id}>{m.name} — {m.badge}</option>)}
              </optgroup>
            ))}
          </select>
        )}
        {!managed && (
          <span title="يسمح للذكاء بتوليد صور حقيقية للموقع في الطلبات القادمة">
            <Toggle checked={!!site.aiImages} onChange={(v) => update({ aiImages: v })} label="📸 صور مولّدة" />
          </span>
        )}
        <a className={`btn sm ${site.files?.length ? '' : 'disabled'}`} href={site.files?.length ? `/api/sites/${site.id}/download` : undefined} download title="نزّل الموقع كاملاً (ZIP) لترفعه على أي استضافة">⬇️ ZIP</a>
        <button className="btn sm" onClick={openFolder} disabled={!!acting} title="افتح مجلد المشروع في الجهاز">📂</button>
        <button className="btn ghost sm danger" onClick={remove} disabled={site.busy} title="حذف الموقع">🗑</button>
      </div>

      <div className={`site-ws${managed ? ' site-ws-managed' : ''}`}>
        {!managed && <SiteChat site={site} models={models} onSite={take} />}
        <div className="site-main">
          {built ? (
            <>
              <div className="tabs">
                {TABS.map(([id, label]) => (
                  <button key={id} type="button" className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
                    {label}
                    {id === 'logs' && crashed && <span className="badge err">⚠️</span>}
                    {id === 'versions' && <span className="faint">{site.versions?.length || 0}</span>}
                  </button>
                ))}
              </div>
              <div className="site-pane" hidden={tab !== 'preview'}>
                <Preview site={site} acting={acting} onRun={run} onStop={stopRun} onFix={managed ? undefined : fix} />
              </div>
              <div className="site-pane" hidden={tab !== 'code'}>
                <CodeView site={site} locked={site.busy} onSite={take} />
              </div>
              <div className="site-pane" hidden={tab !== 'versions'}>
                <Versions site={site} locked={site.busy} onSite={take} />
              </div>
              <div className="site-pane" hidden={tab !== 'logs'}>
                <Logs site={site} onFix={managed ? undefined : fix} />
              </div>
            </>
          ) : (site.mockups || []).length ? (
            <Mockups site={site} onSite={take} />
          ) : (
            <div className="site-off card">
              {site.busy ? (
                <>
                  <span className="spinner" style={{ width: 30, height: 30 }} />
                  <b>يبني موقعك الآن…</b>
                  <span className="faint">تابع الملفات وهي تنكتب في المحادثة — بعد الانتهاء يشتغل الموقع هنا مباشرة.</span>
                </>
              ) : (
                <>
                  <div className="big">🌐</div>
                  <b>ما اكتمل البناء</b>
                  <span className="faint">اضغط «أعد المحاولة» في المحادثة، أو غيّر النموذج من الأعلى ثم أعد المحاولة.</span>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
