// عميل PiAPI الموحّد + متابعة المهام وحفظ النتائج محلياً
import fs from 'node:fs';
import path from 'node:path';
import { getSettings, load, save, uid, MEDIA_DIR } from './store.js';
import { registerUrl, isLocalRef, localPath } from './upload.js';

// PIAPI_BASE لتجربة التطبيق على مزوّد وهمي محلي فقط (npm test / وضع التجربة)
const BASE = process.env.PIAPI_BASE || 'https://api.piapi.ai/api/v1';

function key() {
  const { piapiKey } = getSettings();
  if (!piapiKey) throw new Error('مفتاح PiAPI غير مضبوط — أضفه من صفحة الإعدادات');
  return piapiKey;
}

function friendly(status, msg) {
  if (status === 401) return 'مفتاح PiAPI غير صالح — تحقق منه في الإعدادات';
  if (status === 402 || /insufficient|balance|credit/i.test(msg)) return `الرصيد في PiAPI غير كافٍ (${msg})`;
  if (status === 429) return 'طلبات كثيرة في نفس الوقت — انتظر قليلاً ثم أعد المحاولة';
  return `PiAPI (${status}): ${msg}`;
}

async function parse(res) {
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(friendly(res.status, text.slice(0, 300)));
  }
  if (!res.ok || (json.code && json.code !== 200)) {
    const msg = json.message || json.error?.message || json.data?.error?.message || json.detail || text.slice(0, 300);
    throw new Error(friendly(res.status, typeof msg === 'string' ? msg : JSON.stringify(msg)));
  }
  return json.data ?? json;
}

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'x-api-key': key(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return parse(res);
}

export const createTask = (body) => call('POST', `${BASE}/task`, body);
export const getTask = (taskId) => call('GET', `${BASE}/task/${taskId}`);

