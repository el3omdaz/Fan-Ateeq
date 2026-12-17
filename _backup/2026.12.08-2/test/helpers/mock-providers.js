// مزوّدون وهميون للاختبار ووضع التجربة فقط — خادم محلي يحاكي kie.ai و PiAPI و OpenRouter.
// لا يتصل بأي خدمة حقيقية ولا يصرف أي رصيد، ونتائجه صور وفيديوهات اختبارية (تدرّجات لونية ونغمة).
// التطبيق يتصل به عبر متغيرات البيئة: KIE_BASE · KIE_CHAT_BASE · KIE_UPLOAD_URL · PIAPI_BASE · PIAPI_UPLOAD_URL · OPENROUTER_BASE
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { SITE_MODELS } from '../../server/site-models.js';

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

// ---------- بناء المواقع (وهمي): موقع صغير حقيقي يعمل، وتعديلات بنفس صيغة الكتل ----------
const MOCK_CSS = (accent = '#e0a64b') => `:root { --accent: ${accent}; --ink: #1d1a16; --bg: #faf7f2; --muted: #6f675c; }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'IBM Plex Sans Arabic', system-ui, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.7; }
header { display: flex; justify-content: space-between; align-items: center; padding: 18px 6vw; }
.logo { font-weight: 800; font-size: 22px; color: var(--accent); }
.hero { padding: 60px 6vw; display: grid; gap: 18px; background: linear-gradient(135deg, #fff, #f1e9dc); }
.hero h1 { margin: 0; font-size: clamp(30px, 5vw, 52px); }
.hero img { width: 100%; max-height: 360px; object-fit: cover; border-radius: 18px; }
.btn { background: var(--accent); color: #fff; border: 0; padding: 12px 22px; border-radius: 12px; font: inherit; cursor: pointer; }
.features { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; padding: 40px 6vw; }
.card { background: #fff; border-radius: 16px; padding: 20px; box-shadow: 0 6px 20px rgba(0,0,0,.06); }
form { display: grid; gap: 10px; max-width: 520px; padding: 0 6vw 60px; }
input, textarea { font: inherit; padding: 12px; border: 1px solid #ddd3c4; border-radius: 10px; }
.ok { color: #2e8b57; }
`;
const MOCK_SERVER = `const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, 'public');
const STORE = path.join(__dirname, 'storage');
fs.mkdirSync(STORE, { recursive: true });
const DB = path.join(STORE, 'messages.json');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const read = () => { try { return JSON.parse(fs.readFileSync(DB, 'utf8')); } catch { return []; } };
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/health') return send(res, 200, { ok: true });
  if (url.pathname === '/api/messages' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 10000) req.destroy(); });
    req.on('end', () => {
      let m = {};
      try { m = JSON.parse(body); } catch {}
      const all = read();
      all.push({ name: String(m.name || '').slice(0, 80), text: String(m.text || '').slice(0, 1000), at: new Date().toISOString() });
      fs.writeFileSync(DB, JSON.stringify(all));
      send(res, 201, { ok: true, count: all.length });
    });
    return;
  }
  const file = path.normalize(path.join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(ROOT)) return send(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PORT, process.env.HOST, () => console.log('mock site listening on ' + PORT));
`;
function mockSiteFiles({ images, asset }) {
  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>موقع تجريبي</title>
<link rel="stylesheet" href="/css/style.css">
</head>
<body>
<header><span class="logo">${asset ? '<img src="/assets/img/client-1.jpg" alt="" height="36">' : 'قهوة البيت'}</span><a class="btn" href="#contact">تواصل معنا</a></header>
<section class="hero">
<h1>موقع تجريبي من وضع التجربة</h1>
<p>هذا الموقع كتبه مزوّد وهمي — لا يمثل جودة النموذج الحقيقي.</p>
${images ? '<img src="/assets/img/hero.jpg" alt="صورة الواجهة">' : ''}
</section>
<section class="features">
<div class="card"><h3>سريع</h3><p>خادم Node.js بلا مكتبات.</p></div>
<div class="card"><h3>يحفظ الرسائل</h3><p>نموذج التواصل مربوط بالخادم.</p></div>
<div class="card"><h3>متجاوب</h3><p>يناسب الجوال والكمبيوتر.</p></div>
</section>
<form id="contact">
<input name="name" placeholder="الاسم" required>
<textarea name="text" placeholder="رسالتك" required></textarea>
<button class="btn">أرسل</button>
<p id="status" class="ok"></p>
</form>
<script src="/js/app.js"></script>
</body>
</html>`;
  const js = `document.getElementById('contact').addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  const res = await fetch('/api/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  document.getElementById('status').textContent = res.ok ? 'وصلتنا رسالتك ✓' : 'تعذّر الإرسال';
});`;
  return [
    ['package.json', JSON.stringify({ name: 'mock-site', private: true, scripts: { start: 'node server.js' }, engines: { node: '>=22.13' } }, null, 2)],
    ['server.js', MOCK_SERVER.trimEnd()],
    ['public/index.html', html],
    ['public/css/style.css', MOCK_CSS().trimEnd()],
    ['public/js/app.js', js],
    ['README.md', '# موقع تجريبي\n\nشغّله بالأمر `node server.js`.'],
  ];
}
const fileBlocks = (list) => list.map(([p, c]) => `[[FILE: ${p}]]\n${c}\n[[END FILE]]`).join('\n\n');

export function mockSite(system = '', text = '') {
  const images = system.includes('[[IMAGE:');
  const asset = /Client image #1|Attached image #1/.test(text);
  const imageLine = images ? '\n[[IMAGE: public/assets/img/hero.jpg | 16:9 | Warm photo of a cozy coffee shop counter, soft morning light (mock)]]' : '';
  const assetLine = asset ? '\n[[ASSET: public/assets/img/client-1.jpg | #1]]' : '';
  // استكمال رد انقطع لطوله
  if (/cut off by the length limit/.test(text)) {
    const rest = mockSiteFiles({ images, asset }).filter(([p]) => !['package.json', 'server.js'].includes(p));
    return `${fileBlocks(rest)}${imageLine}${assetLine}`;
  }
  // جولة إصلاح: تعديل لم يُعثر على نصه ← الملف كاملاً
  if (/could not be applied/.test(text)) return `[[FILE: public/css/style.css]]\n${MOCK_CSS('#2a9d8f').trimEnd()}\n[[END FILE]]`;
  if (/CURRENT PROJECT FILES/.test(text)) {
    const req = text.slice(text.lastIndexOf('CLIENT REQUEST:'));
    if (/Server log/.test(text)) return `صلّحت الخادم وأعدت كتابته.\n\n[[FILE: server.js]]\n${MOCK_SERVER.trimEnd()}\n[[END FILE]]`;
    if (/نص غير موجود/.test(req)) return 'أحاول أعدّل اللون.\n\n[[EDIT: public/css/style.css]]\n[[FIND]]\n--accent: #000000;\n[[REPLACE]]\n--accent: #2a9d8f;\n[[END EDIT]]';
    if (/سؤال/.test(req)) return 'الموقع يحفظ الرسائل في مجلد storage على الخادم.';
    const gold = text.includes('--accent: #e0a64b;');
    const [from, to] = gold ? ['#e0a64b', '#4b8be0'] : ['#4b8be0', '#e0a64b'];
    return `غيّرت اللون الأساسي للموقع (وضع التجربة).\n\n[[EDIT: public/css/style.css]]\n[[FIND]]\n:root { --accent: ${from}; --ink: #1d1a16; --bg: #faf7f2; --muted: #6f675c; }\n[[REPLACE]]\n:root { --accent: ${to}; --ink: #1d1a16; --bg: #faf7f2; --muted: #6f675c; }\n[[END EDIT]]${assetLine}`;
  }
  const files = mockSiteFiles({ images, asset });
  // رد طويل ينقطع: ملفان كاملان ثم ملف ثالث مبتور
  if (/طويل/.test(text)) return { $text: `بنيت لك الموقع (وضع التجربة).\n\n${fileBlocks(files.slice(0, 2))}\n\n[[FILE: public/index.html]]\n<!doctype html>\n<html lang="ar"`, $stop: 'max_tokens' };
  return `بنيت لك موقع تجريبي فيه صفحة رئيسية ونموذج تواصل يحفظ الرسائل في الخادم (وضع التجربة — ليس من نموذج حقيقي).\n\n${fileBlocks(files)}${imageLine}${assetLine}`;
}

