// تطبيق اختبار مصغّر: نفس مسارات المخرج والمونتاج والمكتبة دون الواجهة ودون منفذ ثابت
export async function startApp() {
  const express = (await import('express')).default;
  const { directorRouter, recoverProductions } = await import('../../server/director.js');
  const { montageRouter } = await import('../../server/montage.js');
  const { library, startPoller } = await import('../../server/piapi.js');
  const { flushAll } = await import('../../server/store.js');
  const app = express();
  app.use(express.json({ limit: '90mb' }));
  const h = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => !res.headersSent && res.status(400).json({ error: e.message || 'خطأ' }));
  app.get('/api/library', (req, res) => res.json(library().map(({ raw, ...it }) => it)));
  app.use('/api/montage', montageRouter(h));
  app.use('/api/productions', directorRouter(h));
  const poller = startPoller();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(url + p, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status });
    return data;
  };
  return {
    url,
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b || {}),
    put: (p, b) => call('PUT', p, b || {}),
    del: (p) => call('DELETE', p),
    recoverProductions,
    async close() {
      clearInterval(poller);
      flushAll();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
