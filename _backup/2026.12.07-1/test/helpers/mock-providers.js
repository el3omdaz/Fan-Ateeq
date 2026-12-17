// مزوّدون وهميون للاختبار ووضع التجربة فقط — خادم محلي يحاكي kie.ai و PiAPI و OpenRouter.
// لا يتصل بأي خدمة حقيقية ولا يصرف أي رصيد، ونتائجه صور وفيديوهات اختبارية (تدرّجات لونية ونغمة).
// التطبيق يتصل به عبر متغيرات البيئة: KIE_BASE · KIE_CHAT_BASE · KIE_UPLOAD_URL · PIAPI_BASE · PIAPI_UPLOAD_URL · OPENROUTER_BASE
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export function findFfmpeg() {
  const candidates = [process.env.FFMPEG_PATH];
  try {
    candidates.push(require('ffmpeg-static'));
  } catch {
    /* الحزمة غير مثبتة */
  }
  candidates.push('ffmpeg');
  for (const c of candidates.filter(Boolean)) if (spawnSync(c, ['-version'], { windowsHide: true }).status === 0) return c;
  throw new Error('ffmpeg غير متوفر للمزوّد الوهمي');
}

const SIZES = { '16:9': [640, 360], '9:16': [360, 640], '1:1': [480, 480], '4:5': [432, 540], '3:4': [432, 576], '4:3': [576, 432] };
const PALETTE = [['0x1b1a17', '0xe0a64b'], ['0x14213d', '0xfca311'], ['0x2d1e2f', '0xe5675c'], ['0x10302b', '0x5fbf85'], ['0x1c2541', '0x6aa8e8'], ['0x33261d', '0xf3c27a'], ['0x2b193d', '0xc77dff'], ['0x1a1a1a', '0xb9b1a3']];
const num = (v, d) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : d);

// نوع الناتج من اسم النموذج
function kindOf(model = '') {
  const m = String(model).toLowerCase();
  if (/music|suno|udio|song|ace-step|diffrhythm/.test(m)) return 'music';
  if (/tts|speech|elevenlabs|dialogue|f5/.test(m)) return 'speech';
  if (/lip-sync|lipsync|avatar|infinitalk|omnihuman/.test(m)) return 'talk';
  if (/video|kling|seedance|veo|hailuo|wan|luma|hunyuan|skyreels|framepack|minimax-h3/.test(m)) return 'video';
  return 'image';
}

// خطة وهمية ثابتة للمخطط (4 مشاهد تغطي كل أنواع البداية والحوار)
export function mockPlan(text = '') {
  const nRefs = Number(/أرفق العميل (\d+) صورة/.exec(text)?.[1] || 0);
  return {
    title: 'إعلان عطر (تجربة)',
    logline: 'خطة اختبارية من المزوّد الوهمي — ليست من نموذج حقيقي.',
    cast: [{ name: 'سارة', gender: 'female' }],
    shots: [
      {
        title: 'افتتاحية العبوة', summary: 'لقطة ماكرو للعبوة والدخان يلتف حولها.', camera: 'لقطة قريبة جداً، اقتراب بطيء', kind: 'action',
        start: nRefs ? { from: 'ref', index: 1, prompt: 'Macro still of the exact perfume bottle from reference 1 on black marble, gold rim light, thin smoke.' } : { from: 'generate', prompt: 'Macro still of a black glass perfume bottle with a gold cap on black marble, gold rim light, thin smoke.' },
        end: null, duration: 5, prompt: '0–2s smoke curls around the bottle. 2–5s slow push-in, gold light sweeps across the glass. Same bottle, same label, static set.', dialogue: null,
      },
      {
        title: 'سارة تتكلم للكاميرا', summary: 'سارة تمسك العبوة وتتكلم للكاميرا بثقة.', camera: 'لقطة متوسطة ثابتة', kind: 'talking',
        start: { from: 'generate', prompt: 'Medium shot of a young Gulf woman in a black abaya holding the same perfume bottle, warm studio light, dark background.' },
        end: null, duration: 5, prompt: 'She looks at the camera and speaks with a confident smile, subtle head movement. Same woman, same abaya, same room.',
        dialogue: { speaker: 'سارة', text: 'هذا العطر غير عن كل شي جربته', direction: 'warm, confident' },
      },
      {
        title: 'رشة العطر', summary: 'ترش العطر على معصمها وتبتسم.', camera: 'اقتراب بطيء على اليد', kind: 'action',
        start: { from: 'previous', prompt: 'Close shot of the same woman raising the bottle to her wrist, same light.' },
        end: null, duration: 4, prompt: '0–2s she sprays the perfume on her wrist. 2–4s she smiles at the camera. Same woman, same abaya, same room, same lighting.',
        dialogue: { speaker: 'سارة', text: 'شلون؟', direction: 'playful' },
      },
      {
        title: 'اللقطة الختامية', summary: 'العبوة وحدها مع بريق ذهبي.', camera: 'لقطة ثابتة', kind: 'action',
        start: { from: 'generate', prompt: 'Hero still of the same perfume bottle centered, black background, golden sparkles.' },
        end: null, duration: 4, prompt: '0–4s golden sparkles drift around the bottle, slow rotation of light. Same bottle, unchanged label.', dialogue: null,
      },
    ],
    endcard: nRefs ? { index: 1, text: 'الفن العتيق — عطر يحكي' } : null,
    music: 'warm cinematic oud and strings, slow tempo, luxurious',
  };
}

