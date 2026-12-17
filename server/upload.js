// رفع الملفات: نحفظ كل ملف محلياً دائماً، ثم نحصل على رابط عام مؤقت عند الحاجة:
// عبر kie.ai (مجاني لكل الخطط) إن وُجد مفتاحه، وإلا عبر PiAPI. خطط PiAPI الأقل من Creator لا تسمح
// بالرفع، وفي هذه الحالة يبقى الملف محلياً ويُرسل للنماذج التي تقبل الملفات مباشرة (base64).
// روابط PiAPI المؤقتة تُحذف بعد 24 ساعة، ونتائج المهام بعد ~3 أيام (GPT Image بعد ساعة)،
// لذلك نحتفظ بخريطة «رابط ← ملف محلي» ونجدد الرابط تلقائياً قبل إرساله لأي نموذج.
import fs from 'node:fs';
import path from 'node:path';
import { getSettings, updateSettings, uid, UPLOAD_DIR, MEDIA_DIR, load, save } from './store.js';

// العناوين قابلة للتبديل بمتغيرات بيئة لتجربة التطبيق على مزوّد وهمي محلي فقط
const UPLOAD_ENDPOINT = process.env.PIAPI_UPLOAD_URL || 'https://upload.theapi.app/api/ephemeral_resource';
const KIE_UPLOAD = process.env.KIE_UPLOAD_URL || 'https://kieai.redpandaai.co/api/file-stream-upload';
const MAX_BYTES = 10 * 1024 * 1024;
const KIE_MAX_BYTES = 100 * 1024 * 1024;
export const TTL_UPLOAD = 20 * 3600 * 1000;
export const PLAN_MSG = 'خطتك في PiAPI لا تسمح برفع الملفات (تحتاج Creator أو أعلى)';

// الصيغ المدعومة (نفس صيغ خدمة الرفع في PiAPI)
const EXT_OK = /^(png|jpe?g|webp|mp4|mp3|wav)$/;
const EXT_HELP = 'الصيغ المدعومة: صور png/jpg/webp، فيديو mp4، صوت mp3/wav';
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4', mp3: 'audio/mpeg', wav: 'audio/wav' };
const TYPE = { png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', mp4: 'video', mp3: 'audio', wav: 'audio' };

// ---------- خريطة الروابط ----------
const urlMap = () => load('urlmap', {});

export function registerUrl(url, local, ttl) {
  if (!url || !local || url.startsWith('data:')) return;
  const map = urlMap();
  map[url] = { local, at: Date.now(), ttl };
  save('urlmap', map);
}

export const isLocalRef = (v) => typeof v === 'string' && /^\/(uploads|media)\/[^/]+$/.test(v);

export function localPath(local) {
  const base = path.basename(local);
  return path.join(local.startsWith('/uploads/') ? UPLOAD_DIR : MEDIA_DIR, base);
}

// الملف المحلي كـ data URI (للنماذج التي تقبل الملفات مباشرة)
export function toDataUri(local) {
  const file = localPath(local);
  if (!fs.existsSync(file)) throw new Error('الملف المحلي غير موجود — أعد رفعه');
  const ext = path.extname(file).slice(1).toLowerCase();
  return `data:${MIME[ext] || 'application/octet-stream'};base64,${fs.readFileSync(file).toString('base64')}`;
}

// النسخة المحلية لرابط عام سبق رفعه (حتى لو انتهت صلاحية الرابط)
export function knownLocal(url) {
  const e = urlMap()[url];
  return e && fs.existsSync(localPath(e.local)) ? e.local : null;
}

// تنزيل صورة من رابط عام وحفظها على الجهاز فقط (لما يحتاج الملف نفسه، مثل بناء المواقع من المساعد)
const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp' };
const DOWNLOAD_MAX = 25 * 1024 * 1024;
export async function downloadImage(url) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|0\.0\.0\.0|\[::1?\])/i.test(u.host)) throw new Error('رابط الصورة غير مدعوم');
  const res = await fetch(u, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`تعذّر تنزيل الصورة (${res.status})`);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!IMAGE_TYPES[type]) throw new Error('الرابط ليس صورة png/jpg/webp');
  if (Number(res.headers.get('content-length')) > DOWNLOAD_MAX) throw new Error('الصورة أكبر من 25MB');
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > DOWNLOAD_MAX) throw new Error('الصورة أكبر من 25MB');
  const { local } = await uploadDataUrl(`data:${type};base64,${buffer.toString('base64')}`, `image.${IMAGE_TYPES[type]}`, true);
  return local;
}

