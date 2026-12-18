import { MUSE_MODEL, museBody, submitMuse } from './muse-video.js';
// محرك الكتالوج: يحوّل قيم النماذج إلى طلبات kie.ai/PiAPI/OpenRouter ويختار النموذج المناسب لكل دور
import { FAMILIES, ROLE_DEFAULTS } from './models.js';
import { getSettings } from './store.js';
import { listModels, generateImage } from './openrouter.js';
import { sendPiapiTask, createGptTask, addItem, upsertItem, storeOutputs, getItem, setFailHook } from './piapi.js';
import { isLocalRef, toDataUri, uploadLocal, uploadDataUri, expiredLocal, isImageFile, canHost, PLAN_MSG } from './upload.js';
import { hostImageViaPiapi } from './rehost.js';
import { speakToLibrary } from './voice.js';
import { chooseProvider, providerName, reportFailure, kieAdapter, routable } from './router.js';
import { sendKieTask, previewKie } from './kie.js';

// استضافة الصور المحلية تلقائياً للنماذج التي تحتاج روابط عندما تمنع الخطة الرفع
const rehostOn = () => getSettings().rehostImages !== false;

// ---------- تجهيز الملفات المرجعية حسب ما يقبله كل نموذج ----------
// b64: يقبل الملف مباشرة (data URI) · url: يحتاج رابطاً عاماً · local: يُقرأ من القرص (GPT Image) · try: غير مؤكد
const MEDIA_TYPES = ['image', 'images', 'video', 'videos', 'audio', 'audios'];
function refMode(fam, mode, field) {
  if ((mode.provider || fam.provider) === 'openrouter') return 'b64';
  if (mode.provider === 'piapi-gpt') return 'local';
  if (field.b64 ?? mode.b64 ?? fam.b64) return 'b64';
  if (field.urlOnly ?? mode.urlOnly ?? fam.urlOnly) return 'url';
  return 'try';
}

