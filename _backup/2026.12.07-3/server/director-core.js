// أدوات مشتركة لملفات المخرج: التخزين، بصمات الخطوات (نقاط الحفظ)، لقطات ffmpeg، ومواصفات المشهد
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { load, save, uid, DATA_DIR } from './store.js';
import { ffmpegBinary, probe } from './montage.js';
import { isLocalRef, localPath } from './upload.js';

export const all = () => load('productions', []);
export const persist = (p) => {
  p.updatedAt = new Date().toISOString();
  save('productions', [p, ...all().filter((x) => x.id !== p.id)]);
};
export const find = (id) => {
  const p = all().find((x) => x.id === id);
  if (!p) throw new Error('الإنتاج غير موجود');
  return p;
};
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const now = () => new Date().toISOString();
export const round2 = (v) => Math.round(v * 100) / 100;
// فترة متابعة المهام (تُقصَّر في الاختبارات فقط)
export const POLL_MS = Number(process.env.STUDIO_POLL_MS) || 5000;

// إيقاف بطلب المستخدم: ليس فشلاً، والمهام الجارية عند المزوّد تُستكمل لاحقاً من نقطة الحفظ
export class StopSignal extends Error {
  constructor() {
    super('أُوقف التنفيذ');
    this.stop = true;
  }
}

export function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegBinary(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.slice(-300) || 'ffmpeg failed'))));
  });
}

function tmpFile(prefix) {
  const dir = path.join(DATA_DIR, 'tmp');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${prefix}_${uid()}.jpg`);
}

function readAsDataUri(file) {
  const uri = `data:image/jpeg;base64,${fs.readFileSync(file).toString('base64')}`;
  fs.rm(file, { force: true }, () => {});
  return uri;
}

// صورة مصغّرة كـ data URI ليراها نموذج اللغة (المخطط ومحادثة التعديل) — الروابط العامة تُرسل كما هي
export async function thumbDataUri(value, max = 768) {
  if (!isLocalRef(value)) return value;
  const out = tmpFile('th');
  await runFfmpeg(['-i', localPath(value), '-vf', `scale='min(${max},iw)':'min(${max},ih)':force_original_aspect_ratio=decrease`, '-frames:v', '1', '-q:v', '4', out]);
  return readAsDataUri(out);
}

// لقطات من فيديو محلي عند مواضع نسبية (0 = البداية، 1 = النهاية) كـ data URI مصغّرة
export async function videoFrames(local, positions = [0.04, 0.5, 0.96], max = 512) {
  const file = localPath(local);
  if (!fs.existsSync(file)) return [];
  const dur = probe(file).duration || 0;
  const frames = [];
  for (const pos of positions) {
    const t = clamp(dur * pos, 0, Math.max(0, dur - 0.15));
    const out = tmpFile('fr');
    try {
      await runFfmpeg(['-ss', t.toFixed(2), '-i', file, '-vf', `scale='min(${max},iw)':'min(${max},ih)':force_original_aspect_ratio=decrease`, '-frames:v', '1', '-q:v', '5', out]);
      frames.push(readAsDataUri(out));
    } catch {
      /* لقطة تعذّر استخراجها: نكمل بالباقي */
    }
  }
  return frames;
}

// ---------- بصمات الخطوات ----------
// كل خطوة مدفوعة (لوحة، صوت، فيديو، مزامنة) تُحفظ مع بصمة مدخلاتها؛ إن لم تتغير المدخلات يُعاد استخدام ناتجها
export const sigOf = (o) => createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 12);

// ---------- مواصفات المشهد ----------
// الحقول التي يملكها المستخدم (تُعدَّل من الواجهة أو من محادثة المخرج)؛ ما عداها يملكه الخادم
export const SPEC_KEYS = ['title', 'summary', 'camera', 'kind', 'start', 'end', 'prompt', 'frame', 'duration', 'dialogue', 'provider'];
export const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));

// وصف اللقطة الأولى (لوحة الستوري بورد): حقل frame، وللإنتاجات الأقدم وصف صورة البداية أو وصف الحركة
export const boardPrompt = (s) => String(s.frame || s.start?.prompt || s.prompt || '').trim();
// المشهد الذي يبدأ من صورة العميل لوحته هي الصورة نفسها؛ غيره تُرسم له لوحة
export const needsBoard = (s) => s.start?.from !== 'ref';
export const boardSig = (p, s) => sigOf({ f: boardPrompt(s), r: (p.refs || []).map((r) => r.value), a: p.aspect });
export const voiceSig = (p, s) => (s.dialogue?.text ? sigOf({ t: s.dialogue.text, v: s.dialogue.voice || '', d: s.dialogue.direction || '', l: p.dialect || '' }) : '');
export const endValue = (p, s) => (s.end?.index ? p.refs?.[s.end.index - 1]?.value || '' : '');

// تطبيق تعديلات (من مقترح المخرج) على مواصفات مشهد — القيم كاملة وليست فروقات
export function applyChanges(shot, changes = {}) {
  for (const k of ['title', 'summary', 'camera', 'prompt', 'duration', 'kind', 'end']) if (k in changes) shot[k] = changes[k];
  if ('dialogue' in changes) shot.dialogue = changes.dialogue;
  if ('start' in changes) shot.start = { ...changes.start };
  if ('frame' in changes) shot.frame = changes.frame;
  // وصف صورة البداية القديم يتبع وصف اللوحة حتى لا يتعارضا
  if (shot.start?.from === 'generate') shot.start = { from: 'generate', prompt: boardPrompt(shot) };
  if (shot.kind === 'talking' && !shot.dialogue?.text) shot.kind = 'action';
  return shot;
}