// مخرج وهمي بسيط لمحادثة تعديل المشهد (قواعد ثابتة تكفي لتجربة الواجهة)
export function mockShotChat(text = '') {
  const last = (/رسالة العميل الآن:\s*([\s\S]*?)\s*$/.exec(text)?.[1] || text).trim();
  const pending = /مقترح معروض بانتظار موافقة العميل: نعم/.test(text);
  if (/(^|\s)(نف[ّ]?ذ|يلا|سو[ّ]?ه|اعتمد)/.test(last) && pending) return { reply: 'تمام، بديت أعيد تنفيذ المشهد بالتعديل اللي اتفقنا عليه.', proposal: null, execute: true };
  if (last.length < 14) return { reply: 'فهمت إن المشهد ما عجبك — وش بالضبط اللي تبي يتغيّر؟ الحركة، شكل الصورة، ولا الكلام؟', proposal: null, execute: false };
  if (/جمل|كلام|حوار|يقول|تقول/.test(last)) {
    return { reply: 'واضح. أغيّر الجملة وأعيد تسجيل الصوت والمزامنة، والحركة تبقى مثل ما هي.', proposal: { summary: 'تغيير الجملة المنطوقة', changes: { dialogue: { speaker: 'سارة', text: 'ريحته تخليك تبتسم من أول رشة', direction: 'joyful, light laugh' } }, redo: { board: false, video: false } }, execute: false };
  }
  if (/لوحة|صورة|زاوية|قريب|بعيد|خلفية/.test(last)) {
    return { reply: 'أعيد رسم اللوحة بزاوية أقرب وإضاءة أدفأ، وبعدها نصوّر المشهد منها.', proposal: { summary: 'لوحة بداية جديدة بزاوية أقرب', changes: { frame: 'Tight close-up of the same perfume bottle held in her hand, warm golden key light, shallow depth of field, dark background.', camera: 'لقطة قريبة، اقتراب بطيء' }, redo: { board: true, video: false } }, execute: false };
  }
  if (/مرة ثاني|نفس الإعدادات|جرب/.test(last)) return { reply: 'نجرّب لقطة ثانية بنفس الإعدادات.', proposal: { summary: 'محاولة جديدة بنفس الإعدادات', changes: {}, redo: { board: false, video: true } }, execute: false };
  return { reply: 'تمام، أهدّي الحركة وأثبّت الكاميرا عشان يطلع المشهد أنعم.', proposal: { summary: 'حركة أهدأ وكاميرا ثابتة', changes: { prompt: `Slow, calm movement with a static camera. ${last.slice(0, 80)}. Same characters, wardrobe, set and lighting; no camera cuts.`, duration: 6 }, redo: { board: false, video: false } }, execute: false };
}

