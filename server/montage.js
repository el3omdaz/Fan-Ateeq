// المونتاج التلقائي: يجمع المقاطع والصور في فيديو واحد مع ترجمة وموسيقى وشعار عبر ffmpeg
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { DATA_DIR, MEDIA_DIR, UPLOAD_DIR, getSettings, uid } from './store.js';
import { addItem, upsertItem, getItem, library } from './piapi.js';

const require = createRequire(import.meta.url);
const WORK_DIR = path.join(DATA_DIR, 'montage');
fs.mkdirSync(WORK_DIR, { recursive: true });

// مسار ffmpeg: متغير بيئة، ثم الحزمة المثبتة، ثم ffmpeg في النظام
let ffmpegBin = null;
function ffmpeg() {
  if (ffmpegBin) return ffmpegBin;
  const candidates = [process.env.FFMPEG_PATH];
  try {
    candidates.push(require('ffmpeg-static'));
  } catch {
    /* الحزمة غير مثبتة */
  }
  candidates.push('ffmpeg');
  for (const c of candidates.filter(Boolean)) {
    const r = spawnSync(c, ['-version'], { windowsHide: true });
    if (r.status === 0) return (ffmpegBin = c);
  }
  throw new Error('ffmpeg غير متوفر — شغّل npm install داخل مجلد التطبيق');
}

export const ffmpegBinary = () => ffmpeg();

export function ffmpegStatus() {
  try {
    const bin = ffmpeg();
    const v = String(spawnSync(bin, ['-version'], { windowsHide: true }).stdout).split('\n')[0];
    return { available: true, version: v.replace(/Copyright.*/, '').trim() };
  } catch (e) {
    return { available: false, error: e.message };
  }
}

