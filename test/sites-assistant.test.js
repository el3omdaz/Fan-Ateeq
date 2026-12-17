// المساعد الذكي ينفّذ بناء المواقع وتعديلها: أدوات build_website و edit_website و list_websites،
// بطاقة فيها رابط الموقع، تحويل صور المحادثة لملفات على الجهاز، وتقسيم صور التصاميم الطويلة.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setup, until, seedUpload } from './helpers/env.js';
import { defaultLLM, findFfmpeg } from './helpers/mock-providers.js';

const env = await setup();
const express = (await import('express')).default;
const { sitesRouter, startSiteWatcher, assistantBuild, assistantEdit } = await import('../server/sites.js');
const { chatRouter } = await import('../server/chat.js');
const { startPoller } = await import('../server/piapi.js');
const { stopSite } = await import('../server/site-runner.js');
const { flushAll, load } = await import('../server/store.js');
const { registerUrl, localPath } = await import('../server/upload.js');
const { probe } = await import('../server/montage.js');

const app = express();
app.use(express.json({ limit: '20mb' }));
const h = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => !res.headersSent && res.status(400).json({ error: e.message }));
app.use('/api/sites', sitesRouter(h));
app.use('/api', chatRouter(h));
const poller = startPoller();
const watcher = startSiteWatcher(100);
const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
const get = async (p) => (await fetch(base + p)).json();
const idle = (id, timeout = 40000) => until(async () => { const s = await get(`/api/sites/${id}`); return s.busy ? null : s; }, { timeout, label: 'انتهاء طلب الموقع' });

// رسالة للمساعد وقراءة أحداث البث كاملة
async function chat(content, chatId) {
  const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: { content } }) });
  const events = (await res.text()).split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)));
  return { events, chatId: events.find((e) => e.type === 'chat')?.chatId };
}

// المساعد يتبع خطوات محددة لكل اختبار، أما طلبات بناء الموقع فيرد عليها النموذج الوهمي المعتاد
let script = [];
env.mock.setLLM((input) => {
  if (!/المخرج الإبداعي/.test(input.system)) return defaultLLM(input);
  const step = script.shift();
  return typeof step === 'function' ? step(input) : step || 'تم.';
});
const toolResults = (input) =>
  (input.raw.messages || [])
    .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    .filter((c) => c.type === 'tool_result')
    .map((c) => JSON.parse(typeof c.content === 'string' ? c.content : c.content?.[0]?.text || '{}'));

test.after(async () => {
  for (const s of load('sites', [])) await stopSite(s.id);
  clearInterval(poller);
  clearInterval(watcher);
  flushAll();
  await new Promise((resolve) => server.close(resolve));
  await env.cleanup();
});

let first = null;

test('المساعد يبني موقعاً من وصف: يستدعي build_website، وبطاقته فيها رابط الموقع، والبناء يكتمل في قسم المواقع', async () => {
  let result = null;
  script = [
    { $text: 'أبشر، أبني لك الموقع الحين.', $tools: [{ name: 'build_website', input: { brief: 'موقع لمقهى «حبة بن»: قائمة المشروبات ونموذج حجز طاولة', model: 'Claude Opus 5.5', ai_images: false } }] },
    (input) => {
      result = toolResults(input).at(-1);
      return 'بدأ البناء — تابعه من صفحة بناء المواقع.';
    },
  ];
  const { events, chatId } = await chat('ابي موقع لمقهى حبة بن فيه المنيو وحجز طاولة');
  assert.ok(env.mock.state.llmCalls.some((c) => c.tools?.includes('build_website') && c.tools.includes('edit_website') && c.tools.includes('list_websites')), 'الأدوات معروضة على المساعد');
  const end = events.find((e) => e.type === 'tool_end');
  assert.equal(events.find((e) => e.type === 'tool_start').name, 'build_website');
  assert.ok(!end.error, end.error);
  assert.match(end.link, /^site:w_/);
  const siteId = end.link.slice(5);
  assert.equal(result.site.id, siteId, 'المساعد يستلم معرّف الموقع');
  assert.equal(result.site.model, 'Claude Opus 5.5');
  assert.ok(events.some((e) => e.type === 'done'));

  const saved = load('chats', []).find((c) => c.id === chatId);
  assert.equal(saved.messages.at(-1).parts.find((p) => p.type === 'tool').link, `site:${siteId}`, 'زر الموقع محفوظ في المحادثة');

  const s = await idle(siteId);
  assert.equal(s.version, 1);
  assert.equal(s.model, 'anthropic/claude-opus-5.5');
  assert.equal(s.aiImages, false);
  assert.equal(s.messages[0].via, 'assistant');
  assert.ok(s.files.some((f) => f.path === 'public/index.html'));
  first = { siteId, chatId };
});