// مقابلة وهمية للمخرج: يسأل مرة واحدة عن الشخصية ثم يعتمد
export function mockBrief(text = '') {
  const rounds = Number(/جولة العميل رقم (\d+)/.exec(text)?.[1] || 1);
  if (rounds < 2 && !/مهم|بدون أسئلة/.test(text)) {
    return {
      reply: 'فهمت إنك تبي إعلان عطر. قبل أخطط أحتاج أعرف شخصية البطلة.',
      questions: [{ q: 'من تكون البطلة؟', options: ['بنت خليجية بعباية', 'بنت عصرية بفستان'] }],
      understood: { story: 'إعلان عطر', product: 'عطر', characters: '', setting: '', tone: '', dialogue: '', ending: '', avoid: '' },
      ready: false, brief: '',
    };
  }
  return {
    reply: 'تمام، هذا فهمي للطلب — اعتمده وأبدأ التخطيط.',
    questions: [],
    understood: { story: 'بنت تعرّف بالعطر وتنهي بسؤال للكاميرا', characters: 'سارة، خليجية بعباية سوداء', product: 'عطر بعبوة سوداء وغطاء ذهبي', setting: 'استوديو دافئ بخلفية داكنة', tone: 'فخم وهادئ', dialogue: 'لهجة خليجية قصيرة', ending: 'لقطة العبوة مع الشعار', avoid: 'نصوص مكتوبة على العبوة' },
    ready: true,
    brief: 'إعلان عطر: سارة (خليجية بعباية سوداء) تعرّف بعطر بعبوة سوداء وغطاء ذهبي داخل استوديو دافئ، وتنهي بسؤال للكاميرا، وتُختم بلقطة العبوة مع الشعار. (افترضت نبرة فخمة وهادئة)',
  };
}

export function defaultLLM({ system = '', text = '' }) {
  if (/BRIEFING stage/.test(system)) return mockBrief(text);
  if (/SHOT LIST/.test(system)) return mockPlan(text);
  if (/ONE shot/.test(system)) return mockShotChat(text);
  if (/"prompt"/.test(system)) return { prompt: `(mock) ${text.slice(0, 120)}` };
  return { reply: 'رد وهمي من وضع التجربة.' };
}