export function mockMockups(system = '') {
  const n = Number(/Propose (\d+)/.exec(system)?.[1] || 3);
  const looks = [['فاخر داكن', 'خلفية داكنة ولمسات ذهبية'], ['دافئ بسيط', 'ألوان ترابية ومساحات بيضاء'], ['عصري جريء', 'ألوان قوية وخطوط كبيرة'], ['تحريري', 'صور كبيرة وخط أنيق']];
  return { directions: looks.slice(0, n).map(([name, style], i) => ({ name, style, prompt: `Mock website homepage mockup ${i + 1}: ${style}` })) };
}

// المساعد الذكي في وضع التجربة: طلب موقع ← أداة build_website، ثم رد قصير بعد نتيجتها
function mockAssistant({ raw = {} }) {
  const last = (raw.messages || []).at(-1) || {};
  const blocks = Array.isArray(last.content) ? last.content : [];
  if (last.role === 'tool' || blocks.some((c) => c.type === 'tool_result')) return 'بدأت أبني الموقع (وضع التجربة) — تابعه من زر «افتح الموقع» في البطاقة.';
  const ask = typeof last.content === 'string' ? last.content : blocks.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (/موقع|صفحة هبوط|متجر/.test(ask)) return { $tools: [{ name: 'build_website', input: { brief: ask.split('\n\n[صور مرفقة')[0], ai_images: true } }] };
  return 'رد وهمي من وضع التجربة.';
}

