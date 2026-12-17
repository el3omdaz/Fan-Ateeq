import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api, uploadRef } from '../api.js';
import { useStore } from '../store.jsx';
import { Tile } from '../components/ui.jsx';

const SUGGESTIONS = [
  { t: 'بوست إعلاني لمنتج', d: 'اكتب لي فكرة بوست انستقرام لعطر فاخر وولّد الصورة بمقاس 4:5' },
  { t: 'فيديو إعلاني قصير', d: 'خطط لإعلان فيديو 10 ثواني لمطعم برجر، وولّد المشهد الأول' },
  { t: 'أغنية إعلانية', d: 'اكتب جنقل إعلاني قصير باللهجة الخليجية لمحل قهوة وولّده كأغنية' },
  { t: 'حلقة مسلسل', d: 'اكتب فكرة حلقة أولى لمسلسل قصير عن عائلة في حي قديم مع 3 مشاهد' },
];

const TOOL_LABELS = {
  generate_image: '🖼️ توليد صورة',
  generate_video: '🎬 توليد فيديو',
  generate_music: '🎵 توليد أغنية/موسيقى',
  generate_speech: '🗣️ تعليق صوتي',
  lip_sync: '👄 مزامنة شفاه',
  edit_image: '✏️ تعديل صورة',
  image_tool: '🧰 أداة صور',
  list_models: '📋 استعراض النماذج',
  search_library: '📚 البحث في المكتبة',
  plan_production: '🎬 المخرج الذكي — خطة إنتاج',
  build_website: '🌐 بناء موقع',
  edit_website: '🌐 تعديل موقع',
  list_websites: '🌐 مواقعك',
};

const openSite = (id) => window.dispatchEvent(new CustomEvent('go', { detail: { page: 'sites', preset: { siteId: id } } }));

function ToolCard({ part }) {
  const { library, setViewing } = useStore();
  const items = (part.itemIds || []).map((id) => library.find((i) => i.id === id)).filter(Boolean);
  return (
    <div className="tool-call">
      <div className="h">
        {part.status === 'running' ? <span className="spinner" /> : part.error ? '⚠️' : '✓'}
        <b>{TOOL_LABELS[part.name] || part.name}</b>
        {part.model && <span className="badge">{part.model}</span>}
      </div>
      {part.error && <div style={{ color: 'var(--err)', marginTop: 6 }}>{part.error}</div>}
      {part.link?.startsWith('director:') && (
        <button className="btn primary sm" style={{ marginTop: 8 }} onClick={() => window.dispatchEvent(new CustomEvent('go', { detail: { page: 'director', preset: { productionId: part.link.slice(9) } } }))}>
          🎬 افتح الخطة في المخرج — راجعها وابدأ التصوير
        </button>
      )}
      {part.link?.startsWith('site:') && (
        <button className="btn primary sm" style={{ marginTop: 8 }} onClick={() => openSite(part.link.slice(5))}>
          🌐 افتح الموقع — تابع البناء والمعاينة
        </button>
      )}
      {part.args?.prompt && <div className="faint" style={{ marginTop: 6 }}>{part.args.prompt}</div>}
      {!part.args?.prompt && (part.args?.brief || part.args?.request) && (
        <div className="faint" style={{ marginTop: 6 }}>{String(part.args.brief || part.args.request).slice(0, 280)}</div>
      )}
      {items.length > 0 && (
        <div className="gallery">
          {items.map((it) => <Tile key={it.id} item={it} onOpen={setViewing} compact />)}
        </div>
      )}
    </div>
  );
}

function Message({ m }) {
  if (m.role === 'user')
    return (
      <div className="msg user">
        <div className="av">👤</div>
        <div className="bubble">
          {m.content}
          {m.images?.length > 0 && (
            <div className="thumbs">{m.images.map((u) => <div className="thumb" key={u}><img src={u} alt="" /></div>)}</div>
          )}
        </div>
      </div>
    );
  return (
    <div className="msg assistant">
      <div className="av">✦</div>
      <div className="bubble md">
        {(m.parts || []).map((p, i) =>
          p.type === 'text' ? (
            <ReactMarkdown key={i} remarkPlugins={[remarkGfm]}>{p.text}</ReactMarkdown>
          ) : p.type === 'tool' ? (
            <ToolCard key={i} part={p} />
          ) : p.type === 'error' ? (
            <div key={i} className="badge err" style={{ whiteSpace: 'normal', padding: '6px 10px' }}>{p.text}</div>
          ) : null
        )}
        {m.streaming && !(m.parts || []).length && <span className="spinner" />}
        {m.provider && !m.streaming && <div className="msg-meta">{m.provider === 'kie' ? 'عبر kie.ai' : 'عبر OpenRouter'}{m.note ? ` — ${m.note}` : ''}</div>}
      </div>
    </div>
  );
}

