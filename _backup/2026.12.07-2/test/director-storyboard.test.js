// الستوري بورد: رسم لوحة لكل مشهد بعد الخطة، بوابة الاعتماد قبل الفيديو، إعادة رسم لوحة واسترجاع السابقة
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, until, seedUpload } from './helpers/env.js';

const env = await setup();
const { startApp } = await import('./helpers/app.js');
const app = await startApp();
test.after(async () => {
  await app.close();
  await env.cleanup();
});

const idle = (id) => until(async () => { const x = await app.get(`/api/productions/${id}`); return x.running ? null : x; }, { label: 'انتهاء التنفيذ' });
const images = () => env.mock.created(/nano-banana/);
const videos = () => env.mock.created(/kling|avatar|lip-sync/);

test('بعد الخطة يرسم المخرج لوحة لكل مشهد دون تصوير أي فيديو', async () => {
  const created = await app.post('/api/productions', { brief: 'إعلان عطر فاخر', aspect: '9:16', duration: 20 });
  assert.equal(created.running, true);
  assert.equal(created.stage, 'board');
  assert.equal(created.gates.board, true);
  const p = await idle(created.id);
  assert.equal(p.status, 'planned');
  assert.deepEqual(p.shots.map((s) => s.boardView.kind), ['frame', 'frame', 'preview', 'frame']);
  assert.ok(p.shots.every((s) => s.boardView.status === 'done' && s.boardView.src.startsWith('/media/')));
  assert.deepEqual(p.boardInfo, { total: 4, ready: 4, missing: 0, pending: 0 });
  assert.equal(images(), 4);
  assert.equal(videos(), 0, 'لا فيديو قبل أن يبدأ العميل التصوير');
  // بلا صور مرجعية: اللوحة الأولى تُرسم من النص وتصير مرجعاً لباقي اللوحات
  const boards = env.mock.calls.filter((c) => c.op === 'create' && /nano-banana/.test(c.model));
  assert.equal(boards[0].input.image_input, undefined);
  assert.ok(boards.slice(1).every((c) => c.input.image_input?.length === 1));
  assert.ok(boards.every((c) => c.input.aspect_ratio === '9:16'));
  assert.equal(p.estimate.boards, 0);
  assert.ok(p.estimate.remaining < p.estimate.total);
});

test('بصور العميل: المشهد الذي يبدأ من صورته لوحته هي الصورة نفسها، والباقي يُرسم بمرجعية صوره', async () => {
  const ref = seedUpload(env.dataDir, 'bottle.png');
  const before = images();
  const p = await idle((await app.post('/api/productions', { brief: 'إعلان العطر من صورتي', refs: [ref] })).id);
  assert.deepEqual(p.shots[0].boardView, { kind: 'ref', status: 'done', src: ref });
  assert.equal(images() - before, 3);
  const drawn = env.mock.calls.filter((c) => c.op === 'create' && /nano-banana/.test(c.model)).slice(-3);
  assert.ok(drawn.every((c) => c.input.image_input?.length === 1), 'كل لوحة تُرسم بمرجعية صورة العميل');
  // المخطط رأى الصورة (مصغّرة مرفقة مع الطلب)
  assert.ok(env.mock.state.llmCalls.at(-1).images >= 1);
});

test('بوابة الستوري بورد: «ابدأ التصوير» بلوحات ناقصة يرسمها أولاً ولا يصوّر', async () => {
  const p0 = await app.post('/api/productions', { brief: 'بدون ستوري بورد تلقائي', storyboard: false });
  assert.equal(p0.running, false);
  assert.equal(p0.boardInfo.missing, 3);
  assert.ok(p0.estimate.boards > 0);
  const v0 = videos();
  const started = await app.post(`/api/productions/${p0.id}/start`);
  assert.equal(started.notice, 'board');
  const p1 = await idle(p0.id);
  assert.equal(p1.boardInfo.pending, 0);
  assert.equal(videos(), v0, 'لم يُصوَّر شيء قبل مراجعة اللوحات');
  assert.ok(p1.shots.every((s) => s.state.status === 'pending'));
  // بعد المراجعة: نفس الزر يبدأ التصوير فعلاً، ومن اللوحات نفسها
  const i1 = images();
  const again = await app.post(`/api/productions/${p0.id}/start`);
  assert.equal(again.notice, undefined);
  const p2 = await idle(p0.id);
  assert.equal(p2.status, 'ready');
  assert.equal(images(), i1, 'التصوير استخدم اللوحات المعتمدة ولم يرسم غيرها');
  assert.equal(p2.shots[0].state.stillItemId, p1.shots[0].boardView.itemId);
});