export function defaultLLM(input) {
  const { system = '', text = '' } = input;
  if (/المخرج الإبداعي/.test(system)) return mockAssistant(input);
  if (/WEBSITE MOCKUPS/.test(system)) return mockMockups(system);
  if (/WEBSITE BUILDER/.test(system)) return mockSite(system, text);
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
  // hang: لا رد إطلاقاً حتى يقطع التطبيق الاتصال (مزوّد معلّق)
  // stall: يبث أول جزء من الرد (chars حرفاً) ثم يتوقف حتى يُقطع الاتصال (لاختبار الإيقاف أثناء الكتابة)
  const untilClosed = (res) => new Promise((resolve) => res.on('close', resolve));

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
  // الرد نص أو كائن JSON؛ و { $text, $stop: 'max_tokens' } يحاكي رداً انقطع لطوله،
  // و { $tools: [{ name, input }], $text? } يحاكي طلب أدوات (للمساعد الذكي)
  async function answer(body, via) {
    const input = llmInput(body);
    state.llmCalls.push({ via, model: body.model, system: input.system, text: input.text, images: input.images, maxTokens: body.max_tokens, tools: (body.tools || []).map((t) => t.name || t.function?.name), at: Date.now() });
    const out = await state.llm(input);
    if (out && typeof out === 'object' && Array.isArray(out.$tools)) return { text: String(out.$text || ''), stop: 'tool_use', tools: out.$tools };
    if (out && typeof out === 'object' && '$text' in out) return { text: String(out.$text), stop: out.$stop || '' };
    return { text: typeof out === 'string' ? out : JSON.stringify(out), stop: '' };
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
        if (f?.hang) return untilClosed(res);
        if (f?.stall) {
          const { text } = await answer(body, 'kie');
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          const ev = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
          ev({ type: 'message_start', message: { usage: { input_tokens: 1200 } } });
          ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
          ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(0, f.chars || 600) } });
          return untilClosed(res);
        }
        if (f) return json(res, { code: f.code || 500, msg: f.msg || 'mock llm failure' });
        const { text, stop, tools } = await answer(body, 'kie');
        const content = tools ? [...(text ? [{ type: 'text', text }] : []), ...tools.map((t) => ({ type: 'tool_use', id: `toolu_${++state.seq}`, name: t.name, input: t.input || {} }))] : [{ type: 'text', text }];
        return json(res, { id: `msg_${++state.seq}`, type: 'message', role: 'assistant', content, stop_reason: stop || 'end_turn', usage: { input_tokens: 1200, output_tokens: 400 } });
      }

      // ---------- OpenRouter ----------
      if (req.method === 'GET' && p === '/api/v1/models') {
        const m = (id, name, price = { in: 2, out: 10 }) => ({ id, name, description: 'mock', context_length: 200000, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['tools'], pricing: { prompt: String(price.in / 1e6), completion: String(price.out / 1e6) }, created: 1 });
        // نماذج بناء المواقع غير Claude بأسعارها الحقيقية (حتى تطابق الأسعار المعروضة في وضع التجربة)
        const sites = SITE_MODELS.filter((x) => x.price).map((x) => m(x.id, `${x.name} (وهمي)`, x.price));
        return json(res, { data: [m('anthropic/claude-sonnet-5.5', 'Anthropic: Claude Sonnet 5.5 (وهمي)'), m('openrouter/free', 'Free Models Router (وهمي)'), ...sites] });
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
        if (f?.hang) return untilClosed(res);
        if (f?.stall) {
          const { text } = await answer(body, 'openrouter');
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(0, f.chars || 600) } }] })}\n\n`);
          return untilClosed(res);
        }
        if (f) return json(res, { error: { message: f.msg || 'mock llm failure' } }, f.code || 500);
        const { text, stop, tools } = await answer(body, 'openrouter');
        const finish = tools ? 'tool_calls' : stop === 'max_tokens' ? 'length' : 'stop';
        const calls = (tools || []).map((t, index) => ({ index, id: `call_${++state.seq}`, type: 'function', function: { name: t.name, arguments: JSON.stringify(t.input || {}) } }));
        const withCalls = calls.length ? { tool_calls: calls } : {};
        if (body.stream) return sse([{ choices: [{ delta: { content: text, ...withCalls } }] }, { choices: [{ delta: {}, finish_reason: finish }], usage: { cost: 0.001 } }, '[DONE]']);
        return json(res, { choices: [{ message: { role: 'assistant', content: text, ...withCalls }, finish_reason: finish }], usage: { cost: 0.01 } });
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
    // فشل مصطنع: { provider, op: create|poll|llm|tts, match, times, code, msg } — ولـ llm أيضاً hang: true أو stall: true (مع chars)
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
