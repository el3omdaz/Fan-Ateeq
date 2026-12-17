// عميل kie.ai: إنشاء المهام ومتابعتها والرصيد، ومحوّلات تربط نماذج الكتالوج بنظيراتها في kie.ai.
// المرجع: docs.kie.ai (نوفمبر 2026) — كل النماذج عبر POST /api/v1/jobs/createTask والاستعلام عبر recordInfo.
// المحوّل: label · supports(values) → { ok, why } · price(values) بالدولار · build(values) → { model, input }
import { getSettings } from './store.js';
import { upsertItem, storeOutputs, failItem, registerRefresher, typeFromUrl, stripDataUris, explainError } from './piapi.js';

// KIE_BASE لتجربة التطبيق على مزوّد وهمي محلي فقط (npm test / وضع التجربة)
const BASE = process.env.KIE_BASE || 'https://api.kie.ai';
// سعر النقطة في kie.ai بالدولار (200 نقطة = $1)
export const CREDIT_USD = 0.005;

function key() {
  const { kieKey } = getSettings();
  if (!kieKey) throw new Error('مفتاح kie.ai غير مضبوط — أضفه من صفحة الإعدادات');
  return kieKey;
}

const CODES = {
  401: 'مفتاح kie.ai غير صالح — تحقق منه في الإعدادات',
  402: 'الرصيد في kie.ai غير كافٍ — اشحن رصيدك من kie.ai',
  408: 'انتهت مهلة kie.ai',
  422: 'kie.ai رفض الإعدادات',
  429: 'طلبات كثيرة في نفس الوقت على kie.ai — انتظر قليلاً',
  433: 'تجاوز المفتاح حد الاستخدام المضبوط له في kie.ai',
  451: 'تعذّر على kie.ai تحميل الصورة',
  455: 'kie.ai في صيانة مؤقتة',
  500: 'عطل مؤقت في kie.ai',
  501: 'فشل التوليد في kie.ai',
  505: 'هذه الميزة متوقفة حالياً في kie.ai',
};

// الأخطاء تصل غالباً بحالة HTTP 200 ورمز داخل الجسم، فنفحص code دائماً
async function call(method, p, body) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`kie.ai (${res.status}): ${text.slice(0, 200)}`);
  }
  const code = Number(json.code ?? res.status);
  if (!res.ok || code !== 200) {
    const msg = String(json.msg || json.message || text.slice(0, 200));
    throw new Error(CODES[code] ? `${CODES[code]} — ${msg}` : `kie.ai (${code}): ${msg}`);
  }
  return json.data;
}

// الرصيد بالنقاط
export async function kieCredits() {
  const d = await call('GET', '/api/v1/chat/credit');
  const n = Number(typeof d === 'object' && d ? d.credits ?? d.balance : d);
  if (!Number.isFinite(n)) throw new Error('تعذّر قراءة رصيد kie.ai');
  return n;
}

const parseJson = (v) => {
  if (v && typeof v === 'object') return v;
  try {
    return JSON.parse(v || '{}');
  } catch {
    return {};
  }
};