export default function Chat() {
  const { settings, toast, loadLibrary } = useStore();
  const [chats, setChats] = useState([]);
  const [chatId, setChatId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [images, setImages] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [models, setModels] = useState([]);
  const [model, setModel] = useState('');
  const scroller = useRef(null);
  const taRef = useRef(null);
  const abortRef = useRef(null);
  const fileRef = useRef(null);

  const loadChats = () => api.get('/api/chats').then(setChats).catch(() => {});
  useEffect(() => {
    loadChats();
    api.get('/api/openrouter/models').then(setModels).catch(() => {});
  }, []);

  useEffect(() => {
    if (settings && !model) setModel(settings.freeMode ? settings.freeChatModel : settings.chatModel);
  }, [settings]);

  // المحادثة التي أُنشئت للتو أثناء البث لا نعيد تحميلها حتى لا تُستبدل الرسائل الجارية
  const createdDuringStream = useRef(null);
  useEffect(() => {
    if (!chatId) return setMessages([]);
    if (createdDuringStream.current === chatId) return;
    api.get(`/api/chats/${chatId}`).then((c) => setMessages(c.messages)).catch((e) => toast(e.message, 'err'));
  }, [chatId]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(220, ta.scrollHeight) + 'px';
  }, [input]);

  // نماذج Claude تمر عبر kie.ai تلقائياً إن وُجد مفتاحه
  const viaKie = !!settings?.kieKey && settings?.chatProvider !== 'openrouter' && !settings?.freeMode;
  const chatModels = useMemo(() => {
    const list = models.filter((m) => m.output.includes('text') && m.tools && !m.id.endsWith(':batch')).sort((a, b) => a.name.localeCompare(b.name));
    return settings?.freeMode ? list.filter((m) => m.free) : list;
  }, [models, settings?.freeMode]);

  const attach = async (files) => {
    setUploading(true);
    try {
      for (const f of [...files].slice(0, 6)) {
        if (!f.type.startsWith('image/')) {
          toast('المرفقات في المحادثة صور فقط حالياً', 'err');
          continue;
        }
        const ref = await uploadRef(f, toast);
        setImages((x) => [...x, ref]);
      }
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setUploading(false);
    }
  };

  const send = async (text = input) => {
    text = text.trim();
    if ((!text && !images.length) || sending) return;
    if (!settings?.openrouterKey) return toast('أضف مفتاح OpenRouter من الإعدادات أولاً', 'err');
    const userMsg = { role: 'user', content: text, images };
    const tid = Math.random().toString(36).slice(2);
    const assistant = { role: 'assistant', parts: [], streaming: true, tid };
    setMessages((m) => [...m, userMsg, assistant]);
    setInput('');
    setImages([]);
    setSending(true);

    // تحديث رسالة المساعد الجارية بمعرّفها (وليس «آخر رسالة»)
    const update = (fn) =>
      setMessages((ms) =>
        ms.map((m) => {
          if (m.tid !== tid) return m;
          const copy = { ...m, parts: [...(m.parts || [])] };
          fn(copy);
          return copy;
        })
      );

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId, message: userMsg, model }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || `خطأ ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const raw = buf.slice(0, i).replace(/^data: ?/, '');
          buf = buf.slice(i + 2);
          if (!raw) continue;
          let ev;
          try {
            ev = JSON.parse(raw);
          } catch {
            continue;
          }
          if (ev.type === 'chat') {
            if (!chatId) {
              createdDuringStream.current = ev.chatId;
              setChatId(ev.chatId);
            }
          } else if (ev.type === 'delta') {
            update((last) => {
              const p = last.parts[last.parts.length - 1];
              if (p?.type === 'text') last.parts[last.parts.length - 1] = { ...p, text: p.text + ev.text };
              else last.parts.push({ type: 'text', text: ev.text });
            });
          } else if (ev.type === 'tool_start') {
            update((last) => last.parts.push({ type: 'tool', id: ev.id, name: ev.name, args: ev.args, status: 'running' }));
          } else if (ev.type === 'tool_end') {
            update((last) => {
              const idx = last.parts.findIndex((p) => p.type === 'tool' && p.id === ev.id);
              if (idx >= 0) last.parts[idx] = { ...last.parts[idx], status: 'done', itemIds: ev.itemIds, error: ev.error, model: ev.model, link: ev.link };
            });
            loadLibrary();
          } else if (ev.type === 'meta') {
            update((last) => {
              last.provider = ev.provider;
              if (ev.note) last.note = ev.note;
            });
          } else if (ev.type === 'error') {
            update((last) => last.parts.push({ type: 'error', text: ev.message }));
          }
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') update((last) => last.parts.push({ type: 'error', text: e.message }));
    } finally {
      update((last) => { last.streaming = false; });
      setSending(false);
      abortRef.current = null;
      loadChats();
    }
  };

  const remove = async (id) => {
    if (!confirm('حذف هذه المحادثة؟')) return;
    await api.del(`/api/chats/${id}`);
    if (id === chatId) setChatId(null);
    loadChats();
  };

  return (
    <div className="chat">
      <div className="chat-list">
        <button className="btn primary block" disabled={sending} onClick={() => { createdDuringStream.current = null; setChatId(null); setMessages([]); }}>+ محادثة جديدة</button>
        <div style={{ height: 8 }} />
        {chats.map((c) => (
          <div key={c.id} className={`item ${c.id === chatId ? 'active' : ''}`} onClick={() => { if (sending) return; createdDuringStream.current = null; setChatId(c.id); }}>
            <span>{c.title}</span>
            <button className="del" onClick={(e) => { e.stopPropagation(); remove(c.id); }}>✕</button>
          </div>
        ))}
        {!chats.length && <div className="faint" style={{ padding: 10 }}>لا توجد محادثات بعد</div>}
      </div>

      <div className="chat-main">
        <div className="chat-top">
          <b>المساعد الإبداعي</b>
          <span className="faint grow">يكتب، يخطط، ويولّد الصور والفيديو والأغاني مباشرة</span>
          <select className="select" style={{ width: 300 }} value={model} onChange={(e) => setModel(e.target.value)}>
            {model && !chatModels.some((m) => m.id === model) && <option value={model}>{model}</option>}
            {chatModels.some((m) => m.free) && (
              <optgroup label="🆓 مجانية">
                {chatModels.filter((m) => m.free).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </optgroup>
            )}
            {chatModels.some((m) => !m.free) && (
              <optgroup label="مدفوعة">
                {chatModels.filter((m) => !m.free).map((m) => <option key={m.id} value={m.id}>{m.name}{viaKie && m.kie ? ' · kie.ai (أرخص)' : ''}</option>)}
              </optgroup>
            )}
          </select>
        </div>

        <div className="chat-scroll" ref={scroller}>
          <div className="chat-inner">
            {!messages.length && (
              <div className="hero">
                <div className="logo">✦</div>
                <h2>وش نسوي اليوم؟</h2>
                <p className="muted">اطلب أي شيء: بوست، إعلان فيديو، أغنية، سيناريو حلقة… وأنا أكتب وأولّد لك.</p>
                <div className="suggests">
                  {SUGGESTIONS.map((s) => (
                    <button key={s.t} className="suggest" onClick={() => send(s.d)}>
                      <b>{s.t}</b>{s.d}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) => <Message key={i} m={m} />)}
          </div>
        </div>

        <div className="composer-wrap">
          <div className="composer" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); attach(e.dataTransfer.files); }}>
            {(images.length > 0 || uploading) && (
              <div className="thumbs" style={{ marginTop: 0 }}>
                {images.map((u, i) => (
                  <div className="thumb" key={u}>
                    <img src={u} alt="" />
                    <button className="x" onClick={() => setImages((x) => x.filter((_, j) => j !== i))}>✕</button>
                  </div>
                ))}
                {uploading && <div className="thumb"><span className="spinner" /></div>}
              </div>
            )}
            <textarea
              ref={taRef}
              rows={1}
              value={input}
              placeholder="اكتب طلبك… (Enter للإرسال، Shift+Enter لسطر جديد)"
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => e.clipboardData.files.length && attach(e.clipboardData.files)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <div className="bar">
              <button className="btn ghost sm" onClick={() => fileRef.current?.click()} title="إرفاق صورة">📎 صورة</button>
              <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { attach(e.target.files); e.target.value = ''; }} />
              <span className="grow" />
              {sending ? (
                <button className="btn sm" onClick={() => abortRef.current?.abort()}>■ إيقاف</button>
              ) : (
                <button className="btn primary sm" onClick={() => send()} disabled={(!input.trim() && !images.length) || uploading}>إرسال ↵</button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
