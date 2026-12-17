// «ناقش المخرج»: نافذة مشهد واحد — النتيجة الحالية ونسخها السابقة على جهة، ومحادثة التعديل على الجهة الأخرى.
// العميل يقول ما العيب وما المطلوب، المخرج يناقشه ثم يعرض مقترح تعديل؛ «نفّذ التعديل» يعيد تنفيذ الجزء المتأثر فقط.
import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useStore } from '../store.jsx';
import { Modal } from '../components/ui.jsx';
import { ShotBadge, STALE_TEXT, startLabel, usd } from './shared.jsx';

const PROPOSAL_STATUS = { applied: 'نُفّذ ✓', replaced: 'استُبدل بمقترح أحدث', dismissed: 'تجاهلته' };

function Proposal({ prop, locked, busy, onApply, onDismiss }) {
  const [english, setEnglish] = useState(false);
  const plan = prop.plan || {};
  const pending = prop.status === 'pending';
  const what = plan.gate
    ? 'تُرسم لوحة البداية الجديدة أولاً لتراجعها، ثم تصوّر المشهد منها'
    : plan.label
      ? `يُعاد تنفيذ: ${plan.label}`
      : 'تعديل في الوصف فقط — لا شيء يُعاد تنفيذه';
  return (
    <div className={`proposal ${prop.status}`}>
      <div className="proposal-head">
        <span>📝 <b>{prop.summary}</b></span>
        {!pending && <span className="badge">{PROPOSAL_STATUS[prop.status] || prop.status}</span>}
      </div>
      {prop.diff?.length > 0 && (
        <div className="proposal-rows">
          {prop.diff.map((d) => (
            <div key={d.key} className="prow">
              <span className="k">{d.label}</span>
              {d.english ? (
                english ? (
                  <span className="v" dir="ltr"><del>{d.before}</del><ins>{d.after}</ins></span>
                ) : (
                  <button type="button" className="linkish" onClick={() => setEnglish(true)}>نص إنجليزي جديد للنموذج — اعرضه</button>
                )
              ) : (
                <span className="v"><del>{d.before}</del> ← <ins>{d.after}</ins></span>
              )}
            </div>
          ))}
        </div>
      )}
      {pending && (
        <div className="proposal-foot">
          <span className="faint">{what}{plan.usd > 0 ? ` · ≈ ${usd(plan.usd)}` : ''}</span>
          <span className="row">
            <button type="button" className="btn sm primary" disabled={locked || busy} onClick={onApply} title={locked ? 'التنفيذ جارٍ الآن — انتظر حتى ينتهي أو أوقفه' : ''}>{busy ? <span className="spinner" /> : '✓ نفّذ التعديل'}</button>
            <button type="button" className="btn sm ghost" disabled={busy} onClick={onDismiss}>تجاهل</button>
          </span>
        </div>
      )}
    </div>
  );
}

const HINTS_FILMED = ['الحركة سريعة وغير طبيعية', 'شكل المنتج تغيّر عن الأصل', 'أبي زاوية تصوير أقرب', 'غيّر الجملة اللي تنقال', 'جرّب مرة ثانية بنفس الإعدادات'];
const HINTS_BOARD = ['أبي اللوحة بزاوية أقرب', 'غيّر الخلفية والإضاءة', 'طوّل المشهد شوي', 'غيّر الجملة اللي تنقال'];

