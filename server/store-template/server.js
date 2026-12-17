const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { RequestError, publicDir, mediaDir, mediaName, settings, product, offer, page, saveImage, imageAsDataUrl, importProducts, openStore, getPassword } = require('./src/store-data.cjs');
const { capabilities, generateCopy, startImage, checkImage, generatePageDesigns } = require('./src/store-ai.cjs');

const store = openStore();
const pwdHash = hash(getPassword());
const sessions = new Map();
const attempts = new Map();
const copies = new Set();
const imageStarts = new Set();
const imagePolls = new Map();
const cookieName = 'store_session';
const sessionAge = 8 * 60 * 60 * 1000;
const loginWindow = 5 * 60 * 1000;
const development = process.env.NODE_ENV === 'development';
const maxJsonBytes = 14 * 1024 * 1024;
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};
const contentSecurityPolicy = [
  "default-src 'self'", "script-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  "img-src 'self' data: blob:", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  development ? '' : "frame-ancestors 'self'",
].filter(Boolean).join('; ');

function hash(password) {
  return crypto.createHash('sha256').update(password).digest();
}

function response(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function fail(status, message) {
  throw new RequestError(status, message);
}

function body(req, limit = 128 * 1024) {
  if (Number(req.headers['content-length']) > limit) {
    req.resume();
    fail(413, 'حجم البيانات أكبر من الحد المسموح.');
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    req.resume();
    fail(415, 'أرسل البيانات بصيغة JSON.');
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        if (chunks.length) chunks.length = 0;
        reject(new RequestError(413, 'حجم البيانات أكبر من الحد المسموح.'));
      } else chunks.push(chunk);
    });
    req.on('error', reject);
    req.on('end', () => {
      if (size > limit) return;
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
        resolve(value);
      } catch {
        reject(new RequestError(400, 'البيانات المرسلة غير صالحة.'));
      }
    });
  });
}

function isSecure(req) {
  return req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
}

function verifyOrigin(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') fail(403, 'مصدر الطلب غير مسموح.');
  if (!req.headers.origin) return;
  try {
    const origin = new URL(req.headers.origin);
    if (origin.host === req.headers.host && origin.protocol === (isSecure(req) ? 'https:' : 'http:')) return;
  } catch {
    // Invalid or opaque origins cannot change the store.
  }
  fail(403, 'مصدر الطلب غير مسموح.');
}

