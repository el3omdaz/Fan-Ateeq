// تعطل kie.ai في المحادثة: تحويل سريع لـ OpenRouter عند التعليق، والتوقف المؤقت يخص المحادثة وحدها
// (الصور والفيديو تبقى عبر kie.ai إلا عند الرصيد أو المفتاح)، وأسعار بناء المواقع بحسب المسار الفعلي،
// وتقدير تكلفة الطلب الموقوف أثناء الكتابة (المزوّد يحاسب عليها ولا يُرجع استهلاكها).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, until, seedUpload } from './helpers/env.js';

// مهلة قصيرة لبداية رد kie.ai بدل 40 ثانية (تُقرأ عند استيراد kie-chat.js)
process.env.KIE_CHAT_TIMEOUT_MS = '400';
const env = await setup({ keys: { kieKey: 'mock-kie-key', openrouterKey: 'mock-or-key', piapiKey: 'mock-piapi-key' } });
const express = (await import('express')).default;
const { sitesRouter, startSiteWatcher, assistantBuild } = await import('../server/sites.js');
const { chatRouter } = await import('../server/chat.js');
const { chatRoute, streamChat } = await import('../server/llm.js');
const { resetHealth, reportFailure, chooseProvider } = await import('../server/router.js');
const { FAMILIES } = await import('../server/models.js');
const { startPoller } = await import('../server/piapi.js');
const { stopSite } = await import('../server/site-runner.js');
const { flushAll, load, updateSettings } = await import('../server/store.js');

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
const post = async (p, body = {}) => {
  const res = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
};
const idle = (id, timeout = 40000) => until(async () => { const s = await get(`/api/sites/${id}`); return s.busy ? null : s; }, { timeout, label: 'انتهاء طلب الموقع' });

test.after(async () => {
  for (const s of load('sites', [])) await stopSite(s.id);
  clearInterval(poller);
  clearInterval(watcher);
  flushAll();
  await new Promise((resolve) => server.close(resolve));
  await env.cleanup();
});

const SONNET = 'anthropic/claude-sonnet-5.5';
const FABLE = 'anthropic/claude-fable-5';
const CODEX = 'openai/gpt-5.3-codex';
const kling = FAMILIES.find((f) => f.id === 'kling');
const i2v = kling.modes.find((m) => m.id === 'i2v');
let startImage = '';
const media = () => chooseProvider(kling, i2v, { version: '3.0', prompt: 'slow push-in', image_url: (startImage ||= seedUpload(env.dataDir, 'start.png')), duration_a: 5, aspect_ratio: '16:9', mode: 'std' }).chosen.provider;

test('kie.ai معلّق: البناء يتحول لـ OpenRouter بعد المهلة، والمحادثة وحدها تتوقف مؤقتاً — الصور والفيديو تبقى عبر kie.ai', async () => {
  resetHealth();
  assert.equal(chatRoute(SONNET).provider, 'kie');
  env.mock.fail({ provider: 'kie', op: 'llm', hang: true });
  const t0 = Date.now();
  const s0 = await post('/api/sites', { brief: 'صفحة هبوط لمقهى «حبة بن»', model: SONNET });
  const s = await idle(s0.id);
  const reply = s.messages.at(-1);
  assert.ok(!reply.error, reply.error);
  assert.equal(s.version, 1);
  assert.equal(reply.provider, 'openrouter');
  assert.equal(reply.note, 'تعذّر kie.ai (kie.ai لم يبدأ الرد خلال مهلة 0.4 ثانية) فأكمل عبر OpenRouter');
  assert.ok(Date.now() - t0 < 20000, 'لا ينتظر kie.ai المعلّق');

  // الطلبات التالية تذهب مباشرة لـ OpenRouter مع السبب ومتى يُجرَّب kie.ai من جديد
  const route = chatRoute(SONNET);
  assert.equal(route.provider, 'openrouter');
  assert.equal(route.why, 'kie.ai متعطل مؤقتاً');
  assert.ok(route.retryAt > Date.now() + 4 * 60000);
  // توليد الصور والفيديو خدمة أخرى في kie.ai — لا يتأثر
  assert.equal(media(), 'kie');

  // أسعار البناء المعروضة بسعر OpenRouter الفعلي (≈2.5×) مع أسعار kie.ai للمقارنة
  const { models } = await get('/api/sites/models');
  const fable = models.find((m) => m.id === FABLE);
  assert.deepEqual(
    { newUsd: fable.newUsd, editUsd: fable.editUsd, provider: fable.route.provider, factor: fable.route.factor, kie: fable.route.kieNewUsd, why: fable.route.why },
    { newUsd: '1.5–2.5', editUsd: '0.5', provider: 'openrouter', factor: 2.5, kie: '0.6–1', why: 'kie.ai متعطل مؤقتاً' },
  );
  // سعر Sonnet من قائمة أسعار OpenRouter نفسها ($10 للمليون ÷ $4 في kie.ai)
  const sonnet = models.find((m) => m.id === SONNET);
  assert.equal(sonnet.route.factor, 2.5);
  assert.equal(sonnet.newUsd, '0.3–0.5');

  // المساعد الذكي يذكر التكلفة الفعلية والتحويل
  const out = await assistantBuild({ brief: 'موقع شركة مقاولات', model: 'opus', ai_images: false });
  assert.equal(out.site.estimated_cost_usd, '0.63–1');
  assert.ok(out.warnings.some((w) => /OpenRouter/.test(w) && /2\.5×/.test(w)), out.warnings.join(' | '));
  const built = await idle(out.site.id);
  assert.equal(built.messages.at(-1).provider, 'openrouter');

  // إعادة ضبط kie.ai (مفتاح جديد أو «اختبار المفتاح») ترجع المحادثة إليه
  resetHealth('kie');
  assert.equal(chatRoute(SONNET).provider, 'kie');
  const again = await get('/api/sites/models');
  assert.equal(again.models.find((m) => m.id === FABLE).newUsd, '0.6–1');
  assert.equal(again.models.find((m) => m.id === FABLE).route.provider, 'kie');
});

