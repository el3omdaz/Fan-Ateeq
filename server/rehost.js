// استضافة صورة محلية برابط عام عبر أداة التكبير في PiAPI.
// تُستخدم فقط عندما تمنع خطة PiAPI رفع الملفات والنموذج لا يقبل إلا روابط عامة (Seedance، Kling…):
// نصغّر الصورة محلياً لضلع أقصاه 1024px ثم نكبّرها ×2 بأداة PiAPI (تقبل الملفات مباشرة)،
// فتُحفظ النتيجة على خوادم PiAPI برابط عام صالح ~3 أيام. التكلفة ≈ $0.004 للصورة.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DATA_DIR, uid } from './store.js';
import { createTask, getTask, extractMedia } from './piapi.js';
import { localPath, registerUrl, cachedUrl } from './upload.js';
import { ffmpegBinary } from './montage.js';
import { recordCost } from './costs.js';

const TMP = path.join(DATA_DIR, 'tmp');
// الروابط في مجلد temp لدى PiAPI قد تُحذف بعد يوم؛ نجدد قبلها (التكلفة زهيدة)
const TTL = 20 * 3600 * 1000;
const inflight = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// تصغير الصورة إلى JPEG بضلع أقصاه 1024px (مدخل أداة التكبير حده 2048px)
function shrink(src, out) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegBinary(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-vf', "scale='min(1024,iw)':'min(1024,ih)':force_original_aspect_ratio=decrease", '-frames:v', '1', '-q:v', '2', out], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`تعذّر تجهيز الصورة: ${err.slice(-200)}`))));
  });
}

async function hostOnce(local) {
  fs.mkdirSync(TMP, { recursive: true });
  const tmp = path.join(TMP, `${uid('rh_')}.jpg`);
  try {
    await shrink(localPath(local), tmp);
    const image = `data:image/jpeg;base64,${fs.readFileSync(tmp).toString('base64')}`;
    const task = await createTask({ model: 'Qubico/image-toolkit', task_type: 'upscale', input: { image, scale: 2 }, config: { service_mode: 'public' } });
    const started = Date.now();
    while (Date.now() - started < 150000) {
      await sleep(2500);
      const d = await getTask(task.task_id);
      const status = String(d.status || '').toLowerCase();
      if (status === 'completed' || status === 'success') {
        const url = extractMedia(d.output).find((m) => /^https?:/.test(m.url))?.url;
        if (!url) throw new Error('لم تُرجع أداة الاستضافة رابطاً');
        registerUrl(url, local, TTL);
        recordCost({ provider: 'piapi', model: 'Qubico/image-toolkit', kind: 'rehost', usd: Number(d.meta?.usage?.consume || 0) / 1e7, ref: local });
        return url;
      }
      if (['failed', 'error', 'canceled', 'cancelled'].includes(status)) throw new Error(d.error?.message || 'فشلت استضافة الصورة');
    }
    throw new Error('استغرقت استضافة الصورة وقتاً طويلاً — أعد المحاولة');
  } finally {
    fs.rm(tmp, { force: true }, () => {});
  }
}

// رابط عام لصورة محلية (يُعاد استخدامه ما دام صالحاً، ولا تُكرر الاستضافة للطلبات المتزامنة)
export async function hostImageViaPiapi(local) {
  const cached = cachedUrl(local);
  if (cached) return cached;
  if (!inflight.has(local)) inflight.set(local, hostOnce(local).finally(() => inflight.delete(local)));
  return inflight.get(local);
}
