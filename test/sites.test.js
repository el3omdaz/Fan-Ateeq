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

test('من صور التصاميم: رئيسية وشاشات فرعية بلا وصف، مع استخراج الأصول البصرية', async () => {
  const design = seedUpload(env.dataDir, 'design.png', '0x223344');
  const section = seedUpload(env.dataDir, 'section.png', '0x224455');
  const sectionEnd = seedUpload(env.dataDir, 'section-end.png', '0x225566');
  const logo = seedUpload(env.dataDir, 'logo.png', '0xaa3344');
  env.mock.setLLM((input) => `${defaultLLM(input)}
[[FILE: public/shop.html]]
<h1>المتجر</h1>
[[END FILE]]
[[ASSET: public/assets/img/product.png | design #2 | 100 100 500 500]]
[[ASSET: public/assets/img/full.png | design #1 | 0 0 1000 1000]]`);
  let s;
  try {
    const s0 = await post('/api/sites', {
      mode: 'images',
      refs: [
        { value: design, label: 'Homepage (/)' },
        { value: section, label: 'Subpage 1: المتجر (part 1 of 2)' },
        { value: sectionEnd, label: 'Subpage 1: المتجر (part 2 of 2)' },
      ],
      assets: [logo],
    });
    s = await idle(s0.id);
  } finally {
    env.mock.setLLM();
  }
  assert.equal(s.version, 1, lastMsg(s).error);
  const call = env.mock.state.llmCalls.at(-1);
  assert.equal(call.images, 4);
  assert.match(call.text, /no description/);
  assert.match(call.text, /Design image 1 — Homepage/);
  assert.match(call.text, /Design image 2 — Subpage 1: المتجر \(part 1 of 2\)/);
  assert.match(call.text, /Design image 3 — Subpage 1: المتجر \(part 2 of 2\)/);
  assert.match(call.text, /Client image #1/);
  assert.match(call.system, /ASSET:/);
  assert.match(call.system, /A reference screenshot must never appear whole/);
  assert.doesNotMatch(call.system, /\[\[IMAGE:/, 'بدون صور مولّدة ما لم تُفعَّل');
  const copied = fs.readFileSync(path.join(projectDir(s.id), 'public/assets/img/client-1.jpg'));
  assert.deepEqual([...copied.subarray(0, 2)], [0xff, 0xd8]);
  assert.match(read(s.id, 'public/shop.html'), /المتجر/);
  assert.ok(lastMsg(s).assets.includes('public/assets/img/product.png'), JSON.stringify(lastMsg(s).failed));
  const cropped = fs.readFileSync(path.join(projectDir(s.id), 'public/assets/img/product.png'));
  assert.deepEqual([cropped.readUInt32BE(16), cropped.readUInt32BE(20)], [160, 90]);
  assert.deepEqual(lastMsg(s).failed.map((f) => f.path), ['public/assets/img/full.png']);
  await post(`/api/sites/${s.id}/message`, { text: 'غيّر اللون' });
  await idle(s.id);
  assert.match(env.mock.state.llmCalls.at(-1).text, /Design image 3 — Subpage 1: المتجر \(part 2 of 2\)/);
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

test('المتجر القابل للتخصيص: أشكال من المرجع، وصفحة تفرز دفعة منتجات، وعبارات للمنتج', async () => {
  const reference = seedUpload(env.dataDir, 'store-reference.png', '0x2a3322');
  const logo = seedUpload(env.dataDir, 'store-logo.png', '0xd4a750');
  env.mock.setLLM((input) => {
    if (input.system.includes('editable, responsive Arabic storefronts')) {
      return { headline: 'تصميم المتجر', tagline: 'أهلاً بكم', cta: 'تصفّح', background: '#29352e', accent: '#e9ca93', heroCrop: [100, 100, 500, 800] };
    }
    if (input.system.includes('Arabic ecommerce copy')) return { tagline: 'لحضورٍ مميّز', description: 'أضف لمسة مميّزة إلى روتينك اليومي.' };
    return defaultLLM(input);
  });
  try {
    const design = await post('/api/sites/store-designs', { title: 'متجر تجريبي', reference, logo, analyze: true });
    assert.deepEqual(design.variants.map((v) => v.style), ['classic', 'editorial', 'gallery']);
    assert.equal(design.variants[0].background, '#29352e');
    assert.match(design.hero, /^\/uploads\/.+\.jpg$/);
    const site = await post('/api/sites/managed-store', { title: 'متجر تجريبي', reference, logo, hero: design.hero, design: design.variants[1] });
    assert.equal(site.run.status, 'running', JSON.stringify(site.run.logs));
    assert.equal(site.mode, 'managed');
    assert.equal(site.storeToken, undefined);
    assert.equal((await fetch(base + `/api/sites/${site.id}/store-ai`, { method: 'POST' })).status, 403);

    const url = `http://127.0.0.1:${site.run.port}`;
    let session;
    async function request(method, route, payload) {
      return fetch(url + route, {
        method, headers: { ...(session && { cookie: session }), ...(payload && { 'content-type': 'application/json' }) },
        body: payload && JSON.stringify(payload),
      });
    }
    async function ok(method, route, payload) {
      const response = await request(method, route, payload);
      const data = await response.json();
      assert.ok(response.ok, `${route}: ${JSON.stringify(data)}`);
      return data;
    }
    assert.equal((await request('GET', '/api/admin')).status, 401);
    const login = await request('POST', '/api/admin/login', { password: site.adminPassword });
    assert.equal(login.status, 200);
    session = login.headers.get('set-cookie').split(';')[0];
    const admin = await ok('GET', '/api/admin');
    assert.equal(admin.settings.style, 'editorial');
    assert.equal(admin.ai.copy, true);
    assert.ok(admin.settings.logo.startsWith('/assets/brand/'));
    assert.equal((await request('GET', admin.settings.logo)).status, 200);
    assert.equal((await request('GET', admin.settings.heroImage)).status, 200);
    await ok('PUT', '/api/admin/settings', { headline: 'عنوان جديد', announcement: 'عرض الأسبوع' });
    const { page, settings } = await ok('POST', '/api/admin/pages', {
      title: 'سبورت', kind: 'collection', category: 'سبورت', published: true, showInMenu: false,
      layout: 'gallery', menuLink: { index: -1, label: 'سبورت' },
    });
    assert.deepEqual(settings.navigation, [{ label: 'سبورت', href: '/pages/' + page.id }]);
    const { page: about } = await ok('POST', '/api/admin/pages', { title: 'عن الشركة', kind: 'content', body: 'نبذة عن الشركة', published: true, showInMenu: false });
    const links = [{ label: 'اقرأ قصتنا', href: '/pages/' + about.id, appearance: 'button' }];
    await ok('PUT', '/api/admin/pages/' + page.id, { links });
    await ok('PUT', '/api/admin/settings', { ctaHref: '/pages/' + page.id });
    const { offer } = await ok('POST', '/api/admin/offers', { title: 'عرض خاص', description: 'عرض الأسبوع', active: true });
    const bytes = fs.readFileSync(path.join(env.dataDir, 'uploads', path.basename(reference)));
    const upload = await ok('POST', '/api/admin/upload', { name: 'عطر-سبورت.png', dataUrl: `data:image/png;base64,${bytes.toString('base64')}` });
    const batch = { uploads: [{ ...upload, name: 'عطر-سبورت.png' }], category: page.category };
    const { products: [product] } = await ok('POST', '/api/admin/import', batch);
    assert.equal((await ok('POST', '/api/admin/import', batch)).products[0].id, product.id);
    assert.equal(product.name, 'عطر سبورت');
    assert.equal(product.originalImage, upload.url);
    assert.deepEqual(Buffer.from(await (await request('GET', upload.url)).arrayBuffer()), bytes);
    assert.equal((await ok('GET', '/api/store')).products.length, 0, 'المستورد مسودة');
    const { product: written } = await ok('POST', `/api/admin/products/${product.id}/copy`, {});
    assert.equal(written.tagline, 'لحضورٍ مميّز');
    const { jobId } = await ok('POST', `/api/admin/products/${product.id}/image`, {});
    const enhanced = await until(async () => {
      const progress = await ok('GET', `/api/admin/products/${product.id}/image/${jobId}`);
      return progress.status === 'pending' ? null : progress;
    }, { label: 'الصورة المحسّنة للمتجر' });
    assert.equal(enhanced.status, 'completed', enhanced.error);
    assert.ok(enhanced.product.imageCandidate);
    assert.equal(enhanced.product.image, upload.url, 'يبقى الأصل بعد التحسين إلى أن يُختار البديل');
    await ok('PUT', `/api/admin/products/${product.id}`, { published: true, price: 12, image: enhanced.product.imageCandidate });
    const published = await ok('GET', '/api/store');
    assert.equal(published.settings.headline, 'عنوان جديد');
    assert.equal(published.settings.ctaHref, '/pages/' + page.id);
    assert.deepEqual(published.pages.find(({ id }) => id === page.id).links, links);
    assert.equal(published.products[0].category, page.category);
    assert.equal(published.products[0].image, enhanced.product.imageCandidate);
    assert.equal(published.products[0].originalImage, undefined);
    assert.equal((await ok('GET', '/api/admin')).products[0].originalImage, upload.url);
    assert.equal(published.products[0].description, written.description);
    assert.equal(published.offers[0].id, offer.id);
    assert.equal((await request('GET', `/pages/${page.id}`)).status, 200);
    assert.equal((await request('GET', `/product/${product.id}`)).status, 200);
    const download = await fetch(base + `/api/sites/${site.id}/download`);
    const exported = unzip(Buffer.from(await download.arrayBuffer()));
    const exportedCatalog = [...exported].find(([name]) => name.endsWith('/storage/store.json'))?.[1];
    const exportedStore = JSON.parse(exportedCatalog);
    assert.equal(exportedStore.products[0].id, product.id);
    assert.deepEqual(exportedStore.imageJobs, {});
    assert.ok([...exported.keys()].some((name) => name.endsWith('/storage' + upload.url)));
    assert.ok([...exported.keys()].every((name) => !name.endsWith('/admin-password.txt')));
  } finally {
    env.mock.setLLM();
  }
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
