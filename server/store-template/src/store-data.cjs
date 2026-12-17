const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const publicDir = path.join(root, 'public');
const storageDir = path.join(root, 'storage');
const mediaDir = path.join(storageDir, 'media');
const databasePath = path.join(storageDir, 'store.json');
const maxImageBytes = 10 * 1024 * 1024;
const mediaName = /^[a-f0-9]{64}\.(?:jpg|png|webp)$/;
const styles = new Set(['classic', 'editorial', 'gallery']);
const sections = ['hero', 'banner', 'offers', 'catalog'];
const appearance = {
  typography: new Set(['serif', 'modern', 'editorial']),
  density: new Set(['airy', 'balanced', 'compact']),
  heroAlign: new Set(['start', 'center', 'end']),
  buttonStyle: new Set(['solid', 'outline']),
};
const accessKeys = ['name', 'logo', 'headline', 'heroImage', 'tagline', 'cta', 'announcement', 'bannerImage', 'theme', 'products', 'offers', 'pages'];
const pageAccessKeys = new Set(['headline', 'heroImage', 'theme']);
const defaultSettings = {
  name: 'متجري', headline: 'اكتشف مجموعتنا', tagline: '', cta: 'تسوّق الآن',
  ctaHref: '', navigation: [], announcement: '', bannerImage: '', logo: '', heroImage: '',
  style: 'classic', background: '#101c17', accent: '#ddb877', currency: 'د.ك',
  logoPlacement: 'start', showBrandName: true,
  typography: 'serif', density: 'balanced', heroAlign: 'start', buttonStyle: 'solid', columns: 3,
  sectionOrder: sections, fieldAccess: {},
};

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function invalid(message) {
  throw new RequestError(400, message);
}

function text(value, max, label) {
  if (typeof value !== 'string') invalid(`حقل ${label} يجب أن يكون نصاً.`);
  const cleaned = value.trim();
  if (cleaned.length > max) invalid(`حقل ${label} يجب ألا يتجاوز ${max} حرفاً.`);
  return cleaned;
}

function flag(value, label) {
  if (typeof value !== 'boolean') invalid(`قيمة ${label} غير صالحة.`);
  return value;
}

function choice(value, allowed, label) {
  if (!allowed.has(value)) invalid(`قيمة ${label} غير صالحة.`);
  return value;
}

function required(value, label) {
  if (!value) invalid(`أدخل ${label}.`);
  return value;
}

function price(value) {
  if (value === null || value === '') return null;
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+([.]\d{1,3})?$/.test(value.trim()))) {
    invalid('أدخل سعراً صالحاً.');
  }
  const amount = Number(value);
  const scaled = Math.round(amount * 1000);
  if (!Number.isFinite(amount) || amount < 0 || amount > 100000000 || Math.abs(amount - scaled / 1000) > 1e-8) {
    invalid('أدخل سعراً بين 0 و100 مليون، بثلاث منازل عشرية أو أقل.');
  }
  return scaled / 1000;
}

function color(value) {
  if (typeof value !== 'string' || !/^#[a-f\d]{6}$/i.test(value)) invalid('اختر لوناً صالحاً.');
  return value.toLowerCase();
}

function localImagePath(value) {
  if (typeof value !== 'string') return null;
  if (value.startsWith('/media/') && mediaName.test(value.slice(7))) return path.join(mediaDir, value.slice(7));
  if (/^\/assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:png|jpg|jpeg|webp|svg)$/i.test(value)) {
    return path.join(publicDir, value.slice(1));
  }
  return null;
}

function image(value) {
  if (value === '') return '';
  const file = localImagePath(value);
  if (!file || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) invalid('اختر صورة موجودة في مكتبة هذا المتجر.');
  return value;
}

function href(value) {
  const link = text(value, 600, 'الرابط');
  if (!link) return link;
  if (/^\/(?!\/)[^\\\u0000-\u0020]*$/.test(link)) return link;
  try {
    const url = new URL(link);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    // A relative link must start with a slash.
  }
  invalid('اكتب رابطاً داخل المتجر أو رابط HTTPS صالحاً.');
}