// إن كان الرابط العام منتهياً ونملك نسخته المحلية نعيد مسارها المحلي
export function expiredLocal(url) {
  const e = urlMap()[url];
  if (!e || Date.now() - e.at < e.ttl) return null;
  return fs.existsSync(localPath(e.local)) ? e.local : null;
}

async function pushToPiapi(buffer, fileName) {
  const { piapiKey } = getSettings();
  if (!piapiKey) throw new Error('مفتاح PiAPI مطلوب لرفع الملفات');
  if (buffer.length > MAX_BYTES) throw new Error(`حجم الملف ${(buffer.length / 1048576).toFixed(1)}MB — الحد الأقصى للرفع 10MB.`);
  const res = await fetch(UPLOAD_ENDPOINT, {
    method: 'POST',
    headers: { 'x-api-key': piapiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_name: fileName, file_data: buffer.toString('base64') }),
  });
  const text = await res.text();
  let json = {};
  try {
    json = JSON.parse(text);
  } catch {
    /* نص غير JSON */
  }
  const url = json.data?.url || json.url;
  if (res.status === 403) {
    updateSettings({ uploadBlocked: true });
    throw new Error(PLAN_MSG);
  }
  if (!res.ok || !url) throw new Error(`فشل رفع الملف إلى PiAPI: ${json.message || text.slice(0, 200)}`);
  if (getSettings().uploadBlocked) updateSettings({ uploadBlocked: false });
  return url;
}

// رفع مجاني إلى kie.ai (الملفات تُحذف تلقائياً بعد أيام، ونجددها من النسخة المحلية)
async function pushToKie(buffer, fileName) {
  const { kieKey } = getSettings();
  if (!kieKey) throw new Error('مفتاح kie.ai غير مضبوط');
  if (buffer.length > KIE_MAX_BYTES) throw new Error(`حجم الملف ${(buffer.length / 1048576).toFixed(1)}MB — الحد الأقصى 100MB.`);
  const ext = path.extname(fileName).slice(1).toLowerCase();
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: MIME[ext] || 'application/octet-stream' }), fileName);
  form.append('uploadPath', 'studio');
  form.append('fileName', fileName);
  const res = await fetch(KIE_UPLOAD, { method: 'POST', headers: { Authorization: `Bearer ${kieKey}` }, body: form });
  const text = await res.text();
  let json = {};
  try {
    json = JSON.parse(text);
  } catch {
    /* نص غير JSON */
  }
  const url = json.data?.downloadUrl || json.data?.fileUrl || json.data?.url;
  if (!res.ok || !url || json.success === false || (json.code && json.code !== 200)) {
    throw new Error(`فشل رفع الملف إلى kie.ai${res.status === 401 ? ' (المفتاح غير صالح)' : ''}: ${json.msg || json.message || text.slice(0, 200)}`);
  }
  return url;
}

// هل نستطيع الحصول على روابط عامة لملفاتك (kie.ai مجاناً، أو خطة PiAPI تسمح بالرفع)
export const canHost = () => !!getSettings().kieKey || !getSettings().uploadBlocked;

// أفضل طريق متاح للرابط العام: kie.ai أولاً ثم PiAPI
async function pushAny(buffer, fileName) {
  const errors = [];
  if (getSettings().kieKey) {
    try {
      return await pushToKie(buffer, fileName);
    } catch (e) {
      errors.push(e.message);
    }
  }
  if (getSettings().piapiKey && !(getSettings().uploadBlocked && errors.length)) {
    try {
      return await pushToPiapi(buffer, fileName);
    } catch (e) {
      // رسالة الخطة تبقى كما هي ليتعرف عليها مسار الاستضافة البديلة
      if (!errors.length) throw e;
      errors.push(e.message);
    }
  }
  throw new Error(errors.join(' · ') || 'أضف مفتاح kie.ai أو PiAPI لرفع الملفات');
}

