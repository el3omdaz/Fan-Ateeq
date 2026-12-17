// وضع التجربة: يشغّل التطبيق كاملاً على مزوّدين وهميين محليين ببيانات معزولة عن بياناتك.
// لا يتصل بأي خدمة حقيقية ولا يصرف أي رصيد؛ النتائج صور وفيديوهات اختبارية (تدرّجات لونية ونغمة)،
// والواجهة تُظهر شريطاً واضحاً بذلك. التشغيل: npm run sandbox ثم افتح http://localhost:3344
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMockProviders } from './helpers/mock-providers.js';

const dataDir = path.resolve(process.env.STUDIO_SANDBOX_DIR || path.join(os.tmpdir(), 'alfan-sandbox'));
fs.mkdirSync(dataDir, { recursive: true });
const mock = await startMockProviders({ dir: path.join(dataDir, '_mock'), pollsBeforeDone: Number(process.env.SANDBOX_POLLS ?? 2) });
Object.assign(process.env, mock.env(), {
  STUDIO_DATA_DIR: dataDir,
  STUDIO_SANDBOX: '1',
  STUDIO_POLL_MS: process.env.STUDIO_POLL_MS || '1200',
  PORT: process.env.PORT || '3344',
});
const settingsFile = path.join(dataDir, 'settings.json');
if (!fs.existsSync(settingsFile)) fs.writeFileSync(settingsFile, JSON.stringify({ kieKey: 'sandbox-kie-key', openrouterKey: 'sandbox-openrouter-key' }, null, 2));
console.log(`\n  🧪 وضع التجربة — مزوّدون وهميون على ${mock.url}\n     البيانات التجريبية في: ${dataDir}\n     لا يُصرف أي رصيد ولا تُلمس بياناتك الحقيقية.`);
await import('../server/index.js');