// المسار المحلي للقيمة إن كانت ملفاً محلياً أو رابطاً عاماً منتهياً نملك نسخته
function localOf(v) {
  if (isLocalRef(v)) return v;
  if (typeof v === 'string' && /^https?:\/\//.test(v)) return expiredLocal(v);
  return null;
}

async function resolveRef(v, how, famName) {
  if (how === 'url' && typeof v === 'string' && v.startsWith('data:')) return uploadDataUri(v);
  const local = localOf(v);
  if (!local) return v;
  if (how === 'local') return local;
  if (how === 'b64') return toDataUri(local);
  try {
    return await uploadLocal(local);
  } catch (e) {
    if (how === 'url' && e.message === PLAN_MSG && isImageFile(local) && rehostOn()) {
      return hostImageViaPiapi(local);
    }
    if (how === 'url') {
      const kind = isImageFile(local) ? '' : ' (الاستضافة التلقائية للصور فقط — الفيديو والصوت يحتاجان رابطاً عاماً)';
      throw new Error(`${famName} يحتاج رابطاً عاماً للملف المرجعي، و${e.message === PLAN_MSG ? PLAN_MSG : `تعذّر رفعه (${e.message})`}${kind}. الحلول: استخدم نموذجاً يقبل الملفات مباشرة (عليه علامة 💾)، أو الصق رابطاً عاماً للملف، أو استخدم ناتجاً من المكتبة (روابطه عامة لمدة 3 أيام).`);
    }
    // نموذج غير مؤكد: نجرب إرسال الملف مباشرة
    return toDataUri(local);
  }
}

// forceHow = 'url' لمزوّد يحتاج روابط عامة لكل الملفات (kie.ai)
async function resolveMediaValues(fam, mode, values, forceHow) {
  const out = { ...values };
  for (const f of mode.fields || []) {
    if (!MEDIA_TYPES.includes(f.type) || out[f.key] == null || out[f.key] === '') continue;
    const how = forceHow || refMode(fam, mode, f);
    out[f.key] = Array.isArray(out[f.key])
      ? await Promise.all(out[f.key].map((v) => resolveRef(v, how, fam.name)))
      : await resolveRef(out[f.key], how, fam.name);
  }
  return out;
}

// هل الطلب يحتوي ملفات محلية لا يمكن إرسالها لنماذج الروابط فقط عند منع الرفع
// (الصور تُستضاف تلقائياً إن كانت الاستضافة مفعّلة، فلا تُحسب)
function hasLocalRefs(params) {
  const unsendable = (x) => {
    const local = localOf(x);
    return local && !canHost() && !(isImageFile(local) && rehostOn());
  };
  return Object.values(params || {}).some((v) => (Array.isArray(v) ? v.some(unsendable) : unsendable(v)));
}

// ---------- نماذج الصور من OpenRouter تُضاف ديناميكياً ----------
async function openrouterFamilies() {
  let models = [];
  try {
    models = await listModels();
  } catch {
    return [];
  }
  const imgs = models.filter((m) => m.output.includes('image') && !m.id.startsWith('openrouter/'));
  if (!imgs.length) return [];
  const modes = imgs.map((m) => ({
    id: m.id,
    label: m.name.replace(/^[^:]+:\s*/, ''),
    provider: 'openrouter',
    model: m.id,
    roles: ['t2i', 'edit'],
    price: m.free ? 'مجاني' : `~$${m.completionPrice.toFixed(2)} لكل مليون توكن ناتج`,
    fields: [
      { key: 'prompt', label: 'الوصف', type: 'textarea', required: true, as: 'prompt' },
      { key: 'images', label: 'صور مرجعية / للتعديل (اختياري)', type: 'images', max: 6, as: 'images', ordered: true },
      { key: 'aspect_ratio', label: 'المقاس', type: 'select', options: ['1:1', '4:5', '3:4', '9:16', '16:9', '2:3', '3:2', '21:9'], default: '1:1', as: 'aspect' },
    ],
  }));
  return [
    {
      id: 'openrouter-image',
      name: 'صور OpenRouter',
      category: 'image',
      provider: 'openrouter',
      b64: true,
      desc: 'Gemini Image / GPT Image عبر رصيد OpenRouter — ممتازة للتعديل ودمج الصور، وتقبل ملفاتك مباشرة.',
      badge: 'OpenRouter',
      modes,
    },
  ];
}

export async function allFamilies() {
  return [...FAMILIES, ...(await openrouterFamilies())];
}

export async function publicCatalog() {
  return { families: await allFamilies() };
}

async function findMode(familyId, modeId) {
  const fams = await allFamilies();
  const fam = fams.find((f) => f.id === familyId);
  if (!fam) throw new Error(`النموذج غير موجود: ${familyId}`);
  const mode = fam.modes.find((m) => m.id === modeId) || fam.modes[0];
  return { fam, mode };
}

function visible(field, values) {
  if (!field.showIf) return true;
  return Object.entries(field.showIf).every(([k, v]) => (Array.isArray(v) ? v.includes(values[k]) : values[k] === v));
}

const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

// المسار مثل input.control_net_settings.0.control_image — الأرقام تنشئ مصفوفات
function setPath(obj, p, value) {
  const keys = p.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    cur[keys[i]] ??= /^\d+$/.test(keys[i + 1]) ? [] : {};
    cur = cur[keys[i]];
  }
  cur[keys[keys.length - 1]] = value;
}

function getPath(obj, p) {
  return p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function deepMerge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? deepMerge(out[k] || {}, v) : v;
  }
  return out;
}

const SIZE_BY_RATIO = {
  '1:1': [1024, 1024], '4:5': [896, 1120], '5:4': [1120, 896], '3:4': [896, 1184], '2:3': [832, 1248], '9:16': [768, 1344],
  '16:9': [1344, 768], '3:2': [1248, 832], '4:3': [1184, 896], '21:9': [1536, 640],
};

