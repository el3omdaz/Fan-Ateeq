// عملية فرعية تمثّل «تشغيل التطبيق ثم إغلاقه أثناء التصوير» لاختبار الاستكمال بعد إعادة التشغيل.
// تقرأ عناوين المزوّد الوهمي ومجلد البيانات من متغيرات البيئة التي جهّزها الاختبار الأب.
import { startApp } from './app.js';
import { until } from './env.js';

const app = await startApp();
const { flushAll } = await import('../../server/store.js');
const idle = (id) => until(async () => { const x = await app.get(`/api/productions/${id}`); return x.running ? null : x; }, { label: 'child idle' });

const p = await idle((await app.post('/api/productions', { brief: 'إعلان يُغلق التطبيق أثناء تصويره' })).id);
await app.post(`/api/productions/${p.id}/start`);
// ننتظر حتى يُرسل فيديو المشهد الأول للمزوّد (يبقى «قيد التوليد» لأن الأب أوقف اكتماله)
await until(async () => (await app.get(`/api/productions/${p.id}`)).shots[0].state.videoItemId, { label: 'child video submitted' });
// إغلاق التطبيق كما يفعل index.js عند الإشارة: حفظ ما في الذاكرة ثم الخروج
flushAll();
process.stdout.write(`READY ${p.id}\n`);
process.exit(0);
