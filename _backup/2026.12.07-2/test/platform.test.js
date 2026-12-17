// أساسات المنصة التي يعتمد عليها المخرج: التحويل التلقائي بين المزوّدين، التخزين، تكلفة كل إنتاج، والمونتاج النهائي
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, until, seedUpload } from './helpers/env.js';

const env = await setup({ keys: { kieKey: 'mock-kie-key', openrouterKey: 'mock-or-key', piapiKey: 'mock-piapi-key' } });
const { startApp } = await import('./helpers/app.js');
const { generate } = await import('../server/catalog.js');
const { getItem, refreshItem, library } = await import('../server/piapi.js');
const { resetHealth, chooseProvider } = await import('../server/router.js');
const { FAMILIES } = await import('../server/models.js');
const { load, save, flushAll } = await import('../server/store.js');
const { summary } = await import('../server/costs.js');
const app = await startApp();
test.after(async () => {
  await app.close();
  await env.cleanup();
});

const settle = (id) => until(async () => { const it = getItem(id); await refreshItem(it).catch(() => {}); const x = getItem(id); return ['completed', 'failed'].includes(x.status) ? x : null; }, { label: 'اكتمال المهمة' });

test('الموجّه: kie.ai أولاً، وعند رفضه الطلب تُحوَّل المهمة تلقائياً إلى PiAPI على نفس العنصر', async () => {
  const image = seedUpload(env.dataDir, 'start.png');
  const kling = FAMILIES.find((f) => f.id === 'kling');
  const i2v = kling.modes.find((m) => m.id === 'i2v');
  const values = { version: '3.0', prompt: 'slow push-in', image_url: image, duration_a: 5, aspect_ratio: '16:9', mode: 'std' };
  const route = chooseProvider(kling, i2v, values);
  assert.equal(route.chosen.provider, 'kie');
  assert.ok(route.chosen.usd < route.options.find((o) => o.provider === 'piapi').usd, 'kie.ai أرخص لهذا الطلب');
  // نجاح عادي عبر kie.ai
  const ok = await settle((await generate({ familyId: 'kling', modeId: 'i2v', values })).id);
  assert.equal(ok.status, 'completed');
  assert.equal(ok.source, 'kie');
  assert.ok(ok.outputs[0].local.endsWith('.mp4') && fs.existsSync(path.join(env.dataDir, 'media', path.basename(ok.outputs[0].local))));
  assert.ok(ok.cost > 0, 'التكلفة الفعلية تُسجَّل');
  // kie.ai يرفض الإرسال (رصيد): نفس العنصر يكمل عند PiAPI مع ذكر السبب
  env.mock.fail({ provider: 'kie', op: 'create', code: 402, msg: 'insufficient credits' });
  const moved = await settle((await generate({ familyId: 'kling', modeId: 'i2v', values })).id);
  assert.equal(moved.status, 'completed');
  assert.equal(moved.source, 'piapi');
  assert.equal(moved.attempts.length, 1);
  assert.equal(moved.attempts[0].provider, 'kie');
  assert.match(moved.route.reason, /kie\.ai/);
  // بعد رفض الرصيد يُتجنَّب kie.ai مؤقتاً حتى يُعاد ضبطه
  assert.equal(chooseProvider(kling, i2v, values).chosen.provider, 'piapi');
  resetHealth('kie');
  assert.equal(chooseProvider(kling, i2v, values).chosen.provider, 'kie');
});

test('التخزين: الحفظ ذرّي ويُكتب عند الإغلاق، والملف التالف لا يُسقط التطبيق', () => {
  save('probe', { a: 1 });
  assert.deepEqual(load('probe', null), { a: 1 });
  flushAll();
  const file = path.join(env.dataDir, 'probe.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { a: 1 });
  assert.ok(!fs.existsSync(`${file}.tmp`));
  fs.writeFileSync(path.join(env.dataDir, 'broken.json'), '{ not json');
  assert.deepEqual(load('broken', { fallback: true }), { fallback: true });
});

test('إنتاج كامل: تكلفته تظهر باسمه في التكاليف، ومشاهده تُجمَّع في فيديو واحد', async () => {
  const idle = (id) => until(async () => { const x = await app.get(`/api/productions/${id}`); return x.running ? null : x; }, { label: 'انتهاء التنفيذ' });
  const p0 = await idle((await app.post('/api/productions', { brief: 'إعلان للتجميع' })).id);
  await app.post(`/api/productions/${p0.id}/start`);
  const p = await idle(p0.id);
  assert.equal(p.status, 'ready');
  // الموسيقى تكتمل في الخلفية عبر المتابع
  await until(async () => (await app.get(`/api/productions/${p.id}/assembly`)).music, { label: 'الموسيقى' });
  const s = summary(30, library(), [], []);
  const row = s.byProject.find((r) => r.key === `p:${p.id}`);
  assert.ok(row, 'الإنتاج يظهر ضمن «حسب المشروع»');
  assert.equal(row.name, `🎬 ${p.title}`);
  // لوحات + فيديوهات + مزامنة + صوت + موسيقى + تخطيط المخرج
  assert.ok(row.count >= 11 && row.usd > 1, `تكلفة الإنتاج ${row.usd} لعدد ${row.count}`);
  const a = await app.get(`/api/productions/${p.id}/assembly`);
  const m = await app.post('/api/montage', { title: a.title, aspect: a.aspect, clips: a.clips, music: a.music, productionId: p.id });
  const cut = await until(async () => { const it = (await app.get('/api/library')).find((x) => x.id === m.id); return it.status === 'processing' ? null : it; }, { timeout: 120000, label: 'المونتاج' });
  assert.equal(cut.status, 'completed', cut.error);
  assert.ok(cut.duration >= 15, `مدة الإعلان ${cut.duration}`);
  assert.ok(fs.statSync(path.join(env.dataDir, 'media', path.basename(cut.outputs[0].local))).size > 10000);
});
