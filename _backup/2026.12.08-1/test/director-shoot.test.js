// تصوير المشاهد: نقاط الحفظ (لا توليد مدفوع مكرر)، الإيقاف والاستكمال، إعادة مشهد مع حفظ النسخة، والتوافق مع الإنتاجات القديمة
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, until } from './helpers/env.js';

const env = await setup();
const { startApp } = await import('./helpers/app.js');
const { load, save } = await import('../server/store.js');
const app = await startApp();
test.after(async () => {
  await app.close();
  await env.cleanup();
});

const get = (id) => app.get(`/api/productions/${id}`);
const idle = (id) => until(async () => { const x = await get(id); return x.running ? null : x; }, { label: 'انتهاء التنفيذ' });
const made = (re) => env.mock.created(re);
const counts = () => ({ image: made(/nano-banana/), video: made(/kling-3\.0/), avatar: made(/avatar/), lipsync: made(/lip-sync/), music: made(/music/), tts: env.mock.count((c) => c.op === 'tts') });
const diff = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, b[k] - a[k]]));
// إنتاج جاهز للتصوير: الخطة + الستوري بورد
const planned = async (brief = 'إعلان عطر') => idle((await app.post('/api/productions', { brief })).id);

test('التصوير الكامل: كل خطوة مدفوعة تُطلب مرة واحدة، والنتيجة قابلة للتجميع', async () => {
  const p0 = await planned();
  const c0 = counts();
  await app.post(`/api/productions/${p0.id}/start`);
  const p = await idle(p0.id);
  assert.equal(p.status, 'ready');
  assert.deepEqual(diff(c0, counts()), { image: 0, video: 3, avatar: 1, lipsync: 1, music: 1, tts: 2 });
  assert.deepEqual(p.shots.map((s) => s.state.lipsynced), [false, true, true, false]);
  assert.ok(p.shots.every((s) => s.stale === ''));
  assert.equal(p.estimate.remaining, 0);
  const a = await app.get(`/api/productions/${p.id}/assembly`);
  assert.equal(a.clips.length, 4);
  assert.equal(a.missing, 0);
  // كل المشاهد مصوّرة: الزر لا يعيد تصوير شيء
  const again = await app.post(`/api/productions/${p.id}/start`);
  assert.equal(again.notice, 'done');
  assert.deepEqual(diff(c0, counts()), { image: 0, video: 3, avatar: 1, lipsync: 1, music: 1, tts: 2 });
});

test('الإيقاف ثم الاستكمال: الفيديو الجاري عند المزوّد يُلتقط ولا يُطلب من جديد', async () => {
  const p0 = await planned();
  const c0 = counts();
  env.mock.hold(/kling-3\.0/);
  await app.post(`/api/productions/${p0.id}/start`);
  await until(async () => (await get(p0.id)).shots[0].state.videoItemId, { label: 'إرسال فيديو المشهد الأول' });
  const stopping = await app.post(`/api/productions/${p0.id}/stop`);
  assert.equal(stopping.stopping, true);
  const paused = await idle(p0.id);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.shots[0].state.status, 'pending');
  assert.ok(paused.shots[0].state.ck.video.itemId, 'نقطة حفظ الفيديو الجاري محفوظة');
  assert.equal(diff(c0, counts()).video, 1);
  // التعديل ممنوع أثناء التنفيذ ومسموح بعد الإيقاف
  env.mock.release();
  await app.post(`/api/productions/${p0.id}/start`);
  const p = await idle(p0.id);
  assert.equal(p.status, 'ready');
  assert.deepEqual(diff(c0, counts()), { image: 0, video: 3, avatar: 1, lipsync: 1, music: 1, tts: 2 }, 'لا طلب مكرر بعد الاستكمال');
  assert.equal(p.shots[0].state.videoItemId, paused.shots[0].state.ck.video.itemId);
});

