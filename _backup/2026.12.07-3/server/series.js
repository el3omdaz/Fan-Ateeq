// استوديو المسلسلات: سيناريو، شخصيات، مشاهد، وتوليد الأصول لكل مشهد
import express from 'express';
import { load, save, uid, getSettings } from './store.js';
import { completeJSON } from './llm.js';
import { activeChatModel } from './prompts.js';
import { runRole } from './catalog.js';
import { getItem } from './piapi.js';

const all = () => load('series', []);
const put = (p) => save('series', [p, ...all().filter((x) => x.id !== p.id)]);
const find = (id) => {
  const p = all().find((x) => x.id === id);
  if (!p) throw new Error('المسلسل غير موجود');
  return p;
};

const SCENE_SHAPE = `{"title": "...", "summary": "...", "scenes": [{"description": "visual shot description in English: location, characters by name, framing, lighting", "speaker": "character name or empty", "dialogue": "one short line in Arabic (the series dialect) or empty", "motion": "English camera movement + action for the video"}]}`;

async function writeEpisode(p, count) {
  const prev = p.episodes.map((e, i) => `الحلقة ${i + 1}: ${e.title} — ${e.summary || ''}`).join('\n');
  const system = `You are an award-winning Arabic TV series writer and storyboard artist. Write the next episode as a sequence of short cinematic shots (each 5-10 seconds of video). Keep characters consistent. Dialogue lines must be short (under 15 words) so lip-sync works. Return JSON only: ${SCENE_SHAPE}`;
  const user = `المسلسل: ${p.title}\nالفكرة: ${p.logline}\nالأسلوب البصري: ${p.style}\nالشخصيات:\n${p.characters.map((c) => `- ${c.name}: ${c.description}`).join('\n')}\n${prev ? `الحلقات السابقة:\n${prev}\n` : ''}اكتب الحلقة ${p.episodes.length + 1} بعدد ${count} مشاهد.`;
  const r = await completeJSON({ model: activeChatModel(), system, user, purpose: 'series', ref: p.id });
  return {
    id: uid('e'),
    title: r.title || `الحلقة ${p.episodes.length + 1}`,
    summary: r.summary || '',
    scenes: (r.scenes || []).map((s) => ({
      id: uid('s'),
      description: s.description || '',
      dialogue: s.dialogue || '',
      motion: s.motion || '',
      speaker: p.characters.find((c) => c.name === s.speaker)?.id || '',
    })),
  };
}

// رابط عام لصورة الشخصية المرجعية (مرفوعة أو مولّدة)
async function characterImage(c) {
  if (c.imageUrl) return c.imageUrl;
  const it = c.itemId && getItem(c.itemId);
  const o = it?.status === 'completed' ? it.outputs?.find((x) => x.type === 'image') : null;
  if (!o) return null;
  return o.url || o.local;
}

async function outputUrl(itemId, type) {
  const it = itemId && getItem(itemId);
  if (!it) return null;
  if (it.status !== 'completed') throw new Error('انتظر حتى يكتمل التوليد السابق');
  const o = it.outputs?.find((x) => x.type === type) || it.outputs?.[0];
  if (!o) return null;
  return o.url || o.local;
}

const ratio = (p) => p.aspect || '16:9';

