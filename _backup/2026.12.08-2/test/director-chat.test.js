// «ناقش المخرج»: محادثة على مشهد ← مقترح تعديل منظّم ← تنفيذ يعيد الجزء المتأثر فقط مع حفظ النسخة السابقة
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, until } from './helpers/env.js';

const env = await setup();
const { startApp } = await import('./helpers/app.js');
const { resetHealth } = await import('../server/router.js');
const app = await startApp();
test.after(async () => {
  await app.close();
  await env.cleanup();
});

const get = (id) => app.get(`/api/productions/${id}`);
const idle = (id) => until(async () => { const x = await get(id); return x.running ? null : x; }, { label: 'انتهاء التنفيذ' });
const made = (re) => env.mock.created(re);
const counts = () => ({ image: made(/nano-banana/), video: made(/kling-3\.0/), avatar: made(/avatar/), lipsync: made(/lip-sync/), tts: env.mock.count((c) => c.op === 'tts') });
const diff = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, b[k] - a[k]]));
const NONE = { image: 0, video: 0, avatar: 0, lipsync: 0, tts: 0 };
const planned = async (brief = 'إعلان عطر') => idle((await app.post('/api/productions', { brief })).id);
const filmed = async () => {
  const p = await planned();
  await app.post(`/api/productions/${p.id}/start`);
  return idle(p.id);
};
const say = (p, shot, message) => app.post(`/api/productions/${p.id}/shots/${shot.id}/chat`, { message });
const chatOf = (p, k) => p.shots[k].chat || [];
const lastProposal = (p, k) => chatOf(p, k).map((m) => m.proposal).filter(Boolean).pop();
// ردّ ثابت من نموذج اللغة لهذا الاختبار فقط
const llm = (answer) => env.mock.setLLM((req) => (/ONE shot/.test(req.system) ? (typeof answer === 'function' ? answer(req) : answer) : undefined) ?? { reply: '…' });
test.afterEach(() => env.mock.setLLM(null));

test('نقاش بلا مقترح: المخرج يسأل ولا يُنفَّذ شيء، ويرى اللوحة ولقطات الفيديو', async () => {
  const p0 = await filmed();
  const c0 = counts();
  const r = await say(p0, p0.shots[2], 'ما عجبني');
  const chat = chatOf(r, 2);
  assert.deepEqual(chat.map((m) => m.role), ['user', 'assistant']);
  assert.equal(chat[0].text, 'ما عجبني');
  assert.ok(chat[1].text.length > 5);
  assert.equal(chat[1].proposal, undefined);
  assert.equal(r.executed, null);
  assert.equal(r.shots[2].chatBusy, false, 'انتهى ردّ المخرج');
  assert.deepEqual(diff(c0, counts()), NONE);
  const call = env.mock.state.llmCalls.at(-1);
  // لوحة المعاينة + ثلاث لقطات من الفيديو الحالي
  assert.equal(call.images, 4);
  assert.match(call.text, /رسالة العميل الآن:\nما عجبني/);
  assert.match(call.text, /← المشهد المطلوب تعديله/);
  assert.match(call.text, /مقترح معروض بانتظار موافقة العميل: لا/);
});

test('تغيير الجملة في مشهد حركة: يُعاد الصوت والمزامنة فقط، والفيديو نفسه يبقى', async () => {
  const p0 = await filmed();
  const shot = p0.shots[2];
  const r = await say(p0, shot, 'أبي تغير الجملة اللي تقولها، خلها أحلى');
  const prop = lastProposal(r, 2);
  assert.equal(prop.status, 'pending');
  assert.deepEqual(Object.keys(prop.changes), ['dialogue']);
  assert.deepEqual(prop.plan.steps, { board: false, voice: true, video: false, lipsync: true });
  assert.equal(prop.plan.label, 'الصوت + مزامنة الشفاه');
  assert.ok(prop.plan.usd > 0 && prop.plan.usd < p0.estimate.perShot[2], 'أرخص من إعادة المشهد كاملاً');
  assert.equal(prop.diff[0].before, '«شلون؟» (playful)');
  const c0 = counts();
  const applied = await app.post(`/api/productions/${p0.id}/shots/${shot.id}/chat/apply`, { proposalId: prop.id });
  assert.equal(applied.executed, 'shoot');
  const p = await idle(p0.id);
  const now = p.shots[2];
  assert.equal(now.state.status, 'done');
  assert.equal(now.dialogue.text, prop.changes.dialogue.text);
  assert.deepEqual(diff(c0, counts()), { image: 0, video: 0, avatar: 0, lipsync: 1, tts: 1 });
  assert.equal(now.state.videoItemId, shot.state.videoItemId, 'الفيديو نفسه');
  assert.notEqual(now.state.finalItemId, shot.state.finalItemId);
  assert.equal(now.state.lipsynced, true);
  // النسخة السابقة محفوظة بجملتها القديمة
  assert.equal(now.versions.length, 1);
  assert.equal(now.versions[0].dialogue, 'شلون؟');
  assert.equal(lastProposal(p, 2).status, 'applied');
  assert.equal(chatOf(p, 2).at(-1).role, 'note');
  assert.equal(now.stale, '');
});

