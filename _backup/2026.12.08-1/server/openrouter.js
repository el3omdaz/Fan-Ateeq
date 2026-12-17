// تكامل OpenRouter: قائمة النماذج + المحادثة مع الأدوات
import { getSettings } from './store.js';
import { recordCost } from './costs.js';

// OPENROUTER_BASE لتجربة التطبيق على مزوّد وهمي محلي فقط (npm test / وضع التجربة)
export const BASE = process.env.OPENROUTER_BASE || 'https://openrouter.ai/api/v1';
let modelsCache = { at: 0, data: [] };

export function isFreeModel(m) {
  return m.id.endsWith(':free') || m.id === 'openrouter/free';
}

export async function listModels(force = false) {
  if (!force && modelsCache.data.length && Date.now() - modelsCache.at < 30 * 60 * 1000) return modelsCache.data;
  const res = await fetch(`${BASE}/models`);
  if (!res.ok) throw new Error(`OpenRouter models: ${res.status}`);
  const json = await res.json();
  const data = json.data.map((m) => ({
    id: m.id,
    name: m.name,
    description: m.description,
    context: m.context_length,
    input: m.architecture?.input_modalities || [],
    output: m.architecture?.output_modalities || [],
    tools: (m.supported_parameters || []).includes('tools'),
    free: isFreeModel(m),
    promptPrice: Number(m.pricing?.prompt || 0) * 1e6,
    completionPrice: Number(m.pricing?.completion || 0) * 1e6,
    created: m.created,
  }));
  modelsCache = { at: Date.now(), data };
  return data;
}

// سعر نموذج لكل مليون توكن من آخر قائمة محمّلة — دون طلب جديد
export function cachedPrice(model) {
  const m = modelsCache.data.find((x) => x.id === model);
  return m && (m.promptPrice > 0 || m.completionPrice > 0) ? { in: m.promptPrice, out: m.completionPrice } : null;
}

function headers() {
  const { openrouterKey } = getSettings();
  if (!openrouterKey) throw new Error('مفتاح OpenRouter غير مضبوط — أضفه من صفحة الإعدادات');
  return {
    Authorization: `Bearer ${openrouterKey}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': 'http://localhost',
    'X-Title': 'Alfan Alateeq Studio',
  };
}

async function errorText(res) {
  const t = await res.text();
  let msg = t;
  try {
    msg = JSON.parse(t).error?.message || t;
  } catch {
    /* نص عادي */
  }
  if (res.status === 401) return 'مفتاح OpenRouter غير صالح — تحقق منه في الإعدادات';
  if (res.status === 402) return `رصيد OpenRouter غير كافٍ لهذا النموذج — اشحن الرصيد أو فعّل الوضع المجاني (${msg})`;
  if (res.status === 429) return 'تجاوزت حد الاستخدام لهذا النموذج (شائع في النماذج المجانية) — انتظر قليلاً أو اختر نموذجاً آخر';
  return String(msg).slice(0, 400);
}

// طلب محادثة متدفق؛ يستدعي onDelta للنص ويعيد الرسالة الكاملة مع استدعاءات الأدوات
export async function streamChat({ model, messages, tools, signal, onDelta, onReasoning, ref, maxTokens, kind = 'chat' }) {
  // usage.include يجعل OpenRouter يُرجع التكلفة الفعلية في آخر جزء من البث
  const body = { model, messages, stream: true, usage: { include: true } };
  if (maxTokens) body.max_tokens = maxTokens;
  if (tools?.length) body.tools = tools;
  // ما وصل قبل أي انقطاع أو إيقاف — لتقدير تكلفة الطلب الموقوف (OpenRouter لا يُرجعها حينها)
  const partial = { responded: false, outChars: 0 };
  let content = '';
  const toolCalls = [];
  let finishReason = null;
  let usage = null;
  try {
    const res = await fetch(`${BASE}/chat/completions`, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal });
    if (!res.ok) throw new Error(await errorText(res));
    partial.responded = true;

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        let chunk;
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }
        if (chunk.error) throw new Error(chunk.error.message || 'خطأ من OpenRouter');
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        const d = choice.delta || {};
        if (d.reasoning) {
          partial.outChars += d.reasoning.length;
          onReasoning?.(d.reasoning);
        }
        if (d.content) {
          content += d.content;
          partial.outChars += d.content.length;
          onDelta?.(d.content);
        }
        for (const tc of d.tool_calls || []) {
          const i = tc.index ?? toolCalls.length;
          toolCalls[i] ||= { id: '', type: 'function', function: { name: '', arguments: '' } };
          if (tc.id) toolCalls[i].id = tc.id;
          if (tc.function?.name) toolCalls[i].function.name += tc.function.name;
          if (tc.function?.arguments) {
            toolCalls[i].function.arguments += tc.function.arguments;
            partial.outChars += tc.function.arguments.length;
          }
        }
        if (choice.finish_reason) finishReason = choice.finish_reason;
      }
    }
  } catch (e) {
    throw Object.assign(e, { partial });
  }
  const calls = toolCalls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${i}_${Date.now()}` }));
  recordCost({ model, kind, usd: usage?.cost, ref });
  return { content, toolCalls: calls, finishReason, usage, usd: Number(usage?.cost) || 0 };
}

// استخراج JSON من نص الرد (قد يحيط به كلام أو علامات ```) — خطأ الصيغة ليس عطلاً في المزوّد
export function jsonFromText(text, truncated) {
  const cut = truncated ? ' (الرد انقطع لطوله — قلّل العدد المطلوب أو اختر نموذجاً أقوى)' : '';
  const fail = (msg) => Object.assign(new Error(msg + cut), { parseError: true });
  const match = String(text || '').match(/\{[\s\S]*\}/);
  if (!match) throw fail('لم يُرجع النموذج JSON صالحاً');
  try {
    return JSON.parse(match[0]);
  } catch {
    throw fail('رد النموذج غير مكتمل أو غير صالح');
  }
}

// طلب غير متدفق (لكتابة البرومبتات والسيناريوهات بصيغة JSON)
// user: نص، أو content: مصفوفة أجزاء (نص + صور) للنماذج التي ترى الصور
export async function completeJSON({ model, system, user, content, purpose = 'prompt', ref }) {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: content || user },
      ],
      response_format: { type: 'json_object' },
      usage: { include: true },
    }),
  });
  if (!res.ok) throw new Error(await errorText(res));
  const json = await res.json();
  recordCost({ model, kind: purpose, usd: json.usage?.cost, ref });
  const choice = json.choices?.[0];
  return jsonFromText(choice?.message?.content || '', choice?.finish_reason === 'length');
}

// توليد صور عبر نماذج OpenRouter التي تُخرج صوراً (مثل Gemini Image)
export async function generateImage({ model, prompt, images = [], aspectRatio }) {
  const content = [{ type: 'text', text: prompt }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))];
  const body = { model, messages: [{ role: 'user', content }], modalities: ['image', 'text'], usage: { include: true } };
  if (aspectRatio) body.image_config = { aspect_ratio: aspectRatio };
  const res = await fetch(`${BASE}/chat/completions`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  if (!res.ok) throw new Error(await errorText(res));
  const json = await res.json();
  const msg = json.choices?.[0]?.message || {};
  const urls = (msg.images || []).map((i) => i.image_url?.url).filter(Boolean);
  if (!urls.length) throw new Error(msg.content || 'لم يرجع النموذج أي صورة');
  return { urls, text: msg.content || '', cost: Number(json.usage?.cost) || 0 };
}