// عرض/ارتفاع من المقاس مع حد أقصى للضلع الأطول (مضاعفات 64)
function sizeFor(ratio, max) {
  let [w, h] = SIZE_BY_RATIO[ratio] || SIZE_BY_RATIO['1:1'];
  const scale = Math.min(1, max / Math.max(w, h));
  w = Math.max(64, Math.floor((w * scale) / 64) * 64);
  h = Math.max(64, Math.floor((h * scale) / 64) * 64);
  return [w, h];
}

function transform(field, v) {
  if (field.type === 'number' || field.type === 'slider') return Number(v);
  if (field.transform === 'array') return Array.isArray(v) ? v : [v];
  if (field.transform === 'csv') return String(v).split(',').map((s) => s.trim()).filter(Boolean);
  if (field.transform === 'int') return parseInt(v, 10);
  return v;
}

function optionOf(field, v) {
  return (field.options || []).find((o) => typeof o === 'object' && o.value === v);
}

export function buildBody(mode, values) {
  // نسخة عميقة من القيم الثابتة حتى لا يتغير تعريف النموذج بين الطلبات
  const body = deepMerge({ model: mode.model, task_type: mode.task_type, input: {} }, structuredClone(mode.fixed || {}));
  for (const f of mode.fields || []) {
    if (!visible(f, values) || f.uiOnly) continue;
    let v = values[f.key];
    if (isEmpty(v) && f.default !== undefined) v = f.default;
    if (isEmpty(v)) continue;
    if (f.type === 'toggle' && v === false && f.omitIfFalse) continue;
    // خيار يغيّر النموذج أو نوع المهمة (مثل الإصدارات والأوضاع)
    const opt = optionOf(f, v);
    if (opt?.set) for (const [p, val] of Object.entries(opt.set)) setPath(body, p, val);
    if (f.setOnly) continue;
    if (f.as === 'aspect' && mode.sizeFromAspect) {
      const [w, h] = sizeFor(v, mode.sizeFromAspect.max || 1344);
      setPath(body, 'input.width', w);
      setPath(body, 'input.height', h);
      continue;
    }
    const p = f.path || `input.${f.key}`;
    // تسلسل صور مرتبة: الأولى بداية، الأخيرة نهاية، والوسطى إطارات مفتاحية بالترتيب
    if (f.sequence) {
      const list = Array.isArray(v) ? v : [v];
      setPath(body, f.sequence.first, list[0]);
      if (list.length > 1) setPath(body, f.sequence.last, list[list.length - 1]);
      if (list.length > 2) setPath(body, f.sequence.middle, list.slice(1, -1));
      continue;
    }
    // حقول تُرسل كمصفوفة كائنات، مثل lora_settings و references
    if (f.wrap) {
      const arr = getPath(body, p) || [];
      for (const item of Array.isArray(v) ? v : [v]) {
        // الملفات المباشرة (data URI) تُرسل في حقل base64 إن كان للنموذج حقل خاص بها
        const key = typeof item === 'string' && item.startsWith('data:') && f.wrapB64 ? f.wrapB64 : f.wrap;
        arr.push({ [key]: item, ...(f.wrapExtra || {}) });
      }
      setPath(body, p, arr);
      continue;
    }
    setPath(body, p, transform(f, v));
  }
  // وضع الخدمة: public = الدفع حسب الاستخدام من رصيد PiAPI (مطلوب لبعض النماذج)
  const serviceMode = getSettings().serviceMode || 'public';
  if (serviceMode !== 'auto') body.config = { ...(body.config || {}), service_mode: serviceMode };
  if (!Object.keys(body.config || {}).length) delete body.config;
  return body;
}

function missing(mode, values) {
  return (mode.fields || []).filter((f) => f.required && visible(f, values) && isEmpty(values[f.key]) && f.default === undefined);
}