// ---------- سجل الملفات المرفوعة ----------
function indexUpload(entry) {
  const all = load('uploadsIndex', []);
  save('uploadsIndex', [entry, ...all.filter((x) => x.local !== entry.local)].slice(0, 5000));
}

// كل الملفات المرفوعة (بما فيها القديمة غير المسجلة) — الأحدث أولاً
export function listUploads() {
  const index = load('uploadsIndex', []);
  const known = new Set(index.map((x) => x.local));
  const out = index.filter((x) => fs.existsSync(localPath(x.local)));
  for (const f of fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR) : []) {
    const local = `/uploads/${f}`;
    const ext = path.extname(f).slice(1).toLowerCase();
    if (known.has(local) || !TYPE[ext]) continue;
    const st = fs.statSync(path.join(UPLOAD_DIR, f));
    out.push({ local, name: f, type: TYPE[ext], size: st.size, at: st.mtime.toISOString() });
  }
  return out.sort((a, b) => new Date(b.at) - new Date(a.at));
}

export function deleteUpload(local) {
  if (!isLocalRef(local) || !local.startsWith('/uploads/')) throw new Error('مسار غير صالح');
  fs.rmSync(localPath(local), { force: true });
  save('uploadsIndex', load('uploadsIndex', []).filter((x) => x.local !== local));
}

// حفظ الملف محلياً ثم محاولة الحصول على رابط عام؛ عند الفشل يبقى الملف محلياً بدل ضياعه
export async function uploadDataUrl(dataUrl, name = 'file', localOnly = false) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl || '');
  if (!m) throw new Error('ملف غير صالح');
  const buffer = Buffer.from(m[3], m[2] ? 'base64' : 'utf8');
  const ext = (path.extname(name).slice(1) || m[1]?.split('/')[1] || 'bin').toLowerCase().replace('jpeg', 'jpg').replace('mpeg', 'mp3').replace('x-wav', 'wav');
  if (!EXT_OK.test(ext)) throw new Error(`صيغة .${ext} غير مدعومة — ${EXT_HELP}`);
  const fileName = `${uid('up_')}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, fileName), buffer);
  const local = `/uploads/${fileName}`;
  indexUpload({ local, name: path.basename(name), type: TYPE[ext], size: buffer.length, at: new Date().toISOString() });
  if (localOnly) return { url: null, local };
  try {
    const url = await pushAny(buffer, fileName);
    registerUrl(url, local, TTL_UPLOAD);
    return { url, local };
  } catch (e) {
    return { url: null, local, warning: e.message };
  }
}

// رابط عام ما زال صالحاً لملف محلي (من رفع سابق أو نتيجة أو استضافة)
export function cachedUrl(local) {
  const hit = Object.entries(urlMap()).find(([, v]) => v.local === local && Date.now() - v.at < v.ttl);
  return hit ? hit[0] : null;
}

export const isImageFile = (local) => /\.(png|jpe?g|webp)$/i.test(local || '');

// رابط عام صالح لملف محلي (من المكتبة أو الرفع) — يُعاد استخدامه ما دام لم ينتهِ
export async function uploadLocal(local) {
  if (!local) throw new Error('لا يوجد ملف');
  const hit = cachedUrl(local);
  if (hit) return hit;
  const file = localPath(local);
  if (!fs.existsSync(file)) throw new Error('الملف المحلي غير موجود');
  if (!EXT_OK.test(path.extname(file).slice(1).toLowerCase())) throw new Error(`لا يمكن استخدام هذا الملف كمدخل — ${EXT_HELP}`);
  const url = await pushAny(fs.readFileSync(file), path.basename(file));
  registerUrl(url, local, TTL_UPLOAD);
  return url;
}

// ملف مباشر (data URI) يحتاج رابطاً عاماً: نحفظه محلياً ثم نرفعه
export async function uploadDataUri(dataUri) {
  const r = await uploadDataUrl(dataUri, 'file');
  if (r.url) return r.url;
  throw new Error(r.warning || 'تعذّر رفع الملف');
}
