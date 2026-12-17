// تعليق صوتي عربي عبر نماذج OpenAI الصوتية في OpenRouter (gpt-audio)
// البث إلزامي وصيغته الوحيدة pcm16 (24kHz أحادي)، فنجمعه ثم نحوّله إلى mp3 بـ ffmpeg.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getSettings, MEDIA_DIR, DATA_DIR, uid } from './store.js';
import { addItem, upsertItem } from './piapi.js';
import { ffmpegBinary } from './montage.js';
import { BASE as OPENROUTER_BASE } from './openrouter.js';

export const VOICES = {
  female: ['shimmer', 'coral', 'nova', 'sage'],
  male: ['onyx', 'ash', 'echo', 'verse'],
};

function toMp3(pcm, out) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegBinary(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', pcm, '-c:a', 'libmp3lame', '-q:a', '2', out], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`تعذّر تحويل الصوت: ${err.slice(-200)}`))));
  });
}

// تسجيل جملة واحدة: النص يُقرأ حرفياً، والتوجيه التمثيلي لا يُنطق
export async function synthesize({ text, voice = 'shimmer', direction = '', dialect = 'سعودية/خليجية', model = 'openai/gpt-audio' }) {
  const { openrouterKey } = getSettings();
  if (!openrouterKey) throw new Error('مفتاح OpenRouter مطلوب للتعليق الصوتي');
  if (!text?.trim()) throw new Error('لا يوجد نص للقراءة');
  const system = `You are a professional Arabic voice actor recording a TV commercial. Read the user's message aloud EXACTLY as written, word for word, in ${dialect} Arabic pronunciation.${direction ? ` Acting direction (never say it aloud): ${direction}.` : ''} Never add, explain, translate or read any instruction. Output only the spoken line.`;
  const res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${openrouterKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      modalities: ['text', 'audio'],
      audio: { voice, format: 'pcm16' },
      stream: true,
      usage: { include: true },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text.trim() },
      ],
    }),
  });
  if (!res.ok) {
    const t = await res.text();
    if (res.status === 401) throw new Error('مفتاح OpenRouter غير صالح');
    if (res.status === 402) throw new Error('رصيد OpenRouter غير كافٍ للتعليق الصوتي');
    throw new Error(`فشل التعليق الصوتي (${res.status}): ${t.slice(0, 200)}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const chunks = [];
  let transcript = '';
  let cost = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const d = line.slice(5).trim();
      if (d === '[DONE]') continue;
      let j;
      try {
        j = JSON.parse(d);
      } catch {
        continue;
      }
      if (j.error) throw new Error(j.error.message || 'خطأ في التعليق الصوتي');
      if (j.usage?.cost) cost = Number(j.usage.cost);
      const a = j.choices?.[0]?.delta?.audio;
      if (a?.data) chunks.push(Buffer.from(a.data, 'base64'));
      if (a?.transcript) transcript += a.transcript;
    }
  }
  const pcm = Buffer.concat(chunks);
  if (pcm.length < 2000) throw new Error('لم يُرجع النموذج صوتاً');
  const tmpDir = path.join(DATA_DIR, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const pcmFile = path.join(tmpDir, `${uid('tts_')}.pcm`);
  fs.writeFileSync(pcmFile, pcm);
  return { pcmFile, transcript, cost, duration: pcm.length / 48000 };
}

// تعليق صوتي كعنصر في المكتبة (يظهر في المكتبة والتكاليف)
export async function speakToLibrary({ text, voice, direction, dialect, model, title, meta }, { wait = true } = {}) {
  const item = addItem({
    source: 'openrouter',
    model: model || 'openai/gpt-audio',
    modelName: 'تعليق صوتي عربي (OpenAI)',
    kind: 'audio',
    status: 'processing',
    title,
    prompt: text,
    familyId: 'gpt-voice',
    modeId: 'tts',
    values: { text, voice, direction, dialect },
    meta: { category: 'audio', ...(meta || {}) },
  });
  const job = (async () => {
    try {
      const r = await synthesize({ text, voice, direction, dialect, model });
      const name = `${item.id}_0.mp3`;
      await toMp3(r.pcmFile, path.join(MEDIA_DIR, name));
      fs.rm(r.pcmFile, { force: true }, () => {});
      return upsertItem({ id: item.id, status: 'completed', outputs: [{ type: 'audio', url: null, local: `/media/${name}` }], text: r.transcript, cost: r.cost, duration: r.duration, finishedAt: new Date().toISOString() });
    } catch (e) {
      upsertItem({ id: item.id, status: 'failed', error: e.message });
      throw e;
    }
  })();
  if (!wait) {
    job.catch(() => {});
    return item;
  }
  return job;
}
