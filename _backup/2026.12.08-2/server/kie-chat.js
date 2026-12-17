// Claude عبر kie.ai بصيغة Anthropic Messages — نفس الواجهة التي يستخدمها Claude Code عبر kie.ai،
// وتدعم الأدوات والبث والصور. نحوّل رسائل المحادثة (صيغة OpenAI) إليها ونعيد النتيجة بنفس شكل OpenRouter.
import { getSettings } from './store.js';
import { recordCost } from './costs.js';
import { jsonFromText } from './openrouter.js';

// KIE_CHAT_BASE لتجربة التطبيق على خادم محلي بديل فقط
const BASE = process.env.KIE_CHAT_BASE || 'https://api.kie.ai';
const ENDPOINTS = [`${BASE}/anthropic/v1/messages`, `${BASE}/claude/v1/messages`];
const CREDIT_USD = 0.005;

// السعر لكل مليون توكن [دخل، خرج] من صفحة أسعار kie.ai (نوفمبر 2026)
export const KIE_CHAT_PRICES = {
  'claude-sonnet-5-5': [0.8, 4],
  'claude-opus-5-5': [1.6, 8],
  'claude-haiku-5-5': [0.06, 0.3],
  'claude-fable-5': [4, 20],
  'claude-opus-5': [2, 10],
  'claude-sonnet-5': [0.85, 4.275],
  'claude-opus-4-8': [2, 10],
  'claude-opus-4-7': [1.425, 7.15],
  'claude-opus-4-6': [1.425, 7.15],
  'claude-opus-4-5': [1.425, 7.15],
  'claude-sonnet-4-6': [0.85, 4.275],
  'claude-sonnet-4-5': [0.85, 4.275],
  'claude-haiku-4-5': [0.275, 1.425],
};

// معرّف OpenRouter ← معرّف kie.ai: anthropic/claude-sonnet-5.5 ← claude-sonnet-5-5
export function kieModelFor(model) {
  const m = /^anthropic\/(claude-[a-z0-9.-]+?)(?::[a-z-]+)?$/i.exec(model || '');
  const id = m?.[1].toLowerCase().replace(/\./g, '-');
  return id && KIE_CHAT_PRICES[id] ? id : null;
}

export function kieChatPrice(model) {
  const id = kieModelFor(model);
  return id ? { model: id, in: KIE_CHAT_PRICES[id][0], out: KIE_CHAT_PRICES[id][1] } : null;
}

function friendly(status, msg = '') {
  if (status === 401) return 'مفتاح kie.ai غير صالح — تحقق منه في الإعدادات';
  if (status === 402 || /insufficient|credit|balance/i.test(msg)) return `الرصيد في kie.ai غير كافٍ (${msg})`;
  if (status === 429) return 'طلبات كثيرة على kie.ai — انتظر قليلاً';
  return `kie.ai (${status}): ${String(msg).slice(0, 300)}`;
}

// بث لم يبدأ خلال هذه المهلة يعني أن kie.ai معلّق: نتركه ونكمل عبر OpenRouter بدل انتظار بوابته دقيقة أو أكثر
const FIRST_RESPONSE_MS = Number(process.env.KIE_CHAT_TIMEOUT_MS) || 40000;

