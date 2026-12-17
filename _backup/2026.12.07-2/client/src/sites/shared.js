// أدوات مشتركة لقسم بناء المواقع
import { api } from '../api.js';

export const usd = (n) => `$${Number(n || 0).toFixed(2)}`;
// العدد مع المعدود: «ملف واحد»، «ملفان»، «3 ملفات»، «12 ملف»
export const countAr = (n, one, two, few, many = few) => (n === 1 ? one : n === 2 ? two : `${n} ${n >= 3 && n <= 10 ? few : many}`);

export const PHASE = { writing: 'يكتب الكود…', applying: 'يحفظ الملفات…', starting: 'يشغّل الموقع…', mockups: 'يرسم التصاميم…' };
export const CHANGE = { create: ['＋', 'ملف جديد'], update: ['✎', 'تعديل'], delete: ['🗑', 'حذف'] };
export const BLOCK_ICON = { file: '📄', edit: '✏️', delete: '🗑', image: '🖼️', asset: '📎' };
export const RUN_STATUS = { running: '● يعمل', starting: 'يشتغل…', crashed: '✕ متعطل', stopped: 'متوقف' };

// المعاينة على نفس اسم المضيف الذي فُتح به الاستوديو (حتى تعمل جلسة لوحة التحكم داخل الإطار)
export const siteUrl = (run, p = '/') => (run?.port ? `http://${location.hostname}:${run.port}${p.startsWith('/') ? p : `/${p}`}` : '');
export const rawUrl = (id, p, v = '') => `/api/sites/${id}/raw?path=${encodeURIComponent(p)}${v ? `&v=${encodeURIComponent(v)}` : ''}`;

export const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`);
export const fmtSecs = (s) => (s < 60 ? `${s} ث` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} د`);

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('تعذّرت قراءة الصورة'));
    i.src = src;
  });

// صورة تصميم بعرض لا يتجاوز 1400، والصفحة الطويلة تُقطَّع لأجزاء متداخلة قليلاً حتى يقرأ النموذج تفاصيلها بوضوح
export async function sliceDesign(file, { maxW = 1400, ratio = 1.25, overlap = 60, maxParts = 8 } = {}) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, maxW / img.naturalWidth);
    const W = Math.max(1, Math.round(img.naturalWidth * scale));
    const H = Math.max(1, Math.round(img.naturalHeight * scale));
    const target = Math.round(W * ratio);
    const n = H <= target * 1.3 ? 1 : Math.min(maxParts, Math.ceil((H - overlap) / (target - overlap)));
    const h = n === 1 ? H : Math.ceil((H + (n - 1) * overlap) / n);
    const parts = [];
    for (let k = 0; k < n; k++) {
      const y = n === 1 ? 0 : Math.min(k * (h - overlap), H - h);
      const c = document.createElement('canvas');
      c.width = W;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, W, h);
      ctx.drawImage(img, 0, y / scale, img.naturalWidth, h / scale, 0, 0, W, h);
      parts.push(c.toDataURL('image/jpeg', 0.88));
    }
    return parts;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// حفظ صورة على الجهاز فقط (صور المواقع لا تُرفع لأي مزوّد)
export async function saveLocal(dataUrl, name) {
  const r = await api.post('/api/upload', { name, dataUrl, localOnly: true });
  if (!r?.local) throw new Error('تعذّر حفظ الصورة');
  return r.local;
}

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('تعذّرت قراءة الملف'));
    r.readAsDataURL(file);
  });
}

export const imagesOf = (files) => [...(files || [])].filter((f) => /^image\/(png|jpe?g|webp)$/.test(f.type));