export default function ShotChat({ p, s, i, locked, onClose, onProduction, onShoot, onDraw, flush }) {
  const { toast } = useStore();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [outbox, setOutbox] = useState('');
  const [busy, setBusy] = useState('');
  const [show, setShow] = useState('current');
  const scroller = useRef(null);
  const input = useRef(null);

  const st = s.state || { status: 'pending' };
  const b = s.boardView || { kind: 'frame', status: 'none', src: '' };
  const chat = s.chat || [];
  const last = chat[chat.length - 1];
  const thinking = sending || s.chatBusy;
  const base = `/api/productions/${p.id}/shots/${s.id}`;
  const est = p.estimate?.perShot?.[i];
  const filmed = st.status === 'done';

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.length, thinking, outbox]);
  useEffect(() => { input.current?.focus(); }, []);
  // النسخة المعروضة لم تعد موجودة (استُرجعت أو تغيّر المشهد): نرجع للحالية
  const versions = s.versions || [];
  const history = b.history || [];
  const version = show.startsWith('v:') ? versions.find((v) => v.id === show.slice(2)) : null;
  const oldBoard = show.startsWith('b:') ? history.find((h) => h.itemId === show.slice(2)) : null;
  useEffect(() => {
    if ((show.startsWith('v:') && !version) || (show.startsWith('b:') && !oldBoard) || (show === 'board' && !b.src)) setShow('current');
  }, [show, version, oldBoard, b.src]);

  const run = async (name, fn) => {
    setBusy(name);
    try {
      await flush();
      await fn();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  // بعد التنفيذ نعرض النتيجة الحالية (تفاصيل ما يُعاد تظهر كملاحظة داخل المحادثة)
  const announce = (x) => {
    if (x.executed && x.executed !== 'none') setShow('current');
  };

  const send = async (message, retry = false) => {
    const msg = (message || '').trim();
    if (thinking || (!retry && !msg)) return;
    setSending(true);
    if (!retry) {
      setOutbox(msg);
      setText('');
    }
    try {
      await flush();
      const x = await api.post(`${base}/chat`, retry ? { retry: true } : { message: msg });
      onProduction(x);
      announce(x);
    } catch (e) {
      toast(e.message, 'err');
      // رسالتك محفوظة في الخادم: نعيد التحميل لتظهر مع زر إعادة الإرسال
      api.get(`/api/productions/${p.id}`).then(onProduction).catch(() => {});
    } finally {
      setSending(false);
      setOutbox('');
      input.current?.focus();
    }
  };

  const apply = (prop) => run(prop.id, async () => {
    const x = await api.post(`${base}/chat/apply`, { proposalId: prop.id });
    onProduction(x);
    announce(x);
  });
  const dismiss = (prop) => run(`x${prop.id}`, async () => onProduction(await api.post(`${base}/chat/dismiss`, { proposalId: prop.id })));
  const clear = () => confirm('مسح محادثة هذا المشهد؟ (النتائج والنسخ لا تتأثر)') && run('clear', async () => onProduction(await api.del(`${base}/chat`)));
  const restoreVersion = (v) => run('restore', async () => {
    onProduction(await api.post(`${base}/versions/${v.id}/restore`));
    setShow('current');
    toast('↩ رجعت النسخة السابقة — والنسخة التي كانت حالية محفوظة مكانها', 'ok');
  });
  const restoreBoard = (h) => run('restore', async () => {
    onProduction(await api.post(`${base}/board/restore`, { itemId: h.itemId }));
    setShow('board');
    toast('↩ رجعت اللوحة السابقة', 'ok');
  });

  // ما يُعرض في جهة النتيجة
  const media = version
    ? { type: 'video', src: version.src }
    : oldBoard
      ? { type: 'image', src: oldBoard.src }
      : show === 'board' || !s.finalSrc
        ? b.src ? { type: 'image', src: b.src } : null
        : { type: 'video', src: s.finalSrc };
  const thumbs = [
    s.finalSrc && { id: 'current', label: 'الفيديو الحالي', type: 'video', src: s.finalSrc },
    b.src && { id: s.finalSrc ? 'board' : 'current', label: b.kind === 'ref' ? 'صورة البداية' : b.kind === 'preview' ? 'لوحة المعاينة' : 'اللوحة', type: 'image', src: b.src },
    ...versions.filter((v) => v.available).map((v, k) => ({ id: `v:${v.id}`, label: `نسخة سابقة ${versions.length - k}`, type: 'video', src: v.src })),
    ...history.map((h, k) => ({ id: `b:${h.itemId}`, label: `لوحة سابقة ${history.length - k}`, type: 'image', src: h.src })),
  ].filter(Boolean);
  const waitingUser = !thinking && last?.role === 'user';
  const showOutbox = outbox && !(last?.role === 'user' && last.text === outbox);

  return (
    <Modal title={`💬 ناقش المخرج — المشهد ${i + 1}: ${s.title}`} onClose={onClose} actions={chat.length > 0 && <button type="button" className="btn ghost sm" onClick={clear} disabled={thinking}>مسح المحادثة</button>}>
      <div className="shot-modal">
        <div className="shot-side">
          <div className="shot-media">
            {media?.type === 'video' ? <video key={media.src} src={media.src} controls loop playsInline /> : media ? <img src={media.src} alt="" /> : <span className="faint">{b.status === 'running' ? <><span className="spinner" /> يرسم اللوحة…</> : 'لا لوحة ولا فيديو بعد'}</span>}
          </div>
          {thumbs.length > 1 && (
            <div className="strip shot-strip">
              {thumbs.map((t) => (
                <button type="button" key={t.id} className={show === t.id ? 'active' : ''} onClick={() => setShow(t.id)} title={t.label}>
                  {t.type === 'video' ? <video src={t.src} muted preload="metadata" /> : <img src={t.src} alt="" />}
                  <small>{t.label}</small>
                </button>
              ))}
            </div>
          )}
          {version && (
            <div className="shot-restore">
              <span className="faint">نسخة سابقة{version.reason ? ` — حُفظت قبل: ${version.reason}` : ''}{version.dialogue ? ` · «${version.dialogue}»` : ''}</span>
              <button type="button" className="btn sm" disabled={locked || !!busy} onClick={() => restoreVersion(version)}>↩ استرجع هذه النسخة</button>
            </div>
          )}
          {oldBoard && (
            <div className="shot-restore">
              <span className="faint">لوحة سابقة لهذا المشهد</span>
              <button type="button" className="btn sm" disabled={locked || !!busy} onClick={() => restoreBoard(oldBoard)}>↩ استرجع هذه اللوحة</button>
            </div>
          )}
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <ShotBadge s={s} />
            <span className="faint">{s.duration} ث · {s.kind === 'talking' ? 'كلام للكاميرا' : 'حركة'} · البداية: {startLabel(s)}</span>
          </div>
          {s.summary && <p className="board-summary" style={{ margin: 0 }}>{s.summary}</p>}
          {s.camera && <div className="faint">🎥 {s.camera}</div>}
          {s.dialogue?.text && <div className="board-line">🗣️ «{s.dialogue.text}»</div>}
          {st.error && <div className="badge err" style={{ whiteSpace: 'normal', padding: '6px 10px' }}>{st.error}</div>}
          {s.stale && <div className="board-warn">{STALE_TEXT[s.stale]}</div>}
          {b.stale && <div className="board-warn">✏️ وصف اللوحة تغيّر بعد رسمها — أعد رسمها قبل التصوير</div>}
          {b.status === 'failed' && b.error && <div className="board-warn err">{b.error}</div>}
          {st.note && <div className="faint">ℹ️ {st.note}</div>}
          {!locked && (
            <div className="row">
              <button type="button" className="btn sm" disabled={!!busy} onClick={() => onShoot(s, filmed)}>
                {filmed ? '↻ أعد تصوير المشهد' : st.status === 'failed' ? '↻ أعد المحاولة' : '🎬 صوّر المشهد'}{est != null ? ` ≈ ${usd(est)}` : ''}
              </button>
              {b.kind !== 'ref' && <button type="button" className="btn sm ghost" disabled={!!busy || b.status === 'running'} onClick={() => onDraw(s)}>{b.status === 'none' || b.status === 'failed' ? '🖌️ ارسم اللوحة' : '↻ لوحة جديدة'}</button>}
            </div>
          )}
        </div>

        <div className="dchat">
          <div className="dchat-scroll" ref={scroller}>
            {!chat.length && !showOutbox && (
              <div className="dchat-empty">
                <div className="big">🎬</div>
                <b>قل للمخرج ما العيب في هذا المشهد وما الذي تريد تغييره</b>
                <span className="faint">يناقشك، ثم يعرض عليك ملخص التعديل وتكلفته. بضغطة «نفّذ التعديل» يعيد تنفيذ الجزء المتأثر فقط، والنسخة الحالية تبقى محفوظة.</span>
                <div className="chips" style={{ justifyContent: 'center' }}>
                  {(filmed ? HINTS_FILMED : HINTS_BOARD).map((h) => <button type="button" key={h} className="chip" onClick={() => { setText(h); input.current?.focus(); }}>{h}</button>)}
                </div>
              </div>
            )}
            {chat.map((m) =>
              m.role === 'note' ? (
                <div key={m.id} className="dnote">{m.text}</div>
              ) : (
                <div key={m.id} className={`dmsg ${m.role}`}>
                  {m.role === 'assistant' && <span className="av">🎬</span>}
                  <div className="dbody">
                    <div className="dbubble" dir="auto">{m.text}</div>
                    {m.proposal && <Proposal prop={m.proposal} locked={locked} busy={busy === m.proposal.id} onApply={() => apply(m.proposal)} onDismiss={() => dismiss(m.proposal)} />}
                  </div>
                </div>
              )
            )}
            {showOutbox && <div className="dmsg user"><div className="dbody"><div className="dbubble" dir="auto">{outbox}</div></div></div>}
            {thinking && <div className="dmsg assistant"><span className="av">🎬</span><div className="dbody"><div className="dbubble typing"><i /><i /><i /></div></div></div>}
            {waitingUser && (
              <div className="dnote">
                لم يصل ردّ المخرج على رسالتك. <button type="button" className="linkish" onClick={() => send('', true)}>↻ أعد الإرسال</button>
              </div>
            )}
          </div>
          {locked && <div className="dchat-lock">⏳ التنفيذ جارٍ الآن — ناقش المخرج براحتك، وزر «نفّذ التعديل» يتاح بعد انتهائه أو إيقافه.</div>}
          <div className="dchat-composer">
            <textarea
              ref={input}
              rows={2}
              value={text}
              placeholder="اكتب ملاحظتك على المشهد… (Enter للإرسال)"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(text);
                }
              }}
            />
            <button type="button" className="btn primary" disabled={thinking || !text.trim()} onClick={() => send(text)}>{thinking ? <span className="spinner" /> : 'إرسال'}</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
