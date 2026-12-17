'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sqlite = require('node:sqlite');

const Database = sqlite.Database || sqlite.DatabaseSync;

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const STORAGE_DIR = path.join(ROOT, 'storage');

fs.mkdirSync(STORAGE_DIR, { recursive: true });

/* ---------- Admin password ---------- */
let ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();
if (ADMIN_PASSWORD) {
  console.log('==============================================');
  console.log('  كلمة مرور لوحة التحكم مأخوذة من متغير');
  console.log('  البيئة ADMIN_PASSWORD (وليس من الملف).');
  console.log('  ملف storage/admin-password.txt يُتجاهَل الآن.');
  console.log('==============================================');
} else {
  const pwFile = path.join(STORAGE_DIR, 'admin-password.txt');
  if (fs.existsSync(pwFile)) {
    ADMIN_PASSWORD = fs.readFileSync(pwFile, 'utf8').trim();
  }
  if (!ADMIN_PASSWORD) {
    ADMIN_PASSWORD = crypto.randomBytes(9).toString('base64url');
    fs.writeFileSync(pwFile, ADMIN_PASSWORD, 'utf8');
  }
  console.log('==============================================');
  console.log('  كلمة مرور لوحة التحكم الحالية هي:');
  console.log('  ' + ADMIN_PASSWORD);
  console.log('  (انسخها بالضبط كما هي، بدون مسافات)');
  console.log('  محفوظة في: storage/admin-password.txt');
  console.log('  لتغييرها: عدّل الملف ثم أعد تشغيل السيرفر');
  console.log('==============================================');
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/* ---------- Database ---------- */
const db = new Database(path.join(STORAGE_DIR, 'data.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS menu_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    name_en TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    price REAL NOT NULL,
    icon TEXT NOT NULL DEFAULT 'cup',
    tag TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    people INTEGER NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const menuCount = db.prepare('SELECT COUNT(*) AS c FROM menu_items').get().c;
if (menuCount === 0) {
  const ins = db.prepare(
    'INSERT INTO menu_items (name, name_en, description, price, icon, tag, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const items = [
    ['إسبريسو', 'Espresso', 'جرعة مركّزة من بن مختص محمّص بعناية، بكريمة ذهبية غنية.', 10, 'espresso', '', 1],
    ['أمريكانو', 'Americano', 'إسبريسو مزدوج مع ماء ساخن، نكهة صافية وتحميص متوازن.', 12, 'cup', '', 2],
    ['لاتيه', 'Latte', 'إسبريسو ناعم مع حليب مبخّر مخملي ورسمة لاتيه آرت.', 16, 'cup', 'الأكثر طلبًا', 3],
    ['كابتشينو', 'Cappuccino', 'توازن كلاسيكي بين الإسبريسو والحليب ورغوة كثيفة.', 15, 'cup', '', 4],
    ['موكا', 'Mocha', 'إسبريسو مع شوكولاتة بلجيكية وحليب مبخّر، تُتوَّج بالكاكاو.', 18, 'cup', '', 5],
    ['قهوة سعودية', 'Saudi Coffee', 'دلة بُنّ خولاني مع هيل وزعفران، تُقدَّم مع تمر سكري.', 14, 'dallah', 'أصالة', 6],
    ['V60 مختصة', 'V60 Pour Over', 'ترشيح يدوي لبن مختص أحادي المنشأ، إيحاءات فاكهية مشرقة.', 22, 'v60', 'اختيار الباريستا', 7],
    ['آيس سبانش لاتيه', 'Iced Spanish Latte', 'إسبريسو بارد مع حليب مكثّف محلّى وثلج جليدي منعش.', 20, 'iced', 'منعش', 8]
  ];
  for (const it of items) ins.run(...it);
  console.log('تمت تهيئة المنيو الافتراضي (8 مشروبات).');
}

/* ---------- Sessions ---------- */
const sessions = new Map(); // token -> expiresAt (ms)
const SESSION_TTL = 1000 * 60 * 60 * 12;

function createSession() {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + SESSION_TTL);
  return token;
}
function isValidSession(token) {
  if (!token) return false;
  const exp = sessions.get(token);
  if (!exp) return false;
  if (Date.now() > exp) { sessions.delete(token); return false; }
  return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [t, exp] of sessions) if (now > exp) sessions.delete(t);
}, 1000 * 60 * 15).unref();

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function isAdmin(req) {
  return isValidSession(parseCookies(req).hb_session);
}