const httpUrls = (...v) => v.flat(3).filter((u) => typeof u === 'string' && /^https?:\/\//.test(u));

// روابط النتيجة بكل أشكالها الموثقة: resultUrls، ونتائج Veo بأسمائها المختلفة، ومقاطع Suno
function collectResult(d) {
  const r = { ...parseJson(d.response), ...parseJson(d.resultJson) };
  const tracks = [r.data, r.sunoData, r.response?.data, r.response?.sunoData].find((x) => Array.isArray(x) && x.some((t) => t?.audio_url || t?.audioUrl));
  if (tracks) {
    const lyrics = tracks.map((t) => t.lyrics || t.prompt).find((x) => typeof x === 'string' && x.length > 20) || '';
    return { urls: httpUrls(tracks.map((t) => t.audio_url || t.audioUrl)), text: lyrics };
  }
  const main = httpUrls(r.resultUrls, r.result_urls, r.data?.result_urls, r.data?.resultUrls, r.info?.resultUrls, r.fullResultUrls, r.resultUrl, r.videoUrl, r.imageUrl, r.audioUrl);
  if (main.length) return { urls: [...new Set(main)] };
  return { urls: [...new Set(httpUrls(r.originUrls, r.origin_urls, r.data?.origin_urls, r.info?.originUrls))] };
}

async function createTask(req) {
  const data = await call('POST', '/api/v1/jobs/createTask', { model: req.model, input: req.input });
  const taskId = data?.taskId || data?.task_id;
  if (!taskId) throw new Error('لم يُرجع kie.ai رقم المهمة');
  return taskId;
}

const safeUsd = (fn) => {
  try {
    const v = fn();
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
};

export async function sendKieTask(ad, values, ctx = {}) {
  if (!ad) throw new Error('هذا النموذج غير متوفر في kie.ai');
  const sup = ad.supports ? ad.supports(values) : { ok: true };
  if (sup.ok === false) throw new Error(`kie.ai: ${sup.why || 'إعداد غير مدعوم'}`);
  const req = ad.build(values, ctx);
  const taskId = await createTask(req);
  return { taskId, model: req.model, taskType: req.model, input: stripDataUris(req.input), estUsd: safeUsd(() => ad.price(values)) };
}

// الطلب الذي سيُرسل (بدون تنفيذ) — للاختبار
export function previewKie(ad, values, ctx = {}) {
  if (!ad) throw new Error('هذا النموذج غير متوفر في kie.ai');
  return { provider: 'kie', supports: ad.supports ? ad.supports(values) : { ok: true }, usd: safeUsd(() => ad.price(values)), ...ad.build(values, ctx) };
}

async function refreshKie(item) {
  const d = await call('GET', `/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(item.taskId)}`);
  const state = String(d?.state || '').toLowerCase();
  // التكلفة الفعلية من kie (صفر للمهام الفاشلة)، وإلا السعر المحسوب من إعدادات المهمة
  const credits = Number(d?.creditsConsumed);
  if (credits > 0) upsertItem({ id: item.id, cost: credits * CREDIT_USD, costEstimated: false });
  if (state === 'success') {
    const { urls, text } = collectResult(d);
    if (!urls.length) return failItem(item, 'اكتملت المهمة لكن بدون ملفات ناتجة');
    if (!(credits > 0) && item.estUsd) upsertItem({ id: item.id, cost: item.estUsd, costEstimated: true });
    return storeOutputs(item, urls.map((url) => ({ url, type: typeFromUrl(url, item.kind || '') })), text || '');
  }
  if (state === 'fail') return failItem(item, explainError(String(d.failMsg || (d.failCode ? `رمز الخطأ ${d.failCode}` : 'فشلت المهمة')), item));
  return upsertItem({ id: item.id, progress: typeof d?.progress === 'number' ? d.progress : item.progress });
}
registerRefresher('kie', refreshKie);

// ---------- المحوّلات ----------
const num = (v, d) => (v !== '' && v != null && Number.isFinite(Number(v)) ? Number(v) : d);
const clampInt = (v, a, b) => Math.max(a, Math.min(b, Math.round(v)));
const list = (...v) => v.flat().filter((x) => typeof x === 'string' && x.trim());
const cut = (s, n) => String(s || '').slice(0, n);
const OK = { ok: true };
const no = (why) => ({ ok: false, why });
const TALK_PROMPT = 'The person speaks naturally to the camera with an expressive face and subtle head movement.';

// Kling: 3.0 (بداية + نهاية، صوت اختياري) · 3.0 Turbo · 2.6
function kling(i2v) {
  const dur = (v) => num(v.duration_a ?? v.duration, 5);
  return {
    label: 'Kling',
    supports(v) {
      const ver = v.version || '3.0';
      if (ver === '3.0') return OK;
      if (ver === '3.0-turbo' || ver === '2.6') return i2v && v.image_tail_url ? no(`Kling ${ver} في kie.ai بدون صورة نهاية`) : OK;
      return no(`Kling ${ver} غير متوفر في kie.ai`);
    },
    price(v) {
      const ver = v.version || '3.0';
      const pro = v.mode === 'pro';
      if (ver === '3.0') return dur(v) * (v.enable_audio ? (pro ? 0.135 : 0.1) : pro ? 0.09 : 0.07);
      if (ver === '3.0-turbo') return dur(v) * (pro ? 0.1125 : 0.09);
      if (ver === '2.6') return (num(v.duration_d, 5) >= 10 ? 0.55 : 0.275) * (v.enable_audio ? 2 : 1);
      return null;
    },
    build(v) {
      const ver = v.version || '3.0';
      const prompt = cut(v.prompt, 2500);
      if (ver === '3.0') {
        const input = { prompt, sound: !!v.enable_audio, duration: String(clampInt(dur(v), 3, 15)), mode: v.mode === 'pro' ? 'pro' : 'std', multi_shots: false };
        if (i2v) input.image_urls = list(v.image_url, v.image_tail_url);
        if (v.aspect_ratio) input.aspect_ratio = v.aspect_ratio;
        return { model: 'kling-3.0/video', input };
      }
      if (ver === '3.0-turbo') {
        const input = { prompt, duration: String(clampInt(dur(v), 3, 15)), resolution: v.mode === 'pro' ? '1080p' : '720p' };
        if (i2v) return { model: 'kling/v3-turbo-image-to-video', input: { ...input, image_urls: list(v.image_url) } };
        return { model: 'kling/v3-turbo-text-to-video', input: { ...input, aspect_ratio: v.aspect_ratio || '16:9' } };
      }
      const input = { prompt, sound: !!v.enable_audio, duration: num(v.duration_d, 5) >= 10 ? '10' : '5' };
      if (i2v) return { model: 'kling-2.6/image-to-video', input: { ...input, image_urls: list(v.image_url) } };
      return { model: 'kling-2.6/text-to-video', input: { ...input, aspect_ratio: v.aspect_ratio || '16:9' } };
    },
  };
}

// Seedance: 2.0 / Fast / Mini / 2.5 — البداية والنهاية والمراجع أوضاع منفصلة لا تُجمع
const SEED_MODEL = { 'seedance-2': 'bytedance/seedance-2', 'seedance-2-fast': 'bytedance/seedance-2-fast', 'seedance-2-mini': 'bytedance/seedance-2-mini' };
// السعر بالثانية: [بدون فيديو مرجعي، مع فيديو مرجعي]
const SEED_RATE = {
  'bytedance/seedance-2': { '480p': [0.095, 0.057], '720p': [0.205, 0.125], '1080p': [0.51, 0.31] },
  'bytedance/seedance-2-fast': { '480p': [0.059, 0.034], '720p': [0.124, 0.075] },
  'bytedance/seedance-2-mini': { '480p': [0.019, 0.012], '720p': [0.041, 0.025] },
  'bytedance/seedance-2-5': { '480p': [0.14, 0.085], '720p': [0.315, 0.19], '1080p': [0.79, 0.475] },
};
function seedance(kind) {
  const modelOf = (v) => (kind === 's25' ? (v.variant === 'lr' ? null : 'bytedance/seedance-2-5') : SEED_MODEL[v.variant || 'seedance-2-fast'] || null);
  const maxDur = kind === 's25' ? 30 : 15;
  return {
    label: 'Seedance',
    // صفحة النموذج في kie.ai تذكر دعم الوجوه البشرية الواقعية (PiAPI يرفضها)
    faces: true,
    supports(v) {
      const m = modelOf(v);
      if (!m) return no('النسخة الأقل قيوداً متوفرة في PiAPI فقط');
      if (!SEED_RATE[m][v.resolution || '720p']) return no(`دقة ${v.resolution} غير متوفرة لهذه النسخة في kie.ai`);
      if (kind === 'i2v' && list(v.image_urls).length > 2) return no('صورتان كحد أقصى (بداية ونهاية)');
      return OK;
    },
    price(v) {
      const [plain, withVideo] = SEED_RATE[modelOf(v)]?.[v.resolution || '720p'] || [];
      const d = num(v.duration, 5);
      const vids = list(v.video_urls).length;
      // مع فيديو مرجعي: السعر × (مدة الفيديو المرجعي + مدة الناتج)
      if (vids && withVideo) return withVideo * (d + num(v._videoSeconds, Math.min(15, vids * 5)));
      return plain * d;
    },
    build(v) {
      const input = { prompt: cut(v.prompt, 20000), generate_audio: v.audio !== false, resolution: v.resolution || '720p', duration: clampInt(num(v.duration, 5), 4, maxDur) };
      const ar = v.aspect_ratio === 'auto' ? 'adaptive' : v.aspect_ratio;
      if (ar) input.aspect_ratio = ar;
      if (kind === 'i2v') {
        const [first, last] = list(v.image_urls);
        input.first_frame_url = first;
        if (last) input.last_frame_url = last;
      }
      if (kind === 'ref' || kind === 's25') {
        const imgs = list(v.image_urls);
        const vids = list(v.video_urls);
        const auds = list(v.audio_urls);
        if (imgs.length) input.reference_image_urls = imgs;
        if (vids.length) input.reference_video_urls = vids;
        if (auds.length) input.reference_audio_urls = auds;
      }
      return { model: modelOf(v), input };
    },
  };
}

// Veo 3.1 (الصوت دائماً مفعّل في kie.ai)
const VEO_TIER = { '3.1-fast': 'veo3_fast', '3.1': 'veo3' };
const VEO_PRICE = { veo3_fast: { '720p': 0.3, '1080p': 0.325 }, veo3: { '720p': 1.25, '1080p': 1.275 } };
function veo(i2v) {
  const tier = (v) => VEO_TIER[v.variant || '3.1-fast'];
  return {
    label: 'Veo 3.1',
    supports(v) {
      if (!tier(v)) return no('Veo 3 القديم متوفر في PiAPI فقط');
      const refs = list(v.reference_image_urls);
      if (i2v && refs.length && v.image_url) return no('kie.ai لا يجمع صورة البداية مع صور المرجع');
      if (i2v && refs.length && tier(v) !== 'veo3_fast') return no('صور المرجع مع Veo 3.1 Fast فقط في kie.ai');
      return OK;
    },
    price: (v) => VEO_PRICE[tier(v)]?.[v.resolution || '720p'] ?? null,
    build(v) {
      const input = { prompt: v.prompt, model: tier(v), aspect_ratio: v.aspect_ratio || (i2v ? 'Auto' : '16:9'), resolution: v.resolution || '720p', duration: num(String(v.duration || '8').replace(/s$/, ''), 8) };
      if (!i2v) return { model: 'veo-3-1', input: { ...input, generation_type: 'TEXT_2_VIDEO' } };
      const refs = list(v.reference_image_urls);
      if (refs.length && !v.image_url) return { model: 'veo-3-1', input: { ...input, generation_type: 'REFERENCE_2_VIDEO', image_urls: refs.slice(0, 3), duration: 8 } };
      return { model: 'veo-3-1', input: { ...input, generation_type: 'FIRST_AND_LAST_FRAMES_2_VIDEO', image_urls: list(v.image_url, v.tail_image_url) } };
    },
  };
}

// Seedream 5 Lite / Pro
const SEEDREAM_AR = ['1:1', '4:3', '3:4', '16:9', '9:16', '2:3', '3:2', '21:9'];
function seedream(pro) {
  return {
    label: pro ? 'Seedream 5 Pro' : 'Seedream 5 Lite',
    supports(v) {
      if (v.variant === 'lr') return no('النسخة الأقل قيوداً متوفرة في PiAPI فقط');
      if (v.aspect_ratio && !SEEDREAM_AR.includes(v.aspect_ratio)) return no(`المقاس ${v.aspect_ratio} غير متوفر في kie.ai`);
      if (list(v.image_urls).length > (pro ? 10 : 14)) return no(`حتى ${pro ? 10 : 14} صور في kie.ai`);
      return OK;
    },
    price: (v) => (pro ? (v.size === '2K' ? 0.07 : 0.035) + Math.max(0, list(v.image_urls).length - 1) * 0.0025 : 0.0275),
    build(v) {
      const imgs = list(v.image_urls);
      const quality = pro ? (v.size === '2K' ? 'high' : 'basic') : v.size === '3K' ? 'high' : 'basic';
      const input = { prompt: cut(v.prompt, 2995), aspect_ratio: v.aspect_ratio || '1:1', quality, output_format: v.output_format === 'png' ? 'png' : 'jpeg' };
      const base = pro ? 'seedream/5-pro' : 'seedream/5-lite';
      return imgs.length ? { model: `${base}-image-to-image`, input: { ...input, image_urls: imgs } } : { model: `${base}-text-to-image`, input };
    },
  };
}

// GPT Image 2 (المقاس من الأبعاد)
const GPT_AR = { '1024x1024': '1:1', '1024x1536': '2:3', '1536x1024': '3:2' };
const gptOnly2 = (v) => ((v.gmodel || 'gpt-image-2') === 'gpt-image-2' ? OK : no(`${v.gmodel} متوفر في PiAPI فقط`));

// Suno V6: كل طلب يعطي نسختين
const suno = (build) => ({ label: 'Suno V6', price: () => 0.06, build: (v) => ({ model: 'ai-music-api/generate', input: build(v) }) });
// ElevenLabs: السعر لكل 1000 حرف
const perChars = (v, rate) => (Math.max(1, String(v.text || '').length) / 1000) * rate;

export const KIE_ADAPTERS = {
  'kling/t2v': kling(false),
  'kling/i2v': kling(true),
  'kling/turbo': {
    label: 'Kling 2.5 Turbo Pro',
    supports: (v) => (v.end_image_url && !v.start_image_url ? no('صورة النهاية تحتاج صورة بداية') : OK),
    price: (v) => (num(v.duration, 5) >= 10 ? 0.42 : 0.21),
    build(v) {
      const input = { prompt: cut(v.prompt, 2500), duration: num(v.duration, 5) >= 10 ? '10' : '5' };
      if (v.negative_prompt) input.negative_prompt = cut(v.negative_prompt, 2496);
      if (v.start_image_url) return { model: 'kling/v2-5-turbo-image-to-video-pro', input: { ...input, image_url: v.start_image_url, ...(v.end_image_url ? { tail_image_url: v.end_image_url } : {}) } };
      return { model: 'kling/v2-5-turbo-text-to-video-pro', input: { ...input, aspect_ratio: v.aspect_ratio || '16:9' } };
    },
  },
  'kling-avatar/avatar': {
    label: 'Kling AI Avatar',
    price: (v) => num(v._audioSeconds, 8) * (v.mode === 'pro' ? 0.08 : 0.04),
    build: (v) => ({ model: v.mode === 'pro' ? 'kling/ai-avatar-pro' : 'kling/ai-avatar-standard', input: { image_url: v.image_url, audio_url: v.local_dubbing_url, prompt: cut(v.prompt, 5000) || TALK_PROMPT } }),
  },
  'omnihuman/omni': {
    label: 'OmniHuman 1.5',
    price: (v) => num(v._audioSeconds, 8) * 0.135,
    build: (v) => ({
      model: 'omnihuman-1-5',
      input: { image_url: v.image_url, audio_url: v.audio_url, pe_fast_mode: !!v.fast_mode, ...(v.prompt ? { prompt: cut(v.prompt, 300) } : {}), ...(Number.isInteger(num(v.seed, NaN)) ? { seed: num(v.seed) } : {}) },
    }),
  },
  'seedance/s2-t2v': seedance('t2v'),
  'seedance/s2-i2v': seedance('i2v'),
  'seedance/s2-ref': seedance('ref'),
  'seedance/s25': seedance('s25'),
  'veo/t2v': veo(false),
  'veo/i2v': veo(true),
  'hailuo/i2v': {
    label: 'Hailuo 2.3',
    supports: (v) => (num(v.resolution, 768) === 1080 && num(v.duration, 6) >= 10 ? no('10 ثوانٍ غير متاحة بدقة 1080') : OK),
    price(v) {
      const hd = num(v.resolution, 768) === 1080;
      const ten = num(v.duration, 6) >= 10;
      return v.model === 'v2.3-fast' ? (hd || ten ? 0.25 : 0.15) : hd ? 0.4 : ten ? 0.45 : 0.225;
    },
    build: (v) => ({
      model: v.model === 'v2.3-fast' ? 'hailuo/2-3-image-to-video-standard' : 'hailuo/2-3-image-to-video-pro',
      input: { prompt: cut(v.prompt, 5000), image_url: v.image_url, duration: num(v.duration, 6) >= 10 ? '10' : '6', resolution: num(v.resolution, 768) === 1080 ? '1080P' : '768P' },
    }),
  },
  'wan/i2v': {
    label: 'Wan 2.6',
    supports: (v) => (v.audio_url ? no('kie.ai لا يقبل صوتاً مخصصاً لـ Wan') : OK),
    price: (v) => ([10, 15].includes(num(v.duration, 5)) ? num(v.duration, 5) / 5 : 1) * (String(v.resolution).toUpperCase() === '1080P' ? 0.525 : 0.35),
    build: (v) => ({
      model: 'wan/2-6-image-to-video',
      input: { prompt: cut(v.prompt, 5000), image_urls: list(v.image), duration: String([10, 15].includes(num(v.duration, 5)) ? num(v.duration, 5) : 5), resolution: String(v.resolution || '720P').toUpperCase() === '1080P' ? '1080p' : '720p', multi_shots: v.shot_type === 'multi' },
    }),
  },
  'nano-banana/nb2': {
    label: 'Nano Banana 2',
    supports: (v) => (list(v.image_urls).length > 10 ? no('kie.ai يقبل حتى 10 صور') : OK),
    price: (v) => ({ '2K': 0.06, '4K': 0.09 })[v.resolution] ?? 0.04,
    build: (v) => ({
      model: 'nano-banana-2',
      input: { prompt: v.prompt, ...(list(v.image_urls).length ? { image_input: list(v.image_urls) } : {}), aspect_ratio: v.aspect_ratio || 'auto', resolution: v.resolution || '1K', output_format: v.output_format === 'png' || v.output_format === 'webp' ? 'png' : 'jpg' },
    }),
  },
  'nano-banana/nb-pro': {
    label: 'Nano Banana Pro',
    supports: (v) => (list(v.image_urls).length > 8 ? no('kie.ai يقبل حتى 8 صور') : OK),
    price: (v) => (v.resolution === '4K' ? 0.12 : 0.09),
    build: (v) => ({
      model: 'nano-banana-pro',
      input: { prompt: v.prompt, ...(list(v.image_urls).length ? { image_input: list(v.image_urls) } : {}), aspect_ratio: v.aspect_ratio || '1:1', resolution: v.resolution || '1K', output_format: v.output_format === 'png' ? 'png' : 'jpg' },
    }),
  },
  'gpt-image/generate': {
    label: 'GPT Image 2',
    supports: gptOnly2,
    price: () => 0.03,
    build: (v) => ({ model: 'gpt-image-2-text-to-image', input: { prompt: v.prompt, aspect_ratio: GPT_AR[v.size] || '1:1', resolution: '1K' } }),
  },
  'gpt-image/edit': {
    label: 'GPT Image 2',
    supports: (v) => (v.mask ? no('القناع غير مدعوم في kie.ai') : list(v.images).length > 16 ? no('حتى 16 صورة في kie.ai') : gptOnly2(v)),
    price: () => 0.03,
    build: (v) => ({ model: 'gpt-image-2-image-to-image', input: { prompt: v.prompt, input_urls: list(v.images), aspect_ratio: GPT_AR[v.size] || 'auto', resolution: '1K' } }),
  },
  'seedream/lite': seedream(false),
  'seedream/pro': seedream(true),

  // ---------- نماذج متوفرة في kie.ai فقط ----------
  'suno/lyrics': suno((v) => ({
    custom_mode: true, instrumental: false, model: v.model || 'V6', title: cut(v.title || 'أغنية جديدة', 80), lyrics: cut(v.lyrics, 5000),
    ...(v.style ? { style: cut(v.style, 1000) } : {}), ...(v.negative_tags ? { negative_tags: v.negative_tags } : {}), ...(v.vocal_gender ? { vocal_gender: v.vocal_gender } : {}),
  })),
  // الوضع المبسّط يحتاج أسلوباً أو كلمات بجانب الفكرة
  'suno/describe': suno((v) => ({ custom_mode: false, instrumental: false, model: v.model || 'V6', prompt: cut(v.prompt, 3000), style: cut(v.style || v.prompt, 1000) })),
  'suno/instrumental': suno((v) => ({
    custom_mode: true, instrumental: true, model: v.model || 'V6', title: cut(v.title || 'موسيقى', 80), style: cut(v.prompt, 1000),
    ...(num(v.duration, 0) >= 10 ? { duration: clampInt(num(v.duration), 10, 360) } : {}),
  })),
  'elevenlabs/v3': {
    label: 'ElevenLabs v3',
    price: (v) => perChars(v, 0.07),
    build: (v) => ({ model: 'elevenlabs/text-to-dialogue-v3', input: { dialogue: [{ text: cut(v.text, 5000), voice: v.voice }], stability: num(v.stability, 0.5), ...(v.language_code ? { language_code: v.language_code } : {}) } }),
  },
  'elevenlabs/v2': {
    label: 'ElevenLabs Multilingual v2',
    price: (v) => perChars(v, 0.06),
    build: (v) => ({
      model: 'elevenlabs/text-to-speech-multilingual-v2',
      input: { text: cut(v.text, 5000), voice: v.voice, stability: num(v.stability, 0.5), similarity_boost: num(v.similarity_boost, 0.75), style: num(v.style, 0), speed: num(v.speed, 1) },
    }),
  },
  'infinitalk/talk': {
    label: 'InfiniteTalk',
    supports: (v) => (num(v._audioSeconds, 0) > 15 ? no('الصوت أطول من 15 ثانية') : OK),
    price: (v) => num(v._audioSeconds, 8) * (v.resolution === '480p' ? 0.015 : 0.06),
    build: (v) => ({ model: 'infinitalk/from-audio', input: { image_url: v.image_url, audio_url: v.audio_url, prompt: cut(v.prompt, 5000) || TALK_PROMPT, resolution: v.resolution === '480p' ? '480p' : '720p' } }),
  },
  'volc-lipsync/lipsync': {
    label: 'Volcengine Lip Sync',
    // طول الناتج = طول الصوت
    price: (v) => num(v._audioSeconds ?? v._videoSeconds, 8) * 0.04,
    build: (v) => ({ model: 'volcengine/video-to-video-lip-sync', input: { mode: v.mode === 'lite' ? 'lite' : 'basic', video_url: v.video_url, audio_url: v.audio_url } }),
  },
};
