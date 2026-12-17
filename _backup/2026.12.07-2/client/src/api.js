// مساعد الاتصال بالخادم المحلي
async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }
  if (!res.ok) throw new Error(data?.error || `خطأ ${res.status}`);
  return data;
}

export const api = {
  get: (u) => request('GET', u),
  post: (u, b) => request('POST', u, b || {}),
  put: (u, b) => request('PUT', u, b || {}),
  del: (u) => request('DELETE', u),
};

// قراءة ملف كـ data URL
export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('تعذّرت قراءة الملف'));
    r.readAsDataURL(file);
  });
}

// ترتيب الملفات حسب الأرقام في أسمائها: 1، 2، 3 … 10 (وليس 1، 10، 2) — يدعم الأرقام العربية
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const toLatinDigits = (s) => s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
export function sortByNumber(files) {
  return [...files].sort((a, b) => collator.compare(toLatinDigits(a.name || ''), toLatinDigits(b.name || '')));
}

export function mediaTypeOf(file) {
  const t = file.type || '';
  if (t.startsWith('image/')) return 'image';
  if (t.startsWith('video/')) return 'video';
  if (t.startsWith('audio/')) return 'audio';
  const ext = (file.name || '').split('.').pop().toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return 'image';
  if (['mp4', 'mov', 'webm'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'm4a'].includes(ext)) return 'audio';
  return null;
}

// رفع ملف: يحفظه محلياً ويعيد رابطاً عاماً يمكن لـ PiAPI قراءته
// (localOnly: حفظ محلي فقط — للشعارات وملفات المونتاج، بحد أعلى أكبر)
export async function uploadFile(file, { localOnly = false } = {}) {
  const limit = localOnly ? 60 : 10;
  if (file.size > limit * 1024 * 1024) throw new Error(`حجم الملف ${(file.size / 1048576).toFixed(1)}MB — الحد الأقصى ${limit}MB.${localOnly ? '' : ' الصق رابطاً عاماً بدلاً من ذلك.'}`);
  const dataUrl = await fileToDataUrl(file);
  return api.post('/api/upload', { name: file.name, dataUrl, localOnly });
}

// رفع ملف مرجعي: يعيد الرابط العام إن أمكن، وإلا المسار المحلي (يُرسل مباشرة للنماذج التي تقبل ذلك)
let warnedLocal = false;
export async function uploadRef(file, toast) {
  const r = await uploadFile(file);
  if (r.warning && toast && !warnedLocal) {
    warnedLocal = true;
    toast(`💾 حُفظت ملفاتك على جهازك وستُرسل مباشرة للنماذج التي تقبل ذلك (عليها 💾). السبب: ${r.warning}`, 'info');
  }
  return r.url || r.local;
}

export const isLocalPath = (u) => typeof u === 'string' && /^\/(uploads|media)\//.test(u);

// عنصر من المكتبة كمدخل: رابطه العام إن وُجد وإلا مساره المحلي — الخادم يرسله بالشكل المناسب لكل نموذج
export async function publicUrlOf(output) {
  return output.url && !output.url.startsWith('data:') ? output.url : output.local;
}

export function mediaSrc(o) {
  return o?.local || o?.url || '';
}

export function timeAgo(iso) {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'الآن';
  if (s < 3600) return `قبل ${Math.floor(s / 60)} د`;
  if (s < 86400) return `قبل ${Math.floor(s / 3600)} س`;
  return new Date(iso).toLocaleDateString('ar');
}
