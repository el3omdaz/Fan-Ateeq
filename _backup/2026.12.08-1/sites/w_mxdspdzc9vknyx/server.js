'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sqlite = require('node:sqlite');
const Database = sqlite.Database || sqlite.DatabaseSync;

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST;
const PUBLIC_DIR = path.join(__dirname, 'public');
const STORAGE_DIR = path.join(__dirname, 'storage');
fs.mkdirSync(STORAGE_DIR, { recursive: true });

/* ---------- Admin password ---------- */
let adminPassword = (process.env.ADMIN_PASSWORD || '').trim();
const pwFile = path.join(STORAGE_DIR, 'admin-password.txt');
if (!adminPassword) {
  if (fs.existsSync(pwFile)) {
    adminPassword = fs.readFileSync(pwFile, 'utf8').trim();
  }
  if (!adminPassword) {
    adminPassword = crypto.randomBytes(9).toString('base64url');
    fs.writeFileSync(pwFile, adminPassword + '\n', 'utf8');
    console.log('==============================================');
    console.log(' كلمة مرور لوحة التحكم (/admin): ' + adminPassword);
    console.log(' محفوظة في storage/admin-password.txt');
    console.log('==============================================');
  }
}
const adminHash = crypto.createHash('sha256').update(adminPassword).digest();

