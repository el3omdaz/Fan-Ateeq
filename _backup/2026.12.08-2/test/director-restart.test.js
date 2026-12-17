// إغلاق التطبيق أثناء التصوير ثم تشغيله: الإنتاج يتوقف «مؤقتاً» ويُستكمل من نقاط الحفظ دون تكرار أي توليد مدفوع
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setup, until } from './helpers/env.js';

const env = await setup();
test.after(() => env.cleanup());

const made = (re) => env.mock.created(re);

test('الاستكمال بعد إعادة التشغيل لا يكرر اللوحات ولا الصوت ولا الفيديو الجاري', async () => {
  // «التشغيل الأول»: عملية مستقلة تخطط وترسم اللوحات وتبدأ التصوير ثم تُغلق والفيديو الأول ما زال عند المزوّد
  env.mock.hold(/kling-3\.0/);
  const child = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'child-run.js')], { env: process.env, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 0, 'العملية الأولى أُغلقت بسلام');
  const id = /READY (\S+)/.exec(out)?.[1];
  assert.ok(id, 'العملية الأولى بدأت التصوير');
  const before = { image: made(/nano-banana/), video: made(/kling-3\.0/), music: made(/music/) };
  assert.deepEqual(before, { image: 4, video: 1, music: 1 });

  // «التشغيل الثاني»: نفس مجلد البيانات
  const { startApp } = await import('./helpers/app.js');
  const app = await startApp();
  try {
    app.recoverProductions();
    const paused = await app.get(`/api/productions/${id}`);
    assert.equal(paused.status, 'paused');
    assert.equal(paused.running, false);
    assert.equal(paused.shots[0].state.status, 'pending');
    const inflight = paused.shots[0].state.ck.video.itemId;
    assert.ok(inflight);
    // المزوّد أنهى الفيديو والتطبيق مغلق؛ عند الاستكمال يُلتقط ولا يُطلب من جديد
    env.mock.release();
    await app.post(`/api/productions/${id}/start`);
    const p = await until(async () => { const x = await app.get(`/api/productions/${id}`); return x.running ? null : x; }, { label: 'الاستكمال' });
    assert.equal(p.status, 'ready');
    assert.equal(p.shots[0].state.videoItemId, inflight);
    assert.deepEqual({ image: made(/nano-banana/), video: made(/kling-3\.0/), music: made(/music/) }, { image: 4, video: 3, music: 1 });
    assert.equal(env.mock.count((c) => c.op === 'tts'), 2);
  } finally {
    await app.close();
  }
});