test('الموافقة الكتابية «نفّذ» تنفّذ المقترح المعروض — ولا تُقبل على مقترح لم يُعرض بعد', async () => {
  const p0 = await filmed();
  const shot = p0.shots[0];
  // النموذج يطلب التنفيذ من أول رسالة: يُتجاهل لأن العميل لم يرَ مقترحاً بعد
  llm({ reply: 'بديت أنفذ', proposal: { summary: 'حركة أهدأ', changes: { prompt: 'Calmer motion, static camera. Same bottle.' } }, execute: true });
  const c0 = counts();
  const first = await say(p0, shot, 'خل الحركة أهدأ ونفذ');
  assert.equal(first.executed, null);
  assert.equal(lastProposal(first, 0).status, 'pending');
  assert.equal(first.running, false);
  assert.deepEqual(diff(c0, counts()), NONE);
  // الآن المقترح معروض: «نفّذ» تنفّذه
  llm((req) => {
    assert.match(req.text, /مقترح معروض بانتظار موافقة العميل: نعم/);
    return { reply: 'تمام', proposal: null, execute: true };
  });
  const second = await say(p0, shot, 'نفذ');
  assert.equal(second.executed, 'shoot');
  const p = await idle(p0.id);
  assert.equal(p.shots[0].prompt, 'Calmer motion, static camera. Same bottle.');
  assert.deepEqual(diff(c0, counts()), { image: 0, video: 1, avatar: 0, lipsync: 0, tts: 0 });
  assert.equal(p.shots[0].versions.length, 1);
  assert.equal(p.shots[1].stale, '');
});

test('لوحة بداية جديدة لمشهد مصوَّر: تُرسم أولاً ليراجعها العميل، ثم يُصوَّر منها', async () => {
  const p0 = await filmed();
  const shot = p0.shots[3];
  const r = await say(p0, shot, 'أبي زاوية الصورة أقرب والخلفية أدفى');
  const prop = lastProposal(r, 3);
  assert.equal(prop.plan.gate, true);
  assert.deepEqual(prop.plan.steps, { board: true, voice: false, video: true, lipsync: false });
  const c0 = counts();
  const applied = await app.post(`/api/productions/${p0.id}/shots/${shot.id}/chat/apply`, { proposalId: prop.id });
  assert.equal(applied.executed, 'board');
  const boarded = await idle(p0.id);
  const mid = boarded.shots[3];
  assert.deepEqual(diff(c0, counts()), { image: 1, video: 0, avatar: 0, lipsync: 0, tts: 0 });
  assert.equal(mid.state.status, 'pending');
  assert.equal(mid.versions.length, 1, 'النتيجة السابقة محفوظة قبل أي تغيير');
  assert.equal(mid.boardView.status, 'done');
  assert.notEqual(mid.boardView.itemId, shot.boardView.itemId);
  assert.equal(mid.boardView.history.length, 1);
  assert.equal(mid.frame, prop.changes.frame);
  assert.match(chatOf(boarded, 3).at(-1).text, /راجعها ثم اضغط/);
  // العميل راجع اللوحة: «صوّر المشهد»
  await app.post(`/api/productions/${p0.id}/shots/${shot.id}/rerun`);
  const p = await idle(p0.id);
  assert.equal(p.shots[3].state.status, 'done');
  assert.equal(p.shots[3].state.stillItemId, mid.boardView.itemId);
  assert.deepEqual(diff(c0, counts()), { image: 1, video: 1, avatar: 0, lipsync: 0, tts: 0 });
  assert.equal(p.status, 'ready');
});

