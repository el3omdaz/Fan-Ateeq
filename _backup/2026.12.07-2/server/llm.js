// عقل المحادثة: يختار المزوّد لكل طلب — نماذج Claude عبر kie.ai (أرخص 40–70%)، والباقي عبر OpenRouter،
// ويرجع تلقائياً لـ OpenRouter إن تعذّر kie.ai قبل أن يبدأ الرد. الصوت العربي والنماذج المجانية تبقى في OpenRouter.
import { getSettings } from './store.js';
import * as openrouter from './openrouter.js';
import * as kie from './kie-chat.js';
import { reportFailure, isCooling } from './router.js';

export function chatRoute(model) {
  const s = getSettings();
  const kieModel = kie.kieModelFor(model);
  const base = { model, kieModel, kiePrice: kie.kieChatPrice(model) };
  if (s.freeMode) return { ...base, provider: 'openrouter', why: 'الوضع المجاني يستخدم نماذج OpenRouter المجانية' };
  if (s.chatProvider === 'openrouter') return { ...base, provider: 'openrouter', why: 'حسب اختيارك في الإعدادات' };
  if (!kieModel) return { ...base, provider: 'openrouter', why: 'هذا النموذج غير متوفر في kie.ai' };
  if (!s.kieKey) return { ...base, provider: 'openrouter', why: 'أضف مفتاح kie.ai ليمر عبره بسعر أقل' };
  if (isCooling('kie')) return { ...base, provider: 'openrouter', why: 'kie.ai متوقف مؤقتاً (رصيد أو مفتاح أو عطل)' };
  return { ...base, provider: 'kie', why: 'أرخص عبر kie.ai' };
}

const brief = (m) => String(m || '').slice(0, 140);

// يعيد نفس شكل OpenRouter مع provider و note (سبب التحويل إن حدث)
export async function streamChat(opts) {
  const r = chatRoute(opts.model);
  let kieError = '';
  if (r.provider === 'kie') {
    let started = false;
    try {
      const out = await kie.streamChat({ ...opts, kieModel: r.kieModel, onDelta: (t) => { started = true; opts.onDelta?.(t); } });
      return { ...out, provider: 'kie' };
    } catch (e) {
      // بعد ظهور جزء من الرد لا يمكن الإكمال عند مزوّد آخر دون تكرار
      if (started || opts.signal?.aborted || !getSettings().openrouterKey) throw e;
      reportFailure('kie', e.message);
      kieError = e.message;
    }
  }
  try {
    const out = await openrouter.streamChat(opts);
    return { ...out, provider: 'openrouter', note: kieError ? `تعذّر kie.ai (${brief(kieError)}) فأكمل عبر OpenRouter` : '' };
  } catch (e) {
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
      reportFailure('kie', e.message);
      kieError = e.message;
    }
  }
  try {
    return await openrouter.completeJSON(opts);
  } catch (e) {
    throw kieError && !e.parseError ? new Error(`kie.ai: ${brief(kieError)} · OpenRouter: ${e.message}`) : e;
  }
}