test('لا يُقبل تعديل أو تشغيل ثانٍ أثناء التنفيذ', async () => {
  const p0 = await planned();
  env.mock.hold(/kling-3\.0/);
  await app.post(`/api/productions/${p0.id}/start`);
  await assert.rejects(app.put(`/api/productions/${p0.id}`, { title: 'x' }), /أثناء التنفيذ/);
  await assert.rejects(app.post(`/api/productions/${p0.id}/start`), /قيد التنفيذ/);
  await assert.rejects(app.post(`/api/productions/${p0.id}/shots/${p0.shots[0].id}/rerun`), /ينتهي التنفيذ/);
  await app.post(`/api/productions/${p0.id}/stop`);
  await idle(p0.id);
  env.mock.release();
});

test('إعادة مشهد: لقطة جديدة للفيديو فقط، والنسخة السابقة محفوظة ويمكن استرجاعها', async () => {
  const p0 = await planned();
  await app.post(`/api/productions/${p0.id}/start`);
  const p1 = await idle(p0.id);
  const shot = p1.shots[2]; // حركة + حوار + مزامنة، يبدأ من المشهد السابق
  const c0 = counts();
  await app.post(`/api/productions/${p1.id}/shots/${shot.id}/rerun`);
  const p2 = await idle(p1.id);
  const again = p2.shots[2];
  assert.equal(again.state.status, 'done');
  assert.notEqual(again.state.finalItemId, shot.state.finalItemId);
  // الصوت نفسه يُعاد استخدامه؛ يُعاد الفيديو والمزامنة فقط
  assert.deepEqual(diff(c0, counts()), { image: 0, video: 1, avatar: 0, lipsync: 1, music: 0, tts: 0 });
  assert.equal(again.state.audioItemId, shot.state.audioItemId);
  assert.equal(again.versions.length, 1);
  assert.ok(again.versions[0].src.startsWith('/media/'));
  // استرجاع النسخة السابقة: ترجع كما كانت، والحالية تصير هي النسخة المحفوظة
  const restored = await app.post(`/api/productions/${p2.id}/shots/${shot.id}/versions/${again.versions[0].id}/restore`);
  const back = restored.shots[2];
  assert.equal(back.state.finalItemId, shot.state.finalItemId);
  assert.equal(back.state.status, 'done');
  assert.equal(back.versions.length, 1);
  assert.equal(back.stale, '');
  assert.deepEqual(diff(c0, counts()), { image: 0, video: 1, avatar: 0, lipsync: 1, music: 0, tts: 0 }, 'الاسترجاع لا يولّد شيئاً');
});

test('إعادة تصوير مشهد تنبّه أن المشهد التالي يبدأ من لقطة قديمة', async () => {
  const p0 = await planned();
  await app.post(`/api/productions/${p0.id}/start`);
  const p1 = await idle(p0.id);
  await app.post(`/api/productions/${p1.id}/shots/${p1.shots[1].id}/rerun`);
  const p2 = await idle(p1.id);
  assert.equal(p2.shots[2].stale, 'previous');
  assert.equal(p2.shots[1].stale, '');
  // تعديل وصف الحركة بعد التصوير يظهر كتعديل غير منفّذ
  const shots = p2.shots.map((s, i) => (i === 0 ? { ...s, prompt: `${s.prompt} Slower.` } : s));
  const edited = await app.put(`/api/productions/${p2.id}`, { shots });
  assert.equal(edited.shots[0].stale, 'edited');
});