const CATEGORY_KIND = { image: 'image', video: 'video', audio: 'audio', lipsync: 'video', tools: 'image' };

// ---------- الإرسال للمزوّد المختار ----------
async function sendPiapi(fam, mode, rawValues) {
  // الملفات المحلية تُرسل مباشرة أو كرابط عام حسب ما يقبله النموذج
  const values = await resolveMediaValues(fam, mode, rawValues);
  // GPT Image له واجهة غير متزامنة خاصة لكن تُتابَع مثل باقي مهام PiAPI
  if (mode.provider === 'piapi-gpt') {
    const gmodel = values.gmodel || 'gpt-image-2';
    return sendPiapiTask(
      { model: gmodel, task_type: mode.gpt === 'edit' ? 'gpt-image-edit' : 'gpt-image-generation', input: { prompt: values.prompt, size: values.size } },
      () => createGptTask({ edit: mode.gpt === 'edit', model: gmodel, prompt: values.prompt, size: values.size, quality: gmodel === 'gpt-image-2' ? 'medium' : values.quality, images: values.images || [], mask: values.mask || undefined })
    );
  }
  return sendPiapiTask(buildBody(mode, values));
}

async function sendTo(provider, fam, mode, rawValues) {
  if (provider === 'kie') return sendKieTask(kieAdapter(fam, mode), await resolveMediaValues(fam, mode, rawValues, 'url'), { fam, mode });
  return sendPiapi(fam, mode, rawValues);
}

const routeInfo = (r) => ({ provider: r.chosen.provider, reason: r.reason, usd: r.chosen.usd, options: r.options.map((o) => ({ provider: o.provider, ok: o.ok, usd: o.usd })) });
const nowIso = () => new Date().toISOString();
const combined = (attempts) => attempts.map((a) => `${providerName(a.provider)}: ${a.error}`).join(' · ');

// يرسل للمزوّد المختار؛ إن رُفض الإرسال (رصيد، مفتاح، عطل، ميزة) يجرب الآخر تلقائياً على نفس العنصر
async function dispatch(item, fam, mode, rawValues, route, attempts = []) {
  let r = route;
  const tried = attempts.map((a) => a.provider);
  for (;;) {
    const p = r.chosen.provider;
    try {
      const sent = await sendTo(p, fam, mode, rawValues);
      return upsertItem({ id: item.id, ...sent, source: p, status: 'processing', error: '', progress: 0, attempts, route: routeInfo(r), sentAt: nowIso() });
    } catch (e) {
      const kind = reportFailure(p, e.message);
      attempts = [...attempts, { provider: p, error: e.message, at: nowIso() }];
      tried.push(p);
      const next = kind === 'moderation' || item.forceProvider ? null : chooseProvider(fam, mode, rawValues, { exclude: tried });
      if (!next?.chosen) {
        const error = attempts.length > 1 ? combined(attempts) : e.message;
        upsertItem({ id: item.id, status: 'failed', error, attempts });
        throw new Error(error);
      }
      r = next;
    }
  }
}

// فشل المهمة بعد قبولها: نعيدها عند المزوّد الآخر على نفس العنصر (إلا رفض المحتوى أو اختيار يدوي)
async function failover(item, error) {
  if (!item.familyId || item.forceProvider || !['kie', 'piapi'].includes(item.source)) return false;
  const { fam, mode } = await findMode(item.familyId, item.modeId);
  // رفض المحتوى يتكرر غالباً عند الآخر، إلا رفض الوجوه الواقعية في PiAPI لنموذج يقبلها في kie.ai
  const facesElsewhere = item.source === 'piapi' && fam.noRealFaces && kieAdapter(fam, mode)?.faces;
  if (reportFailure(item.source, error) === 'moderation' && !facesElsewhere) return false;
  const attempts = [...(item.attempts || []), { provider: item.source, error, at: nowIso() }];
  const r = chooseProvider(fam, mode, item.values || {}, { exclude: attempts.map((a) => a.provider) });
  if (!r?.chosen) {
    if (attempts.length < 2) return false;
    upsertItem({ id: item.id, status: 'failed', error: combined(attempts), attempts });
    return true;
  }
  upsertItem({ id: item.id, status: 'pending', taskId: '', attempts });
  await dispatch(getItem(item.id), fam, mode, item.values || {}, r, attempts).catch(() => {});
  return true;
}
setFailHook(failover);