function run(args, { cwd, duration, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg(), ['-hide_banner', '-y', ...args], { cwd, windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => {
      const s = d.toString();
      err = (err + s).slice(-6000);
      const m = /time=(\d+):(\d+):(\d+\.\d+)/.exec(s);
      if (m && duration && onProgress) onProgress(Math.min(1, (+m[1] * 3600 + +m[2] * 60 + +m[3]) / duration));
    });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg: ${err.split('\n').filter(Boolean).slice(-3).join(' | ')}`))));
  });
}

// معلومات الملف: المدة ووجود صوت
export function probe(file) {
  const r = spawnSync(ffmpeg(), ['-hide_banner', '-i', file], { windowsHide: true });
  const s = String(r.stderr);
  const d = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(s);
  const v = /Stream #\d+:\d+.*: Video: .*?(?<![\w.])(\d{2,5})x(\d{2,5})\b/.exec(s);
  return {
    duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0,
    hasAudio: /Stream #\d+:\d+.*: Audio:/.test(s),
    hasVideo: /Stream #\d+:\d+.*: Video:/.test(s),
    width: v ? +v[1] : 0,
    height: v ? +v[2] : 0,
  };
}

const SIZES = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080], '4:5': [1080, 1350] };
const IMG_EXT = /\.(png|jpe?g|webp|bmp)$/i;

// ملف محلي لعنصر من المكتبة (أو تنزيله إن لم تكن له نسخة محلية)
async function resolveMedia(ref, dir, name) {
  // ملف مرفوع محلياً (من زر «رفع من الجهاز» في المونتاج)
  if (ref.local) {
    const file = path.join(ref.local.startsWith('/uploads/') ? UPLOAD_DIR : MEDIA_DIR, path.basename(ref.local));
    if (!fs.existsSync(file)) throw new Error('ملف مرفوع غير موجود — أعد رفعه');
    return { file, type: ref.type || (IMG_EXT.test(file) ? 'image' : /\.(mp3|wav)$/i.test(file) ? 'audio' : 'video') };
  }
  if (ref.itemId) {
    const it = getItem(ref.itemId);
    const o = it?.outputs?.[ref.output || 0];
    if (!o) throw new Error('عنصر من المكتبة غير موجود أو بدون ملف');
    if (o.local) {
      const file = path.join(o.local.startsWith('/uploads/') ? UPLOAD_DIR : MEDIA_DIR, path.basename(o.local));
      if (fs.existsSync(file)) return { file, type: o.type };
    }
    if (!o.url) throw new Error('ملف العنصر غير متوفر محلياً');
    ref = { url: o.url, type: o.type };
  }
  if (!ref.url) throw new Error('مقطع بدون مصدر');
  const res = await fetch(ref.url);
  if (!res.ok) throw new Error(`تعذّر تنزيل ${ref.url.slice(0, 60)}`);
  const ext = (ref.url.split('?')[0].split('.').pop() || 'mp4').slice(0, 4);
  const file = path.join(dir, `${name}.${ext}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return { file, type: ref.type || (IMG_EXT.test(file) ? 'image' : 'video') };
}

function writeDataUrl(dataUrl, file) {
  const m = /^data:image\/png;base64,(.+)$/s.exec(dataUrl || '');
  if (!m) return false;
  fs.writeFileSync(file, Buffer.from(m[1], 'base64'));
  return true;
}

// تجهيز مقطع واحد بالمقاس الموحد مع الترجمة وصوت ستيريو
async function normalizeClip({ src, type, out, W, H, fit, dur, start, keepAudio, subPng, hasAudio, voice, onProgress }) {
  const args = [];
  const isImage = type === 'image';
  if (isImage) args.push('-i', src);
  else {
    if (start > 0) args.push('-ss', String(start));
    args.push('-i', src);
  }
  let idx = 1;
  let subIdx = -1;
  if (subPng) {
    args.push('-i', subPng);
    subIdx = idx++;
  }
  const useClipAudio = !isImage && keepAudio && hasAudio;
  let silentIdx = -1;
  if (!useClipAudio) {
    args.push('-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=r=44100:cl=stereo');
    silentIdx = idx++;
  }
  let voiceIdx = -1;
  if (voice) {
    args.push('-i', voice);
    voiceIdx = idx++;
  }

  const frames = Math.max(1, Math.round(dur * 30));
  let v;
  if (isImage) {
    // حركة تقريب بطيئة (Ken Burns) للصور
    v = `[0:v]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},zoompan=z='1+0.12*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=30,setsar=1,format=yuv420p[base]`;
  } else if (fit === 'blur') {
    v = `[0:v]split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=luma_radius=40:luma_power=2[bg];[b]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=30,format=yuv420p[base]`;
  } else {
    v = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30,format=yuv420p[base]`;
  }
  let vOut = '[base]';
  if (subIdx >= 0) {
    v += `;[base][${subIdx}:v]overlay=(W-w)/2:H-h-${Math.round(H * 0.07)}[vs]`;
    vOut = '[vs]';
  }
  let a = useClipAudio ? '[0:a]aresample=44100,aformat=channel_layouts=stereo[aud]' : `[${silentIdx}:a]anull[aud]`;
  if (voiceIdx >= 0) {
    // التعليق الصوتي فوق صوت المقطع (يُخفض صوت المقطع قليلاً)
    const base = useClipAudio ? '[0:a]aresample=44100,aformat=channel_layouts=stereo,volume=0.45[ca]' : `[${silentIdx}:a]anull[ca]`;
    a = `${base};[${voiceIdx}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=250|250,apad[vo];[ca][vo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aud]`;
  }
  args.push(
    '-filter_complex', `${v};${a}`,
    '-map', vOut, '-map', '[aud]',
    '-t', String(dur),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-ac', '2',
    '-movflags', '+faststart', out
  );
  await run(args, { duration: dur, onProgress });
}

export async function runMontage(item, spec) {
  const dir = path.join(WORK_DIR, item.id);
  fs.mkdirSync(dir, { recursive: true });
  const [W, H] = SIZES[spec.aspect] || SIZES['9:16'];
  const clips = spec.clips || [];
  if (!clips.length) throw new Error('أضف مقطعاً واحداً على الأقل');
  const fadeT = spec.transition === 'fade' ? 0.5 : 0;
  const steps = clips.length + 2;
  let done = 0;
  const progress = (frac = 0) => upsertItem({ id: item.id, progress: Math.round(((done + frac) / steps) * 100) });

  // 1) تجهيز كل مقطع
  const parts = [];
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const media = await resolveMedia(c, dir, `src_${i}`);
    const isImage = media.type === 'image' || IMG_EXT.test(media.file);
    const info = isImage ? { duration: 0, hasAudio: false } : probe(media.file);
    const start = Math.max(0, Number(c.trimStart) || 0);
    let dur;
    if (isImage) dur = Math.max(1, Math.min(20, Number(c.duration) || 3));
    else {
      const end = Number(c.trimEnd) > start ? Math.min(Number(c.trimEnd), info.duration || Infinity) : info.duration;
      dur = Math.max(0.5, (end || 5) - start);
    }
    if (fadeT && dur <= fadeT * 2) dur = fadeT * 2 + 0.2;
    const subPng = c.subtitleFile ? path.join(dir, c.subtitleFile) : null;
    const out = path.join(dir, `clip_${i}.mp4`);
    const voice = c.voice ? (await resolveMedia({ local: c.voice, type: 'audio' }, dir, `voice_${i}`)).file : null;
    await normalizeClip({ src: media.file, type: isImage ? 'image' : 'video', out, W, H, fit: spec.fit, dur, start, keepAudio: spec.keepAudio !== false, subPng: subPng && fs.existsSync(subPng) ? subPng : null, hasAudio: info.hasAudio, voice, onProgress: progress });
    parts.push({ file: `clip_${i}.mp4`, dur });
    done++;
    progress();
  }

  // 2) الدمج: قطع مباشر أو انتقال بالتلاشي
  const total = parts.reduce((s, p) => s + p.dur, 0) - fadeT * (parts.length - 1);
  if (parts.length === 1) {
    fs.copyFileSync(path.join(dir, parts[0].file), path.join(dir, 'joined.mp4'));
  } else if (!fadeT) {
    fs.writeFileSync(path.join(dir, 'list.txt'), parts.map((p) => `file '${p.file}'`).join('\n'));
    await run(['-f', 'concat', '-safe', '0', '-i', 'list.txt', '-c', 'copy', 'joined.mp4'], { cwd: dir });
  } else {
    const inputs = parts.flatMap((p) => ['-i', p.file]);
    const f = [];
    for (let i = 0; i < parts.length; i++) f.push(`[${i}:v]settb=AVTB,fps=30[v${i}]`);
    let vPrev = 'v0';
    let aPrev = '0:a';
    let offset = 0;
    for (let i = 1; i < parts.length; i++) {
      offset += parts[i - 1].dur - fadeT;
      f.push(`[${vPrev}][v${i}]xfade=transition=fade:duration=${fadeT}:offset=${offset.toFixed(3)}[vx${i}]`);
      f.push(`[${aPrev}][${i}:a]acrossfade=d=${fadeT}[ax${i}]`);
      vPrev = `vx${i}`;
      aPrev = `ax${i}`;
    }
    await run([...inputs, '-filter_complex', f.join(';'), '-map', `[${vPrev}]`, '-map', `[${aPrev}]`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', 'joined.mp4'], { cwd: dir, duration: total, onProgress: progress });
  }
  done++;
  progress();

  // 3) الموسيقى والشعار والظهور/الاختفاء التدريجي
  const finalName = `${item.id}_0.mp4`;
  const finalPath = path.join(MEDIA_DIR, finalName);
  const music = spec.music?.itemId || spec.music?.url || spec.music?.local ? await resolveMedia(spec.music, dir, 'music') : null;
  const brand = getSettings().brands.find((b) => b.id === spec.brandId);
  const logoFile = spec.logo && brand?.logoLocal ? path.join(UPLOAD_DIR, path.basename(brand.logoLocal)) : null;
  const useLogo = logoFile && fs.existsSync(logoFile);
  const fades = spec.fadeInOut !== false;
  if (!music && !useLogo && !fades) {
    fs.copyFileSync(path.join(dir, 'joined.mp4'), finalPath);
  } else {
    const args = ['-i', 'joined.mp4'];
    let n = 1;
    let mIdx = -1;
    let lIdx = -1;
    if (music) {
      args.push('-stream_loop', '-1', '-i', music.file);
      mIdx = n++;
    }
    if (useLogo) {
      args.push('-i', logoFile);
      lIdx = n++;
    }
    const f = [];
    let vLabel = '0:v';
    if (useLogo) {
      const m = Math.round(W * 0.04);
      const pos = { tr: `W-w-${m}:${m}`, tl: `${m}:${m}`, br: `W-w-${m}:H-h-${m}`, bl: `${m}:H-h-${m}` }[spec.logoPosition] || `W-w-${m}:${m}`;
      f.push(`[${lIdx}:v]scale=${Math.round(W * 0.16)}:-1,format=rgba[lg]`, `[${vLabel}][lg]overlay=${pos}[vl]`);
      vLabel = 'vl';
    }
    if (fades) {
      f.push(`[${vLabel}]fade=t=in:st=0:d=0.4,fade=t=out:st=${Math.max(0, total - 0.6).toFixed(3)}:d=0.6[vf]`);
      vLabel = 'vf';
    }
    let aLabel = '0:a';
    if (music) {
      const vol = Math.max(0, Math.min(1, Number(spec.music.volume ?? 0.3)));
      f.push(`[${mIdx}:a]volume=${vol},afade=t=in:st=0:d=1,afade=t=out:st=${Math.max(0, total - 2).toFixed(3)}:d=2[mus]`);
      f.push(`[0:a][mus]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[am]`);
      aLabel = 'am';
    }
    const reencodeVideo = useLogo || fades;
    args.push(
      ...(f.length ? ['-filter_complex', f.join(';')] : []),
      '-map', vLabel.includes(':') ? vLabel : `[${vLabel}]`,
      '-map', aLabel.includes(':') ? aLabel : `[${aLabel}]`,
      '-t', total.toFixed(3),
      ...(reencodeVideo ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p'] : ['-c:v', 'copy']),
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', finalPath
    );
    await run(args, { cwd: dir, duration: total, onProgress: progress });
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return upsertItem({ id: item.id, status: 'completed', progress: 100, outputs: [{ type: 'video', url: null, local: `/media/${finalName}` }], finishedAt: new Date().toISOString(), duration: total });
}

function startJob(item, spec) {
  runMontage(item, spec).catch((e) => upsertItem({ id: item.id, status: 'failed', error: e.message }));
}

// إنشاء مونتاج جديد: الترجمات تصل كصور PNG مرسومة في المتصفح (لتشكيل عربي صحيح)
export function createMontage(body) {
  const clips = (body.clips || []).slice(0, 60);
  if (!clips.length) throw new Error('أضف مقطعاً واحداً على الأقل');
  const id = uid('it_');
  const dir = path.join(WORK_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const specClips = clips.map((c, i) => {
    const out = { itemId: c.itemId, output: c.output || 0, url: c.url, local: c.local, type: c.type, duration: c.duration, trimStart: c.trimStart, trimEnd: c.trimEnd, text: c.text || '', voice: c.voice || undefined };
    if (c.subtitlePng && writeDataUrl(c.subtitlePng, path.join(dir, `sub_${i}.png`))) out.subtitleFile = `sub_${i}.png`;
    return out;
  });
  const spec = {
    title: body.title || 'مونتاج',
    aspect: SIZES[body.aspect] ? body.aspect : '9:16',
    fit: body.fit === 'blur' ? 'blur' : 'cover',
    transition: body.transition === 'fade' ? 'fade' : 'cut',
    keepAudio: body.keepAudio !== false,
    fadeInOut: body.fadeInOut !== false,
    music: body.music?.itemId || body.music?.url || body.music?.local ? { itemId: body.music.itemId, url: body.music.url, local: body.music.local, output: 0, volume: body.music.volume ?? 0.3 } : null,
    logo: !!body.logo,
    logoPosition: body.logoPosition || 'tr',
    brandId: getSettings().activeBrandId || '',
    clips: specClips,
  };
  const item = addItem({
    id,
    source: 'montage',
    model: 'ffmpeg',
    modelName: 'مونتاج',
    kind: 'video',
    status: 'processing',
    progress: 0,
    title: spec.title,
    prompt: specClips.map((c) => c.text).filter(Boolean).join(' · ').slice(0, 300),
    montage: spec,
    meta: { category: 'video', seriesId: body.seriesId || undefined, productionId: body.productionId || undefined },
  });
  startJob(item, spec);
  return item;
}

export function retryMontage(item) {
  const spec = item.montage;
  if (!spec) throw new Error('لا يمكن إعادة هذا المونتاج');
  upsertItem({ id: item.id, status: 'processing', progress: 0, error: '' });
  startJob(getItem(item.id), spec);
  return getItem(item.id);
}

// عند تشغيل التطبيق: أي مونتاج كان جارياً قد انقطع
export function recoverMontages() {
  for (const it of library()) {
    if (it.source === 'montage' && it.status === 'processing') upsertItem({ id: it.id, status: 'failed', error: 'انقطع المونتاج لأن التطبيق أُغلق — اضغط إعادة المحاولة' });
  }
}

export function montageRouter(h) {
  const r = express.Router();
  r.get('/status', (req, res) => res.json(ffmpegStatus()));
  r.post('/', h(async (req, res) => {
    ffmpeg();
    res.json(createMontage(req.body));
  }));
  return r;
}