test('الرصيد والمفتاح مشتركان: نفاد رصيد kie.ai في المحادثة يوقف الوسائط أيضاً، أما عطل الوسائط فلا يمس المحادثة', async () => {
  resetHealth();
  reportFailure('kie', 'kie.ai (500): upstream timeout');
  assert.equal(media(), 'piapi', 'عطل الوسائط يحوّلها لـ PiAPI');
  assert.equal(chatRoute(SONNET).provider, 'kie', 'والمحادثة تبقى في kie.ai');

  resetHealth();
  env.mock.fail({ provider: 'kie', op: 'llm', code: 402, msg: 'insufficient credits' });
  const out = await streamChat({ model: SONNET, messages: [{ role: 'user', content: 'مرحبا' }] });
  assert.equal(out.provider, 'openrouter');
  assert.match(out.note, /الرصيد في kie\.ai غير كافٍ/);
  assert.equal(chatRoute(SONNET).why, 'رصيد kie.ai غير كافٍ');
  assert.equal(media(), 'piapi', 'الرصيد نفسه يخدم الصور والفيديو');
  resetHealth('kie');
  assert.equal(chatRoute(SONNET).provider, 'kie');
  assert.equal(media(), 'kie');
});

test('إيقاف البناء أثناء الكتابة: تكلفة تقديرية تظهر في الرسالة وتُسجَّل على الموقع (kie.ai يحاسب عليها)', async () => {
  resetHealth();
  env.mock.fail({ provider: 'kie', op: 'llm', stall: true, chars: 900 });
  const s0 = await post('/api/sites', { brief: 'متجر عطور فاخر', model: FABLE });
  await until(async () => { const s = await get(`/api/sites/${s0.id}`); return s.job?.files?.length ? s : null; }, { label: 'بداية كتابة الملفات' });
  await post(`/api/sites/${s0.id}/stop`);
  const s = await idle(s0.id);
  const m = s.messages.at(-1);
  assert.equal(m.stopped, true);
  assert.equal(m.provider, 'kie');
  assert.equal(m.usdEstimated, true);
  // دخل الطلب (≈ حروفه ÷ 3 بسعر $4 للمليون) + 900 حرف كُتبت (≈300 توكن بسعر $20 للمليون)
  assert.ok(m.usd > 300 * 20e-6 && m.usd < 0.2, `تقدير غير معقول: ${m.usd}`);
  const entry = load('costs', []).findLast((c) => c.ref === s0.id);
  assert.deepEqual({ provider: entry.provider, kind: entry.kind, estimated: entry.estimated, model: entry.model }, { provider: 'kie', kind: 'site', estimated: true, model: FABLE });
  assert.ok(Math.abs(entry.usd - m.usd) < 1e-12);
  assert.ok(s.cost >= Math.round(m.usd * 1000) / 1000 - 0.001, 'تكلفة الموقع تشمل التقدير');
  // الإيقاف بيد المستخدم ليس عطلاً في kie.ai
  assert.equal(chatRoute(FABLE).provider, 'kie');
});

test('إيقاف المساعد الذكي أثناء الرد عبر OpenRouter: تكلفة تقديرية في سجل التكاليف', async () => {
  resetHealth();
  reportFailure('kieChat', 'timeout');
  env.mock.fail({ provider: 'openrouter', op: 'llm', stall: true, chars: 20 });
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: { content: 'وش أفضل وقت للنشر؟' } }), signal: ctrl.signal });
  const reader = res.body.getReader();
  let buf = '';
  let chatId = '';
  while (!buf.includes('"type":"delta"')) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += new TextDecoder().decode(value);
    chatId ||= /"chatId":"([^"]+)"/.exec(buf)?.[1] || '';
  }
  assert.ok(chatId, 'بدأت المحادثة');
  ctrl.abort();
  const entry = await until(() => load('costs', []).find((c) => c.ref === chatId && c.estimated), { label: 'تقدير تكلفة المحادثة الموقوفة' });
  assert.equal(entry.provider, 'openrouter');
  assert.equal(entry.kind, 'chat');
  assert.ok(entry.usd > 0 && entry.usd < 0.2, String(entry.usd));
  resetHealth();
});