export function seriesRouter(h) {
  const r = express.Router();

  r.get('/', (req, res) =>
    res.json(all().map((p) => ({ id: p.id, title: p.title, logline: p.logline, style: p.style, characters: p.characters.length, episodes: p.episodes.length })))
  );
  r.get('/:id', h(async (req, res) => res.json(find(req.params.id))));

  r.post('/', h(async (req, res) => {
    const { title, idea, style, scenes = 6 } = req.body;
    if (!idea?.trim()) throw new Error('اكتب فكرة المسلسل');
    const system = `You are an award-winning Arabic TV series creator. Create a series bible. Return JSON only: {"title": "Arabic title", "logline": "one Arabic sentence", "characters": [{"name": "Arabic name", "description": "English visual description for consistent image generation: age, ethnicity, face, hair, build, signature outfit, plus personality in Arabic at the end"}]}. 2-5 characters.`;
    const bible = await completeJSON({ model: activeChatModel(), system, purpose: 'series', user: `الفكرة: ${idea}\nالأسلوب البصري: ${style}${title ? `\nالاسم المقترح: ${title}` : ''}` });
    const p = {
      id: uid('p'),
      title: title || bible.title || 'مسلسل جديد',
      logline: bible.logline || idea,
      style: style || 'cinematic',
      aspect: '16:9',
      characters: (bible.characters || []).map((c) => ({ id: uid('c'), name: c.name, description: c.description })),
      episodes: [],
      brandId: getSettings().activeBrandId || '',
      createdAt: new Date().toISOString(),
    };
    p.episodes.push(await writeEpisode(p, Math.max(2, Math.min(15, Number(scenes) || 6))));
    put(p);
    res.json(p);
  }));

  r.put('/:id', h(async (req, res) => {
    const p = find(req.params.id);
    const { title, logline, style, aspect, characters, episodes } = req.body;
    Object.assign(p, { title, logline, style, aspect: aspect || p.aspect, characters, episodes });
    put(p);
    res.json({ ok: true });
  }));

  r.delete('/:id', (req, res) => {
    save('series', all().filter((x) => x.id !== req.params.id));
    res.json({ ok: true });
  });

  r.post('/:id/episodes', h(async (req, res) => {
    const p = find(req.params.id);
    p.episodes.push(await writeEpisode(p, 6));
    put(p);
    res.json(p);
  }));

  r.post('/:id/characters/:cid/image', h(async (req, res) => {
    const p = find(req.params.id);
    const c = p.characters.find((x) => x.id === req.params.cid);
    if (!c) throw new Error('الشخصية غير موجودة');
    const prompt = `Character reference sheet portrait of ${c.name}: ${c.description}. ${p.style} style. Front view, neutral background, full face clearly visible, consistent design, high detail.`;
    const item = await runRole('t2i', { prompt, aspect_ratio: '3:4' }, null, { title: `${p.title} · ${c.name}`, meta: { seriesId: p.id } });
    c.itemId = item.id;
    c.imageUrl = '';
    put(p);
    res.json(p);
  }));

  r.post('/:id/scenes/:sid/:action', h(async (req, res) => {
    const p = find(req.params.id);
    const ep = p.episodes[Number(req.body.episode) || 0];
    const s = ep?.scenes.find((x) => x.id === req.params.sid);
    if (!s) throw new Error('المشهد غير موجود');
    const n = ep.scenes.indexOf(s) + 1;
    const title = `${p.title} · ح${p.episodes.indexOf(ep) + 1} م${n}`;
    const meta = { seriesId: p.id, sceneId: s.id };

    if (req.params.action === 'image') {
      const present = p.characters.filter((c) => s.description.includes(c.name) || s.speaker === c.id);
      const refs = (await Promise.all(present.map(characterImage))).filter(Boolean);
      const desc = present.map((c) => `${c.name}: ${c.description.split('.').slice(0, 2).join('.')}`).join('; ');
      const prompt = `${s.description}. ${desc ? `Characters — ${desc}.` : ''} ${p.style} style, cinematic film still, ${ratio(p)} composition.${refs.length ? ' Keep the characters exactly as in the reference images.' : ''}`;
      const item = await runRole(refs.length ? 'edit' : 't2i', { prompt, aspect_ratio: ratio(p), images: refs, image: refs[0] }, null, { title, meta });
      s.imageItemId = item.id;
      delete s.videoItemId;
      delete s.lipsyncItemId;
    } else if (req.params.action === 'video') {
      const image = await outputUrl(s.imageItemId, 'image');
      if (!image) throw new Error('ولّد لقطة المشهد أولاً');
      const prompt = `${s.motion || 'subtle natural motion, slow cinematic push-in'}. ${p.style} style, cinematic.`;
      const item = await runRole('i2v', { prompt, image, aspect_ratio: ratio(p), duration: 5 }, null, { title, meta });
      s.videoItemId = item.id;
      delete s.lipsyncItemId;
    } else if (req.params.action === 'voice') {
      if (!s.dialogue?.trim()) throw new Error('لا يوجد حوار');
      // صوت ثابت لكل شخصية: عينة صوتها إن وُجدت، وإلا صوت يناسب صورتها
      const speaker = p.characters.find((c) => c.id === s.speaker);
      const voiceSample = speaker?.voiceUrl || '';
      const voiceImage = !voiceSample && speaker ? await characterImage(speaker) : null;
      const item = await runRole('tts', { text: s.dialogue, prompt: s.dialogue, audio: voiceSample || undefined, voice_image: voiceImage || undefined }, null, { title, meta });
      s.audioItemId = item.id;
      delete s.lipsyncItemId;
    } else if (req.params.action === 'lipsync') {
      const video = await outputUrl(s.videoItemId, 'video');
      const audio = await outputUrl(s.audioItemId, 'audio');
      if (!video || !audio) throw new Error('يلزم فيديو وصوت مكتملين');
      const item = await runRole('lipsync', { video, audio }, null, { title, meta });
      s.lipsyncItemId = item.id;
    } else throw new Error('إجراء غير معروف');

    put(p);
    res.json(p);
  }));

  return r;
}