export async function startMockProviders({ port = 0, dir, pollsBeforeDone = 0 } = {}) {
  const ffmpeg = findFfmpeg();
  const root = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'alfan-mock-'));
  fs.mkdirSync(root, { recursive: true });
  const tasks = new Map();
  const state = {
    calls: [],
    failures: [],
    hold: null,
    pollsBeforeDone,
    llm: defaultLLM,
    llmCalls: [],
    seq: 0,
  };
  let base = '';

  const run = (args) =>
    new Promise((resolve, reject) => {
      const p = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { windowsHide: true });
      let err = '';
      p.stderr.on('data', (d) => (err += d));
      p.on('error', reject);
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.slice(-400) || 'ffmpeg failed'))));
    });

  // ملف اختباري: تدرّج لوني متحرك للفيديو، ثابت للصورة، ونغمة للصوت
  async function makeMedia(kind, { aspect = '16:9', dur = 5, audio = false, seed = 0 } = {}) {
    const [w, h] = SIZES[aspect] || SIZES['16:9'];
    const [c0, c1] = PALETTE[seed % PALETTE.length];
    const d = Math.max(1, Math.min(60, dur));
    const grad = `gradients=s=${w}x${h}:c0=${c0}:c1=${c1}:x0=0:y0=0:x1=${w}:y1=${h}:speed=0.02:rate=15`;
    if (kind === 'image') {
      const name = `mock_${seed}_${w}x${h}.png`;
      if (!fs.existsSync(path.join(root, name))) await run(['-f', 'lavfi', '-i', grad, '-frames:v', '1', path.join(root, name)]);
      return name;
    }
    if (kind === 'music' || kind === 'speech') {
      const name = `mock_${kind}_${seed % 4}_${d}.mp3`;
      if (!fs.existsSync(path.join(root, name))) await run(['-f', 'lavfi', '-i', `sine=frequency=${220 + (seed % 4) * 55}:duration=${d}`, '-c:a', 'libmp3lame', '-q:a', '6', path.join(root, name)]);
      return name;
    }
    const name = `mock_${seed % PALETTE.length}_${w}x${h}_${d}${audio ? 'a' : ''}.mp4`;
    if (!fs.existsSync(path.join(root, name))) {
      const args = ['-f', 'lavfi', '-t', String(d), '-i', grad];
      if (audio) args.push('-f', 'lavfi', '-t', String(d), '-i', 'sine=frequency=330');
      args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
      if (audio) args.push('-c:a', 'aac', '-b:a', '64k', '-shortest');
      args.push(path.join(root, name));
      await run(args);
    }
    return name;
  }

  async function resultFor(task) {
    const kind = kindOf(`${task.model} ${task.taskType || ''}`);
    const input = task.input || {};
    const aspect = SIZES[input.aspect_ratio] ? input.aspect_ratio : '16:9';
    if (kind === 'image') return { kind, url: `${base}/files/${await makeMedia('image', { aspect, seed: task.n })}` };
    if (kind === 'music') return { kind, url: `${base}/files/${await makeMedia('music', { dur: Math.min(30, num(input.duration, 20)), seed: task.n })}` };
    if (kind === 'speech') return { kind, url: `${base}/files/${await makeMedia('speech', { dur: 3, seed: task.n })}` };
    const dur = kind === 'talk' ? 5 : num(input.duration, 5);
    return { kind, url: `${base}/files/${await makeMedia('video', { aspect, dur, audio: kind === 'talk', seed: task.n })}` };
  }

  const record = (provider, op, model, input) => state.calls.push({ provider, op, model: String(model || ''), input, at: Date.now() });
  const takeFailure = (provider, op, model) => {
    const i = state.failures.findIndex((f) => f.provider === provider && f.op === op && (!f.match || f.match.test(String(model || ''))));
    if (i < 0) return null;
    const f = state.failures[i];
    if (--f.times <= 0) state.failures.splice(i, 1);
    return f;
  };
  const held = (task) => state.hold && state.hold.test(task.model);

  const readBody = (req) =>
    new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
    });
  const json = (res, obj, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  const parse = (buf) => {
    try {
      return JSON.parse(buf.toString('utf8') || '{}');
    } catch {
      return {};
    }
  };

  // نص وصور طلب نموذج اللغة بصيغتي OpenAI و Anthropic
  function llmInput(body) {
    const parts = [];
    let images = 0;
    let system = typeof body.system === 'string' ? body.system : '';
    for (const m of body.messages || []) {
      if (m.role === 'system') {
        system += typeof m.content === 'string' ? m.content : (m.content || []).map((c) => c.text || '').join('\n');
        continue;
      }
      if (typeof m.content === 'string') parts.push(m.content);
      else
        for (const c of m.content || []) {
          if (c.type === 'text') parts.push(c.text || '');
          else if (c.type === 'image' || c.type === 'image_url') images++;
        }
    }
    return { system, text: parts.join('\n'), images, raw: body };
  }
  async function answer(body, via) {
    const input = llmInput(body);
    state.llmCalls.push({ via, system: input.system, text: input.text, images: input.images, at: Date.now() });
    const out = await state.llm(input);
    return typeof out === 'string' ? out : JSON.stringify(out);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      const p = url.pathname;

      // ---------- ملفات النتائج ----------
      if (req.method === 'GET' && p.startsWith('/files/')) {
        const file = path.join(root, path.basename(p));
        if (!fs.existsSync(file)) {
          // ملف مرفوع لم نحتفظ بمحتواه: صورة 1×1
          res.writeHead(200, { 'Content-Type': 'image/png' });
          return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
        }
        const ext = path.extname(file).slice(1);
        res.writeHead(200, { 'Content-Type': { png: 'image/png', mp4: 'video/mp4', mp3: 'audio/mpeg', jpg: 'image/jpeg' }[ext] || 'application/octet-stream' });
        return fs.createReadStream(file).pipe(res);
      }

      // ---------- kie.ai ----------
      if (p === '/api/v1/chat/credit') return json(res, { code: 200, data: 5000 });
      if (req.method === 'POST' && p === '/kie-upload') {
        await readBody(req);
        record('kie', 'upload', '', null);
        return json(res, { success: true, code: 200, data: { downloadUrl: `${base}/files/up_${++state.seq}.png` } });
      }
      if (req.method === 'POST' && p === '/api/v1/jobs/createTask') {
        const body = parse(await readBody(req));
        record('kie', 'create', body.model, body.input);
        const f = takeFailure('kie', 'create', body.model);
        if (f) return json(res, { code: f.code || 500, msg: f.msg || 'mock failure' });
        const id = `kie_${++state.seq}`;
        tasks.set(id, { id, provider: 'kie', model: body.model, input: body.input, polls: 0, n: state.seq });
        return json(res, { code: 200, data: { taskId: id } });
      }
      if (req.method === 'GET' && p === '/api/v1/jobs/recordInfo') {
        const t = tasks.get(url.searchParams.get('taskId'));
        if (!t) return json(res, { code: 404, msg: 'task not found' });
        t.polls++;
        const f = !t.failed && takeFailure('kie', 'poll', t.model);
        if (f) t.failed = f.msg || 'mock generation failed';
        if (t.failed) return json(res, { code: 200, data: { state: 'fail', failMsg: t.failed, creditsConsumed: 0 } });
        if (held(t) || t.polls <= state.pollsBeforeDone) return json(res, { code: 200, data: { state: 'generating', progress: 40 } });
        t.result ||= await resultFor(t);
        const resultJson = t.result.kind === 'music' ? { data: [{ audio_url: t.result.url, lyrics: '' }] } : { resultUrls: [t.result.url] };
        return json(res, { code: 200, data: { state: 'success', resultJson: JSON.stringify(resultJson), creditsConsumed: t.result.kind === 'image' ? 8 : t.result.kind === 'video' ? 70 : 12 } });
      }
      if (req.method === 'POST' && /\/(anthropic|claude)\/v1\/messages$/.test(p)) {
        const body = parse(await readBody(req));
        const f = takeFailure('kie', 'llm', body.model);
        if (f) return json(res, { code: f.code || 500, msg: f.msg || 'mock llm failure' });
        const text = await answer(body, 'kie');
        return json(res, { id: `msg_${++state.seq}`, type: 'message', role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1200, output_tokens: 400 } });
      }

      // ---------- OpenRouter ----------
      if (req.method === 'GET' && p === '/api/v1/models') {
        const m = (id, name) => ({ id, name, description: 'mock', context_length: 200000, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['tools'], pricing: { prompt: '0.000002', completion: '0.00001' }, created: 1 });
        return json(res, { data: [m('anthropic/claude-sonnet-5.5', 'Anthropic: Claude Sonnet 5.5 (وهمي)'), m('openrouter/free', 'Free Models Router (وهمي)')] });
      }
      if (req.method === 'POST' && p === '/api/v1/chat/completions') {
        const body = parse(await readBody(req));
        const sse = (events) => {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          for (const e of events) res.write(`data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`);
          res.end();
        };
        if ((body.modalities || []).includes('audio')) {
          // صوت pcm16 (24kHz أحادي): نغمة هادئة بطول يتناسب مع عدد الكلمات
          record('openrouter', 'tts', body.model, null);
          const f = takeFailure('openrouter', 'tts', body.model);
          if (f) return json(res, { error: { message: f.msg || 'mock tts failure' } }, f.code || 500);
          const words = String(body.messages?.[1]?.content || '').trim().split(/\s+/).length;
          const secs = Math.max(1.2, words / 2.5);
          const samples = Math.round(secs * 24000);
          const pcm = Buffer.alloc(samples * 2);
          for (let i = 0; i < samples; i++) pcm.writeInt16LE(Math.round(Math.sin((i / 24000) * 2 * Math.PI * 180) * 2500), i * 2);
          const events = [];
          for (let o = 0; o < pcm.length; o += 48000) events.push({ choices: [{ delta: { audio: { data: pcm.subarray(o, o + 48000).toString('base64') } } }] });
          events.push({ choices: [{ delta: { audio: { transcript: String(body.messages?.[1]?.content || '') } } }] }, { choices: [], usage: { cost: 0.002 } }, '[DONE]');
          return sse(events);
        }
        const f = takeFailure('openrouter', 'llm', body.model);
        if (f) return json(res, { error: { message: f.msg || 'mock llm failure' } }, f.code || 500);
        const text = await answer(body, 'openrouter');
        if (body.stream) return sse([{ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { cost: 0.001 } }, '[DONE]']);
        return json(res, { choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { cost: 0.01 } });
      }

      // ---------- PiAPI ----------
      if (req.method === 'POST' && p === '/piapi-upload') {
        await readBody(req);
        record('piapi', 'upload', '', null);
        return json(res, { code: 200, data: { url: `${base}/files/up_${++state.seq}.png` } });
      }
      if (req.method === 'POST' && p === '/api/v1/task') {
        const body = parse(await readBody(req));
        record('piapi', 'create', `${body.model}/${body.task_type}`, body.input);
        const f = takeFailure('piapi', 'create', `${body.model}/${body.task_type}`);
        if (f) return json(res, { code: f.code || 500, message: f.msg || 'mock failure' }, f.code || 500);
        const id = `pi_${++state.seq}`;
        tasks.set(id, { id, provider: 'piapi', model: body.model, taskType: body.task_type, input: body.input, polls: 0, n: state.seq });
        return json(res, { code: 200, data: { task_id: id } });
      }
      if (req.method === 'GET' && p.startsWith('/api/v1/task/')) {
        const t = tasks.get(p.split('/').pop());
        if (!t) return json(res, { code: 404, message: 'task not found' }, 404);
        t.polls++;
        const f = !t.failed && takeFailure('piapi', 'poll', `${t.model}/${t.taskType}`);
        if (f) t.failed = f.msg || 'mock generation failed';
        if (t.failed) return json(res, { code: 200, data: { status: 'failed', error: { message: t.failed } } });
        if (held(t) || t.polls <= state.pollsBeforeDone) return json(res, { code: 200, data: { status: 'processing', output: { progress: 40 } } });
        t.result ||= await resultFor(t);
        const output = t.result.kind === 'image' ? { image_urls: [t.result.url] } : t.result.kind === 'music' || t.result.kind === 'speech' ? { audio_url: t.result.url } : { video_url: t.result.url };
        return json(res, { code: 200, data: { status: 'completed', output, meta: { usage: { consume: t.result.kind === 'image' ? 600000 : 5000000 } } } });
      }

      json(res, { code: 404, msg: `mock: unknown ${req.method} ${p}` }, 404);
    } catch (e) {
      json(res, { code: 500, msg: `mock error: ${e.message}` }, 500);
    }
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  return {
    url: base,
    dir: root,
    state,
    get calls() {
      return state.calls;
    },
    // عدد الطلبات المطابقة (للتحقق من عدم تكرار التوليد المدفوع)
    count: (fn) => state.calls.filter(fn).length,
    created: (re) => state.calls.filter((c) => c.op === 'create' && (!re || re.test(c.model))).length,
    // فشل مصطنع: { provider, op: create|poll|llm|tts, match, times, code, msg }
    fail: (f) => state.failures.push({ times: 1, ...f }),
    // إبقاء مهام نموذج معيّن «قيد التوليد» حتى release()
    hold: (re) => (state.hold = re),
    release: () => (state.hold = null),
    setLLM: (fn) => (state.llm = fn || defaultLLM),
    env: () => ({
      KIE_BASE: base,
      KIE_CHAT_BASE: base,
      KIE_UPLOAD_URL: `${base}/kie-upload`,
      PIAPI_BASE: `${base}/api/v1`,
      PIAPI_UPLOAD_URL: `${base}/piapi-upload`,
      OPENROUTER_BASE: `${base}/api/v1`,
    }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