/* ---------- Rate limiting ---------- */
const rateBuckets = new Map(); // key -> [timestamps]
function rateLimited(key, max, windowMs) {
  const now = Date.now();
  const arr = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { rateBuckets.set(key, arr); return true; }
  arr.push(now);
  rateBuckets.set(key, arr);
  return false;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of rateBuckets) {
    const kept = arr.filter((t) => now - t < 1000 * 60 * 60);
    if (kept.length === 0) rateBuckets.delete(k); else rateBuckets.set(k, kept);
  }
}, 1000 * 60 * 30).unref();

function clientIp(req) {
  return (req.socket.remoteAddress || 'unknown');
}

/* ---------- Helpers ---------- */
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('payload_too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('bad_json'));
      }
    });
    req.on('error', () => reject(new Error('stream_error')));
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

const NOT_FOUND_HTML = `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>404 — حبة بن</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1c110b;color:#f3e8d8;font-family:'Readex Pro','Segoe UI',sans-serif;text-align:center}
.box{padding:2rem}
h1{font-size:5rem;margin:0;color:#c98a4b}
p{font-size:1.15rem;opacity:.85}
a{display:inline-block;margin-top:1rem;padding:.7rem 1.8rem;border-radius:999px;background:#c98a4b;color:#1c110b;text-decoration:none;font-weight:700}
</style></head><body><div class="box">
<h1>404</h1><p>يبدو أن هذا الفنجان فارغ… الصفحة غير موجودة.</p>
<a href="/">العودة إلى حبة بن</a></div></body></html>`;

function serveStatic(req, res, pathname) {
  let p = decodeURIComponent(pathname);
  if (p === '/') p = '/index.html';
  const resolved = path.normalize(path.join(PUBLIC_DIR, p));
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  let file = resolved;
  if (!path.extname(file)) {
    const clean = file + '.html';
    if (fs.existsSync(clean) && fs.statSync(clean).isFile()) file = clean;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(NOT_FOUND_HTML);
    return;
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
  });
  fs.createReadStream(file).pipe(res);
}

/* ---------- Validation ---------- */
const PHONE_RE = /^(05\d{8}|\+9665\d{8})$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const STATUSES = new Set(['new', 'confirmed', 'cancelled']);

function validateBooking(b) {
  const errors = [];
  const name = String(b.name || '').trim();
  const phone = String(b.phone || '').trim().replace(/[\s-]/g, '');
  const date = String(b.date || '').trim();
  const time = String(b.time || '').trim();
  const people = Number(b.people);
  const notes = String(b.notes || '').trim();

  if (name.length < 2 || name.length > 60) errors.push('الاسم يجب أن يكون بين 2 و60 حرفًا.');
  if (!PHONE_RE.test(phone)) errors.push('رقم الجوال يجب أن يكون بصيغة 05xxxxxxxx أو +9665xxxxxxxx.');
  if (!DATE_RE.test(date) || isNaN(new Date(date + 'T00:00:00').getTime())) {
    errors.push('التاريخ غير صالح.');
  } else {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (new Date(date + 'T00:00:00') < today) errors.push('لا يمكن الحجز في تاريخ سابق.');
  }
  if (!TIME_RE.test(time)) errors.push('الوقت غير صالح.');
  if (!Number.isInteger(people) || people < 1 || people > 14) errors.push('عدد الأشخاص يجب أن يكون بين 1 و14.');
  if (notes.length > 500) errors.push('الملاحظات يجب ألا تتجاوز 500 حرف.');

  return { errors, data: { name, phone, date, time, people, notes } };
}

