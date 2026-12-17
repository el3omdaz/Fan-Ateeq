// الموجّه الذكي بين kie.ai و PiAPI لكل طلب:
// auto (الافتراضي): kie.ai أولاً لأنه الأرخص، و PiAPI فقط عند الحاجة — نموذج أو إعداد غير متوفر
// في kie، أو لا مفتاح/رصيد، أو فشلت المهمة هناك (تحويل تلقائي على نفس العنصر).
// cheapest: الأرخص لهذا الطلب بالضبط · piapi: PiAPI أولاً.
import { getSettings } from './store.js';
import { piapiPrice } from './pricing.js';
import { KIE_ADAPTERS } from './kie.js';

const NAMES = { piapi: 'PiAPI', kie: 'kie.ai' };
export const providerName = (p) => NAMES[p] || p;

// صحة المزوّدين: نتجنب مؤقتاً مزوّداً نفد رصيده أو رُفض مفتاحه أو تعطل.
// kieChat خدمة Claude في kie.ai: عطلها لا يوقف توليد الصور والفيديو هناك (والعكس)
const health = { piapi: { until: 0, why: '', kind: '' }, kie: { until: 0, why: '', kind: '' }, kieChat: { until: 0, why: '', kind: '' } };

export function classifyError(msg = '') {
  if (/رصيد|credit|insufficient|balance|\b402\b/i.test(msg)) return 'credits';
  if (/مفتاح|api key|\b401\b|unauthor|forbidden/i.test(msg)) return 'auth';
  if (/moderation|sensitive|violat|nsfw|policy|prohibit|وجه بشري|رفض النموذج المحتوى/i.test(msg)) return 'moderation';
  if (/timeout|ECONN|fetch failed|\b50\d\b|\b455\b|unavailable|maintenance|overload|busy|مهلة|عطل|صيانة/i.test(msg)) return 'outage';
  return 'other';
}

export function reportFailure(provider, msg) {
  const kind = classifyError(msg);
  const ms = { credits: 15 * 60000, auth: 30 * 60000, outage: 5 * 60000 }[kind];
  if (ms && health[provider]) health[provider] = { until: Date.now() + ms, why: kind === 'credits' ? 'الرصيد غير كافٍ' : kind === 'auth' ? 'مشكلة في المفتاح' : 'عطل مؤقت', kind };
  return kind;
}

// عند إضافة مفتاح جديد أو شحن الرصيد (مفتاح kie.ai يخدم الوسائط والمحادثة معاً)
export function resetHealth(provider) {
  const list = !provider ? Object.keys(health) : provider === 'kie' ? ['kie', 'kieChat'] : [provider];
  for (const p of list) health[p] = { until: 0, why: '', kind: '' };
}

const cooling = (p) => health[p].until > Date.now();
export const isCooling = cooling;
// حالة التوقف المؤقت إن وُجدت: السبب ونوعه ومتى يُجرَّب المزوّد من جديد
export const cooldown = (p) => (cooling(p) ? { ...health[p] } : null);

// نماذج المهام (PiAPI ونظيراتها في kie) — نماذج OpenRouter لها مسارها الخاص
export const routable = (fam, mode) => (mode.provider || fam.provider) !== 'openrouter' && mode.provider !== 'openrouter-tts';

export const kieAdapter = (fam, mode) => KIE_ADAPTERS[`${fam.id}/${mode.id}`] || null;

