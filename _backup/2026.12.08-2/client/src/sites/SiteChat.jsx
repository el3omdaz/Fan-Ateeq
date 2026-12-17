import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useStore } from '../store.jsx';
import { BLOCK_ICON, CHANGE, PHASE, fileToDataUrl, fmtSecs, imagesOf, saveLocal, usd } from './shared.js';
import { RouteNote } from './NewSite.jsx';

const SUGGEST = [
  'حسّن شكل الموقع على الجوال',
  'أضف صفحة «من نحن» وصفحة «الأسئلة الشائعة»',
  'أضف لوحة تحكم أشوف فيها الطلبات والرسائل',
  'خلّ التصميم أفخم: خطوط أكبر ومسافات أوسع وحركات ناعمة',
];

function Changes({ list }) {
  return (
    <details className="site-changes">
      <summary>📝 {list.length === 1 ? 'ملف واحد تغيّر' : `${list.length} ملفات تغيّرت`}</summary>
      <div>
        {list.map((c) => (
          <div key={c.path} className={`site-change ${c.op}`} title={CHANGE[c.op]?.[1]}>
            <i>{CHANGE[c.op]?.[0] || '•'}</i>
            <code>{c.path}</code>
          </div>
        ))}
      </div>
    </details>
  );
}

function ImagesStatus({ paths, site }) {
  const list = paths.map((p) => (site.images || []).find((x) => x.path === p) || { path: p, status: 'failed', error: 'غير موجودة' });
  const done = list.filter((x) => x.status === 'done').length;
  const failed = list.filter((x) => x.status === 'failed');
  const waiting = list.length - done - failed.length;
  return (
    <div className="site-imgstat">
      <span>
        📸 صور الموقع: {done}/{list.length} جاهزة
        {waiting > 0 && <> · <span className="spinner" style={{ width: 11, height: 11 }} /> تُولَّد الآن وتظهر في الموقع تلقائياً</>}
      </span>
      {failed.map((x) => <span key={x.path} className="faint">✕ {x.path}: {x.error}</span>)}
    </div>
  );
}

function Msg({ m, site, last, busy, modelName, onRetry }) {
  if (m.kind === 'manual' || m.kind === 'restore') return <div className="dnote">{m.kind === 'manual' ? '✏️' : '↩️'} {m.text}</div>;
  if (m.role === 'user')
    return (
      <div className="dmsg user">
        <div className="dbody">
          {(m.kind === 'brief' || m.via === 'assistant') && (
            <span className="faint">
              {[m.kind === 'brief' && `📝 طلب الموقع${site.mode === 'images' ? ' — من صور التصاميم' : ''}`, m.via === 'assistant' && '💬 عن طريق المساعد الذكي'].filter(Boolean).join(' · ')}
            </span>
          )}
          {m.text && <div className="dbubble">{m.text}</div>}
          {m.images?.length > 0 && <div className="site-thumbs">{m.images.map((u) => <a key={u} className="ref-thumb" href={u} target="_blank" rel="noreferrer"><img src={u} alt="" /></a>)}</div>}
        </div>
      </div>
    );
  // الطلب الموقوف: المزوّد يحاسب على ما كُتب قبل الإيقاف ولا يُرجع الرقم، فيظهر تقديراً
  const cost = m.usd > 0 && (m.usdEstimated ? `≈ ${usd(m.usd)} تقديراً` : usd(m.usd));
  const meta = [m.version && `النسخة ${m.version}`, cost, m.provider === 'openrouter' && 'عبر OpenRouter', modelName(m.model)].filter(Boolean);
  return (
    <div className="dmsg assistant">
      <span className="av">🌐</span>
      <div className="dbody">
        {m.text && <div className="dbubble">{m.text}</div>}
        {m.changes?.length > 0 && <Changes list={m.changes} />}
        {m.failed?.length > 0 && <div className="board-warn">⚠️ ما انطبق: {m.failed.map((f) => `${f.path} — ${f.reason}`).join(' · ')}</div>}
        {m.images?.length > 0 && <ImagesStatus paths={m.images} site={site} />}
        {m.assets?.length > 0 && <span className="faint">📎 وضعت صورك في: <span dir="ltr">{m.assets.join('، ')}</span></span>}
        {m.note && <span className="faint">ℹ️ {m.note}</span>}
        {m.error && <div className="board-warn err">{m.stopped ? '⏹' : '⚠️'} {m.error}</div>}
        {m.error && last && !busy && <span><button className="btn sm" onClick={onRetry}>↻ أعد المحاولة</button></span>}
        {meta.length > 0 && <span className="faint" title={m.usdEstimated ? 'تقدير: المزوّد يحاسب على ما قرأه النموذج وكتبه قبل الإيقاف، ولا يُرجع الرقم الدقيق' : undefined}>{meta.join(' · ')}</span>}
      </div>
    </div>
  );
}

