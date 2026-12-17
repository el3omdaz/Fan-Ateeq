// كتابة البرومبتات بمساعدة نموذج اللغة
import { getSettings, activeBrand } from './store.js';
import { completeJSON } from './llm.js';

export function activeChatModel() {
  const s = getSettings();
  return s.freeMode ? s.freeChatModel : s.chatModel;
}

export function brandContext() {
  const b = activeBrand();
  const lines = [
    b.name && `اسم العلامة: ${b.name}`,
    b.description && `النشاط والمنتجات: ${b.description}`,
    b.audience && `الجمهور المستهدف: ${b.audience}`,
    b.colors && `ألوان الهوية: ${b.colors}`,
    b.tone && `النبرة: ${b.tone}`,
    b.language && `لغة/لهجة المحتوى: ${b.language}`,
    b.handles && `حسابات التواصل: ${b.handles}`,
    b.logoLocal && 'للعلامة شعار محفوظ؛ يمكن استخدامه كصورة مرجعية عند الطلب.',
  ].filter(Boolean);
  return lines.length ? `هوية العلامة التجارية النشطة:\n${lines.join('\n')}` : '';
}

const KIND_GUIDE = {
  image: 'Image prompt: subject, composition, camera/lens, lighting, color palette, mood, background, style, quality keywords. If text must appear in the image, put the exact text in double quotes and say where.',
  video: 'Video prompt: one continuous shot; describe subject, action over time, camera movement (dolly, orbit, push-in…), lighting, atmosphere, pacing. Keep it under 80 words. Include sound/dialogue cues only if the model supports audio.',
  audio: 'Music prompt: genre, mood, tempo/BPM, instruments, vocal type (male/female/choir), language/dialect of lyrics, structure.',
  lipsync: 'Short description of the speaking style.',
  tools: 'Short precise instruction.',
};

export async function enhancePrompt({ prompt, category, model, mode }) {
  const system = `You are a world-class prompt engineer for generative ${category} models used in advertising and TV series production.
Rewrite the user's idea into one excellent prompt for the model "${model}" (${mode}).
${KIND_GUIDE[category] || ''}
Write the prompt in English (better model quality) EXCEPT any text that must appear on screen or lyrics, which stay in the user's language exactly.
${brandContext()}
Return JSON: {"prompt": "..."}`;
  const r = await completeJSON({ model: activeChatModel(), system, user: prompt, purpose: 'prompt' });
  if (!r.prompt) throw new Error('لم يتم توليد برومبت');
  return { prompt: String(r.prompt) };
}

export async function templatePrompt({ template, desc, category, model, product, details, format }) {
  const audio = category === 'audio';
  const system = `You are a senior creative director for Arabic advertising. Create a ready-to-use ${category} generation request for the template "${template}" (${desc}) using the model "${model}".
${KIND_GUIDE[category] || ''}
${audio ? `For songs/jingles: write catchy lyrics in the requested Arabic dialect (default Gulf Arabic) with [Verse]/[Chorus] tags, a short "title", and "tags" (comma separated English style tags, e.g. "khaleeji pop, upbeat, oud, male vocal"). For background music, lyrics must be empty and tags must include "instrumental". For voice-over put the Arabic script in "text".` : `Aspect ratio: ${format}. Leave appropriate negative space for text if the design needs headline text.`}
${brandContext()}
Return JSON: {"prompt": "...English prompt...", ${audio ? '"lyrics": "...", "title": "...", "tags": "...", "text": "..."' : '"headline": "...optional Arabic headline..."'}}`;
  const user = `المنتج/العلامة: ${product}\nالتفاصيل: ${details || '—'}`;
  const r = await completeJSON({ model: activeChatModel(), system, user, purpose: 'prompt' });
  if (!r.prompt) throw new Error('لم يتم توليد برومبت');
  return { prompt: String(r.prompt), lyrics: r.lyrics || '', title: r.title || '', tags: r.tags || '', style: r.tags || '', text: r.text || '' };
}