function displayLinks(value, limit, menu = false) {
  if (!Array.isArray(value) || value.length > limit) invalid(`يمكن إضافة حتى ${limit} رابطاً.`);
  return value.map((entry) => {
    if (!entry || typeof entry !== 'object') invalid('بيانات الرابط غير صالحة.');
    const label = required(text(entry.label, 80, 'نص الرابط'), 'نص الرابط');
    const target = href(entry.href ?? '');
    if (menu) return { label, href: target };
    return { label, href: required(target, 'وجهة الرابط'), appearance: choice(entry.appearance || 'link', new Set(['link', 'button']), 'شكل الرابط') };
  });
}

function applyAppearance(next, input, optional = false) {
  for (const [key, allowed] of Object.entries(appearance)) {
    if (optional && input[key] === null) {
      delete next[key];
      continue;
    }
    if (input[key] !== undefined) next[key] = choice(input[key], allowed, 'مظهر التصميم');
  }
  if (optional && input.columns === null) delete next.columns;
  else if (input.columns !== undefined) next.columns = choice(input.columns, new Set([2, 3, 4]), 'عدد أعمدة المنتجات');
}

function fieldAccess(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('خيارات تحرير التصميم غير صالحة.');
  const rules = {};
  for (const key of accessKeys) {
    if (input[key] === undefined) continue;
    rules[key] = choice(input[key], new Set(pageAccessKeys.has(key) ? ['site', 'editable', 'page'] : ['site', 'editable']), 'صلاحية تعديل الحقل');
  }
  return rules;
}

function settings(input = {}, existing = defaultSettings) {
  const next = { ...existing };
  for (const [key, max, label] of [
    ['name', 80, 'اسم المتجر'], ['headline', 180, 'العنوان'], ['tagline', 500, 'العبارة'],
    ['cta', 70, 'نص الزر'], ['announcement', 240, 'الإعلان'], ['currency', 12, 'العملة'],
  ]) {
    if (input[key] !== undefined) next[key] = text(input[key], max, label);
  }
  required(next.name, 'اسم المتجر');
  required(next.currency, 'العملة');
  for (const key of ['bannerImage', 'logo', 'heroImage']) if (input[key] !== undefined) next[key] = image(input[key]);
  if (input.style !== undefined) next.style = choice(input.style, styles, 'التوزيع');
  if (input.background !== undefined) next.background = color(input.background);
  if (input.accent !== undefined) next.accent = color(input.accent);
  if (input.logoPlacement !== undefined) next.logoPlacement = choice(input.logoPlacement, new Set(['start', 'center']), 'موضع الشعار');
  if (input.showBrandName !== undefined) next.showBrandName = flag(input.showBrandName, 'عرض اسم المتجر مع الشعار');
  if (input.ctaHref !== undefined) next.ctaHref = href(input.ctaHref);
  if (input.navigation !== undefined) next.navigation = displayLinks(input.navigation, 30, true);
  applyAppearance(next, input);
  if (input.sectionOrder !== undefined) {
    const order = input.sectionOrder;
    if (!Array.isArray(order) || new Set(order).size !== sections.length || order.length !== sections.length || !order.every((entry) => sections.includes(entry))) {
      invalid('ترتيب أقسام الواجهة غير صالح.');
    }
    next.sectionOrder = order.slice();
  }
  if (input.fieldAccess !== undefined) next.fieldAccess = fieldAccess(input.fieldAccess);
  return next;
}