test('قبل التصوير (مرحلة الستوري بورد): المقترح يعيد رسم اللوحة فقط', async () => {
  const p0 = await planned();
  const shot = p0.shots[0];
  const r = await say(p0, shot, 'الصورة بعيدة، أبي لقطة أقرب للعبوة');
  const prop = lastProposal(r, 0);
  assert.deepEqual(prop.plan.steps, { board: true, voice: false, video: false, lipsync: false });
  assert.equal(prop.plan.gate, false);
  const c0 = counts();
  const applied = await app.post(`/api/productions/${p0.id}/shots/${shot.id}/chat/apply`, { proposalId: prop.id });
  assert.equal(applied.executed, 'board');
  const p = await idle(p0.id);
  assert.deepEqual(diff(c0, counts()), { image: 1, video: 0, avatar: 0, lipsync: 0, tts: 0 });
  assert.equal(p.shots[0].state.status, 'pending');
  assert.equal(p.shots[0].camera, prop.changes.camera);
  assert.equal(p.shots[0].boardView.stale, false);
  assert.equal(p.shots[0].versions.length, 0);
});

test('«جرّب مرة ثانية»: لقطة جديدة للفيديو بنفس الإعدادات، والصوت نفسه', async () => {
  const p0 = await filmed();
  const shot = p0.shots[1]; // كلام للكاميرا (أفاتار)
  const r = await say(p0, shot, 'جرب مرة ثانية بنفس الإعدادات لو سمحت');
  const prop = lastProposal(r, 1);
  assert.deepEqual(prop.changes, {});
  assert.deepEqual(prop.plan.steps, { board: false, voice: false, video: true, lipsync: false });
  const c0 = counts();
  await app.post(`/api/productions/${p0.id}/shots/${shot.id}/chat/apply`, { proposalId: prop.id });
  const p = await idle(p0.id);
  assert.deepEqual(diff(c0, counts()), { image: 0, video: 0, avatar: 1, lipsync: 0, tts: 0 });
  assert.equal(p.shots[1].state.audioItemId, shot.state.audioItemId);
  assert.notEqual(p.shots[1].state.finalItemId, shot.state.finalItemId);
});

test('قيم غير صالحة من النموذج تُصحَّح، وتعديل الوصف العربي وحده لا يعيد تنفيذ شيء', async () => {
  const p0 = await filmed();
  const shot = p0.shots[0];
  llm({ reply: 'أطوّل المشهد', proposal: { summary: 'تطويل', changes: { duration: 99, end: { index: 12 }, start: { from: 'previous' }, kind: 'talking' }, redo: {} }, execute: false });
  const r = await say(p0, shot, 'طول المشهد');
  const prop = lastProposal(r, 0);
  assert.deepEqual(prop.changes, { duration: 15 });
  llm({ reply: 'غيّرت العنوان', proposal: { summary: 'عنوان أوضح', changes: { title: 'العبوة في الدخان', summary: 'وصف أوضح للعميل' } }, execute: false });
  const r2 = await say(p0, shot, 'غير العنوان بس');
  const prop2 = lastProposal(r2, 0);
  // المقترح الأحدث يستبدل السابق
  assert.equal(chatOf(r2, 0).map((m) => m.proposal).filter(Boolean)[0].status, 'replaced');
  assert.equal(prop2.plan.needsRun, false);
  assert.equal(prop2.plan.usd, 0);
  const c0 = counts();
  const applied = await app.post(`/api/productions/${p0.id}/shots/${shot.id}/chat/apply`, { proposalId: prop2.id });
  assert.equal(applied.executed, 'none');
  assert.equal(applied.running, false);
  assert.equal(applied.shots[0].title, 'العبوة في الدخان');
  assert.equal(applied.shots[0].state.status, 'done');
  assert.equal(applied.shots[0].versions.length, 0);
  assert.deepEqual(diff(c0, counts()), NONE);
  // المقترح المنفَّذ أو المستبدَل لا يُنفَّذ مرة ثانية
  await assert.rejects(app.post(`/api/productions/${p0.id}/shots/${shot.id}/chat/apply`, { proposalId: prop2.id }), /لم يعد متاحاً/);
  await assert.rejects(app.post(`/api/productions/${p0.id}/shots/${shot.id}/chat/apply`, { proposalId: prop.id }), /لم يعد متاحاً/);
});