/* ---------- Database ---------- */
const db = new Database(path.join(STORAGE_DIR, 'khinnah.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    notes TEXT NOT NULL,
    price REAL NOT NULL,
    image TEXT NOT NULL,
    available INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    address TEXT NOT NULL,
    items_json TEXT NOT NULL,
    total REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL
  );
`);

const productCount = db.prepare('SELECT COUNT(*) AS c FROM products').get().c;
if (productCount === 0) {
  const seed = [
    ['خِنَّه ٠١', 'men', 'عود · جلد · عنبر', 12, '/assets/img/product-1.jpg'],
    ['خِنَّه ٠٢', 'men', 'عود · جلد · عنبر', 12, '/assets/img/product-2.jpg'],
    ['خِنَّه ٠٣', 'men', 'عود · جلد · عنبر', 12, '/assets/img/product-3.jpg'],
    ['خِنَّه ٠٤', 'women', 'ورد · فانيلا · مسك', 12, '/assets/img/product-1.jpg'],
    ['خِنَّه ٠٥', 'women', 'ورد · فانيلا · مسك', 12, '/assets/img/product-2.jpg'],
    ['خِنَّه ٠٦', 'women', 'ورد · فانيلا · مسك', 12, '/assets/img/product-3.jpg'],
    ['خِنَّه ٠٧', 'unisex', 'حمضيات · خشب · مسك', 12, '/assets/img/product-1.jpg'],
    ['خِنَّه ٠٨', 'unisex', 'حمضيات · خشب · مسك', 12, '/assets/img/product-2.jpg'],
    ['خِنَّه ٠٩', 'unisex', 'حمضيات · خشب · مسك', 12, '/assets/img/product-3.jpg'],
    ['خِنَّه ١٠', 'niche', 'زعفران · بخور · عنبر رمادي', 18, '/assets/img/product-1.jpg'],
    ['خِنَّه ١١', 'niche', 'زعفران · بخور · عنبر رمادي', 18, '/assets/img/product-2.jpg'],
    ['خِنَّه ١٢', 'niche', 'زعفران · بخور · عنبر رمادي', 18, '/assets/img/product-3.jpg']
  ];
  const ins = db.prepare('INSERT INTO products (name, category, notes, price, image) VALUES (?, ?, ?, ?, ?)');
  for (const row of seed) ins.run(...row);
  console.log('[db] تم إنشاء المنتجات الافتراضية (' + seed.length + ' عطر)');
}

/* ---------- Sessions ---------- */
const sessions = new Map(); // token -> expiry ms
const SESSION_TTL = 1000 * 60 * 60 * 12;

function createSession() {
  const token = crypto.randomBytes(24).toString('base64url');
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
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/* ---------- Rate limit (public orders) ---------- */
const rateMap = new Map(); // ip -> timestamps[]
function rateLimited(ip, max = 6, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const list = (rateMap.get(ip) || []).filter(t => now - t < windowMs);
  if (list.length >= max) { rateMap.set(ip, list); return true; }
  list.push(now);
  rateMap.set(ip, list);
  if (rateMap.size > 5000) rateMap.clear();
  return false;
}

/* ---------- Helpers ---------- */
function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}
function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function readJSON(req) {
  const raw = await readBody(req);
  try { return JSON.parse(raw || '{}'); } catch { return null; }
}
function safeEqualPassword(input) {
  const inputHash = crypto.createHash('sha256').update(String(input)).digest();
  return crypto.timingSafeEqual(inputHash, adminHash);
}
const CATEGORIES = ['men', 'women', 'unisex', 'niche'];
const STATUSES = ['new', 'processing', 'done', 'cancelled'];

/* ---------- API ---------- */
async function handleApi(req, res, pathname, query) {
  const ip = req.socket.remoteAddress || 'unknown';

  // Public: products
  if (pathname === '/api/products' && req.method === 'GET') {
    const cat = query.get('category');
    let rows;
    if (cat && CATEGORIES.includes(cat)) {
      rows = db.prepare('SELECT id, name, category, notes, price, image, available FROM products WHERE category = ? ORDER BY id').all(cat);
    } else {
      rows = db.prepare('SELECT id, name, category, notes, price, image, available FROM products ORDER BY id').all();
    }
    return sendJSON(res, 200, { products: rows });
  }

  // Public: create order
  if (pathname === '/api/orders' && req.method === 'POST') {
    if (rateLimited(ip)) return sendJSON(res, 429, { error: 'محاولات كثيرة، جرّب بعد قليل' });
    const body = await readJSON(req);
    if (!body) return sendJSON(res, 400, { error: 'بيانات غير صالحة' });

    const name = String(body.name || '').trim();
    const phone = String(body.phone || '').trim();
    const address = String(body.address || '').trim();
    const items = Array.isArray(body.items) ? body.items : [];

    if (name.length < 2 || name.length > 80) return sendJSON(res, 400, { error: 'الاسم مطلوب (حرفان على الأقل)' });
    if (!/^[+\d\s-]{6,20}$/.test(phone)) return sendJSON(res, 400, { error: 'رقم الهاتف غير صالح' });
    if (address.length < 5 || address.length > 300) return sendJSON(res, 400, { error: 'العنوان مطلوب (٥ أحرف على الأقل)' });
    if (items.length < 1 || items.length > 30) return sendJSON(res, 400, { error: 'السلة فارغة' });

    const clean = [];
    let total = 0;
    for (const it of items) {
      const id = Number(it && it.id);
      const qty = Number(it && it.qty);
      if (!Number.isInteger(id) || !Number.isInteger(qty) || qty < 1 || qty > 20) {
        return sendJSON(res, 400, { error: 'عناصر السلة غير صالحة' });
      }
      const p = db.prepare('SELECT id, name, price, available FROM products WHERE id = ?').get(id);
      if (!p || !p.available) return sendJSON(res, 400, { error: 'أحد العطور لم يعد متوفرًا، حدّث السلة' });
      clean.push({ id: p.id, name: p.name, price: p.price, qty });
      total += p.price * qty;
    }

    const code = 'KH-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    db.prepare('INSERT INTO orders (code, customer_name, phone, address, items_json, total, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(code, name, phone, address, JSON.stringify(clean), total, 'new', new Date().toISOString());
    return sendJSON(res, 201, { ok: true, code, total });
  }

  // Admin: login
  if (pathname === '/api/admin/login' && req.method === 'POST') {
    if (rateLimited('login:' + ip, 10, 10 * 60 * 1000)) return sendJSON(res, 429, { error: 'محاولات كثيرة، انتظر قليلًا' });
    const body = await readJSON(req);
    if (!body || typeof body.password !== 'string' || body.password.length > 200) {
      return sendJSON(res, 400, { error: 'بيانات غير صالحة' });
    }
    if (!safeEqualPassword(body.password)) return sendJSON(res, 401, { error: 'كلمة المرور غير صحيحة' });
    const token = createSession();
    res.setHeader('Set-Cookie', `khn_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL / 1000}`);
    return sendJSON(res, 200, { ok: true });
  }

  if (pathname === '/api/admin/logout' && req.method === 'POST') {
    const token = parseCookies(req).khn_session;
    if (token) sessions.delete(token);
    res.setHeader('Set-Cookie', 'khn_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    return sendJSON(res, 200, { ok: true });
  }

  if (pathname === '/api/admin/session' && req.method === 'GET') {
    return sendJSON(res, 200, { authenticated: isValidSession(parseCookies(req).khn_session) });
  }

  // Everything below requires auth
  if (pathname.startsWith('/api/admin/')) {
    if (!isValidSession(parseCookies(req).khn_session)) {
      return sendJSON(res, 401, { error: 'غير مصرّح' });
    }

    if (pathname === '/api/admin/orders' && req.method === 'GET') {
      const rows = db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 200').all();
      const orders = rows.map(o => ({
        id: o.id, code: o.code, name: o.customer_name, phone: o.phone, address: o.address,
        items: JSON.parse(o.items_json), total: o.total, status: o.status, createdAt: o.created_at
      }));
      return sendJSON(res, 200, { orders });
    }

    let m = pathname.match(/^\/api\/admin\/orders\/(\d+)$/);
    if (m && req.method === 'PATCH') {
      const body = await readJSON(req);
      if (!body || !STATUSES.includes(body.status)) return sendJSON(res, 400, { error: 'حالة غير صالحة' });
      const r = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(body.status, Number(m[1]));
      if (!r.changes) return sendJSON(res, 404, { error: 'الطلب غير موجود' });
      return sendJSON(res, 200, { ok: true });
    }

    if (pathname === '/api/admin/products' && req.method === 'GET') {
      const rows = db.prepare('SELECT id, name, category, notes, price, image, available FROM products ORDER BY id').all();
      return sendJSON(res, 200, { products: rows });
    }

    m = pathname.match(/^\/api\/admin\/products\/(\d+)$/);
    if (m && req.method === 'PATCH') {
      const body = await readJSON(req);
      if (!body) return sendJSON(res, 400, { error: 'بيانات غير صالحة' });
      const id = Number(m[1]);
      const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      if (!p) return sendJSON(res, 404, { error: 'المنتج غير موجود' });

      const name = typeof body.name === 'string' && body.name.trim().length >= 1 && body.name.trim().length <= 80 ? body.name.trim() : p.name;
      const notes = typeof body.notes === 'string' && body.notes.trim().length >= 1 && body.notes.trim().length <= 120 ? body.notes.trim() : p.notes;
      const price = Number(body.price);
      const finalPrice = Number.isFinite(price) && price > 0 && price < 10000 ? Math.round(price * 100) / 100 : p.price;
      const available = body.available === undefined ? p.available : (body.available ? 1 : 0);

      db.prepare('UPDATE products SET name = ?, notes = ?, price = ?, available = ? WHERE id = ?')
        .run(name, notes, finalPrice, available, id);
      return sendJSON(res, 200, { ok: true });
    }
  }

  return sendJSON(res, 404, { error: 'المسار غير موجود' });
}

/* ---------- Static files ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function serveFile(res, filePath, status = 200) {
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const stream = fs.createReadStream(filePath);
  stream.on('open', () => {
    res.writeHead(status, {
      'Content-Type': type,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400'
    });
    stream.pipe(res);
  });
  stream.on('error', () => serve404(res));
}

function serve404(res) {
  const p = path.join(PUBLIC_DIR, '404.html');
  if (fs.existsSync(p)) return serveFile(res, p, 404);
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404');
}

function handleStatic(req, res, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return serve404(res); }
  const safePath = path.normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.join(PUBLIC_DIR, safePath);
  if (!filePath.startsWith(PUBLIC_DIR)) return serve404(res);

  if (decoded === '/' || decoded === '') filePath = path.join(PUBLIC_DIR, 'index.html');

  let stat = null;
  try { stat = fs.statSync(filePath); } catch { /* ignore */ }

  if (stat && stat.isDirectory()) {
    const idx = path.join(filePath, 'index.html');
    if (fs.existsSync(idx)) return serveFile(res, idx);
    return serve404(res);
  }
  if (stat && stat.isFile()) return serveFile(res, filePath);

  // clean URLs: /men -> men.html
  if (!path.extname(filePath)) {
    const htmlPath = filePath + '.html';
    if (htmlPath.startsWith(PUBLIC_DIR) && fs.existsSync(htmlPath)) return serveFile(res, htmlPath);
  }
  return serve404(res);
}

/* ---------- Server ---------- */
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname, url.searchParams);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Method Not Allowed');
    }
    handleStatic(req, res, pathname);
  } catch (err) {
    if (!res.headersSent) sendJSON(res, 500, { error: 'خطأ في الخادم' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`متجر خِنَّه يعمل على http://localhost:${PORT}`);
  console.log(`لوحة التحكم: http://localhost:${PORT}/admin`);
});