// تنفيذ وضع معيّن بقيم جاهزة
export async function runMode(fam, mode, rawValues, opts = {}) {
  const miss = missing(mode, rawValues);
  if (miss.length) throw new Error(`حقول مطلوبة ناقصة لـ ${fam.name}: ${miss.map((f) => f.label).join('، ')}`);
  const values = rawValues;
  const prompt = values.prompt || values.text || values.gpt_description_prompt || values.style || '';
  const common = {
    kind: CATEGORY_KIND[fam.category],
    title: opts.title,
    prompt: String(prompt || ''),
    modelName: `${fam.name}${fam.modes.length > 1 ? ` · ${mode.label}` : ''}`,
    familyId: fam.id,
    modeId: mode.id,
    // نحفظ القيم الأصلية (مسارات محلية وروابط) وليس الملفات المحولة الضخمة — تكفي لإعادة المحاولة
    values: rawValues,
    meta: { category: fam.category, ...(opts.meta || {}) },
  };

  if (mode.model === MUSE_MODEL) {
    if (!getSettings().openrouterKey) throw new Error('مفتاح OpenRouter مطلوب');
    const refs = await Promise.all((values.images || []).map(v => resolveRef(v, 'b64', fam.name)));
    const body = museBody(values, refs);
    const item = addItem({source:'openrouter',model:MUSE_MODEL,...common});
    return submitMuse(item,body);
  }
  if ((mode.provider || fam.provider) === 'openrouter') {
    const item = addItem({ source: 'openrouter', model: mode.model, status: 'processing', ...common });
    const images = await Promise.all((values.images || []).map((v) => resolveRef(v, 'b64', fam.name)));
    generateImage({ model: mode.model, prompt: values.prompt, images, aspectRatio: values.aspect_ratio })
      .then(({ urls, text, cost }) => storeOutputs(item, urls.map((url) => ({ url, type: 'image' })), text).then(() => cost && upsertItem({ id: item.id, cost })))
      .catch((e) => upsertItem({ id: item.id, status: 'failed', error: e.message }));
    return item;
  }

  // التعليق الصوتي العربي عبر OpenRouter
  if (mode.provider === 'openrouter-tts') {
    return speakToLibrary({ text: values.text, voice: values.voice, direction: values.direction, dialect: values.dialect, model: values.model, title: opts.title, meta: common.meta }, { wait: false });
  }

  // kie.ai أو PiAPI حسب الموجّه (أو اختيار المستخدم لهذا الطلب)
  const route = chooseProvider(fam, mode, values, { force: opts.forceProvider });
  if (!route?.chosen) throw new Error(`لا يوجد مزوّد متاح لـ ${fam.name} — ${route?.reason || ''}`);
  const item = addItem({ source: route.chosen.provider, status: 'pending', ...common, route: routeInfo(route), forceProvider: opts.forceProvider || '' });
  return dispatch(item, fam, mode, values, route);
}

// معاينة الطلب الذي سيُرسل (بدون تنفيذ) — للاختبار وتشخيص الأخطاء
export async function previewRequest({ familyId, modeId, values, provider }) {
  const { fam, mode } = await findMode(familyId, modeId);
  if (provider === 'kie') return previewKie(kieAdapter(fam, mode), values || {}, { fam, mode });
  const resolved = await resolveMediaValues(fam, mode, values || {});
  if ((mode.provider || fam.provider) === 'openrouter' || mode.provider === 'piapi-gpt') return { provider: mode.provider || fam.provider, values: resolved };
  return buildBody(mode, resolved);
}