// الأخطاء قد تصل بحالة 200 ورمز داخل الجسم، فنفحص الرد قبل قراءته كبث
async function post(body, signal) {
  const { kieKey } = getSettings();
  if (!kieKey) throw new Error('مفتاح kie.ai غير مضبوط');
  // المهلة لبداية الرد فقط (طلبات البث)؛ بعدها يبقى الإيقاف بيد المستخدم
  const late = new AbortController();
  const timer = body.stream ? setTimeout(() => late.abort(), FIRST_RESPONSE_MS) : null;
  let res;
  try {
    for (const url of ENDPOINTS) {
      res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${kieKey}`, 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01' },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, late.signal]) : late.signal,
      });
      if (res.status !== 404) break;
    }
  } catch (e) {
    // «مهلة» تجعله يُصنَّف عطلاً مؤقتاً فيُتجنَّب kie.ai بضع دقائق
    if (late.signal.aborted && !signal?.aborted) throw new Error(`kie.ai لم يبدأ الرد خلال مهلة ${FIRST_RESPONSE_MS / 1000} ثانية`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (res.ok && (res.headers.get('content-type') || '').includes('text/event-stream')) return { stream: res };
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* نص غير JSON */
  }
  const code = Number(json?.code) || res.status;
  if (!res.ok || !json || json.type === 'error' || (json.code && code !== 200)) {
    throw new Error(friendly(code, json?.error?.message || json?.msg || json?.message || text.slice(0, 300)));
  }
  return { json };
}

// ---------- تحويل الرسائل والأدوات ----------
const safeId = (id) => String(id || 'call').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);

function parseArgs(s) {
  try {
    const v = JSON.parse(s || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

function imageBlock(url) {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(url || '');
  if (m) return { type: 'image', source: { type: 'base64', media_type: m[1] === 'image/jpg' ? 'image/jpeg' : m[1], data: m[2] } };
  return { type: 'image', source: { type: 'url', url } };
}

function blocksOf(content) {
  if (Array.isArray(content)) {
    return content
      .map((p) => (p.type === 'image_url' ? imageBlock(p.image_url?.url) : p.type === 'text' ? { type: 'text', text: p.text || '' } : null))
      .filter((b) => b && (b.type !== 'text' || b.text.trim()));
  }
  return String(content ?? '').trim() ? [{ type: 'text', text: String(content) }] : [];
}

// رسائل OpenAI ← Anthropic: التعليمات في system، ونتائج الأدوات رسالة مستخدم، والأدوار متعاقبة
export function toAnthropic(messages) {
  const system = [];
  const out = [];
  const push = (role, blocks) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last?.role === role) last.content.push(...blocks);
    else out.push({ role, content: [...blocks] });
  };
  for (const m of messages) {
    if (m.role === 'system') system.push(blocksOf(m.content).map((b) => b.text).join('\n'));
    else if (m.role === 'user') push('user', blocksOf(m.content));
    else if (m.role === 'assistant') {
      const calls = (m.tool_calls || []).map((c) => ({ type: 'tool_use', id: safeId(c.id), name: c.function.name, input: parseArgs(c.function.arguments) }));
      push('assistant', [...blocksOf(m.content), ...calls]);
    } else if (m.role === 'tool') push('user', [{ type: 'tool_result', tool_use_id: safeId(m.tool_call_id), content: String(m.content ?? '') }]);
  }
  if (out[0]?.role !== 'user') out.unshift({ role: 'user', content: [{ type: 'text', text: '…' }] });
  return { system: system.filter(Boolean).join('\n\n'), messages: out };
}

const toTools = (tools = []) => tools.map((t) => ({ name: t.function.name, description: t.function.description || '', input_schema: t.function.parameters || { type: 'object', properties: {} } }));

// ---------- قراءة الرد ----------
const callsOf = (blocks) => blocks.filter((b) => b?.type === 'tool_use').map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: b.json || JSON.stringify(b.input || {}) } }));
const creditsIn = (ev) => Number(ev?.credits_consumed ?? ev?.message?.credits_consumed ?? ev?.usage?.credits_consumed) || 0;

function fromMessage(json, onDelta) {
  const blocks = json.content || [];
  const content = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
  if (content) onDelta?.(content);
  return { content, toolCalls: callsOf(blocks), stop: json.stop_reason, usage: json.usage || {}, credits: creditsIn(json) };
}

// partial.outChars: حجم ما كتبه النموذج حتى الآن (نص وتفكير وأدوات) لتقدير تكلفة الطلب إن أُوقف
async function fromStream(res, onDelta, onReasoning, partial = { outChars: 0 }) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const blocks = [];
  const usage = {};
  let buffer = '';
  let content = '';
  let stop = null;
  let credits = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      let ev;
      try {
        ev = JSON.parse(line.slice(5).trim());
      } catch {
        continue;
      }
      if (ev.type === 'error' || (ev.code && Number(ev.code) !== 200 && !ev.type)) throw new Error(friendly(Number(ev.code) || 500, ev.error?.message || ev.msg || 'خطأ من kie.ai'));
      credits = creditsIn(ev) || credits;
      if (ev.type === 'message_start') Object.assign(usage, ev.message?.usage || {});
      else if (ev.type === 'content_block_start') {
        const b = { ...ev.content_block, json: '' };
        blocks[ev.index] = b;
        if (b.type === 'text' && b.text) {
          content += b.text;
          partial.outChars += b.text.length;
          onDelta?.(b.text);
        }
      } else if (ev.type === 'content_block_delta') {
        const b = (blocks[ev.index] ||= { type: 'text', text: '', json: '' });
        const d = ev.delta || {};
        if (d.type === 'text_delta' && d.text) {
          content += d.text;
          partial.outChars += d.text.length;
          onDelta?.(d.text);
        } else if (d.type === 'input_json_delta') {
          b.json += d.partial_json || '';
          partial.outChars += (d.partial_json || '').length;
        } else if (d.type === 'thinking_delta' && d.thinking) {
          partial.outChars += d.thinking.length;
          onReasoning?.(d.thinking);
        }
      } else if (ev.type === 'message_delta') {
        if (ev.delta?.stop_reason) stop = ev.delta.stop_reason;
        Object.assign(usage, ev.usage || {});
      }
    }
  }
  return { content, toolCalls: callsOf(blocks), stop, usage, credits };
}

// التكلفة: النقاط المستهلكة إن أرجعها kie.ai، وإلا التوكنات × سعر النموذج
function costOf(kieModel, { usage, credits }) {
  if (credits > 0) return credits * CREDIT_USD;
  const [pin, pout] = KIE_CHAT_PRICES[kieModel] || [0, 0];
  const input = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);
  return (input * pin + (usage.output_tokens || 0) * pout) / 1e6;
}

const finishOf = (stop) => (stop === 'tool_use' ? 'tool_calls' : stop === 'max_tokens' ? 'length' : 'stop');

// محادثة متدفقة بالأدوات — نفس ما يعيده streamChat في OpenRouter
// (maxTokens أكبر لبناء المواقع، و kind يحدد بند التكلفة؛ usd تكلفة هذا الرد)
export async function streamChat({ kieModel, model, messages, tools, signal, onDelta, onReasoning, ref, maxTokens = 8192, kind = 'chat' }) {
  const { system, messages: msgs } = toAnthropic(messages);
  const body = { model: kieModel, max_tokens: maxTokens, messages: msgs, stream: true };
  if (system) body.system = system;
  if (tools?.length) body.tools = toTools(tools);
  // ما وصل قبل أي انقطاع أو إيقاف — لتقدير تكلفة الطلب الموقوف (kie.ai لا يُرجعها حينها)
  const partial = { responded: false, outChars: 0 };
  let out;
  try {
    const r = await post(body, signal);
    partial.responded = true;
    out = r.json ? fromMessage(r.json, onDelta) : await fromStream(r.stream, onDelta, onReasoning, partial);
  } catch (e) {
    throw Object.assign(e, { partial });
  }
  const usd = costOf(kieModel, out);
  recordCost({ provider: 'kie', model, kind, usd, ref });
  return { content: out.content, toolCalls: out.toolCalls, finishReason: finishOf(out.stop), usage: out.usage, usd };
}

// طلب غير متدفق يُرجع JSON (البرومبتات، السيناريوهات، خطة المخرج — مع الصور إن وُجدت)
export async function completeJSON({ kieModel, model, system, user, content, purpose = 'prompt', ref }) {
  const conv = toAnthropic([
    { role: 'system', content: `${system}\n\nأرجع كائن JSON واحداً صالحاً فقط، بدون أي نص قبله أو بعده.` },
    { role: 'user', content: content || user },
  ]);
  const r = await post({ model: kieModel, max_tokens: 16000, system: conv.system, messages: conv.messages, stream: false });
  const out = r.json ? fromMessage(r.json) : await fromStream(r.stream);
  recordCost({ provider: 'kie', model, kind: purpose, usd: costOf(kieModel, out), ref });
  return jsonFromText(out.content, out.stop === 'max_tokens');
}
