// عقل المحادثة: يختار المزوّد لكل طلب — نماذج Claude عبر kie.ai (أرخص 40–70%)، والباقي عبر OpenRouter،
// ويرجع تلقائياً لـ OpenRouter إن تعذّر kie.ai قبل أن يبدأ الرد. الصوت العربي والنماذج المجانية تبقى في OpenRouter.
import { getSettings } from './store.js';
import * as openrouter from './openrouter.js';
import * as kie from './kie-chat.js';
import { reportFailure, cooldown } from './router.js';
import { recordCost, estimateInputTokens, estimateTokens } from './costs.js';

// OpenRouter يبيع Claude بسعر Anthropic الرسمي ≈ 2.5× سعر kie.ai (ديسمبر 2026) — يُستخدم إن لم تُحمَّل أسعاره بعد
export const OPENROUTER_FACTOR = 2.5;

const DOWN_WHY = { outage: 'kie.ai متعطل مؤقتاً', credits: 'رصيد kie.ai غير كافٍ', auth: 'مفتاح kie.ai مرفوض' };

// توقف المحادثة في kie.ai: عطل في خدمة Claude نفسها، أو رصيد/مفتاح الحساب (يُكتشف من الوسائط أيضاً).
// عطل توليد الصور والفيديو هناك لا يمس المحادثة
function kieChatDown() {
  const account = cooldown('kie');
  return cooldown('kieChat') || (['credits', 'auth'].includes(account?.kind) ? account : null);
}

// عطل المحادثة يوقفها وحدها؛ أما الرصيد والمفتاح فمشتركان مع توليد الوسائط
function kieChatFailed(msg) {
  const kind = reportFailure('kieChat', msg);
  if (kind === 'credits' || kind === 'auth') reportFailure('kie', msg);
  return kind;
}

export function chatRoute(model) {
  const s = getSettings();
  const kieModel = kie.kieModelFor(model);
  const base = { model, kieModel, kiePrice: kie.kieChatPrice(model) };
  if (s.freeMode) return { ...base, provider: 'openrouter', why: 'الوضع المجاني يستخدم نماذج OpenRouter المجانية' };
  if (s.chatProvider === 'openrouter') return { ...base, provider: 'openrouter', why: 'حسب اختيارك في الإعدادات' };
  if (!kieModel) return { ...base, provider: 'openrouter', why: 'هذا النموذج غير متوفر في kie.ai' };
  if (!s.kieKey) return { ...base, provider: 'openrouter', why: 'أضف مفتاح kie.ai ليمر عبره بسعر أقل' };
  const down = kieChatDown();
  if (down) return { ...base, provider: 'openrouter', why: DOWN_WHY[down.kind] || 'kie.ai متوقف مؤقتاً', retryAt: down.until };
  return { ...base, provider: 'kie', why: 'أرخص عبر kie.ai' };
}

// سعر النموذج لكل مليون توكن عند مزوّد معيّن (للتقدير المسبق ولتقدير الطلبات الموقوفة)
export function priceVia(provider, model) {
  const k = kie.kieChatPrice(model);
  if (provider === 'kie') return k && { in: k.in, out: k.out };
  return openrouter.cachedPrice(model) || (k && { in: k.in * OPENROUTER_FACTOR, out: k.out * OPENROUTER_FACTOR });
}

// كم ضعف سعر kie.ai يكلّف النموذج عبر OpenRouter (بسعر الخرج، وهو الغالب في كتابة الكود).
// من قائمة أسعاره المحمّلة، أو يحمّلها بمهلة 5 ثوانٍ حتى لا يتأخر البناء إن تباطأ OpenRouter
export async function openrouterFactor(model) {
  const k = kie.kieChatPrice(model);
  if (!k) return null;
  let out = openrouter.cachedPrice(model)?.out;
  if (!out) {
    let timer;
    const list = await Promise.race([openrouter.listModels().catch(() => []), new Promise((resolve) => (timer = setTimeout(() => resolve([]), 5000)))]);
    clearTimeout(timer);
    out = list.find((m) => m.id === model)?.completionPrice;
  }
  return out > 0 ? out / k.out : OPENROUTER_FACTOR;
}

// طلب أوقفه المستخدم بعد أن بدأ المزوّد: يُحاسَب على ما قرأه وكتبه حتى التوقف لكنه لا يُرجع الاستهلاك — نقدّره
function chargeStopped(provider, opts, e) {
  const p = e?.partial;
  if (!opts.signal?.aborted || !p?.responded) return;
  const price = priceVia(provider, opts.model);
  if (!price) return;
  const usd = (estimateInputTokens(opts.messages, opts.tools) * price.in + estimateTokens(p.outChars) * price.out) / 1e6;
  recordCost({ provider, model: opts.model, kind: opts.kind || 'chat', usd, ref: opts.ref, estimated: true });
  Object.assign(e, { usd, usdEstimated: true });
}

const brief = (m) => String(m || '').slice(0, 140);

// يعيد نفس شكل OpenRouter مع provider و note (سبب التحويل إن حدث)؛
// onSwitch يُستدعى لحظة التحويل لـ OpenRouter ليعرضه الطلب الجاري
export async function streamChat(opts) {
  const r = chatRoute(opts.model);
  let kieError = '';
  if (r.provider === 'kie') {
    let started = false;
    try {
      const out = await kie.streamChat({ ...opts, kieModel: r.kieModel, onDelta: (t) => { started = true; opts.onDelta?.(t); } });
      return { ...out, provider: 'kie' };
    } catch (e) {
      e.provider = 'kie';
      if (opts.signal?.aborted) {
        chargeStopped('kie', opts, e);
        throw e;
      }
      if (getSettings().openrouterKey) kieChatFailed(e.message);
      // بعد ظهور جزء من الرد لا يمكن الإكمال عند مزوّد آخر دون تكرار
      if (started || !getSettings().openrouterKey) throw e;
      kieError = e.message;
      opts.onSwitch?.({ from: 'kie', to: 'openrouter', why: brief(kieError) });
    }
  }
  try {
    const out = await openrouter.streamChat(opts);
    return { ...out, provider: 'openrouter', note: kieError ? `تعذّر kie.ai (${brief(kieError)}) فأكمل عبر OpenRouter` : '' };
  } catch (e) {
    e.provider = 'openrouter';
    if (opts.signal?.aborted) {
      chargeStopped('openrouter', opts, e);
      throw e;
    }
    throw kieError ? new Error(`kie.ai: ${brief(kieError)} · OpenRouter: ${e.message}`) : e;
  }
}

export async function completeJSON(opts) {
  const r = chatRoute(opts.model);
  let kieError = '';
  if (r.provider === 'kie') {
    try {
      return await kie.completeJSON({ ...opts, kieModel: r.kieModel });
    } catch (e) {
      // رد بصيغة غير صالحة ليس عطلاً في المزوّد — لا نكرر الطلب ونضاعف التكلفة
      if (e.parseError || !getSettings().openrouterKey) throw e;
      kieChatFailed(e.message);
      kieError = e.message;
    }
  }
  try {
    return await openrouter.completeJSON(opts);
  } catch (e) {
    throw kieError && !e.parseError ? new Error(`kie.ai: ${brief(kieError)} · OpenRouter: ${e.message}`) : e;
  }
}