export async function generate({ familyId, modeId, values, provider }) {
  const { fam, mode } = await findMode(familyId, modeId);
  return runMode(fam, mode, values || {}, { forceProvider: provider && provider !== 'auto' ? provider : undefined });
}

// معاينة المزوّد الذي سيُختار لهذا الطلب وتكلفته على كل مزوّد
export async function routePreview({ familyId, modeId, values, provider }) {
  const { fam, mode } = await findMode(familyId, modeId);
  if (mode.model === MUSE_MODEL) { const ok=!!getSettings().openrouterKey; return {chosen:ok?'openrouter':null,reason:'Meta عبر OpenRouter',options:[{provider:'openrouter',name:'OpenRouter',ok,usd:Number(((Number(values?.duration)||5)*0.08).toFixed(2)),notes:[]}]}; }
  const r = chooseProvider(fam, mode, values || {}, { force: provider && provider !== 'auto' ? provider : undefined });
  if (!r) return { options: [] };
  return { chosen: r.chosen?.provider || null, reason: r.reason || '', options: r.options.map((o) => ({ provider: o.provider, name: providerName(o.provider), ok: o.ok, usd: o.usd == null ? null : Math.round(o.usd * 1000) / 1000, notes: o.notes })) };
}

export async function retryItem(id, provider) {
  const it = getItem(id);
  if (!it?.familyId) throw new Error('لا يمكن إعادة هذه المهمة');
  const { fam, mode } = await findMode(it.familyId, it.modeId);
  return runMode(fam, mode, it.values || {}, { title: it.title, meta: it.meta, forceProvider: provider || it.forceProvider || undefined });
}

// ---------- اختيار النموذج حسب الدور (للمحادثة والمسلسلات) ----------
// نسبة العرض للارتفاع من «16:9» أو «1024x1536»
function ratioOf(v) {
  if (typeof v !== 'string') return null;
  const m = v.match(/^(\d+(?:\.\d+)?)\s*[:x]\s*(\d+(?:\.\d+)?)$/);
  return m ? Number(m[1]) / Number(m[2]) : null;
}

// أقرب خيار متاح للقيمة المطلوبة (مدة أو مقاس)
function nearestOption(options, wanted) {
  const vals = options.map((o) => (typeof o === 'object' ? o.value : o));
  if (vals.includes(wanted)) return wanted;
  if (typeof wanted === 'number') {
    const nums = vals.map((v) => ({ v, n: parseFloat(v) })).filter((x) => !Number.isNaN(x.n));
    if (nums.length) return nums.reduce((a, b) => (Math.abs(b.n - wanted) < Math.abs(a.n - wanted) ? b : a)).v;
  }
  const r = ratioOf(wanted);
  if (r) {
    let best;
    let diff = Infinity;
    for (const v of vals) {
      const vr = ratioOf(v);
      if (vr && Math.abs(vr - r) < diff) {
        diff = Math.abs(vr - r);
        best = v;
      }
    }
    return best;
  }
  return undefined;
}

const MULTI = ['images', 'videos', 'audios'];