// الطلب الجاري: ما كتبه النموذج حتى الآن والملفات التي يكتبها
function JobView({ job, build }) {
  const secs = Math.max(0, Math.round((Date.now() - job.startedAt) / 1000));
  const writing = job.files?.filter((f) => !f.done && !f.cut) || [];
  return (
    <div className="dmsg assistant">
      <span className="av">🌐</span>
      <div className="dbody site-job">
        <div className="row" style={{ gap: 8 }}>
          <span className="spinner" />
          <b>{PHASE[job.phase] || 'يعمل…'}</b>
          <span className="faint">{fmtSecs(secs)}{job.round > 1 ? ` · الجولة ${job.round}` : ''}</span>
        </div>
        {job.note && <span className="faint">{job.note}</span>}
        {job.via === 'openrouter' && !job.direct && (
          <span className="board-warn">💸 يمر عبر OpenRouter{job.why ? ` (${job.why})` : ''} — أغلى من kie.ai بحوالي <bdi dir="ltr">{job.factor || 2.5}×</bdi></span>
        )}
        {job.kind !== 'mockups' && !job.files?.length && !job.text && (
          <span className="faint">{build ? 'بناء موقع كامل يأخذ عادة من 2 إلى 6 دقائق — تقدر تتابع الملفات هنا وهي تنكتب.' : 'يقرأ ملفات الموقع ويجهّز التعديل…'}</span>
        )}
        {job.text?.trim() && <div className="dbubble">{job.text.trim()}</div>}
        {job.files?.length > 0 && (
          <div className="site-jobfiles">
            {job.files.map((f, i) => (
              <div key={i} className={`site-jobfile ${f.done ? 'done' : f.cut ? 'cut' : 'on'}`}>
                <i>{BLOCK_ICON[f.op] || '•'}</i>
                <code>{f.path}</code>
                <span>{f.done ? '✓' : f.cut ? '✂️ انقطع — يكمله' : `${(f.chars / 1000).toFixed(1)}k`}</span>
              </div>
            ))}
            {writing.length === 0 && job.phase === 'writing' && <span className="faint">…</span>}
          </div>
        )}
      </div>
    </div>
  );
}