test('المساعد يعدّل موقعاً موجوداً: يعرف معرّفه من المحادثة، وصورة المحادثة تصل للموقع كملف على الجهاز', async () => {
  assert.ok(first, 'يعتمد على الاختبار السابق');
  const { siteId, chatId } = first;
  const local = seedUpload(env.dataDir, 'green.png', '0x22aa55');
  registerUrl('https://files.example.test/green.png', local, 3600e3);
  let listed = null;
  script = [
    (input) => {
      assert.match(input.text, new RegExp(`الموقع ${siteId}`), 'سجل المحادثة يذكر معرّف الموقع');
      return { $tools: [{ name: 'list_websites', input: {} }] };
    },
    (input) => {
      listed = toolResults(input).at(-1);
      return { $tools: [{ name: 'edit_website', input: { site_id: siteId, request: 'خل الأزرار خضراء وحط الصورة المرفقة في الواجهة', image_urls: ['https://files.example.test/green.png'] } }] };
    },
    'تمام، أرسلت التعديل.',
  ];
  const { events } = await chat('خل الأزرار خضراء وحط الصورة اللي أرسلتها', chatId);
  const site = listed.sites.find((x) => x.id === siteId);
  assert.equal(site.version, 1);
  assert.match(site.status, /ready/);
  assert.match(site.preview_url, /^http:\/\/localhost:\d+\/$/);
  const end = events.filter((e) => e.type === 'tool_end').at(-1);
  assert.ok(!end.error, end.error);
  assert.equal(end.link, `site:${siteId}`);

  const s = await idle(siteId);
  const req = s.messages.findLast((m) => m.role === 'user');
  assert.equal(req.via, 'assistant');
  assert.equal(req.text, 'خل الأزرار خضراء وحط الصورة المرفقة في الواجهة');
  assert.deepEqual(req.images, [local], 'الرابط العام يتحول لنسخته على الجهاز');
  assert.equal(s.version, 2);
});

test('صور التصاميم من المحادثة: الصفحة الطويلة تُقسَّم لأجزاء مقروءة، والشعار يُنسخ للموقع', async () => {
  const tall = path.join(env.dataDir, 'uploads', 'tall.png');
  const r = spawnSync(findFfmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x8899aa:s=700x2400', '-frames:v', '1', tall]);
  assert.equal(r.status, 0, String(r.stderr));
  const logo = seedUpload(env.dataDir, 'logo.png', '0xaa3322');
  const before = env.mock.state.llmCalls.length;
  const out = await assistantBuild({ brief: 'برمج التصميم المرفق كما هو', design_image_urls: ['/uploads/tall.png', 'ftp://bad.example/x.png'], design_labels: ['الرئيسية'], asset_image_urls: [logo], draw_designs_first: true });
  assert.equal(out.site.design_images, 3);
  assert.equal(out.site.asset_images, 1);
  assert.equal(out.warnings.length, 1, 'الرابط غير المدعوم يظهر كتنبيه ولا يوقف البناء');
  assert.match(out.site.stage, /building/, 'مع صور التصاميم لا يُرسم تصميم أولاً');

  const s = await idle(out.site.id);
  assert.equal(s.mode, 'images');
  assert.deepEqual(s.refs.map((x) => x.label), ['الرئيسية (part 1 of 3)', 'الرئيسية (part 2 of 3)', 'الرئيسية (part 3 of 3)']);
  for (const x of s.refs) {
    const p = probe(localPath(x.value));
    assert.deepEqual([p.width, p.height], [700, 840]);
  }
  const call = env.mock.state.llmCalls.slice(before).find((c) => /WEBSITE BUILDER/.test(c.system));
  assert.equal(call.images, 4, 'ثلاثة أجزاء تصميم + الشعار');
  assert.equal(s.version, 1);
});

test('أخطاء الأدوات تصل واضحة: موقع غير موجود، وموقع ينتظر اختيار تصميمه', async () => {
  await assert.rejects(assistantEdit({ site_id: 'w_nope', request: 'غيّر العنوان' }), /ما لقيت هذا الموقع/);
  const out = await assistantBuild({ brief: 'صفحة هبوط لعطر فاخر', draw_designs_first: true, designs_count: 2 });
  assert.match(out.site.stage, /drawing/);
  const s = await idle(out.site.id);
  assert.equal(s.mockups.length, 2);
  await assert.rejects(assistantEdit({ site_id: out.site.id, request: 'ابرمجه' }), /ينتظر اختيار تصميم/);

  script = [{ $tools: [{ name: 'edit_website', input: { site_id: 'w_nope', request: 'غيّر العنوان' } }] }, 'ما لقيت الموقع.'];
  const { events } = await chat('عدّل موقعي');
  const end = events.find((e) => e.type === 'tool_end');
  assert.match(end.error, /ما لقيت هذا الموقع/);
  assert.ok(!end.link);
});
