import { auth } from './auth.js';
import { creativeRoutes } from './creative.js';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSettings, updateSettings, maskKey, MEDIA_DIR, UPLOAD_DIR, flushAll } from './store.js';
import { listModels } from './openrouter.js';
import { library, saveLibrary, getItem, upsertItem, refreshItem, startPoller } from './piapi.js';
import { publicCatalog, generate, retryItem, routePreview } from './catalog.js';
import { kieCredits, CREDIT_USD } from './kie.js';
import { resetHealth } from './router.js';
import { kieChatPrice } from './kie-chat.js';
import { chatRoute } from './llm.js';
import { uploadDataUrl, uploadLocal, listUploads, deleteUpload } from './upload.js';
import { chatRouter } from './chat.js';
import { seriesRouter } from './series.js';
import { enhancePrompt, templatePrompt } from './prompts.js';
import { brandsRouter } from './brands.js';
import { costsRouter } from './costs.js';
import { calendarRouter } from './calendar.js';
import { montageRouter, retryMontage, recoverMontages } from './montage.js';
import { directorRouter, recoverProductions } from './director.js';
import { sitesRouter, recoverSites, startSiteWatcher } from './sites.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// STUDIO_DIST: واجهة مبنية في مجلد آخر (لتجربة نسخة اختبار دون لمس واجهة التطبيق الأساسي)
const DIST = path.resolve(process.env.STUDIO_DIST || path.join(__dirname, '..', 'dist'));
// رقم الإصدار: إن اختلف عن إصدار الواجهة تُظهر الواجهة تنبيهاً بإعادة التشغيل
const APP_VERSION = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'version.json'), 'utf8').replace(/^\uFEFF/, '')).version;
const PORT = Number(process.argv.find((a) => a.startsWith('--port='))?.slice(7)) || Number(process.env.PORT) || 3333;

const app = express();
app.use(express.json({ limit: '90mb' }));
app.use((req,res,next)=>{res.setHeader('Referrer-Policy','no-referrer');next();});
auth(app);

// غلاف للمعالجات غير المتزامنة: أي خطأ يرجع JSON واضح
const h = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    console.error('[error]', req.method, req.path, e.message);
    if (!res.headersSent) res.status(400).json({ error: e.message || 'خطأ غير معروف' });
  });

// sandbox: التطبيق يعمل على مزوّدين وهميين (npm run sandbox) — تُظهر الواجهة شريطاً واضحاً بذلك
app.get('/api/version', (req, res) => res.json({ version: APP_VERSION, sandbox: process.env.STUDIO_SANDBOX === '1' }));

creativeRoutes(app,h);
// ---------- الإعدادات ----------
app.get('/api/settings', (req, res) => {
  const s = getSettings();
  res.json({ ...s, piapiKey: maskKey(s.piapiKey), openrouterKey: maskKey(s.openrouterKey), kieKey: maskKey(s.kieKey) });
});

app.put('/api/settings', (req, res) => {
  const allowed = ['piapiKey', 'openrouterKey', 'chatModel', 'freeMode', 'freeChatModel', 'roles', 'serviceMode', 'monthlyBudget', 'rehostImages', 'kieKey', 'providerMode', 'chatProvider'];
  const patch = {};
  for (const k of allowed) if (req.body[k] !== undefined && !({piapiKey:process.env.PIAPI_API_KEY,kieKey:process.env.KIE_API_KEY,openrouterKey:process.env.OPENROUTER_API_KEY}[k])) patch[k] = req.body[k];
  // مفتاح جديد قد يكون لخطة تسمح بالرفع، أو برصيد جديد
  if (patch.piapiKey !== undefined) {
    patch.uploadBlocked = false;
    resetHealth('piapi');
  }
  if (patch.kieKey !== undefined) resetHealth('kie');
  updateSettings(patch);
  res.json({ ok: true });
});

