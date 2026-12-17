// تقويم المحتوى: خطة شهرية للبوستات يكتبها المساعد، ثم توليد صورها وفيديوهاتها دفعة واحدة
import express from 'express';
import { load, save, uid, getSettings, activeBrand } from './store.js';
import { completeJSON } from './llm.js';
import { activeChatModel, brandContext } from './prompts.js';
import { runRole } from './catalog.js';

const all = () => load('calendars', []);
const put = (c) => save('calendars', [c, ...all().filter((x) => x.id !== c.id)]);
const find = (id) => {
  const c = all().find((x) => x.id === id);
  if (!c) throw new Error('التقويم غير موجود');
  return c;
};

const PLATFORMS = ['instagram', 'tiktok', 'snapchat', 'x', 'facebook', 'linkedin', 'youtube'];
const FORMATS = { post: '4:5', carousel: '4:5', story: '9:16', reel: '9:16', short: '9:16', video: '16:9' };
const pad = (n) => String(n).padStart(2, '0');

function daysIn(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

function normalizeItem(raw, month) {
  const last = daysIn(month);
  let date = String(raw.date || '');
  // ضمان أن التاريخ داخل الشهر المطلوب
  if (!date.startsWith(month)) {
    const d = Math.min(last, Math.max(1, parseInt(date.slice(-2), 10) || 1));
    date = `${month}-${pad(d)}`;
  }
  const format = Object.keys(FORMATS).includes(raw.format) ? raw.format : 'post';
  const media = raw.media === 'video' || ['reel', 'short', 'video'].includes(format) ? 'video' : 'image';
  return {
    id: uid('ci'),
    date,
    platform: PLATFORMS.includes(String(raw.platform).toLowerCase()) ? String(raw.platform).toLowerCase() : 'instagram',
    format,
    media,
    title: raw.title || '',
    idea: raw.idea || '',
    caption: raw.caption || '',
    hashtags: raw.hashtags || '',
    prompt: raw.prompt || '',
    aspect_ratio: /^\d+:\d+$/.test(raw.aspect_ratio || '') ? raw.aspect_ratio : FORMATS[format],
    status: 'draft',
  };
}

async function generateItem(cal, item, withLogo) {
  const brand = getSettings().brands.find((b) => b.id === cal.brandId) || activeBrand();
  const meta = { calendarId: cal.id, calItemId: item.id, brandId: cal.brandId };
  const title = `${cal.title} · ${item.date}`;
  let gen;
  if (item.media === 'video') {
    gen = await runRole('t2v', { prompt: item.prompt, aspect_ratio: item.aspect_ratio, duration: 5 }, null, { title, meta });
  } else if (withLogo && brand.logoLocal) {
    // الشعار كصورة مرجعية ليظهر في التصميم
    const logo = brand.logoLocal;
    const prompt = `${item.prompt}. Place the brand logo from the reference image naturally and legibly in the design.`;
    gen = await runRole('edit', { prompt, aspect_ratio: item.aspect_ratio, images: [logo], image: logo }, null, { title, meta });
  } else {
    gen = await runRole('t2i', { prompt: item.prompt, aspect_ratio: item.aspect_ratio }, null, { title, meta });
  }
  item.itemId = gen.id;
  item.status = 'generated';
}

export function calendarRouter(h) {
  const r = express.Router();

  r.get('/', (req, res) => {
    const brands = getSettings().brands;
    res.json(all().map((c) => ({
      id: c.id, title: c.title, month: c.month, brandId: c.brandId,
      brandName: brands.find((b) => b.id === c.brandId)?.name || '',
      count: c.items.length, generated: c.items.filter((i) => i.itemId).length, createdAt: c.createdAt,
    })));
  });

  r.get('/:id', h(async (req, res) => res.json(find(req.params.id))));

  r.post('/', h(async (req, res) => {
    const { month, count = 12, platforms = ['instagram'], goals = '', notes = '', videoShare = 30 } = req.body;
    if (!/^\d{4}-\d{2}$/.test(month || '')) throw new Error('اختر الشهر');
    const n = Math.max(1, Math.min(31, Number(count) || 12));
    const brand = activeBrand();
    const system = `You are a senior social media strategist for Arabic brands in the Gulf. Build a content calendar for ${month} (${daysIn(month)} days).
Rules:
- Exactly ${n} items, dates spread sensibly across the month (format YYYY-MM-DD, all inside ${month}).
- Platforms to use: ${platforms.join(', ')}. Formats: post, carousel, story, reel.
- About ${videoShare}% of items should be video (reel/story with media "video"), the rest images (media "image").
- Include relevant occasions in that month for Saudi Arabia / the Gulf (national days, Ramadan, Eid, seasons, payday, white Friday…) when they fit.
- Vary content pillars: promotional, educational, engagement, behind-the-scenes, testimonial/UGC, entertainment.
- "caption": ready-to-post caption in the brand language/dialect with a hook, emojis where natural and a clear CTA.
- "hashtags": 5-10 relevant hashtags (Arabic + English).
- "prompt": a detailed ENGLISH generation prompt for the visual (subject, composition, lighting, style, brand colors). Any text that must appear on the design goes in double quotes in its original language. For video items describe one continuous 5-second shot with camera movement.
- "aspect_ratio": 4:5 for posts/carousels, 9:16 for stories/reels.
${brandContext()}
Return JSON only: {"title": "short Arabic title for this calendar", "items": [{"date": "", "platform": "", "format": "", "media": "image|video", "title": "short Arabic title", "idea": "Arabic one-line idea", "caption": "", "hashtags": "", "prompt": "", "aspect_ratio": ""}]}`;
    const user = `الأهداف والعروض: ${goals || '—'}\nملاحظات إضافية: ${notes || '—'}`;
    const out = await completeJSON({ model: activeChatModel(), system, user, purpose: 'calendar' });
    const items = (out.items || []).map((it) => normalizeItem(it, month)).sort((a, b) => a.date.localeCompare(b.date));
    if (!items.length) throw new Error('لم يُرجع النموذج أي منشورات — جرّب مرة أخرى');
    const cal = {
      id: uid('cal'),
      title: out.title || `خطة ${month}${brand.name ? ` — ${brand.name}` : ''}`,
      month,
      brandId: getSettings().activeBrandId || '',
      settings: { count: n, platforms, goals, notes, videoShare },
      items,
      createdAt: new Date().toISOString(),
    };
    put(cal);
    res.json(cal);
  }));

  r.put('/:id', h(async (req, res) => {
    const cal = find(req.params.id);
    if (req.body.title !== undefined) cal.title = String(req.body.title);
    if (Array.isArray(req.body.items)) cal.items = req.body.items.map((it) => ({ ...it, id: it.id || uid('ci') })).sort((a, b) => a.date.localeCompare(b.date));
    put(cal);
    res.json(cal);
  }));

  r.delete('/:id', (req, res) => {
    save('calendars', all().filter((c) => c.id !== req.params.id));
    res.json({ ok: true });
  });

  r.post('/:id/items/:iid/generate', h(async (req, res) => {
    const cal = find(req.params.id);
    const item = cal.items.find((i) => i.id === req.params.iid);
    if (!item) throw new Error('المنشور غير موجود');
    if (!item.prompt?.trim()) throw new Error('اكتب وصف التصميم (البرومبت) أولاً');
    await generateItem(cal, item, !!req.body.withLogo);
    put(cal);
    res.json(cal);
  }));

  // توليد كل المنشورات التي لم تُولَّد بعد (صور فقط أو الكل)
  r.post('/:id/generate-all', h(async (req, res) => {
    const cal = find(req.params.id);
    const only = req.body.media === 'image' ? 'image' : null;
    const errors = [];
    let started = 0;
    for (const item of cal.items) {
      if (item.itemId || !item.prompt?.trim() || (only && item.media !== only)) continue;
      try {
        await generateItem(cal, item, !!req.body.withLogo);
        started++;
        put(cal);
      } catch (e) {
        errors.push(`${item.date}: ${e.message}`);
        // خطأ في المفتاح أو الرصيد يعني أن البقية ستفشل أيضاً
        if (/مفتاح|الرصيد|key/i.test(e.message)) break;
      }
    }
    put(cal);
    res.json({ calendar: cal, started, errors });
  }));

  return r;
}
