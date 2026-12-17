// قسم بناء المواقع: صيغة الملفات، البناء والتعديل وجولة الإصلاح والاستكمال بعد الانقطاع، النسخ والاسترجاع،
// التشغيل بصلاحيات محصورة في مجلد المشروع، صور الموقع والتصاميم المرسومة، التنزيل، والإيقاف.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { setup, until, seedUpload } from './helpers/env.js';

const env = await setup();
const express = (await import('express')).default;
const { sitesRouter, startSiteWatcher, projectDir, recoverSites } = await import('../server/sites.js');
const { createParser, applyBlocks, applyEdit, safePath } = await import('../server/site-format.js');
const { zip } = await import('../server/zip.js');
const { startPoller, library } = await import('../server/piapi.js');
const { stopSite } = await import('../server/site-runner.js');
const { flushAll, load, save } = await import('../server/store.js');
const { summary } = await import('../server/costs.js');
const { defaultLLM } = await import('./helpers/mock-providers.js');

const app = express();
app.use(express.json({ limit: '20mb' }));
const h = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => !res.headersSent && res.status(400).json({ error: e.message }));
app.use('/api/sites', sitesRouter(h));
const poller = startPoller();
const watcher = startSiteWatcher(100);
const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
async function call(method, p, body) {
  const res = await fetch(base + p, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}
const get = (p) => call('GET', p);
const post = (p, b) => call('POST', p, b || {});
const idle = (id, timeout = 40000) => until(async () => { const s = await get(`/api/sites/${id}`); return s.busy ? null : s; }, { timeout, label: 'انتهاء طلب الموقع' });
const read = (id, p) => fs.readFileSync(path.join(projectDir(id), p), 'utf8');
const lastMsg = (s) => s.messages[s.messages.length - 1];

test.after(async () => {
  // ننتظر خروج خوادم المواقع (في ويندوز لا يُحذف مجلد ما زالت عملية تعمل فيه)
  for (const s of load('sites', [])) await stopSite(s.id);
  clearInterval(poller);
  clearInterval(watcher);
  flushAll();
  await new Promise((resolve) => server.close(resolve));
  await env.cleanup();
});

// ---------- الصيغة ----------
test('المحلل: يقرأ الكتل وهي تصل مقطّعة، ويفصل كلام المستخدم، ويكشف الكتلة المبتورة', () => {
  const reply = 'بنيت لك الموقع.\n```\n[[FILE: public/index.html]]\n```html\n<h1>مرحبا</h1>\n```\n[[END FILE]]\n[[EDIT: public/css/a.css]]\n[[FIND]]\na { color: red; }\n[[REPLACE]]\na { color: blue; }\n[[END EDIT]]\n[[DELETE: old.js]]\n[[IMAGE: public/img/x.jpg | 4:3 | a cup | of coffee]]\n[[ASSET: public/img/logo.png | #2]]\n[[FILE: server.js]]\nconst a = 1;';
  const started = [];
  const p = createParser({ onStart: (b) => started.push(b.path) });
  for (let i = 0; i < reply.length; i += 7) p.push(reply.slice(i, i + 7));
  const r = p.end();
  assert.equal(r.text, 'بنيت لك الموقع.');
  assert.deepEqual(started, ['public/index.html', 'public/css/a.css', 'old.js', 'public/img/x.jpg', 'public/img/logo.png', 'server.js']);
  assert.equal(r.blocks[0].content, '<h1>مرحبا</h1>\n', 'أسوار markdown حول المحتوى تُزال');
  assert.deepEqual(r.blocks[1].pairs, [{ find: 'a { color: red; }', replace: 'a { color: blue; }' }]);
  assert.deepEqual(r.blocks[2], { op: 'delete', path: 'old.js' });
  assert.deepEqual(r.blocks[3], { op: 'image', path: 'public/img/x.jpg', aspect: '4:3', prompt: 'a cup | of coffee' });
  assert.equal(r.blocks[4].source, '#2');
  assert.deepEqual(r.incomplete, { op: 'file', path: 'server.js' });
  assert.equal(r.blocks.length, 5, 'الملف المبتور لا يُطبَّق');
});

test('المسارات: داخل المشروع فقط، بأحرف إنجليزية، وبلا مجلدات محجوزة', () => {
  for (const ok of ['public/css/style.css', 'server.js', '.gitignore', 'Procfile', './public/js/app.js', 'src\\db.js']) assert.ok(safePath(ok));
  assert.equal(safePath('./public//js/../js/app.js'), 'public/js/app.js');
  for (const bad of ['../x.js', '/etc/passwd', 'C:/x.js', 'storage/db.json', 'node_modules/a.js', 'public/.env', 'public/صورة.html', 'con.js', 'public/x.exe', 'public/a.png']) {
    assert.throws(() => safePath(bad), undefined, bad);
  }
  assert.equal(safePath('public/assets/a.webp', { image: true }), 'public/assets/a.webp');
  assert.throws(() => safePath('assets/a.png', { image: true }));
});

test('البحث والاستبدال: حرفي، ثم بتسامح في المسافات، ويرفض الغامض وغير الموجود', () => {
  const css = '.a {\n  color: red;   \n}\n.b {\n  color: red;\n}\n';
  assert.equal(applyEdit(css, [{ find: '.a {\n  color: red;\n}', replace: '.a {\n  color: blue;\n}' }]).content, '.a {\n  color: blue;\n}\n.b {\n  color: red;\n}\n');
  assert.equal(applyEdit(css, [{ find: '.b {\ncolor: red;\n}', replace: '.b { color: green; }' }]).content, '.a {\n  color: red;   \n}\n.b { color: green; }\n', 'تجاهل المسافات البادئة');
  assert.deepEqual(applyEdit(css, [{ find: 'color: red;', replace: 'x' }]).failed, [0], 'نص متكرر = غامض');
  assert.deepEqual(applyEdit(css, [{ find: 'color: pink;', replace: 'x' }]).failed, [0]);
  assert.equal(applyEdit('a\n', [{ find: '', replace: 'b' }]).content, 'a\nb\n', 'بحث فارغ = إضافة في النهاية');
});

test('تطبيق الكتل: لا يُطبَّق تعديل فشل جزء منه، وملف لاحق يلغي فشله، والصور حسب الإعداد', () => {
  const cur = new Map([['public/index.html', '<h1>a</h1>\n<p>b</p>\n'], ['server.js', 'x\n']]);
  const r = applyBlocks(cur, [
    { op: 'edit', path: 'public/index.html', pairs: [{ find: '<h1>a</h1>', replace: '<h1>A</h1>' }, { find: '<p>zzz</p>', replace: '' }] },
    { op: 'file', path: 'PUBLIC/new.html', content: 'n\n' },
    { op: 'delete', path: 'PUBLIC/new.html' },
    { op: 'image', path: 'public/img/a.jpg', aspect: '7:7', prompt: 'p' },
    { op: 'asset', path: 'public/img/b.png', source: '#3' },
  ], { allowImages: false, assetCount: 1 });
  assert.equal(r.files.get('public/index.html'), '<h1>a</h1>\n<p>b</p>\n', 'التعديل الفاشل لا يُطبَّق جزئياً');
  assert.deepEqual(r.changes, []);
  assert.deepEqual(r.failed.map((f) => f.op), ['edit', 'image', 'asset']);
  const fixed = applyBlocks(cur, [
    { op: 'edit', path: 'public/index.html', pairs: [{ find: '<p>zzz</p>', replace: '' }] },
    { op: 'file', path: 'Public/Index.html', content: '<h1>B</h1>\n' },
    { op: 'image', path: 'public/img/a.jpg', aspect: '7:7', prompt: 'p' },
  ], { allowImages: true });
  assert.deepEqual(fixed.failed, [], 'جولة الإصلاح تلغي فشل التعديل السابق');
  assert.deepEqual(fixed.changes, [{ path: 'public/index.html', op: 'update' }], 'نفس الملف رغم اختلاف حالة الأحرف');
  assert.deepEqual(fixed.images, [{ path: 'public/img/a.jpg', aspect: '16:9', prompt: 'p' }]);
});

test('ZIP: يُفتح ويطابق المحتوى والأسماء العربية', () => {
  const files = [['موقعي/server.js', 'console.log(1)\n'.repeat(50)], ['موقعي/public/a.png', Buffer.from([1, 2, 3])]];
  const buf = zip(files.map(([name, data]) => ({ name, data })));
  const out = unzip(buf);
  assert.deepEqual([...out.keys()], files.map(([n]) => n));
  assert.equal(out.get('موقعي/server.js').toString(), files[0][1]);
  assert.deepEqual([...out.get('موقعي/public/a.png')], [1, 2, 3]);
});

// ---------- البناء والتعديل ----------
let site;
test('بناء موقع من وصف: ملفات كاملة، يعمل فوراً بخادمه، وتكلفته باسمه', async () => {
  const created = await post('/api/sites', { mode: 'design', brief: 'موقع لمقهى صغير فيه نموذج تواصل', aiImages: true });
  assert.equal(created.busy, true);
  await assert.rejects(post(`/api/sites/${created.id}/message`, { text: 'بسرعة' }), /مشغول/);
  site = await idle(created.id);
  assert.equal(site.version, 1, lastMsg(site).error);
  assert.deepEqual(site.files.map((f) => f.path).sort(), ['README.md', 'package.json', 'public/css/style.css', 'public/index.html', 'public/js/app.js', 'server.js']);
  assert.equal(lastMsg(site).changes.length, 6);
  assert.match(lastMsg(site).text, /بنيت لك موقع/);
  assert.equal(site.model, 'anthropic/claude-fable-5', 'الأقوى افتراضياً');
  assert.equal(site.title, 'موقع تجريبي', 'بلا اسم من المستخدم: يأخذ عنوان صفحته الرئيسية');
  const call = env.mock.state.llmCalls.at(-1);
  assert.match(call.system, /WEBSITE BUILDER/);
  assert.match(call.system, /\[\[IMAGE:/, 'تعليمات صور الموقع حين يكون الخيار مفعّلاً');
  assert.match(call.system, /ADMIN_PASSWORD set to the preview password[\s\S]*🔑 button/, 'يعرف أن كلمة مرور المعاينة على زر 🔑 وليست في الملف');
  assert.match(call.system, /\[hidden\] \{ display: none !important; \}/, 'قاعدة hidden حتى تختفي شاشة الدخول بعد كلمة المرور الصحيحة');
  assert.match(call.system, /NODE_ENV is "development", serve every static file with Cache-Control: no-cache/, 'بلا تخزين مؤقت أثناء المعاينة');
  assert.equal(call.maxTokens, 32000);
  // الخادم المولّد يعمل والواجهة والـ API متصلان
  assert.equal(site.run.status, 'running', JSON.stringify(site.run.logs));
  const home = await fetch(`http://127.0.0.1:${site.run.port}/`).then((r) => r.text());
  assert.match(home, /موقع تجريبي/);
  const sent = await fetch(`http://127.0.0.1:${site.run.port}/api/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'سارة', text: 'هلا' }) });
  assert.equal(sent.status, 201);
  assert.ok(fs.existsSync(path.join(projectDir(site.id), 'storage', 'messages.json')), 'بيانات الموقع داخل مجلده');
  assert.ok(!site.files.some((f) => f.path.startsWith('storage/')), 'بيانات التشغيل ليست من ملفات الكود');
  // صورة الموقع: مكان مؤقت ثم الصورة المولّدة نفسها
  assert.equal(site.images[0].path, 'public/assets/img/hero.jpg');
  const done = await until(async () => { const s = await get(`/api/sites/${site.id}`); return s.images[0].status === 'done' ? s : null; }, { label: 'صورة الموقع' });
  const item = library().find((i) => i.id === done.images[0].itemId);
  assert.equal(item.meta.siteId, site.id);
  const jpg = fs.readFileSync(path.join(projectDir(site.id), 'public/assets/img/hero.jpg'));
  assert.deepEqual([...jpg.subarray(0, 2)], [0xff, 0xd8], 'محوّلة لصيغة JPEG حسب الامتداد');
  const img = await fetch(`http://127.0.0.1:${site.run.port}/assets/img/hero.jpg`);
  assert.equal(img.status, 200);
  // التكلفة: كتابة الكود (kie.ai) + الصورة، باسم الموقع في التكاليف
  assert.ok(load('costs', []).some((c) => c.kind === 'site' && c.ref === site.id && c.provider === 'kie'));
  const row = summary(30, library(), [], []).byProject.find((x) => x.key === `w:${site.id}`);
  assert.ok(row && row.count >= 2 && row.usd > 0, JSON.stringify(row));
  assert.ok((await get(`/api/sites/${site.id}`)).cost > 0);
});

test('تعديل بالمحادثة: النموذج يرى الملفات الحالية وسجل الطلبات، وتغيير الواجهة لا يعيد تشغيل الخادم', async () => {
  const before = (await get(`/api/sites/${site.id}`)).run;
  await post(`/api/sites/${site.id}/message`, { text: 'غيّر اللون الأساسي للأزرق' });
  site = await idle(site.id);
  assert.equal(site.version, 2);
  assert.match(read(site.id, 'public/css/style.css'), /--accent: #4b8be0;/);
  assert.deepEqual(lastMsg(site).changes, [{ path: 'public/css/style.css', op: 'update' }]);
  const call = env.mock.state.llmCalls.at(-1);
  assert.match(call.text, /CURRENT PROJECT FILES/);
  assert.match(call.text, /\[\[FILE: server\.js\]\]/);
  assert.match(call.text, /Original website request: موقع لمقهى/);
  assert.match(call.text, /generated image: Warm photo/, 'الصور الموجودة مذكورة بوصفها');
  assert.equal(site.run.restarts, before.restarts, 'لم يُعد تشغيل الخادم');
});

test('جولة إصلاح: تعديل لا يطابق الملف يُطلب كاملاً مرة واحدة', async () => {
  const n = env.mock.state.llmCalls.length;
  await post(`/api/sites/${site.id}/message`, { text: 'نص غير موجود' });
  site = await idle(site.id);
  assert.equal(env.mock.state.llmCalls.length - n, 2);
  assert.match(env.mock.state.llmCalls.at(-1).text, /could not be applied/);
  assert.match(read(site.id, 'public/css/style.css'), /--accent: #2a9d8f;/);
  assert.deepEqual(lastMsg(site).failed, []);
  assert.equal(site.version, 3);
});

test('سؤال بلا تغيير: ردّ فقط دون نسخة جديدة', async () => {
  await post(`/api/sites/${site.id}/message`, { text: 'سؤال: وين تنحفظ الرسائل؟' });
  site = await idle(site.id);
  assert.equal(site.version, 3);
  assert.match(lastMsg(site).text, /storage/);
  assert.ok(!lastMsg(site).error);
});

test('النسخ: الاسترجاع والتعديل اليدوي ينشئان نسخاً جديدة ولا يُحذف شيء من السجل', async () => {
  site = await post(`/api/sites/${site.id}/restore`, { n: 1 });
  assert.equal(site.version, 4);
  assert.match(read(site.id, 'public/css/style.css'), /--accent: #e0a64b;/);
  assert.equal(lastMsg(site).kind, 'restore');
  site = await call('PUT', `/api/sites/${site.id}/file`, { path: 'public/about.html', content: '<h1>من نحن</h1>' });
  assert.equal(site.version, 5);
  assert.equal((await get(`/api/sites/${site.id}/file?path=public/about.html`)).content, '<h1>من نحن</h1>');
  assert.deepEqual(site.versions.map((v) => v.n), [1, 2, 3, 4, 5]);
  await assert.rejects(get(`/api/sites/${site.id}/file?path=../../../settings.json`), /مسار غير مقبول/);
});

test('التشغيل محصور في مجلد الموقع، والتعطل يظهر في السجل ويُصلَح بزر واحد', async () => {
  const leak = `const fs = require('node:fs');
const path = require('node:path');
try { fs.readFileSync(path.join(__dirname, '..', '..', '..', 'settings.json')); console.log('LEAKED'); } catch (e) { console.log('blocked:' + e.code); }
throw new Error('boom-in-server');
`;
  site = await call('PUT', `/api/sites/${site.id}/file`, { path: 'server.js', content: leak });
  assert.equal(site.run.status, 'crashed');
  const logs = site.run.logs.map((l) => l.s).join('\n');
  assert.match(logs, /blocked:ERR_ACCESS_DENIED/, 'لا يقرأ إعدادات الاستوديو ومفاتيحه');
  assert.doesNotMatch(logs, /LEAKED/);
  assert.match(logs, /boom-in-server/);
  await post(`/api/sites/${site.id}/message`, { fix: true });
  site = await idle(site.id);
  assert.match(env.mock.state.llmCalls.at(-1).text, /Server log[\s\S]*boom-in-server/, 'سجل الخادم يُرسل مع طلب الإصلاح');
  assert.equal(site.run.status, 'running');
  assert.equal(site.version, 7);
});

test('الإيقاف أثناء الكتابة لا يغيّر الموقع', async () => {
  env.mock.setLLM(async (input) => {
    await new Promise((r) => setTimeout(r, 1500));
    return defaultLLM(input);
  });
  try {
    await post(`/api/sites/${site.id}/message`, { text: 'غيّر اللون' });
    await new Promise((r) => setTimeout(r, 200));
    await post(`/api/sites/${site.id}/stop`);
    site = await idle(site.id);
    assert.equal(lastMsg(site).stopped, true);
    assert.equal(site.version, 7);
  } finally {
    env.mock.setLLM();
  }
  // نفس الطلب مرة أخرى بزر «أعد المحاولة»
  await post(`/api/sites/${site.id}/retry`);
  site = await idle(site.id);
  assert.equal(site.version, 8);
});

test('التنزيل: ZIP بكل ملفات المشروع وصوره بدون بيانات التشغيل', async () => {
  const res = await fetch(`${base}/api/sites/${site.id}/download`);
  assert.equal(res.headers.get('content-type'), 'application/zip');
  assert.match(res.headers.get('content-disposition'), /filename\*=UTF-8''/);
  const files = unzip(Buffer.from(await res.arrayBuffer()));
  const names = [...files.keys()];
  assert.ok(names.every((n) => n.startsWith(`site-${site.id.slice(-6)}/`)), names.join());
  for (const p of ['server.js', 'public/index.html', 'public/assets/img/hero.jpg']) assert.ok(names.some((n) => n.endsWith(`/${p}`)), p);
  assert.ok(!names.some((n) => n.includes('/storage/')));
  assert.equal(files.get(names.find((n) => n.endsWith('/server.js'))).toString(), read(site.id, 'server.js'));
});

test('رد ينقطع لطوله: يكمل الباقي في جولة ثانية دون تكرار ما اكتمل', async () => {
  const n = env.mock.state.llmCalls.length;
  const s0 = await post('/api/sites', { mode: 'design', brief: 'موقع طويل جداً' });
  const s = await idle(s0.id);
  assert.equal(env.mock.state.llmCalls.length - n, 2);
  assert.match(env.mock.state.llmCalls.at(-1).text, /cut off by the length limit[\s\S]*public\/index\.html/);
  assert.equal(s.version, 1);
  assert.match(read(s.id, 'public/index.html'), /<\/html>\s*$/, 'الملف المبتور أُعيد كاملاً');
  assert.equal(s.files.length, 6);
  assert.deepEqual(lastMsg(s).failed, []);
});

test('من صور التصاميم: الصور تصل للنموذج مرقمة، وصور المستخدم تُنسخ للموقع', async () => {
  const design = seedUpload(env.dataDir, 'design.png', '0x223344');
  const logo = seedUpload(env.dataDir, 'logo.png', '0xaa3344');
  const s0 = await post('/api/sites', { mode: 'images', brief: '', refs: [{ value: design, label: 'الصفحة الرئيسية — جزء 1 من 1' }], assets: [logo] });
  const s = await idle(s0.id);
  assert.equal(s.version, 1, lastMsg(s).error);
  const call = env.mock.state.llmCalls.at(-1);
  assert.equal(call.images, 2);
  assert.match(call.text, /Design image 1 — الصفحة الرئيسية/);
  assert.match(call.text, /Client image #1/);
  assert.match(call.system, /ASSET:/);
  assert.doesNotMatch(call.system, /\[\[IMAGE:/, 'بدون صور مولّدة ما لم تُفعَّل');
  const copied = fs.readFileSync(path.join(projectDir(s.id), 'public/assets/img/client-1.jpg'));
  assert.deepEqual([...copied.subarray(0, 2)], [0xff, 0xd8]);
  await assert.rejects(post('/api/sites', { mode: 'images', brief: 'بدون صور' }), /أرفق صور التصاميم/);
});

test('ارسم تصاميم أولاً: اتجاهات مرسومة، واختيار واحد يبنيه', async () => {
  const s0 = await post('/api/sites', { mode: 'design', brief: 'متجر عطور', drawFirst: true, mockups: 2 });
  let s = await idle(s0.id);
  assert.equal(s.version, 0);
  assert.equal(s.mockups.length, 2, lastMsg(s).error);
  assert.match(lastMsg(s).text, /رسمت لك اتجاهين/);
  assert.match(env.mock.state.llmCalls.at(-1).system, /WEBSITE MOCKUPS/);
  s = await until(async () => { const x = await get(`/api/sites/${s.id}`); return x.mockups.every((m) => m.status === 'completed') ? x : null; }, { label: 'التصاميم' });
  await post(`/api/sites/${s.id}/choose`, { mockupId: s.mockups[1].id, text: 'بس خلّ الخلفية فاتحة' });
  s = await idle(s.id);
  assert.equal(s.version, 1);
  assert.equal(s.chosenMockup.id, s.mockups[1].id);
  const call = env.mock.state.llmCalls.at(-1);
  assert.equal(call.images, 1, 'التصميم المختار يُرسل للنموذج');
  assert.match(call.text, /chose the design direction[\s\S]*بس خلّ الخلفية فاتحة|بس خلّ الخلفية فاتحة[\s\S]*chose the design direction/);
});

test('طلب انقطع بإغلاق التطبيق يظهر كفشل قابل لإعادة المحاولة، والحذف يزيل الموقع ويوقفه', async () => {
  const list = load('sites', []);
  const s = list.find((x) => x.id === site.id);
  s.pending = { kind: 'edit', at: new Date().toISOString() };
  save('sites', list);
  recoverSites();
  const after = await get(`/api/sites/${site.id}`);
  assert.equal(after.busy, false);
  assert.match(lastMsg(after).error, /أُغلق/);
  const port = after.run.port;
  await call('DELETE', `/api/sites/${site.id}`);
  assert.ok(!fs.existsSync(path.dirname(projectDir(site.id))));
  await assert.rejects(get(`/api/sites/${site.id}`), /غير موجود/);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`), 'الخادم أُوقف');
});

// قارئ ZIP بسيط للتحقق
function unzip(buf) {
  const out = new Map();
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let off = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < buf.readUInt16LE(eocd + 10); i++) {
    const method = buf.readUInt16LE(off + 10);
    const crc = buf.readUInt32LE(off + 16);
    const size = buf.readUInt32LE(off + 20);
    const nlen = buf.readUInt16LE(off + 28);
    const local = buf.readUInt32LE(off + 42);
    const name = buf.subarray(off + 46, off + 46 + nlen).toString('utf8');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    const data = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
    assert.equal(zlib.crc32(data) >>> 0, crc, `CRC ${name}`);
    out.set(name, data);
    off += 46 + nlen + buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32);
  }
  return out;
}