function product(input, existing = {}) {
  const next = {
    id: existing.id || crypto.randomUUID(),
    name: existing.name || '',
    category: existing.category || '',
    description: existing.description || '',
    tagline: existing.tagline || '',
    price: existing.price ?? null,
    image: existing.image || '',
    originalImage: existing.originalImage || '',
    imageCandidate: existing.imageCandidate || '',
    published: existing.published ?? false,
  };
  if (existing.importName) next.importName = existing.importName;
  for (const [key, max, label] of [
    ['name', 120, 'اسم المنتج'], ['category', 80, 'القسم'], ['tagline', 240, 'العبارة التسويقية'], ['description', 4000, 'وصف المنتج'],
  ]) {
    if (input[key] !== undefined) next[key] = text(input[key], max, label);
  }
  required(next.name, 'اسم المنتج');
  if (input.price !== undefined) next.price = price(input.price);
  if (input.originalImage !== undefined) next.originalImage = image(input.originalImage);
  if (input.image !== undefined) next.image = image(input.image);
  if (!existing.id && !next.originalImage) next.originalImage = next.image;
  if (next.originalImage !== (existing.originalImage || '')) {
    next.imageCandidate = '';
    if (input.image === undefined) next.image = next.originalImage;
  }
  if (input.published !== undefined) next.published = flag(input.published, 'نشر المنتج');
  return next;
}

function offer(input, existing = {}) {
  const next = {
    id: existing.id || crypto.randomUUID(), title: existing.title || '', description: existing.description || '',
    image: existing.image || '', href: existing.href || '', active: existing.active ?? false,
  };
  if (input.title !== undefined) next.title = text(input.title, 120, 'عنوان العرض');
  required(next.title, 'عنوان العرض');
  if (input.description !== undefined) next.description = text(input.description, 1200, 'وصف العرض');
  if (input.image !== undefined) next.image = image(input.image);
  if (input.href !== undefined) next.href = href(input.href);
  if (input.active !== undefined) next.active = flag(input.active, 'تفعيل العرض');
  return next;
}

function page(input, existing = {}) {
  const next = {
    id: existing.id || crypto.randomUUID(), title: existing.title || '', kind: existing.kind || 'content',
    category: existing.category || '', headline: existing.headline || '', body: existing.body || '',
    image: existing.image || '', published: existing.published ?? false,
    showInMenu: existing.showInMenu ?? true, layout: existing.layout || 'inherit', links: existing.links || [],
  };
  for (const [key, max, label] of [
    ['title', 80, 'اسم الصفحة'], ['category', 80, 'اسم القسم'], ['headline', 180, 'عنوان الصفحة'], ['body', 8000, 'محتوى الصفحة'],
  ]) {
    if (input[key] !== undefined) next[key] = text(input[key], max, label);
  }
  required(next.title, 'اسم الصفحة');
  if (input.kind !== undefined) next.kind = choice(input.kind, new Set(['collection', 'content']), 'نوع الصفحة');
  if (next.kind === 'collection') required(next.category, 'اسم القسم');
  else next.category = '';
  if (input.image !== undefined) next.image = image(input.image);
  if (input.published !== undefined) next.published = flag(input.published, 'نشر الصفحة');
  if (input.showInMenu !== undefined) next.showInMenu = flag(input.showInMenu, 'عرض الصفحة في القائمة');
  if (input.layout !== undefined) next.layout = choice(input.layout, new Set(['inherit', ...styles]), 'توزيع الصفحة');
  if (input.links !== undefined) next.links = displayLinks(input.links, 20);
  for (const key of [...Object.keys(appearance), 'columns', 'background', 'accent']) {
    if (existing[key] !== undefined) next[key] = existing[key];
  }
  applyAppearance(next, input, true);
  for (const key of ['background', 'accent']) {
    if (input[key] === null || input[key] === '') delete next[key];
    else if (input[key] !== undefined) next[key] = color(input[key]);
  }
  return next;
}

const formats = [
  { mime: 'image/png', ext: 'png', matches: (bytes) => bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) },
  { mime: 'image/jpeg', ext: 'jpg', matches: (bytes) => bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) },
  { mime: 'image/webp', ext: 'webp', matches: (bytes) => bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' },
];

function saveImage(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length > Math.ceil(maxImageBytes / 3) * 4 + 64) invalid('الحد الأقصى للصورة 10 ميغابايت.');
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match || match[2].length % 4 !== 0) invalid('ارفع صورة بصيغة PNG أو JPG أو WebP.');
  const bytes = Buffer.from(match[2], 'base64');
  const format = formats.find((candidate) => candidate.mime === match[1] && candidate.matches(bytes));
  if (!format || !bytes.length || bytes.length > maxImageBytes) invalid('تعذّر قراءة الصورة أو تجاوز حجمها 10 ميغابايت.');
  const name = `${crypto.createHash('sha256').update(bytes).digest('hex')}.${format.ext}`;
  const dest = path.join(mediaDir, name);
  if (!fs.existsSync(dest)) writeAtomic(dest, bytes);
  return `/media/${name}`;
}