export default function SiteChat({ site, models, onSite }) {
  const { toast } = useStore();
  const [text, setText] = useState('');
  const [images, setImages] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState('');
  const scroller = useRef(null);
  const stick = useRef(true);
  const fileRef = useRef(null);
  const busy = site.busy;
  const job = site.job;
  const crashed = site.run?.status === 'crashed';
  const modelName = (id) => models?.models?.find((m) => m.id === id)?.name || '';
  const current = models?.models?.find((m) => m.id === site.model);

  // يبقى أسفل المحادثة ما لم يمرر المستخدم للأعلى ليقرأ
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [site.messages.length, job?.text?.length, job?.files?.length, busy]);
  useEffect(() => {
    stick.current = true;
  }, [site.id]);

  const call = async (name, fn) => {
    setSending(name);
    try {
      onSite(await fn());
      stick.current = true;
      return true;
    } catch (e) {
      toast(e.message, 'err');
      return false;
    } finally {
      setSending('');
    }
  };
  const send = async (body = { text, images }) => {
    if (!body.fix && !String(body.text || '').trim() && !body.images?.length) return;
    if (await call('send', () => api.post(`/api/sites/${site.id}/message`, body))) {
      if (!body.fix) {
        setText('');
        setImages([]);
      }
    }
  };
  const fix = () => send({ fix: true });
  const retry = () => call('retry', () => api.post(`/api/sites/${site.id}/retry`));
  const stop = () => call('stop', () => api.post(`/api/sites/${site.id}/stop`));

  const attach = async (files) => {
    const list = imagesOf(files).slice(0, 6 - images.length);
    if (!list.length) return;
    setUploading(true);
    try {
      for (const file of list) {
        const local = await saveLocal(await fileToDataUrl(file), file.name);
        setImages((a) => [...a, local].slice(0, 6));
      }
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setUploading(false);
    }
  };

  const canWrite = site.version > 0 || !(site.mockups || []).length;
  return (
    <div className="dchat site-chat">
      <div
        className="dchat-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {site.messages.map((m, i) => (
          <Msg key={i} m={m} site={site} last={i === site.messages.length - 1} busy={busy} modelName={modelName} onRetry={retry} />
        ))}
        {job && <JobView job={job} build={!site.version} />}
        {busy && !job && (
          <div className="dmsg assistant">
            <span className="av">🌐</span>
            <div className="dbubble"><span className="typing"><i /><i /><i /></span></div>
          </div>
        )}
      </div>

      {crashed && !busy && (
        <div className="dchat-lock row" style={{ justifyContent: 'space-between' }}>
          <span>⚠️ خادم الموقع متعطل — السبب في «السجل».</span>
          <button className="btn sm primary" onClick={fix} disabled={!!sending}>🐞 صلّح الأخطاء</button>
        </div>
      )}
      {!busy && site.version > 0 && !text && site.messages.length <= 3 && (
        <div className="site-suggest">
          {SUGGEST.map((s) => <button key={s} type="button" className="chip" onClick={() => setText(s)}>{s}</button>)}
        </div>
      )}
      {!busy && canWrite && <RouteNote route={current?.route} cost={site.version > 0 ? ['كل تعديل', current?.editUsd] : ['البناء', current?.newUsd]} />}
      {images.length > 0 && (
        <div className="site-thumbs site-attached">
          {images.map((v, k) => (
            <span key={v} className="ref-thumb">
              <img src={v} alt="" />
              <i>{k + 1}</i>
              <button type="button" className="site-thumb-x" onClick={() => setImages(images.filter((x) => x !== v))} aria-label="إزالة">✕</button>
            </span>
          ))}
        </div>
      )}
      {canWrite ? (
        <div className="dchat-composer">
          <button className="btn ghost sm" onClick={() => fileRef.current?.click()} disabled={busy || uploading || images.length >= 6} title="أرفق صورة (لقطة لمشكلة، تصميم لقسم، أو صورة تنحط في الموقع)">
            {uploading ? <span className="spinner" /> : '📎'}
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => { attach(e.target.files); e.target.value = ''; }} />
          <textarea
            rows={2}
            value={text}
            disabled={busy}
            placeholder={busy ? 'انتظر حتى ينتهي الطلب الجاري…' : site.version ? 'اطلب أي تعديل: أضف صفحة، غيّر الألوان، اربط نموذج الحجز…' : 'أضف ملاحظة وابدأ البناء…'}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); attach(e.clipboardData.files); } }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
          {busy ? (
            <button className="btn" onClick={stop} disabled={sending === 'stop'}>⏹ أوقف</button>
          ) : (
            <button className="btn primary" onClick={() => send()} disabled={!!sending || uploading || (!text.trim() && !images.length)}>
              {sending === 'send' ? <span className="spinner" /> : 'أرسل'}
            </button>
          )}
        </div>
      ) : (
        <div className="dchat-lock">اختر تصميماً من اللوحة، أو اطلب تصاميم غيرها، أو ابرمجه بدون تصميم.</div>
      )}
    </div>
  );
}
