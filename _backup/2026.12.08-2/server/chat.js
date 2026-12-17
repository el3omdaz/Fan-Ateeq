// المحادثة الذكية: وكيل يستخدم أدوات التوليد (Claude عبر kie.ai أو أي نموذج عبر OpenRouter)
import express from 'express';
import { load, save, uid } from './store.js';
import { streamChat } from './llm.js';
import { activeChatModel, brandContext } from './prompts.js';
import { runRole, rolesSummary } from './catalog.js';
import { createProduction } from './director.js';
import { assistantBuild, assistantEdit, assistantList } from './sites.js';
import { library, getItem, refreshItem } from './piapi.js';
import { isLocalRef, toDataUri } from './upload.js';

const chats = () => load('chats', []);

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });

function tools() {
  return [
    {
      type: 'function',
      function: {
        name: 'generate_image',
        description: 'Generate or edit images (posts, ads, products, characters, storyboards). Pass reference_images to edit an image or keep a character/product consistent. Runs in background; returns item ids.',
        parameters: {
          type: 'object',
          properties: {
            prompt: str('Detailed English prompt. Any on-image text in quotes in its original language.'),
            aspect_ratio: str('e.g. 1:1, 4:5, 9:16, 16:9, 3:4'),
            reference_images: { type: 'array', items: { type: 'string' }, description: 'Public image URLs to edit/use as reference' },
            model: str('Optional family id from the image list in the system prompt'),
            count: { type: 'integer', description: 'How many separate generations (1-4)', minimum: 1, maximum: 4 },
          },
          required: ['prompt'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'generate_video',
        description: 'Generate a video from text, or animate an image (image_url = first frame). Runs in background (1-10 min).',
        parameters: {
          type: 'object',
          properties: {
            prompt: str('English video prompt: subject, action, camera movement, lighting, mood'),
            image_url: str('Optional first-frame image URL (image-to-video)'),
            end_image_url: str('Optional last-frame image URL'),
            aspect_ratio: str('16:9, 9:16 or 1:1'),
            duration: { type: 'integer', description: 'Seconds (model dependent, usually 5-10)' },
            model: str('Optional family id from the video list'),
          },
          required: ['prompt'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'generate_music',
        description: 'Generate a full song, jingle or instrumental music.',
        parameters: {
          type: 'object',
          properties: {
            prompt: str('Style / description: genre, mood, instruments, vocals (English)'),
            lyrics: str('Full lyrics with [Verse]/[Chorus] tags in the target language. Empty for instrumental.'),
            title: str('Song title'),
            instrumental: { type: 'boolean' },
            model: str('Optional family id from the audio list'),
          },
          required: ['prompt'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'generate_speech',
        description: 'Text to speech / voice-over.',
        parameters: {
          type: 'object',
          properties: {
            text: str('The script to speak'),
            reference_audio: str('Optional voice sample URL to clone'),
            model: str('Optional family id'),
          },
          required: ['text'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'lip_sync',
        description: 'Make a person in a video (or image, for avatar models) speak/sing an audio track or text.',
        parameters: {
          type: 'object',
          properties: {
            video_url: str('Video URL of the face (or image URL for avatar models)'),
            image_url: str('Portrait image URL (for talking-avatar models)'),
            audio_url: str('Audio URL to sync to'),
            text: str('Text to speak if no audio'),
            model: str('Optional family id from the lipsync list'),
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'image_tool',
        description: 'Utility tools: upscale, remove_background, face_swap, virtual_try_on, image_to_3d, video_upscale, etc.',
        parameters: {
          type: 'object',
          properties: {
            tool: str('Family id from the tools list'),
            mode: str('Optional mode id inside the family'),
            image_url: str('Main image/video URL'),
            second_url: str('Second input (e.g. face to swap in / garment image)'),
            prompt: str('Optional instruction'),
          },
          required: ['tool'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'plan_production',
        description: 'Use this for any multi-shot video (ad, story, series scene) the user describes: the AI Director splits it into shots (using the user\'s attached images in order), plans dialogue/voice/lip-sync and continuity, draws a storyboard panel for every shot, and prepares a production the user reviews and starts in the Director page. Prefer this over single generate_video calls whenever the idea has more than one beat.',
        parameters: {
          type: 'object',
          properties: {
            brief: str('The full idea/story in the user\'s own words plus any clarifications, in Arabic'),
            image_urls: { type: 'array', items: { type: 'string' }, description: 'The user\'s reference images in their order (from attachments)' },
            aspect: str('16:9, 9:16 or 1:1'),
            duration: { type: 'integer', description: 'Target total seconds' },
            quality: str('standard or high'),
          },
          required: ['brief'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'build_website',
        description: 'Build a complete website (responsive Arabic frontend + Node.js backend with a database and an admin dashboard when needed) in the «بناء المواقع» section: a landing page, online store, company, restaurant or booking site… from a description, or from design images the user attached to be coded as they are. Runs in the background (2–6 min); the user previews it and keeps editing it in the «بناء المواقع» page or by asking you. Never write website code in the chat yourself.',
        parameters: {
          type: 'object',
          properties: {
            brief: str("Everything the user said about the site in their own words plus any clarifications (business, pages, sections, content, colors, features), in Arabic"),
            title: str('Optional short site name'),
            design_image_urls: { type: 'array', items: { type: 'string' }, description: 'Attached images that ARE the design to code (page designs / screenshots), in page order. Leave empty to let the builder design it.' },
            design_labels: { type: 'array', items: { type: 'string' }, description: 'Optional page name for each design image, same order (e.g. الرئيسية، المنتجات)' },
            asset_image_urls: { type: 'array', items: { type: 'string' }, description: 'Attached images to place inside the site as they are (logo, product photos, team photos)' },
            ai_images: { type: 'boolean', description: 'Generate real photos for the site with AI image models (default true; costs a little extra)' },
            draw_designs_first: { type: 'boolean', description: 'Only without design images, and only if the user wants to see designs first: draw 2–4 design directions as images to pick from in the «بناء المواقع» page before coding' },
            designs_count: { type: 'integer', minimum: 2, maximum: 4, description: 'How many design directions to draw (default 3)' },
            model: str('Builder model. Claude via kie.ai: fable (default, strongest), opus (cheaper), sonnet (cheapest Claude, simple landing pages). Others via OpenRouter, only when the user asks for them: codex (OpenAI GPT-5.3 Codex), astra / sol / terra (OpenAI GPT-6.x: strongest / balanced / cheaper), argon / neon / hydrogen (Gemini 4: strongest / coding / cheaper), grok, kimi, glm, qwen, minimax, mistral, deepseek (cheapest)'),
            use_brand: { type: 'boolean', description: "Apply the active brand's colors, logo and tone" },
          },
          required: ['brief'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'edit_website',
        description: "Ask the website builder to change one of the user's websites (content, design, pages, features) or fix it; it edits the code and saves a new version. Runs in the background (1–3 min).",
        parameters: {
          type: 'object',
          properties: {
            site_id: str('Site id from build_website or list_websites'),
            request: str("The requested change in the user's own words plus clarifications, in Arabic"),
            image_urls: { type: 'array', items: { type: 'string' }, description: 'Attached images for this change (new logo, photo to use, screenshot of a problem)' },
            fix_errors: { type: 'boolean', description: 'Fix the errors in the site server log (when the user says the site is broken)' },
          },
          required: ['site_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_websites',
        description: "List the user's websites: id, status (building, ready, failed…), version, preview link and cost.",
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'wait_for_results',
        description: 'Wait until the given generation items finish (up to ~4 minutes) and get their public URLs. Use ONLY when you need an output as input for a next step (e.g. image → video).',
        parameters: { type: 'object', properties: { item_ids: { type: 'array', items: { type: 'string' } } }, required: ['item_ids'] },
      },
    },
    {
      type: 'function',
      function: {
        name: 'search_library',
        description: "Search the user's previously generated media; returns ids, prompts and public URLs.",
        parameters: { type: 'object', properties: { query: str('Words to search in prompts'), type: str('image | video | audio') } },
      },
    },
  ];
}

function systemPrompt() {
  return `أنت «المخرج الإبداعي» داخل تطبيق «الفن العتيق» — استوديو ذكاء اصطناعي لصناعة الإعلانات والبوستات والفيديوهات والأغاني والمسلسلات.
اليوم: ${new Date().toISOString().slice(0, 10)}.

أسلوبك:
- تكلّم بلهجة المستخدم (غالباً عربية خليجية/سعودية) بإيجاز ووضوح وحماس احترافي.
- فكّر كمدير إبداعي: اقترح الفكرة والزاوية التسويقية والنص الإعلاني (Hook، CTA) والمقاسات المناسبة لكل منصة.
- عندما يطلب المستخدم توليد شيء: نفّذ مباشرة بالأدوات دون أسئلة كثيرة. اسأل فقط إذا كان الطلب غامضاً جداً.
- البرومبتات للنماذج تُكتب بالإنجليزية بتفصيل احترافي، أما النص الظاهر في التصميم أو كلمات الأغاني فبلغة المستخدم وبين علامتي تنصيص.
- للحفاظ على ثبات شخصية أو منتج: مرّر صورته في reference_images.
- أي فكرة فيديو فيها أكثر من حدث أو مشهد (إعلان بقصة، مشهد مسلسل…): استخدم plan_production فوراً بكلام المستخدم وصوره المرفقة بالترتيب، ثم لخّص له المشاهد وقل له إن المخرج يرسم الآن ستوري بورد (لوحة لكل مشهد) يراجعه في صفحة «المخرج الذكي» قبل أن يبدأ التصوير، وأنه يستطيع فتح «ناقش المخرج» على أي مشهد ليقول ما يريد تغييره فيُعاد تنفيذه. لا تولّد مشاهد القصة واحداً واحداً بنفسك.
- أي طلب موقع إلكتروني (صفحة هبوط، متجر، موقع شركة أو مطعم أو حجوزات…): استخدم build_website فوراً بكلام المستخدم. إن أرفق صور تصميم يريد برمجتها كما هي فضعها في design_image_urls بترتيب الصفحات، وصور الشعار والمنتجات في asset_image_urls. لتعديل موقع موجود أو إصلاحه استخدم edit_website بمعرّفه (من نتيجة سابقة أو من list_websites). البناء يأخذ دقائق ويظهر في صفحة «بناء المواقع»؛ لا تكتب كود الموقع في المحادثة.
- للسلاسل البسيطة (صورة ← فيديو ← مزامنة شفاه): ولّد الخطوة الأولى، ثم استخدم wait_for_results للحصول على الرابط، ثم أكمل.
- النتائج تظهر للمستخدم تلقائياً في المحادثة، فلا تكرر الروابط إلا إذا طُلب.
- إذا فشلت أداة، اشرح السبب ببساطة واقترح نموذجاً بديلاً.
- لا تخترع روابط أبداً.

النماذج المتاحة (استخدم المعرّف في حقل model عند الحاجة، أو اتركه للاختيار التلقائي الأفضل):
${rolesSummary()}

${brandContext()}`;
}

// تحويل سجل المحادثة المخزّن إلى رسائل OpenRouter
function toApiMessages(messages) {
  const out = [];
  for (const m of messages.slice(-30)) {
    if (m.role === 'user') {
      if (m.images?.length) {
        out.push({
          role: 'user',
          content: [
            { type: 'text', text: `${m.content || ''}\n\n[صور مرفقة — روابطها العامة: ${m.images.join(' , ')}]` },
            ...m.images.map((url) => ({ type: 'image_url', image_url: { url: isLocalRef(url) ? toDataUri(url) : url } })),
          ],
        });
      } else out.push({ role: 'user', content: m.content || '' });
    } else if (m.role === 'assistant') {
      const text = (m.parts || [])
        .map((p) => {
          if (p.type === 'text') return p.text;
          if (p.type === 'tool') {
            const result = p.link?.startsWith('site:') ? `الموقع ${p.link.slice(5)}` : `عناصر المكتبة: ${(p.itemIds || []).join(', ') || 'لا شيء'}`;
            return `[نُفّذت الأداة ${p.name}${p.args?.prompt ? ` بالبرومبت: ${p.args.prompt}` : ''} → ${result}${p.error ? ` (خطأ: ${p.error})` : ''}]`;
          }
          return '';
        })
        .filter(Boolean)
        .join('\n');
      if (text) out.push({ role: 'assistant', content: text });
    }
  }
  return out;
}

// روابط النتائج (عامة) أو مساراتها المحلية — أدوات التوليد تتكفل بإرسالها بالشكل المناسب لكل نموذج
async function publicOutputs(item) {
  return (item.outputs || []).filter((o) => o.url || o.local).map((o) => ({ type: o.type, url: o.url || o.local }));
}

async function executeTool(name, args) {
  switch (name) {
    case 'generate_image': {
      const n = Math.max(1, Math.min(4, Number(args.count) || 1));
      const role = args.reference_images?.length ? 'edit' : 't2i';
      const items = [];
      for (let i = 0; i < n; i++) items.push(await runRole(role, { prompt: args.prompt, aspect_ratio: args.aspect_ratio, images: args.reference_images, image: args.reference_images?.[0] }, args.model, { source: 'chat' }));
      return { items };
    }
    case 'generate_video': {
      const role = args.image_url ? 'i2v' : 't2v';
      const item = await runRole(role, { prompt: args.prompt, image: args.image_url, end_image: args.end_image_url, aspect_ratio: args.aspect_ratio, duration: args.duration }, args.model, { source: 'chat' });
      return { items: [item] };
    }
    case 'generate_music': {
      const item = await runRole('music', { prompt: args.prompt, lyrics: args.instrumental ? '' : args.lyrics, title: args.title, instrumental: !!args.instrumental, tags: args.prompt }, args.model, { source: 'chat' });
      return { items: [item] };
    }
    case 'generate_speech': {
      const item = await runRole('tts', { text: args.text, prompt: args.text, audio: args.reference_audio }, args.model, { source: 'chat' });
      return { items: [item] };
    }
    case 'lip_sync': {
      const item = await runRole('lipsync', { video: args.video_url, image: args.image_url, audio: args.audio_url, text: args.text, prompt: args.text }, args.model, { source: 'chat' });
      return { items: [item] };
    }
    case 'image_tool': {
      // نمرر الرابط كفيديو أو صورة حسب امتداده حتى يُختار الوضع الصحيح للأداة
      const isVideo = /\.(mp4|mov|webm)(\?|$)/i.test(args.image_url || '');
      const media = isVideo ? { video: args.image_url } : { image: args.image_url, images: args.image_url ? [args.image_url] : undefined };
      const item = await runRole('tool', { ...media, second: args.second_url, prompt: args.prompt }, args.tool, { source: 'chat', modeId: args.mode });
      return { items: [item] };
    }
    case 'plan_production': {
      const p = await createProduction({ brief: args.brief, refs: args.image_urls || [], aspect: args.aspect, duration: args.duration, quality: args.quality });
      return { production: { id: p.id, title: p.title, shots: p.shots.map((s, i) => `${i + 1}. ${s.title} (${s.duration}ث)${s.dialogue ? ` «${s.dialogue.text}»` : ''}`), estimated_cost_usd: p.estimate.total, lipsync: p.estimate.lipsync, storyboard: 'يُرسم الآن — لوحة لكل مشهد تظهر في صفحة المخرج الذكي للمراجعة قبل التصوير' } };
    }
    case 'build_website':
      return assistantBuild(args);
    case 'edit_website':
      return assistantEdit(args);
    case 'list_websites':
      return assistantList();
    case 'wait_for_results': {
      const ids = (args.item_ids || []).slice(0, 8);
      const deadline = Date.now() + 240000;
      for (;;) {
        const items = ids.map(getItem).filter(Boolean);
        for (const it of items) if (['processing', 'pending'].includes(it.status)) await refreshItem(it).catch(() => {});
        const fresh = ids.map(getItem).filter(Boolean);
        const pending = fresh.filter((i) => ['processing', 'pending'].includes(i.status));
        if (!pending.length || Date.now() > deadline) {
          const result = [];
          for (const it of fresh) result.push({ id: it.id, status: it.status, error: it.error, outputs: it.status === 'completed' ? await publicOutputs(it) : [] });
          return { result, note: pending.length ? 'بعض العناصر ما زالت قيد المعالجة؛ يمكنك الانتظار مجدداً لاحقاً' : undefined };
        }
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
    case 'search_library': {
      const q = (args.query || '').toLowerCase();
      const hits = library()
        .filter((i) => i.status === 'completed' && (!args.type || i.outputs?.[0]?.type === args.type) && (!q || `${i.prompt} ${i.title}`.toLowerCase().includes(q)))
        .slice(0, 10);
      const result = [];
      for (const it of hits) result.push({ id: it.id, prompt: it.prompt?.slice(0, 200), model: it.modelName || it.model, outputs: await publicOutputs(it) });
      return { result };
    }
    default:
      throw new Error(`أداة غير معروفة: ${name}`);
  }
}

export function chatRouter(h) {
  const r = express.Router();

  r.get('/chats', (req, res) => res.json(chats().map(({ messages, ...c }) => c)));
  r.get('/chats/:id', (req, res) => {
    const c = chats().find((x) => x.id === req.params.id);
    if (!c) return res.status(404).json({ error: 'المحادثة غير موجودة' });
    res.json(c);
  });
  r.delete('/chats/:id', (req, res) => {
    save('chats', chats().filter((c) => c.id !== req.params.id));
    res.json({ ok: true });
  });

  r.post('/chat', async (req, res) => {
    const { chatId } = req.body;
    const message = req.body.message || {};
    const model = req.body.model || activeChatModel();
    if (!message.content?.trim() && !message.images?.length) return res.status(400).json({ error: 'الرسالة فارغة' });
    let list = chats();
    let chat = list.find((c) => c.id === chatId);
    if (!chat) {
      chat = { id: uid('c_'), title: (message.content || 'محادثة').slice(0, 50), createdAt: new Date().toISOString(), messages: [] };
      list = [chat, ...list];
    }
    chat.messages.push({ role: 'user', content: message.content || '', images: message.images || [] });
    const assistant = { role: 'assistant', parts: [], model };
    chat.updatedAt = new Date().toISOString();
    const persist = () => save('chats', [chat, ...list.filter((c) => c.id !== chat.id)]);
    persist();

    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const send = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
    send({ type: 'chat', chatId: chat.id });

    const ctrl = new AbortController();
    let closed = false;
    res.on('close', () => {
      closed = true;
      ctrl.abort();
    });

    const apiMessages = [{ role: 'system', content: systemPrompt() }, ...toApiMessages(chat.messages)];
    const toolDefs = tools();
    try {
      for (let round = 0; round < 8 && !closed; round++) {
        let textPart = null;
        const result = await streamChat({
          model,
          messages: apiMessages,
          tools: toolDefs,
          signal: ctrl.signal,
          ref: chat.id,
          onDelta: (t) => {
            if (!textPart) {
              textPart = { type: 'text', text: '' };
              assistant.parts.push(textPart);
            }
            textPart.text += t;
            send({ type: 'delta', text: t });
          },
        });
        // أين نُفّذ الرد (kie.ai أو OpenRouter) وسبب أي تحويل
        assistant.provider = result.provider;
        if (result.note) assistant.note = result.note;
        send({ type: 'meta', provider: result.provider, note: result.note || '' });
        if (!result.toolCalls.length) break;

        apiMessages.push({ role: 'assistant', content: result.content || null, tool_calls: result.toolCalls });
        for (const call of result.toolCalls) {
          let args = {};
          try {
            args = JSON.parse(call.function.arguments || '{}');
          } catch {
            /* وسائط غير صالحة */
          }
          const part = { type: 'tool', id: call.id, name: call.function.name, args };
          assistant.parts.push(part);
          send({ type: 'tool_start', id: call.id, name: part.name, args });
          let content;
          try {
            const out = await executeTool(part.name, args);
            if (out.production) {
              part.link = `director:${out.production.id}`;
              part.model = 'المخرج الذكي';
              content = JSON.stringify({ ...out, note: 'The plan is ready. Tell the user (Arabic) the shot list briefly and that they can review, edit and start it from the «المخرج الذكي» page (button in the chat card).' });
            } else if (out.site) {
              part.link = `site:${out.site.id}`;
              part.model = out.site.model;
              content = JSON.stringify({ ...out, note: 'Started in the background. Tell the user (Arabic, briefly) what is being built or changed, that they can watch it, preview it and keep editing in the «بناء المواقع» page (button in the chat card) or by asking you here, and mention any warnings.' });
            } else if (out.items) {
              part.itemIds = out.items.map((i) => i.id);
              part.model = out.items[0]?.modelName;
              content = JSON.stringify({ status: 'started', item_ids: part.itemIds, model: part.model, note: 'Generation runs in the background and appears to the user automatically.' });
            } else {
              part.itemIds = (out.result || []).map((x) => x.id).filter(Boolean);
              content = JSON.stringify(out);
            }
          } catch (e) {
            part.error = e.message;
            content = JSON.stringify({ error: e.message });
          }
          send({ type: 'tool_end', id: call.id, itemIds: part.itemIds || [], error: part.error, model: part.model, link: part.link });
          apiMessages.push({ role: 'tool', tool_call_id: call.id, content });
        }
        // صُرف النص السابق؛ أي نص جديد يبدأ جزءاً جديداً
        textPart = null;
      }
    } catch (e) {
      if (!closed) {
        assistant.parts.push({ type: 'error', text: e.message });
        send({ type: 'error', message: e.message });
      }
    }
    chat.messages.push(assistant);
    persist();
    if (!closed) {
      send({ type: 'done' });
      res.end();
    }
  });

  return r;
}