function mapParams(mode, params) {
  const values = {};
  for (const f of mode.fields || []) {
    if (f.default !== undefined) values[f.key] = f.default;
    if (!f.as) continue;
    let v;
    switch (f.as) {
      case 'prompt': v = params.prompt; break;
      case 'image': v = params.image || params.images?.[0]; break;
      case 'images': v = params.images?.length ? params.images : params.image ? [params.image] : undefined; break;
      case 'videos': v = params.videos?.length ? params.videos : params.video ? [params.video] : undefined; break;
      case 'audios': v = params.audios?.length ? params.audios : params.audio ? [params.audio] : undefined; break;
      case 'end_image': v = params.end_image; break;
      case 'video': v = params.video; break;
      case 'audio': v = params.audio; break;
      case 'second': v = params.second; break;
      case 'aspect': v = params.aspect_ratio; break;
      case 'duration': v = params.duration ? Number(params.duration) : undefined; break;
      case 'lyrics': v = params.lyrics; break;
      case 'title': v = params.title; break;
      case 'tags': v = params.tags; break;
      case 'text': v = params.text; break;
      case 'instrumental': v = params.instrumental; break;
      case 'voice_image': v = params.voice_image; break;
      default: {
        // صيغة images.N تعني الصورة رقم N من قائمة الصور
        const m = /^images\.(\d+)$/.exec(f.as);
        v = m ? params.images?.[Number(m[1])] : undefined;
      }
    }
    if (isEmpty(v)) continue;
    if (f.type === 'image' && Array.isArray(v)) v = v[0];
    if (MULTI.includes(f.type) && !Array.isArray(v)) v = [v];
    if (MULTI.includes(f.type) && f.max) v = v.slice(0, f.max);
    if (f.type === 'select' && f.options) {
      v = nearestOption(f.options, v);
      if (v === undefined) continue;
    }
    if ((f.type === 'number' || f.type === 'slider') && typeof v === 'number') {
      if (f.min !== undefined) v = Math.max(f.min, v);
      if (f.max !== undefined) v = Math.min(f.max, v);
    }
    values[f.key] = v;
  }
  return values;
}

// هل يستطيع الوضع تنفيذ الطلب بالمدخلات المتوفرة؟
function canRun(mode, params) {
  if ((mode.requires || []).some((p) => !params[p])) return false;
  // وضع لا يدعم مدخلاً معيّناً (مثل استنساخ صوت من عينة)
  if ((mode.rejects || []).some((p) => params[p])) return false;
  const values = mapParams(mode, params);
  return missing(mode, values).length === 0;
}

export async function runRole(role, params, familyId, opts = {}) {
  const { fam, mode, values } = await planRole(role, params, familyId, opts);
  return runMode(fam, mode, values, opts);
}