test('بإطفاء البوابة يصوّر مباشرة ويرسم لوحات البداية اللازمة فقط', async () => {
  const p0 = await app.post('/api/productions', { brief: 'تصوير مباشر', storyboard: false });
  await app.put(`/api/productions/${p0.id}`, { gates: { board: false } });
  const i0 = images();
  const started = await app.post(`/api/productions/${p0.id}/start`);
  assert.equal(started.notice, undefined);
  const p = await idle(p0.id);
  assert.equal(p.status, 'ready');
  assert.equal(images() - i0, 3, 'لوحات البداية الثلاث فقط — بلا لوحة معاينة');
  assert.equal(p.shots[2].boardView.status, 'none');
});

test('تعديل وصف اللوحة يجعلها قديمة، وإعادة رسمها تحفظ السابقة ويمكن استرجاعها', async () => {
  const p0 = await idle((await app.post('/api/productions', { brief: 'تعديل لوحة' })).id);
  const shot = p0.shots[1];
  const firstBoard = shot.boardView.itemId;
  const shots = p0.shots.map((s) => (s.id === shot.id ? { ...s, frame: 'A closer, warmer opening frame' } : s));
  const edited = await app.put(`/api/productions/${p0.id}`, { shots });
  assert.equal(edited.shots[1].boardView.stale, true);
  assert.equal(edited.boardInfo.missing, 1);
  // رسم الناقص فقط: لوحة واحدة جديدة
  const i0 = images();
  await app.post(`/api/productions/${p0.id}/board`);
  const p1 = await idle(p0.id);
  assert.equal(images() - i0, 1);
  const b = p1.shots[1].boardView;
  assert.equal(b.stale, false);
  assert.notEqual(b.itemId, firstBoard);
  assert.deepEqual(b.history.map((h) => h.itemId), [firstBoard]);
  // استرجاع اللوحة السابقة يرجع وصفها معها فتبقى مطابقة
  const restored = await app.post(`/api/productions/${p0.id}/shots/${shot.id}/board/restore`, { itemId: firstBoard });
  const rb = restored.shots[1].boardView;
  assert.equal(rb.itemId, firstBoard);
  assert.equal(rb.stale, false);
  assert.equal(restored.shots[1].frame, shot.frame);
  assert.deepEqual(rb.history.map((h) => h.itemId), [b.itemId]);
});

test('إعادة رسم لوحة مشهد واحد بطلب صريح ترسم جديدة حتى لو لم يتغير الوصف', async () => {
  const p0 = await idle((await app.post('/api/productions', { brief: 'لوحة جديدة' })).id);
  const shot = p0.shots[3];
  const i0 = images();
  await app.post(`/api/productions/${p0.id}/board`, { shotId: shot.id });
  const p1 = await idle(p0.id);
  assert.equal(images() - i0, 1);
  assert.notEqual(p1.shots[3].boardView.itemId, shot.boardView.itemId);
  assert.equal(p1.shots[3].boardView.history.length, 1);
});

test('فشل رسم لوحة لا يوقف باقي اللوحات ويظهر سببه', async () => {
  env.mock.fail({ provider: 'kie', op: 'poll', match: /nano-banana/, msg: 'mock: image failed' });
  const p = await idle((await app.post('/api/productions', { brief: 'فشل لوحة' })).id);
  const failed = p.shots.filter((s) => s.boardView.status === 'failed');
  assert.equal(failed.length, 1);
  assert.match(failed[0].boardView.error, /image failed/);
  assert.match(p.error, /اللوحة/);
  assert.equal(p.shots.filter((s) => s.boardView.status === 'done').length, 3);
  assert.equal(p.status, 'planned');
});

test('مشهد يبدأ من صورة العميل لا تُرسم له لوحة', async () => {
  const ref = seedUpload(env.dataDir, 'only-ref.png');
  const p = await idle((await app.post('/api/productions', { brief: 'مرجع', refs: [ref], storyboard: false })).id);
  await assert.rejects(app.post(`/api/productions/${p.id}/board`, { shotId: p.shots[0].id }), /صورتك نفسها/);
});