/* ---------- API router ---------- */
async function handleApi(req, res, pathname) {
  const method = req.method;

  if (method === 'GET' && pathname === '/api/menu') {
    const rows = db.prepare(
      'SELECT id, name, name_en, description, price, icon, tag FROM menu_items ORDER BY sort_order'
    ).all();
    return sendJson(res, 200, { ok: true, items: rows });
  }

  if (method === 'POST' && pathname === '/api/bookings') {
    if (rateLimited('book:' + clientIp(req), 6, 1000 * 60 * 60)) {
      return sendJson(res, 429, { ok: false, errors: ['عدد المحاولات كبير، حاول مرة أخرى بعد قليل.'] });
    }
    let body;
    try { body = await readJsonBody(req); }
    catch (e) {
      return sendJson(res, e.message === 'payload_too_large' ? 413 : 400, { ok: false, errors: ['طلب غير صالح.'] });
    }
    const { errors, data } = validateBooking(body);
    if (errors.length) return sendJson(res, 422, { ok: false, errors });
    const info = db.prepare(
      'INSERT INTO bookings (name, phone, date, time, people, notes) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(data.name, data.phone, data.date, data.time, data.people, data.notes);
    return sendJson(res, 201, { ok: true, id: Number(info.lastInsertRowid) });
  }

  if (method === 'POST' && pathname === '/api/admin/login') {
    if (rateLimited('login:' + clientIp(req), 10, 1000 * 60 * 15)) {
      return sendJson(res, 429, { ok: false, error: 'محاولات كثيرة، انتظر قليلًا.' });
    }
    let body;
    try { body = await readJsonBody(req); }
    catch { return sendJson(res, 400, { ok: false, error: 'طلب غير صالح.' }); }
    const password = String(body.password || '').trim();
    if (!password || !safeEqual(password, ADMIN_PASSWORD)) {
      console.log('⚠ محاولة دخول فاشلة للوحة التحكم — تأكد أنك تستخدم الكلمة المطبوعة أعلاه عند تشغيل السيرفر.');
      return sendJson(res, 401, { ok: false, error: 'كلمة المرور غير صحيحة. انسخها من الكونسول أو من ملف storage/admin-password.txt بدون مسافات.' });
    }
    const token = createSession();
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': `hb_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL / 1000}`
    });
    return res.end(JSON.stringify({ ok: true }));
  }

  if (method === 'POST' && pathname === '/api/admin/logout') {
    const token = parseCookies(req).hb_session;
    if (token) sessions.delete(token);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': 'hb_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'
    });
    return res.end(JSON.stringify({ ok: true }));
  }

  if (method === 'GET' && pathname === '/api/admin/session') {
    return sendJson(res, 200, { ok: true, authenticated: isAdmin(req) });
  }

  /* --- protected routes --- */
  if (pathname.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return sendJson(res, 401, { ok: false, error: 'غير مصرّح.' });

    if (method === 'GET' && pathname === '/api/admin/bookings') {
      const rows = db.prepare(
        'SELECT id, name, phone, date, time, people, notes, status, created_at FROM bookings ORDER BY date DESC, time DESC, id DESC'
      ).all();
      return sendJson(res, 200, { ok: true, bookings: rows });
    }

    const m = pathname.match(/^\/api\/admin\/bookings\/(\d+)$/);
    if (method === 'PATCH' && m) {
      let body;
      try { body = await readJsonBody(req); }
      catch { return sendJson(res, 400, { ok: false, error: 'طلب غير صالح.' }); }
      const status = String(body.status || '');
      if (!STATUSES.has(status)) return sendJson(res, 422, { ok: false, error: 'حالة غير صالحة.' });
      const info = db.prepare('UPDATE bookings SET status = ? WHERE id = ?').run(status, Number(m[1]));
      if (Number(info.changes) === 0) return sendJson(res, 404, { ok: false, error: 'الحجز غير موجود.' });
      return sendJson(res, 200, { ok: true });
    }
  }

  return sendJson(res, 404, { ok: false, error: 'المسار غير موجود.' });
}

/* ---------- Server ---------- */
const server = http.createServer((req, res) => {
  Promise.resolve().then(async () => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname);
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(req, res, pathname);
    } else {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    }
  }).catch((err) => {
    console.error('Request error:', err);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'خطأ داخلي في الخادم.' });
    else res.end();
  });
});

server.listen(PORT, HOST, () => {
  console.log(`☕ حبة بن يعمل الآن على http://${HOST || 'localhost'}:${PORT}`);
  console.log(`   لوحة التحكم: http://${HOST || 'localhost'}:${PORT}/admin`);
});