function cookieId(req) {
  return (req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
}

function cookie(res, req, value, age) {
  const secure = isSecure(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${cookieName}=${value}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`);
}

function requireAdmin(req) {
  const id = cookieId(req);
  const expiry = sessions.get(id);
  if (expiry && expiry > Date.now()) return;
  if (expiry) sessions.delete(id);
  fail(401, 'سجّل الدخول إلى لوحة المتجر.');
}

async function login(req, res) {
  const { password } = await body(req, 4096);
  const now = Date.now();
  const remote = req.socket.remoteAddress;
  for (const [ip, state] of attempts) if (state.until <= now) attempts.delete(ip);
  const recent = attempts.get(remote) || { count: 0, until: now + loginWindow };
  if (recent.count >= 12) fail(429, 'محاولات كثيرة. جرّب بعد خمس دقائق.');
  if (typeof password !== 'string' || password.length > 1024 || !crypto.timingSafeEqual(pwdHash, hash(password))) {
    if (attempts.size < 5000 || attempts.has(remote)) attempts.set(remote, { ...recent, count: recent.count + 1 });
    fail(401, 'كلمة المرور غير صحيحة.');
  }
  attempts.delete(remote);
  const prior = cookieId(req);
  if (prior) sessions.delete(prior);
  for (const [key, expiry] of sessions) if (expiry <= now) sessions.delete(key);
  if (sessions.size >= 500) sessions.delete(sessions.keys().next().value);
  const id = crypto.randomBytes(32).toString('base64url');
  sessions.set(id, now + sessionAge);
  cookie(res, req, id, sessionAge / 1000);
  response(res, 200, { ok: true });
}

const collections = {
  products: { label: 'المنتج', item: 'product', limit: 5000, normalize: product },
  offers: { label: 'العرض', item: 'offer', limit: 150, normalize: offer },
  pages: { label: 'الصفحة', item: 'page', limit: 150, normalize: page },
};
const themeFields = ['style', 'background', 'accent', 'typography', 'density', 'heroAlign', 'buttonStyle', 'columns', 'sectionOrder'];
const settingGroups = {
  ...Object.fromEntries(['name', 'logo', 'headline', 'tagline', 'cta', 'announcement', 'bannerImage', 'heroImage'].map((key) => [key, key])),
  ...Object.fromEntries(themeFields.map((key) => [key, 'theme'])),
  ctaHref: 'cta', navigation: 'pages', logoPlacement: 'logo', showBrandName: 'logo',
};
const pageGroups = {
  headline: 'headline', image: 'heroImage', layout: 'theme',
  ...Object.fromEntries(themeFields.filter((key) => key !== 'style' && key !== 'sectionOrder').map((key) => [key, 'theme'])),
};

function checkAccess(group, previous, next, scoped = false) {
  const policy = store.read().settings.fieldAccess?.[group];
  if ((policy === 'site' || (!scoped && policy === 'page')) && JSON.stringify(previous) !== JSON.stringify(next)) {
    fail(403, 'هذا الإعداد محدد في تصميم المتجر.');
  }
}

function findProduct(id, records = store.read()) {
  const entry = records.products.find((item) => item.id === id);
  if (!entry) fail(404, 'المنتج غير موجود.');
  return entry;
}

function replaceProduct(records, entry, imageJobs = records.imageJobs) {
  store.commit({ ...records, imageJobs, products: records.products.map((item) => item.id === entry.id ? entry : item) });
}

async function mutateCollection(req, res, key, id) {
  const method = req.method;
  if (!(method === 'POST' && !id || id && (method === 'PUT' || method === 'DELETE'))) {
    fail(405, 'طريقة الطلب غير مسموحة.');
  }
  const input = method === 'DELETE' ? {} : await body(req);
  const records = store.read();
  checkAccess(key, false, true);
  const collection = collections[key];
  const items = records[key];
  const existing = id && items.find((item) => item.id === id);
  if (id && !existing) fail(404, `${collection.label} غير موجود.`);
  const imageJobs = { ...records.imageJobs };
  if (method === 'DELETE') {
    if (key === 'products') delete imageJobs[id];
    store.commit({ ...records, imageJobs, [key]: items.filter((item) => item.id !== id) });
    return response(res, 200, { ok: true });
  }
  if (!id && items.length >= collection.limit) fail(409, `وصلت إلى الحد الأقصى لإضافة ${collection.label}.`);
  const next = collection.normalize(input, existing || undefined);
  if (key === 'pages') {
    const baseline = existing || { image: '', headline: '', layout: 'inherit' };
    for (const [field, group] of Object.entries(pageGroups)) checkAccess(group, baseline[field], next[field], true);
  }
  let nextSettings = records.settings;
  if (key === 'pages' && input.menuLink !== undefined) {
    const intent = input.menuLink;
    if (!intent || !Number.isInteger(intent.index) || intent.index < -1) fail(400, 'اختر زر القائمة أولاً.');
    const navigation = [...(records.settings.navigation || [])];
    const link = { label: intent.label, href: '/pages/' + next.id };
    if (intent.index === -1) navigation.push(link);
    else {
      const current = navigation[intent.index];
      if (!current || current.label !== intent.originalLabel || current.href !== intent.originalHref) {
        fail(409, 'تغيّر زر القائمة أثناء التحرير. حدّث لوحة الإدارة وحاول مرة ثانية.');
      }
      navigation[intent.index] = link;
    }
    nextSettings = settings({ navigation }, records.settings);
  }
  if (key === 'products' && existing && existing.originalImage !== next.originalImage) delete imageJobs[id];
  store.commit({ ...records, settings: nextSettings, imageJobs, [key]: id ? items.map((item) => item.id === id ? next : item) : [...items, next] });
  response(res, id ? 200 : 201, { [collection.item]: next, ...(input.menuLink !== undefined && key === 'pages' ? { settings: nextSettings } : {}) });
}

async function draftCopy(res, id) {
  const entry = findProduct(id);
  if (copies.has(id)) fail(409, 'العبارة التسويقية قيد الكتابة لهذا المنتج.');
  copies.add(id);
  try {
    const draft = await generateCopy(entry);
    const current = store.read();
    const latest = findProduct(id, current);
    if (['name', 'category', 'tagline', 'description'].some((key) => latest[key] !== entry[key])) {
      fail(409, 'تغيّرت بيانات المنتج أثناء كتابة النص. أعد المحاولة عند الحاجة.');
    }
    const result = product({ tagline: draft.tagline, description: draft.description }, latest);
    replaceProduct(current, result);
    response(res, 200, { product: result });
  } finally {
    copies.delete(id);
  }
}

async function beginImage(res, id) {
  const records = store.read();
  const entry = findProduct(id, records);
  const source = entry.originalImage || entry.image;
  const prior = records.imageJobs[id];
  if (prior?.status === 'pending' && prior.source === source) {
    return response(res, 202, { jobId: prior.jobId });
  }
  if (imageStarts.has(id)) fail(409, 'يبدأ تحسين هذه الصورة الآن.');
  const dataUrl = imageAsDataUrl(source);
  imageStarts.add(id);
  try {
    const { jobId } = await startImage(entry, dataUrl);
    if (typeof jobId !== 'string' || !/^[\w-]{1,150}$/.test(jobId)) fail(502, 'تعذّر بدء تحسين الصورة.');
    const current = store.read();
    const latest = findProduct(id, current);
    if ((latest.originalImage || latest.image) !== source) fail(409, 'تغيّرت الصورة الأصلية أثناء الطلب.');
    const job = { jobId, source, status: 'pending' };
    store.commit({ ...current, imageJobs: { ...current.imageJobs, [id]: job } });
    response(res, 202, { jobId });
  } finally {
    imageStarts.delete(id);
  }
}

async function completeImage(id, job) {
  const result = await checkImage(job.jobId);
  if (result.status === 'pending') return result;
  const current = store.read();
  const latest = findProduct(id, current);
  if (current.imageJobs[id]?.jobId !== job.jobId) fail(404, 'طلب تحسين الصورة غير موجود.');
  if ((latest.originalImage || latest.image) !== job.source) fail(409, 'تغيّرت الصورة الأصلية أثناء التحسين.');
  let url;
  let error = String(result.error || 'لم يكتمل تحسين الصورة.').slice(0, 400);
  if (result.status === 'completed') {
    try {
      url = saveImage(result.dataUrl);
    } catch (e) {
      if (!(e instanceof RequestError)) throw e;
      error = 'لم يرجع المزوّد صورة صالحة للتحسين.';
    }
  }
  if (!url) {
    store.commit({ ...current, imageJobs: { ...current.imageJobs, [id]: { ...job, status: 'failed', error } } });
    return { status: 'failed', error };
  }
  const entry = { ...latest, imageCandidate: url };
  replaceProduct(current, entry, { ...current.imageJobs, [id]: { ...job, status: 'completed' } });
  return { status: 'completed', product: entry };
}

async function pollImage(res, id, jobId) {
  const records = store.read();
  const entry = findProduct(id, records);
  const job = records.imageJobs[id];
  if (!job || job.jobId !== jobId) fail(404, 'طلب تحسين الصورة غير موجود.');
  if (job.status === 'completed') return response(res, 200, { status: job.status, product: entry });
  if (job.status === 'failed') return response(res, 200, { status: job.status, error: job.error });
  const key = id + ':' + jobId;
  let pending = imagePolls.get(key);
  if (!pending) {
    pending = completeImage(id, job).finally(() => imagePolls.delete(key));
    imagePolls.set(key, pending);
  }
  response(res, 200, await pending);
}

function storeView() {
  const { settings: storeSettings, products, offers, pages } = store.read();
  return {
    settings: storeSettings,
    products: products.filter((entry) => entry.published).map(({ originalImage, imageCandidate, importName, ...entry }) => entry),
    offers: offers.filter((entry) => entry.active),
    pages: pages.filter((entry) => entry.published),
  };
}

async function admin(req, res, route) {
  const method = req.method;
  if (method !== 'GET') verifyOrigin(req);
  if (method === 'POST' && route === '/api/admin/login') return login(req, res);
  requireAdmin(req);

  if (method === 'POST' && route === '/api/admin/logout') {
    sessions.delete(cookieId(req));
    cookie(res, req, '', 0);
    return response(res, 200, { ok: true });
  }
  if (method === 'GET' && route === '/api/admin') {
    const ai = await capabilities().catch(() => ({ copy: false, image: false }));
    const { settings: storeSettings, products, offers, pages } = store.read();
    return response(res, 200, { settings: storeSettings, products, offers, pages, ai });
  }
  if (method === 'POST' && route === '/api/admin/designs') {
    checkAccess('pages', false, true);
    const input = await body(req);
    const { settings: brand } = store.read();
    const options = await generatePageDesigns({
      settings: brand, page: input.page, request: input.request,
      count: input.count, base: input.base, useAI: input.useAI,
    });
    return response(res, 200, options);
  }
  if (method === 'PUT' && route === '/api/admin/settings') {
    const input = await body(req);
    if (input.fieldAccess !== undefined) fail(403, 'صلاحيات الحقول تُحدّد من تصميم المتجر.');
    const records = store.read();
    const next = settings(input, records.settings);
    for (const [field, group] of Object.entries(settingGroups)) checkAccess(group, records.settings[field], next[field]);
    store.commit({ ...records, settings: next });
    return response(res, 200, { settings: next });
  }
  if (method === 'POST' && route === '/api/admin/upload') {
    const { dataUrl } = await body(req, maxJsonBytes);
    return response(res, 201, { url: saveImage(dataUrl) });
  }
  if (method === 'POST' && route === '/api/admin/import') {
    checkAccess('products', false, true);
    const input = await body(req, 256 * 1024);
    const records = store.read();
    const { additions, products } = importProducts(input, records.products);
    if (additions.length + records.products.length > collections.products.limit) fail(409, 'دفعة الصور تتجاوز حد منتجات المتجر.');
    if (additions.length) store.commit({ ...records, products: [...records.products, ...additions] });
    return response(res, additions.length ? 201 : 200, { products });
  }
  const edit = /^\/api\/admin\/(products|offers|pages)(?:\/([a-f0-9-]{36}))?$/.exec(route);
  if (edit) return mutateCollection(req, res, edit[1], edit[2]);
  const ai = /^\/api\/admin\/products\/([a-f0-9-]{36})\/(copy|image)(?:\/([\w-]{1,150}))?$/.exec(route);
  if (ai) {
    checkAccess('products', false, true);
    if (method === 'POST' && !ai[3]) return ai[2] === 'copy' ? draftCopy(res, ai[1]) : beginImage(res, ai[1]);
    if (method === 'GET' && ai[2] === 'image' && ai[3]) return pollImage(res, ai[1], ai[3]);
  }
  fail(404, 'هذه العملية غير متاحة.');
}

function sendFile(req, res, file, status = 200, immutable = false) {
  const contentType = types[path.extname(file).toLowerCase()];
  const info = contentType && fs.statSync(file, { throwIfNoEntry: false });
  if (!info?.isFile()) fail(404, 'الملف غير موجود.');
  res.writeHead(status, {
    'Content-Type': contentType, 'Content-Length': info.size,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(file);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

async function handle(req, res) {
  res.setHeader('Content-Security-Policy', contentSecurityPolicy);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  let route;
  try {
    route = decodeURIComponent(new URL(req.url, 'http://store.local').pathname);
  } catch {
    fail(400, 'عنوان الطلب غير صالح.');
  }
  if (route === '/api/store' && req.method === 'GET') return response(res, 200, storeView());
  if (route === '/api/admin' || route.startsWith('/api/admin/')) return admin(req, res, route);
  if (route.startsWith('/api/')) fail(404, 'الصفحة غير موجودة.');
  if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'طريقة الطلب غير مسموحة.');
  if (route === '/admin' || route === '/admin/') return sendFile(req, res, path.join(publicDir, 'admin.html'));
  if (route === '/') return sendFile(req, res, path.join(publicDir, 'index.html'));
  const screen = /^\/(product|pages)\/([a-f0-9-]{36})\/?$/.exec(route);
  if (screen) {
    const records = store.read();
    const items = screen[1] === 'product' ? records.products : records.pages;
    const visible = items.some((item) => item.id === screen[2] && item.published);
    return sendFile(req, res, path.join(publicDir, 'index.html'), visible ? 200 : 404);
  }
  if (route.startsWith('/media/') && mediaName.test(route.slice(7))) {
    return sendFile(req, res, path.join(mediaDir, route.slice(7)), 200, true);
  }
  const parts = route.slice(1).split('/');
  if (parts.every((part) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(part))) {
    return sendFile(req, res, path.join(publicDir, ...parts));
  }
  fail(404, 'الصفحة غير موجودة.');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (res.headersSent) return res.destroy();
    if (err instanceof RequestError) return response(res, err.status, { error: err.message });
    if (err.status && Number.isInteger(err.status) && err.status >= 400 && err.status < 600) {
      return response(res, err.status, { error: String(err.message || 'تعذّرت العملية.').slice(0, 400) });
    }
    console.error(err.message);
    response(res, 500, { error: 'تعذّرت العملية. جرّب مرة أخرى.' });
  });
});
server.requestTimeout = 45000;
server.listen(Number(process.env.PORT || 3000), process.env.HOST || undefined, function () {
  console.log(`المتجر يعمل على المنفذ ${this.address().port}.`);
});