// اختيار النموذج والقيم بدون تنفيذ (يُستخدم أيضاً للاختبار)
export async function planRole(role, params, familyId, opts = {}) {
  const fams = await allFamilies();
  const candidates = [];
  if (familyId) {
    const fam = fams.find((f) => f.id === familyId);
    if (!fam) throw new Error(`لا يوجد نموذج بالمعرّف ${familyId}`);
    const modes = opts.modeId ? fam.modes.filter((m) => m.id === opts.modeId) : fam.modes;
    const withRole = modes.filter((m) => (m.roles || []).includes(role));
    for (const m of [...withRole, ...modes.filter((x) => !withRole.includes(x))]) candidates.push({ fam, mode: m });
  } else {
    const prefs = [...(getSettings().roles?.[role] ? [getSettings().roles[role]] : []), ...(ROLE_DEFAULTS[role] || [])];
    for (const ref of prefs) {
      // معرّف العائلة لا يحتوي «/» بينما معرّفات أوضاع OpenRouter قد تحتويه
      const cut = ref.indexOf('/');
      const fid = cut < 0 ? ref : ref.slice(0, cut);
      const mid = cut < 0 ? '' : ref.slice(cut + 1);
      const fam = fams.find((f) => f.id === fid);
      const mode = fam?.modes.find((m) => (mid ? m.id === mid : (m.roles || []).includes(role)));
      if (mode) candidates.push({ fam, mode });
    }
    for (const fam of fams) for (const mode of fam.modes) if ((mode.roles || []).includes(role)) candidates.push({ fam, mode });
  }
  // عند تعذّر الاستضافة: نتجاوز نماذج «الروابط فقط» إن كانت المدخلات ملفات محلية
  const blocked = !canHost() && hasLocalRefs(params);
  const skip = ({ fam, mode }) => blocked && !familyId && (mode.urlOnly ?? fam.urlOnly);
  // ونقدّم النماذج المؤكد قبولها للملفات المباشرة على غير المؤكدة
  const direct = ({ fam, mode }) => (mode.provider || fam.provider) === 'openrouter' || mode.provider === 'piapi-gpt' || !!(mode.b64 ?? fam.b64) || (mode.fields || []).some((f) => f.b64);
  if (blocked && !familyId) candidates.sort((a, b) => Number(direct(b)) - Number(direct(a)));
  const hasProvider = ({ fam, mode }) => !routable(fam, mode) || !!chooseProvider(fam, mode, mapParams(mode, params))?.chosen;
  const runnable = candidates.filter((c) => canRun(c.mode, params) && !skip(c));
  const hit = runnable.find(hasProvider);
  if (!hit && runnable.length) {
    throw new Error(`لا يوجد مزوّد متاح لـ ${runnable[0].fam.name} الآن — ${chooseProvider(runnable[0].fam, runnable[0].mode, mapParams(runnable[0].mode, params))?.reason || ''}`);
  }
  if (!hit) {
    if (blocked && candidates.some((c) => canRun(c.mode, params))) {
      throw new Error(`النماذج المتاحة لهذا النوع تحتاج روابط عامة للملفات، و${PLAN_MSG}.`);
    }
    if (candidates[0]) {
      const values = mapParams(candidates[0].mode, params);
      const miss = missing(candidates[0].mode, values);
      throw new Error(`المدخلات غير كافية لـ ${candidates[0].fam.name}: ينقص ${miss.map((f) => f.label).join('، ')}`);
    }
    throw new Error(`لا يوجد نموذج متاح لهذا النوع (${role})`);
  }
  return { fam: hit.fam, mode: hit.mode, values: mapParams(hit.mode, params) };
}

const ROLE_TITLES = {
  t2i: 'صور من نص', edit: 'تعديل/دمج صور', t2v: 'فيديو من نص', i2v: 'صورة إلى فيديو',
  music: 'أغاني وموسيقى', tts: 'تعليق صوتي', lipsync: 'مزامنة شفاه', tool: 'أدوات',
};

export function rolesSummary() {
  const lines = [];
  for (const [role, title] of Object.entries(ROLE_TITLES)) {
    const fams = FAMILIES.filter((f) => f.modes.some((m) => (m.roles || []).includes(role)));
    if (!fams.length) continue;
    const def = (ROLE_DEFAULTS[role] || [])[0]?.split('/')[0];
    lines.push(`- ${title} (${role}): ${fams.map((f) => `${f.id}${f.id === def ? ' [افتراضي]' : ''}${f.provider === 'kie' ? ' (kie.ai)' : ''}`).join(', ')}`);
  }
  const tools = FAMILIES.filter((f) => f.category === 'tools');
  if (tools.length) lines.push(`- تفاصيل الأدوات: ${tools.map((f) => `${f.id} = ${f.name} (أوضاع: ${f.modes.map((m) => m.id).join('/')})`).join('؛ ')}`);
  lines.push('- openrouter-image: صور Gemini/GPT عبر OpenRouter (ممتاز للتعديل ويقبل الملفات المحلية مباشرة)');
  lines.push('- المزوّد (kie.ai أو PiAPI) يُختار تلقائياً لكل طلب: kie.ai أولاً لأنه الأرخص، و PiAPI عند الحاجة أو الفشل — لا تسأل المستخدم عنه.');
  if (!canHost()) {
    lines.push('- تنبيه: خطة PiAPI الحالية لا تسمح برفع الملفات؛ عند استخدام ملفات المستخدم المرفوعة كمراجع، فضّل openrouter-image أو gpt-image للصور، و wan / minimax-h3 / wanx للفيديو.');
  }
  return lines.join('\n');
}