test('أثناء التصوير: النقاش متاح والتنفيذ ينتظر', async () => {
  const p0 = await filmed();
  env.mock.hold(/kling-3\.0/);
  await app.post(`/api/productions/${p0.id}/shots/${p0.shots[3].id}/rerun`);
  const r = await say(p0, p0.shots[0], 'خل الحركة أهدأ والكاميرا ثابتة');
  const prop = lastProposal(r, 0);
  assert.equal(prop.status, 'pending');
  assert.match(env.mock.state.llmCalls.at(-1).text, /قيد التنفيذ الآن/);
  await assert.rejects(app.post(`/api/productions/${p0.id}/shots/${p0.shots[0].id}/chat/apply`, { proposalId: prop.id }), /التنفيذ جارٍ/);
  env.mock.release();
  await idle(p0.id);
  const applied = await app.post(`/api/productions/${p0.id}/shots/${p0.shots[0].id}/chat/apply`, { proposalId: prop.id });
  assert.equal(applied.executed, 'shoot');
  const p = await idle(p0.id);
  assert.equal(p.shots[0].duration, 6);
  assert.equal(p.status, 'ready');
});

test('تعذّر ردّ النموذج: رسالة العميل تبقى ويمكن إعادة الإرسال؛ والتجاهل والمسح يعملان', async () => {
  const p0 = await planned();
  const shot = p0.shots[0];
  // النموذج متعطل عند المزوّدَين (بالصور وبدونها)
  env.mock.fail({ provider: 'kie', op: 'llm', code: 500, msg: 'mock llm down', times: 9 });
  env.mock.fail({ provider: 'openrouter', op: 'llm', code: 500, msg: 'mock llm down', times: 9 });
  await assert.rejects(say(p0, shot, 'الصورة بعيدة مرة، قربها'), /mock llm down/);
  env.mock.state.failures.length = 0;
  resetHealth();
  const kept = await get(p0.id);
  assert.deepEqual(chatOf(kept, 0).map((m) => m.role), ['user']);
  assert.equal(kept.shots[0].chatBusy, false);
  const retried = await app.post(`/api/productions/${p0.id}/shots/${shot.id}/chat`, { retry: true });
  assert.deepEqual(chatOf(retried, 0).map((m) => m.role), ['user', 'assistant']);
  const prop = lastProposal(retried, 0);
  const dismissed = await app.post(`/api/productions/${p0.id}/shots/${shot.id}/chat/dismiss`, { proposalId: prop.id });
  assert.equal(lastProposal(dismissed, 0).status, 'dismissed');
  await assert.rejects(app.post(`/api/productions/${p0.id}/shots/${shot.id}/chat`, {}), /اكتب رسالتك/);
  const cleared = await app.del(`/api/productions/${p0.id}/shots/${shot.id}/chat`);
  assert.equal(chatOf(cleared, 0).length, 0);
});

test('نموذج محادثة لا يقبل الصور: المخرج يكمل النقاش نصاً بدل أن يتعطل', async () => {
  resetHealth();
  const p0 = await planned();
  resetHealth();
  env.mock.setLLM((req) => {
    if (!/ONE shot/.test(req.system)) return { reply: '…' };
    if (req.images > 0) throw new Error('this model does not support image input');
    assert.match(req.text, /النموذج الحالي لا يرى الصور/);
    return { reply: 'ما أشوف الصورة بهذا النموذج — وصف لي وش طالع فيها؟', proposal: null, execute: false };
  });
  const r = await say(p0, p0.shots[0], 'اللوحة مو واضحة');
  assert.equal(chatOf(r, 0).at(-1).text, 'ما أشوف الصورة بهذا النموذج — وصف لي وش طالع فيها؟');
  resetHealth();
});
