// تشغيل المواقع المولّدة للمعاينة داخل الاستوديو.
// كل موقع خادم Node.js مستقل على منفذ خاص (أصل مختلف عن الاستوديو فلا يصل لواجهاته)، بصلاحيات ملفات
// محصورة في مجلد المشروع (Node --permission: لا قراءة ولا كتابة خارجه، ولا تشغيل برامج أخرى).
// الموقع الذي بلا خادم يُعرض بخادم ملفات ثابت داخلي.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';

const runs = new Map();
const PORT_FROM = Number(process.env.SITES_PORT_FROM) || 4310;
const PORT_TO = PORT_FROM + 89;
const MAX_LOG = 300;
const READY_MS = 12000;

const MIME = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', ico: 'image/x-icon',
  txt: 'text/plain; charset=utf-8', xml: 'application/xml; charset=utf-8', webmanifest: 'application/manifest+json', woff2: 'font/woff2', woff: 'font/woff', mp4: 'video/mp4',
};

function log(run, text, kind = 'out') {
  for (const line of String(text).replace(/\r/g, '').split('\n')) {
    if (!line.trim()) continue;
    run.logs.push({ t: Date.now(), k: kind, s: line.slice(0, 2000) });
  }
  if (run.logs.length > MAX_LOG) run.logs.splice(0, run.logs.length - MAX_LOG);
}

const portFree = (port) =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });

async function freePort(preferred) {
  const taken = new Set([...runs.values()].map((r) => r.port));
  const order = preferred ? [preferred] : [];
  for (let p = PORT_FROM; p <= PORT_TO; p++) if (p !== preferred) order.push(p);
  for (const p of order) if (!taken.has(p) && (await portFree(p))) return p;
  throw new Error('لا يوجد منفذ متاح لتشغيل الموقع — أوقف بعض المواقع الأخرى');
}

const canConnect = (port) =>
  new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.setTimeout(800, () => { s.destroy(); resolve(false); });
  });

// ملف التشغيل: server.js، أو ما يذكره package.json
export function entryOf(dir) {
  if (fs.existsSync(path.join(dir, 'server.js'))) return 'server.js';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const fromStart = /node\s+([\w./-]+\.c?js)/.exec(pkg.scripts?.start || '')?.[1];
    for (const f of [fromStart, pkg.main]) if (f && !f.includes('..') && fs.existsSync(path.join(dir, f))) return f;
  } catch {
    /* لا يوجد package.json صالح */
  }
  return null;
}

function staticServer(root) {
  return http.createServer((req, res) => {
    let p = '/';
    try {
      p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      /* مسار غير صالح */
    }
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(root, path.normalize(p).replace(/^[/\\]+/, ''));
    if (!file.startsWith(root)) {
      res.writeHead(403);
      return res.end();
    }
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('الصفحة غير موجودة');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  });
}

export function runInfo(id) {
  const r = runs.get(id);
  if (!r) return { status: 'stopped', logs: [] };
  return { status: r.status, port: r.port, kind: r.kind, entry: r.entry, startedAt: r.startedAt, restarts: r.restarts, error: r.error || '', logs: r.logs.slice(-150) };
}

export async function stopSite(id) {
  const r = runs.get(id);
  if (!r) return;
  r.stopping = true;
  if (r.child && r.child.exitCode == null) {
    const gone = new Promise((resolve) => r.child.once('exit', resolve));
    r.child.kill();
    await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 3000))]);
  }
  if (r.server) await new Promise((resolve) => r.server.close(() => resolve()));
  r.status = 'stopped';
  log(r, '⏹ أُوقف الموقع', 'sys');
}

// يشغّل (أو يعيد تشغيل) الموقع ويعيد حالته بعد أن يفتح منفذه أو يتعطل
export async function startSite(id, dir, { adminPassword = 'admin123', storeAI } = {}) {
  const prev = runs.get(id);
  await stopSite(id);
  // المسار الحقيقي الكامل (لا الاسم المختصر 8.3 في ويندوز) حتى تطابق صلاحيات الملفات مسار التشغيل
  const root = fs.realpathSync.native(dir);
  const run = { id, status: 'starting', port: await freePort(prev?.port), logs: prev?.logs || [], startedAt: Date.now(), restarts: (prev?.restarts || 0) + 1 };
  runs.set(id, run);
  const entry = entryOf(root);
  run.entry = entry;

  if (!entry) {
    // موقع بلا خادم: نعرض مجلد public (أو جذر المشروع) بخادم ملفات ثابت
    run.kind = 'static';
    const pub = fs.existsSync(path.join(root, 'public')) ? path.join(root, 'public') : root;
    run.server = staticServer(pub);
    await new Promise((resolve, reject) => run.server.once('error', reject).listen(run.port, '127.0.0.1', resolve));
    run.status = 'running';
    log(run, `▶ واجهة بدون خادم على المنفذ ${run.port}`, 'sys');
    return runInfo(id);
  }

  run.kind = 'node';
  log(run, `▶ تشغيل node ${entry} على المنفذ ${run.port}`, 'sys');
  const args = ['--permission', `--allow-fs-read=${root}`, `--allow-fs-write=${root}`, '--disable-warning=ExperimentalWarning', entry];
  const env = { PORT: String(run.port), HOST: '127.0.0.1', ADMIN_PASSWORD: adminPassword, NODE_ENV: 'development', PATH: process.env.PATH || '', SystemRoot: process.env.SystemRoot || '', TZ: process.env.TZ || '' };
  if (storeAI) Object.assign(env, { STORE_AI_URL: storeAI.url, STORE_AI_TOKEN: storeAI.token });
  const child = spawn(process.execPath, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  run.child = child;
  child.stdout.on('data', (d) => log(run, d.toString('utf8'), 'out'));
  child.stderr.on('data', (d) => log(run, d.toString('utf8'), 'err'));
  // «close» بعد انتهاء العملية وقراءة كل مخرجاتها، فيحوي السجل سبب التعطل كاملاً
  let ended = false;
  const exited = new Promise((resolve) => {
    child.once('error', (e) => {
      log(run, e.message, 'err');
      ended = true;
      resolve(-1);
    });
    child.once('close', (code) => {
      ended = true;
      if (runs.get(id) === run && !run.stopping) {
        run.status = 'crashed';
        run.error = `توقف الخادم (رمز الخروج ${code ?? '—'})`;
        log(run, `✕ ${run.error}`, 'sys');
      }
      resolve(code);
    });
  });

  const t0 = Date.now();
  while (Date.now() - t0 < READY_MS) {
    if (ended) {
      if (run.status !== 'crashed') Object.assign(run, { status: 'crashed', error: run.error || 'تعذّر تشغيل الخادم' });
      return runInfo(id);
    }
    if (await canConnect(run.port)) {
      run.status = 'running';
      log(run, `✓ الموقع يعمل: http://localhost:${run.port}/`, 'sys');
      return runInfo(id);
    }
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 200))]);
  }
  run.error = `الخادم لم يفتح المنفذ ${run.port} — يجب أن يستمع على process.env.PORT`;
  log(run, `✕ ${run.error}`, 'sys');
  await stopSite(id);
  run.status = 'crashed';
  return runInfo(id);
}

export function stopAll() {
  for (const r of runs.values()) {
    try {
      r.child?.kill();
      r.server?.close();
    } catch {
      /* تجاهل */
    }
  }
}
// إغلاق الاستوديو يغلق المواقع المفتوحة معه (في ويندوز لا تُغلق العمليات الفرعية تلقائياً)
process.on('exit', stopAll);