function imageAsDataUrl(value) {
  const file = localImagePath(value);
  const info = file && fs.statSync(file, { throwIfNoEntry: false });
  if (!info?.isFile() || info.size > maxImageBytes) invalid('ارفع صورة أصلية بصيغة PNG أو JPG أو WebP قبل تحسينها.');
  const bytes = fs.readFileSync(file);
  const format = formats.find((candidate) => candidate.matches(bytes));
  if (!format) invalid('صيغة الصورة الأصلية غير مدعومة للتحسين.');
  return `data:${format.mime};base64,${bytes.toString('base64')}`;
}

function writeAtomic(destination, content, mode) {
  const temp = `${destination}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, content, { mode });
    fs.renameSync(temp, destination);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function openStore() {
  fs.mkdirSync(mediaDir, { recursive: true });
  let records;
  if (fs.existsSync(databasePath)) {
    records = JSON.parse(fs.readFileSync(databasePath, 'utf8'));
    records.pages ??= [];
    records.imageJobs ??= {};
  } else {
    const configPath = path.join(root, 'store-config.json');
    const config = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf8')) : {};
    const pages = Array.isArray(config.pages) ? config.pages.slice(0, 16).map((entry) => page(entry, { id: entry.id })) : [];
    records = { settings: settings(config.settings || config), products: [], offers: [], pages, imageJobs: {} };
  }
  return {
    read: () => records,
    commit(next) {
      writeAtomic(databasePath, JSON.stringify(next), 0o600);
      records = next;
    },
  };
}

function importProducts(input, existing) {
  const category = text(input.category ?? '', 80, 'القسم');
  const published = input.published === undefined ? false : flag(input.published, 'النشر');
  if (!Array.isArray(input.uploads) || input.uploads.length === 0 || input.uploads.length > 250) {
    invalid('اختر دفعة من 1 إلى 250 صورة.');
  }
  const byFile = new Map(existing.filter((item) => item.category === category && item.originalImage && item.importName)
    .map((item) => [JSON.stringify([item.originalImage, item.importName]), item]));
  const additions = [];
  const matched = new Map();
  input.uploads.forEach((upload, index) => {
    if (!upload || typeof upload !== 'object') invalid('توجد صورة غير صالحة في الدفعة.');
    const url = image(upload.url);
    if (!url.startsWith('/media/')) invalid('ارفع صور الدفعة إلى هذا المتجر أولاً.');
    const file = text(upload.name ?? '', 250, 'اسم الملف') || `صورة ${index + 1}`;
    const key = JSON.stringify([url, file]);
    let item = byFile.get(key);
    if (!item) {
      const name = file.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 120) || `منتج ${index + 1}`;
      item = { ...product({ name, category, image: url, originalImage: url, published }), importName: file };
      byFile.set(key, item);
      additions.push(item);
    }
    matched.set(item.id, item);
  });
  return { additions, products: [...matched.values()] };
}

function getPassword() {
  const envPassword = process.env.ADMIN_PASSWORD;
  if (envPassword) return envPassword;
  const passwordPath = path.join(storageDir, 'admin-password.txt');
  if (fs.existsSync(passwordPath)) return fs.readFileSync(passwordPath, 'utf8').trim();
  const password = crypto.randomBytes(18).toString('base64url');
  fs.writeFileSync(passwordPath, `${password}\n`, { mode: 0o600, flag: 'wx' });
  console.log('تم إنشاء كلمة مرور الإدارة وحفظها في storage/admin-password.txt.');
  return password;
}

module.exports = { root, publicDir, mediaDir, mediaName, maxImageBytes, RequestError, invalid, settings, fieldAccess, product, offer, page, saveImage, imageAsDataUrl, importProducts, openStore, getPassword };