// عدد الملفات المحلية في الطلب (تحتاج رفعاً للحصول على رابط)
function localCount(values) {
  let n = 0;
  for (const v of Object.values(values || {})) {
    for (const x of Array.isArray(v) ? v : [v]) if (typeof x === 'string' && /^\/(uploads|media)\//.test(x)) n++;
  }
  return n;
}

function safe(fn) {
  try {
    const v = fn();
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

// خيارات التنفيذ لهذا الطلب: لكل مزوّد هل يصلح، وسعره التقريبي، والسبب
export function routeOptions(fam, mode, values = {}) {
  if (!routable(fam, mode)) return [];
  const s = getSettings();
  const locals = localCount(values);
  const out = [];

  // kie.ai
  {
    const ad = kieAdapter(fam, mode);
    const notes = [];
    let ok = !!ad;
    let usd = null;
    if (!ad) notes.push('هذا النموذج غير متوفر في kie.ai');
    else {
      const sup = ad.supports ? ad.supports(values) : { ok: true };
      if (sup.ok === false) {
        ok = false;
        notes.push(sup.why || 'هذا الإعداد غير مدعوم في kie.ai');
      }
      if (!s.kieKey) {
        ok = false;
        notes.push('أضف مفتاح kie.ai من الإعدادات');
      }
      if (cooling('kie')) {
        ok = false;
        notes.push(health.kie.why);
      }
      usd = safe(() => ad.price(values));
      if (ok && locals) notes.push('يرفع ملفاتك مجاناً');
    }
    out.push({ provider: 'kie', ok, usd, notes, label: ad?.label || '' });
  }

  // PiAPI (العائلات الخاصة بـ kie.ai غير متوفرة فيه)
  if ((mode.provider || fam.provider) === 'kie') {
    out.push({ provider: 'piapi', ok: false, usd: null, notes: ['هذا النموذج متوفر في kie.ai فقط'], label: '' });
    return out;
  }
  {
    const notes = [];
    let ok = !!s.piapiKey;
    if (!ok) notes.push('لا يوجد مفتاح PiAPI');
    let usd = safe(() => piapiPrice(fam, mode, values));
    // ملفات محلية لنموذج يحتاج روابط والخطة تمنع الرفع: تُستضاف عبر kie مجاناً، وإلا عبر أداة التكبير
    if (locals && s.uploadBlocked && !s.kieKey && (mode.urlOnly ?? fam.urlOnly)) {
      usd = (usd || 0) + 0.004 * locals;
      notes.push('استضافة الصور عبر أداة التكبير');
    }
    if (cooling('piapi')) {
      ok = false;
      notes.push(health.piapi.why);
    }
    out.push({ provider: 'piapi', ok, usd, notes, label: '' });
  }
  return out;
}

const pct = (a, b) => Math.round((1 - a / b) * 100);

// مقارنة السعر بين المختار والآخر بكلام مختصر
function priceNote(chosen, other) {
  if (!other || chosen.usd == null || other.usd == null || other.usd <= 0) return '';
  const name = providerName(other.provider);
  if (chosen.usd < other.usd * 0.97) return `أوفر بـ ${pct(chosen.usd, other.usd)}% من ${name}`;
  if (chosen.usd > other.usd * 1.03) return `${name} أرخص هنا بـ ${pct(other.usd, chosen.usd)}%`;
  return `نفس سعر ${name} تقريباً`;
}

const whyNot = (o) => (o?.notes || []).filter((n) => n !== 'يرفع ملفاتك مجاناً').join('، ') || 'غير متاح';

// اختيار المزوّد مع سبب مفهوم، والاحتفاظ بالآخر بديلاً
export function chooseProvider(fam, mode, values, { force, exclude = [] } = {}) {
  const all = routeOptions(fam, mode, values);
  if (!all.length) return null;
  const usable = all.filter((o) => o.ok && !exclude.includes(o.provider));
  const get = (p) => all.find((o) => o.provider === p);
  const setting = getSettings().providerMode || 'auto';
  let chosen = null;
  let reason = '';

  if (force) {
    chosen = usable.find((o) => o.provider === force) || null;
    if (chosen) reason = 'اختيارك لهذا الطلب';
  }
  if (!chosen) {
    const order = setting === 'piapi' ? ['piapi', 'kie'] : setting === 'cheapest' ? [...usable].sort((a, b) => (a.usd ?? Infinity) - (b.usd ?? Infinity)).map((o) => o.provider) : ['kie', 'piapi'];
    chosen = order.map((p) => usable.find((o) => o.provider === p)).find(Boolean) || null;
    if (chosen) {
      const first = setting === 'piapi' ? 'piapi' : 'kie';
      const other = get(chosen.provider === 'kie' ? 'piapi' : 'kie');
      if (setting === 'cheapest') reason = ['الأرخص لهذا الطلب', priceNote(chosen, other)].filter(Boolean).join(' — ');
      else if (chosen.provider === first) reason = [setting === 'piapi' ? 'حسب تفضيلك (PiAPI أولاً)' : 'الافتراضي', priceNote(chosen, other)].filter(Boolean).join(' — ');
      else if (exclude.includes(first)) reason = `تحويل تلقائي لأن ${providerName(first)} فشل في هذه المهمة`;
      else reason = `لأن ${providerName(first)}: ${whyNot(get(first))}`;
    }
    if (force && chosen) reason = `تعذّر ${providerName(force)}: ${whyNot(get(force))} — استُخدم ${providerName(chosen.provider)} بدلاً منه`;
  }
  if (!chosen) reason = all.map((o) => `${providerName(o.provider)}: ${exclude.includes(o.provider) ? 'فشل في هذه المهمة' : whyNot(o)}`).join(' · ');
  return { chosen, reason, options: all, fallback: usable.find((o) => o !== chosen) || null };
}