app.post('/api/test/:which', h(async (req, res) => {
  const s = getSettings();
  if (req.params.which === 'openrouter') {
    const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${s.openrouterKey}` } });
    if (!r.ok) throw new Error('مفتاح OpenRouter غير صالح');
    const j = await r.json();
    const d = j.data || {};
    const left = d.limit_remaining ?? (d.limit != null ? d.limit - d.usage : null);
    return res.json({ message: `✓ OpenRouter يعمل${left != null ? ` — الرصيد المتبقي $${Number(left).toFixed(2)}` : ''}${d.is_free_tier ? ' (حساب مجاني)' : ''}` });
  }
  if (req.params.which === 'kie') {
    const credits = await kieCredits();
    resetHealth('kie');
    // فحص الرفع المجاني (صورة 1×1)
    const up = await uploadDataUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'kie-check.png').catch((e) => ({ warning: e.message }));
    const upNote = up.url ? ' · رفع الملفات المجاني يعمل ✓' : ` · ⚠️ تعذّر الرفع: ${up.warning || ''}`;
    if (up.local) deleteUpload(up.local);
    return res.json({ message: `✓ kie.ai يعمل — الرصيد ${credits.toLocaleString('en')} نقطة ≈ $${(credits * CREDIT_USD).toFixed(2)}${upNote}` });
  }
  const r = await fetch('https://api.piapi.ai/account/info', { headers: { 'x-api-key': s.piapiKey } });
  const text = await r.text();
  if (!r.ok) throw new Error(`مفتاح PiAPI غير صالح (${r.status})`);
  let credits = '';
  let plan = '';
  try {
    const d = JSON.parse(text).data || {};
    if (d.equivalent_in_usd != null) credits = ` — الرصيد $${Number(d.equivalent_in_usd).toFixed(2)}`;
    else if (d.credits != null) credits = ` — الرصيد ${d.credits}`;
    if (d.plan) plan = ` — الخطة: ${d.plan}`;
  } catch {
    /* تجاهل */
  }
  // فحص صلاحية رفع الملفات (مجاني): يحدد هل تُرسل المراجع كروابط أم مباشرة
  const probe = await fetch('https://upload.theapi.app/api/ephemeral_resource', {
    method: 'POST',
    headers: { 'x-api-key': s.piapiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_name: 'check.png', file_data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' }),
  }).catch(() => null);
  const blocked = probe?.status === 403;
  if (probe) updateSettings({ uploadBlocked: blocked });
  const uploadNote = blocked ? ' · ⚠️ الخطة لا تسمح برفع الملفات: ستُرسل ملفاتك مباشرة للنماذج المعلَّمة بـ 💾' : probe?.ok ? ' · رفع الملفات متاح ✓' : '';
  res.json({ message: `✓ PiAPI يعمل${credits}${plan}${uploadNote}` });
}));

// ---------- OpenRouter ----------
// كل نموذج مع سعره في kie.ai إن كان متوفراً هناك (نماذج Claude)
app.get('/api/openrouter/models', h(async (req, res) => res.json((await listModels(req.query.refresh === '1')).map((m) => ({ ...m, kie: kieChatPrice(m.id) })))));
app.get('/api/llm/route', (req, res) => res.json(chatRoute(String(req.query.model || ''))));

// ---------- الكتالوج والتوليد ----------
app.get('/api/catalog', h(async (req, res) => res.json(await publicCatalog())));
app.post('/api/generate', h(async (req, res) => res.json(await generate(req.body))));
app.post('/api/route', h(async (req, res) => res.json(await routePreview(req.body))));
app.post('/api/prompt/enhance', h(async (req, res) => res.json(await enhancePrompt(req.body))));
app.post('/api/prompt/template', h(async (req, res) => res.json(await templatePrompt(req.body))));

// ---------- الرفع ----------
app.post('/api/upload', h(async (req, res) => res.json(await uploadDataUrl(req.body.dataUrl, req.body.name, !!req.body.localOnly))));
// رابط عام إن أمكن، وإلا المسار المحلي (يُرسل مباشرة للنماذج التي تقبل الملفات)
app.post('/api/upload/from-local', h(async (req, res) => res.json({ url: await uploadLocal(req.body.local).catch(() => req.body.local) })));
app.get('/api/uploads', (req, res) => res.json(listUploads()));
app.delete('/api/uploads', h(async (req, res) => {
  deleteUpload(String(req.query.local || ''));
  res.json({ ok: true });
}));

// ---------- المكتبة ----------
app.get('/api/library', (req, res) => res.json(library().map(({ raw, ...it }) => it)));

app.get('/api/library/:id', h(async (req, res) => {
  const it = getItem(req.params.id);
  if (!it) throw new Error('غير موجود');
  res.json(await refreshItem(it).catch(() => it));
}));

app.put('/api/library/:id', (req, res) => {
  const it = getItem(req.params.id);
  if (!it) return res.status(404).json({ error: 'غير موجود' });
  const patch = {};
  for (const k of ['favorite', 'title', 'tags']) if (req.body[k] !== undefined && !({piapiKey:process.env.PIAPI_API_KEY,kieKey:process.env.KIE_API_KEY,openrouterKey:process.env.OPENROUTER_API_KEY}[k])) patch[k] = req.body[k];
  res.json(upsertItem({ id: it.id, ...patch }));
});

app.delete('/api/library/:id', (req, res) => {
  const items = library();
  const it = items.find((i) => i.id === req.params.id);
  if (it) {
    for (const o of it.outputs || []) {
      if (o.local?.startsWith('/media/')) fs.rm(path.join(MEDIA_DIR, path.basename(o.local)), { force: true }, () => {});
    }
    saveLibrary(items.filter((i) => i.id !== it.id));
  }
  res.json({ ok: true });
});

app.post('/api/library/:id/retry', h(async (req, res) => {
  const it = getItem(req.params.id);
  if (it?.source === 'montage') return res.json(retryMontage(it));
  res.json(await retryItem(req.params.id, req.body?.provider));
}));

// ---------- المحادثة والمسلسلات ----------
app.use('/api', chatRouter(h));
app.use('/api/series', seriesRouter(h));
app.use('/api/brands', brandsRouter());
app.use('/api/costs', costsRouter(h, library));
app.use('/api/calendars', calendarRouter(h));
app.use('/api/montage', montageRouter(h));
app.use('/api/productions', directorRouter(h));
app.use('/api/sites', sitesRouter(h));

// ---------- الملفات ----------
app.use('/media', express.static(MEDIA_DIR, { maxAge: 0, setHeaders: res => res.setHeader('Cache-Control','private, no-store') }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: 0, setHeaders: res => res.setHeader('Cache-Control','private, no-store') }));
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get(/^\/(?!api|media|uploads).*/, (req, res) => res.sendFile(path.join(DIST, 'index.html')));
}

app.use('/api', (req, res) => res.status(404).json({ error: 'مسار غير موجود' }));

recoverMontages();
recoverProductions();
recoverSites();
startPoller();
startSiteWatcher();
const server = app.listen(PORT, () => {
  console.log(`\n  🎬 الفن العتيق يعمل على: http://localhost:${PORT}\n`);
});
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`المنفذ ${PORT} مستخدم — أغلق النسخة الأخرى من التطبيق أولاً.`);
  else console.error(e);
  process.exit(1);
});
// إغلاق نافذة التطبيق في ويندوز يصل كـ SIGHUP: نحفظ ما في الذاكرة (ومنه نقاط حفظ المخرج) قبل الخروج
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, () => { flushAll(); process.exit(0); });
process.on('uncaughtException', (e) => console.error('[uncaught]', e));
process.on('unhandledRejection', (e) => console.error('[unhandled]', e));
