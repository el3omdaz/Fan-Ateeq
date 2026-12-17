// تجهيز بيئة اختبار معزولة: مجلد بيانات مؤقت + مزوّدون وهميون + مفاتيح وهمية.
// يجب استدعاء setup() قبل استيراد أي ملف من server/ (العناوين تُقرأ عند الاستيراد).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startMockProviders, findFfmpeg } from './mock-providers.js';

// مدى منافذ مستقل لمواقع كل ملف اختبار: الملفات تعمل بالتوازي في عمليات منفصلة، فلو بدأت كلها من 4310
// قد يأخذ موقعان نفس المنفذ في اللحظة نفسها ويتعطل أحدهما. ويبقى بعيداً عن مواقع التطبيق الحقيقي (4310+).
function sitePortsFrom() {
  const testDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const files = fs.readdirSync(testDir).filter((f) => f.endsWith('.test.js')).sort();
  const i = files.indexOf(path.basename(process.argv[1] || ''));
  return String(5000 + (i >= 0 ? i : files.length + (process.pid % 20)) * 100);
}

export async function setup({ keys = { kieKey: 'mock-kie-key', openrouterKey: 'mock-or-key' }, settings = {}, files = {}, pollMs = 40 } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alfan-test-'));
  const mock = await startMockProviders({ dir: path.join(dataDir, '_mock') });
  Object.assign(process.env, mock.env(), { STUDIO_DATA_DIR: dataDir, STUDIO_POLL_MS: String(pollMs) });
  process.env.SITES_PORT_FROM ||= sitePortsFrom();
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ...keys, ...settings }, null, 2));
  for (const [name, value] of Object.entries(files)) fs.writeFileSync(path.join(dataDir, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  return {
    mock,
    dataDir,
    async cleanup() {
      await mock.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

// انتظار شرط مع مهلة (للمهام الخلفية)
export async function until(fn, { timeout = 30000, every = 40, label = 'condition' } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`);
    await new Promise((r) => setTimeout(r, every));
  }
}

// صورة مرجعية حقيقية صغيرة تُحفظ في مجلد المرفوعات كأنها رُفعت من المستخدم
export function seedUpload(dataDir, name = 'ref1.png', color = '0x334455') {
  const dir = path.join(dataDir, 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  const r = spawnSync(findFfmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180`, '-frames:v', '1', path.join(dir, name)]);
  if (r.status !== 0) throw new Error(`تعذّر إنشاء صورة الاختبار: ${r.stderr}`);
  return `/uploads/${name}`;
}

// مجلد بيانات مؤقت فقط (لاختبارات الدوال التي لا تتصل بأي مزوّد)
export function tempData() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alfan-unit-'));
  process.env.STUDIO_DATA_DIR = dataDir;
  return { dataDir, cleanup: () => fs.rmSync(dataDir, { recursive: true, force: true }) };
}