test('تعديل من الواجهة لا يمسح ما يملكه الخادم (الحالة، اللوحات، النسخ، المحادثة)', async () => {
  const p0 = await planned();
  await app.post(`/api/productions/${p0.id}/start`);
  const p1 = await idle(p0.id);
  // المتصفح يرسل نسخة قديمة فيها حالة فارغة وحقول ليست له
  const stale = p1.shots.map((s) => ({ ...s, title: `${s.title} ✎`, state: { status: 'pending' }, board: null, versions: [], chat: [{ role: 'user', text: 'مزوّر' }], duration: 99 }));
  const p2 = await app.put(`/api/productions/${p1.id}`, { shots: stale, title: 'عنوان جديد' });
  assert.equal(p2.title, 'عنوان جديد');
  assert.ok(p2.shots.every((s) => s.title.endsWith('✎') && s.duration === 15));
  assert.ok(p2.shots.every((s) => s.state.status === 'done' && s.state.finalItemId));
  assert.ok(p2.shots.filter((s) => s.start.from !== 'ref').every((s) => s.boardView.status === 'done'));
  assert.ok(p2.shots.every((s) => !s.chat?.length));
});

test('فشل مشهد يوقف التصوير بسبب واضح، والاستكمال يعيد المشهد الفاشل فقط', async () => {
  const p0 = await planned();
  const c0 = counts();
  env.mock.fail({ provider: 'kie', op: 'poll', match: /kling-3\.0/, msg: 'mock: video failed' });
  await app.post(`/api/productions/${p0.id}/start`);
  const failed = await idle(p0.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.shots[0].state.status, 'failed');
  assert.match(failed.error, /المشهد 1: .*video failed/);
  await app.post(`/api/productions/${p0.id}/start`);
  const p = await idle(p0.id);
  assert.equal(p.status, 'ready');
  // فيديو إضافي واحد للمشهد الفاشل، ولا شيء غيره مكرر
  assert.deepEqual(diff(c0, counts()), { image: 0, video: 4, avatar: 1, lipsync: 1, music: 1, tts: 2 });
});

test('إنتاج قديم (قبل الستوري بورد ونقاط الحفظ) يُعرض ويُعدَّل ويُجمَّع ويُعاد تصوير مشهد منه', async () => {
  const p0 = await planned();
  await app.post(`/api/productions/${p0.id}/start`);
  const done = await idle(p0.id);
  // نرجع الإنتاج لصيغته القديمة كما في بيانات المستخدم: بلا gates ولا لوحات ولا frame ولا نقاط حفظ
  const stored = load('productions', []).find((x) => x.id === done.id);
  delete stored.gates;
  delete stored.stage;
  for (const s of stored.shots) {
    delete s.board;
    delete s.boards;
    delete s.frame;
    delete s.camera;
    delete s.versions;
    delete s.chat;
    delete s.state.ck;
  }
  save('productions', load('productions', []));
  const old = await get(done.id);
  assert.equal(old.status, 'ready');
  assert.equal(old.gates.board, true);
  assert.ok(old.shots.every((s) => s.stale === '' && Array.isArray(s.versions)));
  // صورة البداية القديمة للمشهد المولَّد تصير لوحته دون رسم جديد؛ ومشهد «يكمل من السابق» بلا لوحة معاينة
  assert.equal(old.shots[0].boardView.status, 'done');
  assert.equal(old.shots[0].boardView.itemId, done.shots[0].state.stillItemId);
  assert.equal(old.shots[2].boardView.status, 'none');
  const a = await app.get(`/api/productions/${old.id}/assembly`);
  assert.equal(a.clips.length, 4);
  const put = await app.put(`/api/productions/${old.id}`, { shots: old.shots, music: old.music });
  assert.ok(put.shots.every((s) => s.state.status === 'done'));
  // إعادة مشهد قديم: يُصوَّر من صورة بدايته نفسها (بلا رسم جديد) والنسخة القديمة تُحفظ
  const c0 = counts();
  const first = await app.post(`/api/productions/${old.id}/shots/${old.shots[0].id}/rerun`);
  assert.equal(first.notice, undefined);
  const p = await idle(old.id);
  assert.equal(p.shots[0].state.status, 'done');
  assert.notEqual(p.shots[0].state.finalItemId, done.shots[0].state.finalItemId);
  assert.equal(p.shots[0].versions.length, 1);
  assert.deepEqual(diff(c0, counts()), { image: 0, video: 1, avatar: 0, lipsync: 0, music: 0, tts: 0 });
});