test('بناء عبر OpenRouter أثناء توقف kie.ai: الطلب الجاري يبيّن المسار وفرق السعر، والإيقاف يُقدَّر بسعر OpenRouter', async () => {
  resetHealth();
  reportFailure('kieChat', 'kie.ai (502): Bad gateway');
  env.mock.fail({ provider: 'openrouter', op: 'llm', stall: true, chars: 900 });
  const s0 = await post('/api/sites', { brief: 'متجر عطور فاخر', model: FABLE });
  const live = await until(async () => { const s = await get(`/api/sites/${s0.id}`); return s.job?.files?.length ? s : null; }, { label: 'بداية كتابة الملفات' });
  assert.deepEqual({ via: live.job.via, why: live.job.why, factor: live.job.factor }, { via: 'openrouter', why: 'kie.ai متعطل مؤقتاً', factor: 2.5 });
  await post(`/api/sites/${s0.id}/stop`);
  const s = await idle(s0.id);
  const m = s.messages.at(-1);
  assert.deepEqual({ provider: m.provider, stopped: m.stopped, estimated: m.usdEstimated }, { provider: 'openrouter', stopped: true, estimated: true });
  // نفس الطلب الموقوف عبر kie.ai (الاختبار السابق) ≈ 2.5 مرة أرخص
  const viaKie = load('costs', []).find((c) => c.kind === 'site' && c.estimated && c.provider === 'kie');
  const ratio = m.usd / viaKie.usd;
  assert.ok(ratio > 2.3 && ratio < 2.7, `النسبة ${ratio}`);
  resetHealth();
});

test('نماذج غير Claude (Codex وغيره): عبر OpenRouter مباشرة بسعرها، بلا تنبيه «أغلى من kie.ai»، وبحد كتابة أكبر', async () => {
  resetHealth();
  const { models } = await get('/api/sites/models');
  const codex = models.find((m) => m.id === CODEX);
  assert.deepEqual(
    { group: codex.group, route: codex.route, newUsd: codex.newUsd, editUsd: codex.editUsd },
    { group: 'OpenAI', route: { provider: 'openrouter', direct: true }, newUsd: '0.6–1.1', editUsd: '0.09–0.27' },
  );
  assert.deepEqual([...new Set(models.map((m) => m.group))], ['Claude', 'OpenAI', 'Gemini', 'أخرى']);
  assert.equal(models.find((m) => m.id === FABLE).route.provider, 'kie', 'Claude يبقى عبر kie.ai');

  // من المساعد الذكي بالاسم المختصر، بلا تنبيه تحويل (هذا طريقه الطبيعي)
  const out = await assistantBuild({ brief: 'صفحة هبوط لمحل ورد', model: 'codex', ai_images: false });
  assert.equal(out.site.model, 'GPT-5.3 Codex');
  assert.equal(out.site.estimated_cost_usd, '0.6–1.1');
  assert.ok(!out.warnings.some((w) => /OpenRouter|kie/.test(w)), out.warnings.join(' | '));
  const built = await idle(out.site.id);
  assert.equal(built.version, 1, built.messages.at(-1).error);
  assert.equal(built.messages.at(-1).provider, 'openrouter');
  const call = env.mock.state.llmCalls.at(-1);
  assert.deepEqual({ model: call.model, via: call.via, maxTokens: call.maxTokens }, { model: CODEX, via: 'openrouter', maxTokens: 64000 });
  assert.equal(chatRoute(SONNET).provider, 'kie', 'ولا يُحسب على kie.ai كتعطل');

  // بلا مفتاح OpenRouter: يُرفض فوراً برسالة واضحة بدل أن يبدأ ثم يفشل
  updateSettings({ openrouterKey: '' });
  try {
    await assert.rejects(post('/api/sites', { mode: 'design', brief: 'موقع', model: CODEX }), /GPT-5\.3 Codex يعمل عبر OpenRouter فقط/);
    await assert.rejects(post(`/api/sites/${built.id}/message`, { text: 'كبّر العنوان' }), /يعمل عبر OpenRouter فقط/);
    const put = await fetch(`${base}/api/sites/${built.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'google/gemini-4-argon' }) });
    assert.match((await put.json()).error, /Gemini 4 Argon يعمل عبر OpenRouter فقط/);
    assert.equal((await get(`/api/sites/${built.id}`)).messages.length, built.messages.length, 'الطلب المرفوض لا يُضاف للمحادثة');
  } finally {
    updateSettings({ openrouterKey: 'mock-or-key' });
  }
});