// صورة من ملف محلي أو data URI أو رابط — لرفعها كملف في طلب multipart
async function readImage(src, errMsg) {
  if (isLocalRef(src)) {
    const file = localPath(src);
    if (!fs.existsSync(file)) throw new Error(`${errMsg} (الملف المحلي غير موجود)`);
    const ext = path.extname(file).slice(1).toLowerCase().replace('jpeg', 'jpg');
    return { blob: new Blob([fs.readFileSync(file)], { type: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` }), ext };
  }
  const m = /^data:([^;]+);base64,(.*)$/s.exec(src || '');
  if (m) return { blob: new Blob([Buffer.from(m[2], 'base64')], { type: m[1] }), ext: m[1].split('/')[1]?.replace('jpeg', 'jpg') || 'png' };
  const r = await fetch(src);
  if (!r.ok) throw new Error(errMsg);
  const type = r.headers.get('content-type') || 'image/png';
  return { blob: new Blob([await r.arrayBuffer()], { type }), ext: type.split('/')[1]?.replace('jpeg', 'jpg') || 'png' };
}

// GPT Image: واجهة OpenAI غير متزامنة؛ التعديل يُرسل multipart مع ملفات الصور
export async function createGptTask({ edit, model, prompt, size, quality, images = [], mask }) {
  if (!edit) {
    const body = { model, prompt, n: 1, response_format: 'url' };
    if (size) body.size = size;
    if (quality) body.quality = quality;
    return call('POST', `${BASE}/images/generations/async`, body);
  }
  if (!images.length) throw new Error('أضف صورة واحدة على الأقل للتعديل');
  const form = new FormData();
  form.append('model', model);
  form.append('prompt', prompt);
  form.append('n', '1');
  form.append('response_format', 'url');
  if (size) form.append('size', size);
  if (quality) form.append('quality', quality);
  for (let i = 0; i < images.length; i++) {
    const { blob, ext } = await readImage(images[i], `تعذّر تحميل الصورة رقم ${i + 1}`);
    form.append(images.length > 1 ? 'image[]' : 'image', blob, `image${i + 1}.${ext}`);
  }
  if (mask) {
    const { blob } = await readImage(mask, 'تعذّر تحميل صورة القناع');
    form.append('mask', blob, 'mask.png');
  }
  const res = await fetch(`${BASE}/images/edits/async`, { method: 'POST', headers: { 'x-api-key': key() }, body: form });
  return parse(res);
}

// ---------- استخراج روابط الوسائط من المخرجات ----------
const EXT_TYPES = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'],
  video: ['mp4', 'mov', 'webm', 'mkv'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus'],
  model: ['glb', 'gltf', 'obj', 'ply', 'fbx'],
};

export function typeFromUrl(url, hint = '') {
  const ext = url.split('?')[0].toLowerCase().split('.').pop();
  for (const [t, exts] of Object.entries(EXT_TYPES)) if (exts.includes(ext)) return t;
  const k = hint.toLowerCase();
  if (k.includes('video')) return 'video';
  if (k.includes('audio') || k.includes('song') || k.includes('music')) return 'audio';
  if (k.includes('model_file') || k.includes('glb')) return 'model';
  if (k.includes('image') || k.includes('img')) return 'image';
  return 'unknown';
}

// مفاتيح ليست نتيجة نهائية (مدخلات، صور مصغرة، أغلفة، روابط مؤقتة)
const SKIP_SEG = /^(inputs?|origin.*|source.*|reference.*|thumbnail.*|cover.*|preview.*|temporary.*|discord.*|mask.*|image_path|song_path|avatar.*|no_background_images)$/i;

function collect(node, keyPath, out, seen) {
  if (node == null) return;
  if (typeof node === 'string') {
    const kp = keyPath.join('.');
    if (/^https?:\/\//.test(node)) {
      if (keyPath.some((s) => SKIP_SEG.test(s)) || seen.has(node)) return;
      const type = typeFromUrl(node, kp);
      const last = keyPath[keyPath.length - 1] || '';
      if (type === 'unknown' && !/url|link|file|result|output|video|audio|image|resource/i.test(last)) return;
      seen.add(node);
      out.push({ url: node, type });
    } else if (/(b64_json|base64)$/i.test(keyPath[keyPath.length - 1] || '') && node.length > 200) {
      out.push({ url: `data:image/png;base64,${node.replace(/^data:[^,]+,/, '')}`, type: 'image', b64: true });
    }
    return;
  }
  if (Array.isArray(node)) return node.forEach((v, i) => collect(v, [...keyPath, String(i)], out, seen));
  if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      // نفضّل النسخة بدون علامة مائية إن وُجدت
      if (k === 'resource' && node.resource_without_watermark) continue;
      collect(v, [...keyPath, k], out, seen);
    }
  }
}

// الحقول الأساسية بالترتيب؛ أول حقل فيه نتائج يُعتمد وحده لتجنب التكرار (مثل نسخ Kling القديمة)
const PRIMARY = ['songs', 'video', 'video_url', 'videos', 'image_urls', 'images', 'image_url', 'audio_url', 'audios', 'audio_urls', 'model_file', 'data', 'works'];

export function extractMedia(output) {
  if (!output || typeof output !== 'object') return [];
  for (const k of PRIMARY) {
    if (output[k] == null) continue;
    const out = [];
    collect(output[k], [k], out, new Set());
    if (!out.length) continue;
    // الصور بصيغة base64 فقط إن لم توجد روابط
    const urls = out.filter((m) => !m.b64);
    const result = urls.length ? urls : out;
    // مجسم 3D: أضف فيديو المعاينة إن وجد
    if (k === 'model_file' && typeof output.combined_video === 'string') result.push({ url: output.combined_video, type: 'video' });
    return result;
  }
  const out = [];
  collect(output, [], out, new Set());
  const urls = out.filter((m) => !m.b64);
  const result = urls.length ? urls : out;
  const order = { video: 0, audio: 1, image: 2, model: 3, unknown: 4 };
  return result.sort((a, b) => order[a.type] - order[b.type]);
}

// نص مرافق مثل كلمات الأغنية أو وصف الصورة
function extractText(output) {
  if (!output || typeof output !== 'object') return '';
  const parts = [];
  const walk = (node, k) => {
    if (node == null) return;
    if (typeof node === 'string') {
      if (/^(lyrics|text|caption|description|title)$/i.test(k) && node.trim().length > 1 && !/^https?:/.test(node)) parts.push(node.trim());
      return;
    }
    if (Array.isArray(node)) return node.forEach((v) => walk(v, k));
    if (typeof node === 'object') for (const [kk, v] of Object.entries(node)) walk(v, kk);
  };
  walk(output, '');
  return [...new Set(parts)].slice(0, 4).join('\n\n');
}

// ---------- المكتبة ----------
export function library() {
  return load('library', []);
}

export function saveLibrary(items) {
  save('library', items);
}

export function getItem(id) {
  return library().find((i) => i.id === id);
}

export function upsertItem(item) {
  const items = library();
  const idx = items.findIndex((i) => i.id === item.id);
  if (idx >= 0) items[idx] = { ...items[idx], ...item };
  else items.unshift(item);
  saveLibrary(items);
  return idx >= 0 ? items[idx] : item;
}

export function addItem(fields) {
  return upsertItem({
    id: uid('it_'),
    status: 'pending',
    outputs: [],
    favorite: false,
    createdAt: new Date().toISOString(),
    ...fields,
    // كل عمل يُنسب للعلامة التجارية النشطة وقت إنشائه
    meta: { brandId: getSettings().activeBrandId || '', ...(fields.meta || {}) },
  });
}

const EXT_BY_TYPE = { image: 'png', video: 'mp4', audio: 'mp3', model: 'glb', unknown: 'bin' };
const MIME_TYPE = (mime = '') => (mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : mime.includes('gltf') ? 'model' : null);
const MIME_EXT = (mime = '') => ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'model/gltf-binary': 'glb' })[mime.split(';')[0]];

// تنزيل الملف محلياً مع تحديد نوعه من رأس الاستجابة إذا كان الرابط بلا امتداد
async function download(url, id, n, type) {
  try {
    let buf;
    let ext;
    if (url.startsWith('data:')) {
      const m = url.match(/^data:([^;]+);base64,(.*)$/s);
      if (!m) return { local: null, type };
      buf = Buffer.from(m[2], 'base64');
      ext = MIME_EXT(m[1]) || EXT_BY_TYPE[type];
    } else {
      const res = await fetch(url);
      if (!res.ok) return { local: null, type };
      buf = Buffer.from(await res.arrayBuffer());
      const mime = res.headers.get('content-type') || '';
      if (type === 'unknown') type = MIME_TYPE(mime) || type;
      const urlExt = url.split('?')[0].split('.').pop().toLowerCase();
      ext = Object.values(EXT_TYPES).flat().includes(urlExt) ? urlExt : MIME_EXT(mime) || EXT_BY_TYPE[type];
    }
    const name = `${id}_${n}.${ext}`;
    fs.writeFileSync(path.join(MEDIA_DIR, name), buf);
    return { local: `/media/${name}`, type };
  } catch {
    return { local: null, type };
  }
}

export async function storeOutputs(item, media, text = '') {
  const outputs = [];
  for (let i = 0; i < media.length; i++) {
    const m = media[i];
    const hint = m.type === 'unknown' ? item.kind || 'unknown' : m.type;
    const { local, type } = await download(m.url, item.id, i, m.type === 'unknown' ? 'unknown' : m.type);
    // نتائج GPT Image تُحذف بعد ساعة وباقي النتائج بعد ~3 أيام؛ نسجلها لتجديدها من النسخة المحلية
    if (local) registerUrl(m.url, local, /gpt-image/.test(item.model || '') ? 50 * 60000 : 60 * 3600000);
    // لا نحفظ data: URLs الضخمة في JSON
    outputs.push({ type: type === 'unknown' ? hint : type, url: m.url.startsWith('data:') ? null : m.url, local });
  }
  return upsertItem({ id: item.id, status: 'completed', outputs, text: text || item.text || '', finishedAt: new Date().toISOString() });
}

// ---------- إنشاء مهمة وتسجيلها في المكتبة ----------
export function stripDataUris(v) {
  if (typeof v === 'string') return v.startsWith('data:') ? '[ملف مباشر]' : v;
  if (Array.isArray(v)) return v.map(stripDataUris);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, stripDataUris(x)]));
  return v;
}

// إرسال مهمة إلى PiAPI وإرجاع بياناتها لتُحفظ في عنصر المكتبة
export async function sendPiapiTask({ model, task_type, input, config }, create) {
  const body = { model, task_type, input };
  if (config && Object.keys(config).length) body.config = config;
  const data = await (create ? create() : createTask(body));
  if (!data.task_id) throw new Error('لم يُرجع PiAPI رقم المهمة');
  return { taskId: data.task_id, model, taskType: task_type, input: stripDataUris(input) };
}

// فشل مهمة: قد يحوّلها الموجّه تلقائياً إلى المزوّد الآخر (على نفس العنصر) بدل إعلان الفشل
let failHook = null;
export const setFailHook = (fn) => (failHook = fn);
export async function failItem(item, error) {
  if (failHook) {
    try {
      if (await failHook(getItem(item.id) || item, error)) return getItem(item.id);
    } catch {
      /* نكمل بإعلان الفشل */
    }
  }
  return upsertItem({ id: item.id, status: 'failed', error });
}

const FACE_FAMILIES = ['seedance', 'seedream'];

function errorOf(data, item = {}) {
  const e = data.error || {};
  const gpt = data.output?.error_body?.error?.message;
  const msg = e.message || e.raw_message || gpt || (typeof data.detail === 'string' ? data.detail : '') || 'فشلت المهمة';
  return explainError(msg, item);
}

// رفض بسبب مراجعة المحتوى: نشرح السبب الأرجح والبديل
export function explainError(msg, item = {}) {
  if (/moderation|sensitive|violat|nsfw|policy|not allowed|real person|face/i.test(msg)) {
    if (FACE_FAMILIES.includes(item.familyId) && item.source !== 'kie') {
      return `${msg} — رفض ${item.familyId === 'seedance' ? 'Seedance' : 'Seedream'} المحتوى. السبب الأرجح: صورة مرجعية فيها وجه بشري واقعي (حتى لو مولّد بالذكاء الاصطناعي)، وهذا مرفوض دائماً في هذا النموذج. الحل: جرّب نفس الصور في Kling (تسلسل صور أو Omni) أو Wan أو Veo، أو اجعل الشخصيات بأسلوب رسم/أنمي، أو صف الشخص بالكلام بدل صورته. لم يُخصم ثمن الفيديو.`;
    }
    return `${msg} — رفض النموذج المحتوى. عدّل الوصف أو الصور المرجعية، أو جرّب نموذجاً آخر.`;
  }
  return msg;
}

// متابعة مهمة واحدة لدى مزوّدها (مع منع التحديث المتزامن لنفس العنصر حتى لا تُنزَّل الملفات مرتين)
const refreshers = {};
export const registerRefresher = (source, fn) => (refreshers[source] = fn);
const inflight = new Set();
export async function refreshItem(item) {
  const fn = refreshers[item.source];
  if (!fn || !item.taskId || !['processing', 'pending'].includes(item.status)) return item;
  if (inflight.has(item.id)) return item;
  inflight.add(item.id);
  try {
    return await fn(item);
  } finally {
    inflight.delete(item.id);
  }
}

// التكلفة الفعلية من PiAPI: النقاط المستهلكة (10,000,000 نقطة = 1 دولار)
function costOf(data) {
  const pts = Number(data.meta?.usage?.consume || 0);
  return pts > 0 ? pts / 1e7 : 0;
}

async function refreshNow(item) {
  const data = await getTask(item.taskId);
  const status = String(data.status || '').toLowerCase();
  const cost = costOf(data);
  if (cost) upsertItem({ id: item.id, cost });
  if (status === 'completed' || status === 'success') {
    const media = extractMedia(data.output);
    const text = extractText(data.output);
    if (!media.length) {
      // نتائج نصية فقط (كلمات أغنية، وصف صورة)
      if (text) return upsertItem({ id: item.id, status: 'completed', kind: 'text', outputs: [], text, finishedAt: new Date().toISOString() });
      return upsertItem({ id: item.id, status: 'failed', error: 'اكتملت المهمة لكن بدون ملفات ناتجة', raw: data.output });
    }
    return storeOutputs(item, media, text);
  }
  if (['failed', 'error', 'canceled', 'cancelled'].includes(status)) {
    return failItem(item, errorOf(data, item));
  }
  const progress = data.output?.progress ?? data.progress;
  return upsertItem({ id: item.id, progress: typeof progress === 'number' ? progress : item.progress });
}
registerRefresher('piapi', refreshNow);

// متابع خلفي يحدّث كل المهام الجارية حتى لو كانت الواجهة مغلقة
const POLL_MS = Number(process.env.STUDIO_POLL_MS) || 5000;
let polling = false;
export function startPoller() {
  return setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      const active = library().filter((i) => refreshers[i.source] && ['processing', 'pending'].includes(i.status) && i.taskId);
      await Promise.all(
        active.map(async (item) => {
          try {
            await refreshItem(item);
          } catch (e) {
            // مهمة بلا استجابة لأكثر من 3 ساعات تُعلَّم كفاشلة
            if (Date.now() - new Date(item.sentAt || item.createdAt).getTime() > 3 * 3600 * 1000) upsertItem({ id: item.id, status: 'failed', error: e.message });
          }
        })
      );
    } finally {
      polling = false;
    }
  }, POLL_MS);
}
