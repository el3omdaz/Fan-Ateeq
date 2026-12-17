// بناء المواقع: من وصف (يصمم بنفسه، ويمكنه رسم تصاميم كصور أولاً تختار منها) أو من صور تصاميمك.
// نموذج اللغة (Claude Fable 5 افتراضياً) يكتب واجهة كاملة وخادم Node.js بلا مكتبات خارجية، يُحفظ المشروع
// في data/sites/<id>/project ويُشغَّل داخل الاستوديو للمعاينة، والتعديلات بالمحادثة مع نسخة محفوظة لكل تعديل.
// صور الموقع الحقيقية (اختيارية) تُولَّد بنماذج الصور في الاستوديو وتوضع في مكانها تلقائياً عند اكتمالها.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { load, save, uid, getSettings, DATA_DIR } from './store.js';
import { streamChat, completeJSON, chatRoute, openrouterFactor } from './llm.js';
import { listModels } from './openrouter.js';
import { SITE_MODELS, MAX_TOKENS, OPEN_MAX_TOKENS, scaleUsd, usdRange } from './site-models.js';
import { activeChatModel } from './prompts.js';
import { runRole } from './catalog.js';
import { getItem, library } from './piapi.js';
import { isLocalRef, localPath, isImageFile, knownLocal, downloadImage, uploadDataUrl } from './upload.js';
import { thumbDataUri, runFfmpeg } from './director-core.js';
import { probe } from './montage.js';
import { createParser, applyBlocks, safePath, isTextPath, isImagePath } from './site-format.js';
import { builderSystem, mockupSystem, buildContent, projectDump, editContent, continuePrompt, repairPrompt } from './site-prompt.js';
import { startSite, stopSite, runInfo } from './site-runner.js';
import { zip } from './zip.js';
import { proposeStoreDesigns, storeImage, storeSettings } from './store-design.js';
import { handleStoreAI } from './store-ai.js';
import { preparedLogoRefs, prepareStoreLogo } from './store-logo.js';
import storeData from './store-template/src/store-data.cjs';

// النماذج المتاحة للبناء وأسعارها في site-models.js: Claude عبر kie.ai (وعند تعذّره عبر OpenRouter)،
// والبقية (Codex وGPT وGemini وغيرها) عبر OpenRouter مباشرة
export { SITE_MODELS };
export const DEFAULT_MODEL = SITE_MODELS[0].id;
const modelOf = (id) => SITE_MODELS.find((m) => m.id === id) || SITE_MODELS[0];

// قائمة OpenRouter الحية (أسعار النماذج غير Claude) بمهلة 5 ثوانٍ حتى لا تتأخر الصفحة إن تباطأ
async function catalog() {
  let timer;
  const list = await Promise.race([listModels().catch(() => []), new Promise((resolve) => (timer = setTimeout(() => resolve([]), 5000)))]);
  clearTimeout(timer);
  return list;
}

// أسعار Claude محسوبة على kie.ai؛ إن كانت البرمجة ستمر عبر OpenRouter (عطل kie أو بلا مفتاحه أو باختيارك)
// تُعرض بسعره الفعلي (≈2.5×) مع السبب، حتى لا تفاجئك التكلفة. النماذج الأخرى بسعرها في OpenRouter مباشرة
async function routedModel(m, list = []) {
  if (m.price) {
    const live = list.find((x) => x.id === m.id);
    const price = live?.completionPrice > 0 ? { in: live.promptPrice, out: live.completionPrice } : m.price;
    return { ...m, newUsd: usdRange(price, 'build'), editUsd: usdRange(price, 'edit'), route: { provider: 'openrouter', direct: true } };
  }
  const r = chatRoute(m.id);
  if (r.provider === 'kie') return { ...m, route: { provider: 'kie' } };
  const factor = (await openrouterFactor(m.id)) || 1;
  return {
    ...m,
    newUsd: scaleUsd(m.newUsd, factor),
    editUsd: scaleUsd(m.editUsd, factor),
    route: { provider: 'openrouter', why: r.why, factor: Math.round(factor * 10) / 10, retryAt: r.retryAt || 0, kieNewUsd: m.newUsd, kieEditUsd: m.editUsd },
  };
}
export async function siteModels() {
  const list = await catalog();
  return Promise.all(SITE_MODELS.map((m) => routedModel(m, list)));
}
const MAX_ROUNDS = 4;

const SITES_DIR = path.join(DATA_DIR, 'sites');
const STORE_TEMPLATE = fileURLToPath(new URL('./store-template/', import.meta.url));
const STORE_DESIGN_VERSION = 2;
const STORE_PREVIEW_FILES = new Set(['design-preview.html', 'design-preview.js', 'store.js', 'store.css', 'common.js']);
export const projectDir = (id) => path.join(SITES_DIR, id, 'project');
const versionsDir = (id) => path.join(SITES_DIR, id, 'versions');
const now = () => new Date().toISOString();

// ---------- التخزين ----------
const all = () => load('sites', []);
function persist(s) {
  s.updatedAt = now();
  save('sites', [s, ...all().filter((x) => x.id !== s.id)]);
}
function find(id) {
  const s = all().find((x) => x.id === id);
  if (!s) throw new Error('الموقع غير موجود');
  return s;
}

async function startProject(site, studioPort = site.storePort) {
  let storeAI;
  if (site.storeToken && studioPort) {
    storeAI = { url: `http://127.0.0.1:${studioPort}/api/sites/${site.id}/store-ai`, token: site.storeToken };
  }
  return startSite(site.id, projectDir(site.id), { adminPassword: site.adminPassword, storeAI });
}

// ---------- ملفات المشروع ----------
const SKIP_DIRS = new Set(['storage', 'node_modules', '.git']);
function walk(root, rel = '', out = []) {
  if (!fs.existsSync(path.join(root, rel))) return out;
  for (const d of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const p = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) {
      if ((!rel && SKIP_DIRS.has(d.name)) || d.name.startsWith('.')) continue;
      walk(root, p, out);
    } else if (d.isFile() && !d.name.endsWith('.tmp')) out.push(p);
  }
  return out;
}

// الملفات النصية (المحتوى) والملفات الثنائية (صور) في المشروع
function readProject(id) {
  const root = projectDir(id);
  const files = new Map();
  const binaries = [];
  for (const p of walk(root)) {
    const abs = path.join(root, p);
    const size = fs.statSync(abs).size;
    if (isTextPath(p) && size < 1_200_000) files.set(p, fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n'));
    else binaries.push({ path: p, size });
  }
  return { files, binaries };
}

function listing(id) {
  const root = projectDir(id);
  const files = [];
  const binaries = [];
  for (const p of walk(root)) (isTextPath(p) ? files : binaries).push({ path: p, size: fs.statSync(path.join(root, p)).size });
  return { files, binaries };
}

function inside(id, rel) {
  const root = projectDir(id);
  const abs = path.join(root, rel);
  if (!abs.startsWith(root + path.sep)) throw new Error('مسار خارج المشروع');
  return abs;
}

function writeProject(id, files, changes) {
  for (const c of changes) {
    const abs = inside(id, c.path);
    if (c.op === 'delete') fs.rmSync(abs, { force: true });
    else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, files.get(c.path), 'utf8');
    }
  }
}

// نسخة محفوظة لكل تغيير (الملفات النصية فقط؛ الصور لا تُحذف عند الاسترجاع)
function saveVersion(s, files, note) {
  const n = (s.version || 0) + 1;
  fs.mkdirSync(versionsDir(s.id), { recursive: true });
  fs.writeFileSync(path.join(versionsDir(s.id), `${n}.json`), JSON.stringify({ n, at: now(), note, files: Object.fromEntries(files) }));
  s.version = n;
  s.versions = [...(s.versions || []), { n, at: now(), note: String(note || '').slice(0, 140), files: files.size }];
  // نُبقي أول نسخة وآخر 60 نسخة على القرص
  const old = n - 60;
  if (old > 1) fs.rmSync(path.join(versionsDir(s.id), `${old}.json`), { force: true });
  return n;
}

function readVersion(id, n) {
  const file = path.join(versionsDir(id), `${Number(n)}.json`);
  if (!fs.existsSync(file)) throw new Error('هذه النسخة لم تعد محفوظة');
  return new Map(Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')).files || {}));
}

// ---------- الصور ----------
// تحويل الصورة لصيغة المسار المطلوب وبعرض لا يتجاوز 1600 (مواقع خفيفة)
async function convertImage(src, dest, crop) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const ext = path.extname(dest).slice(1).toLowerCase();
  const tmp = `${dest}.tmp.${ext === 'jpeg' ? 'jpg' : ext}`;
  const filters = ["scale='min(1600,iw)':-2"];
  if (crop) {
    const [x, y, w, h] = crop;
    filters.unshift(`crop=w=max(1\\,floor(iw*${w}/1000)):h=max(1\\,floor(ih*${h}/1000)):x=floor(iw*${x}/1000):y=floor(ih*${y}/1000):exact=1`);
    filters[1] = "scale='min(1600,iw)':-1,format=rgb24";
  }
  const args = ['-i', src, '-vf', filters.join(','), '-frames:v', '1'];
  if (ext === 'jpg' || ext === 'jpeg') args.push('-q:v', '3');
  if (ext === 'webp') args.push('-c:v', 'libwebp', '-quality', '82');
  args.push(tmp);
  try {
    await runFfmpeg(args);
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    if (crop) throw e;
    fs.copyFileSync(src, dest);
  }
}

// مكان مؤقت محايد حتى تكتمل الصورة المولّدة
async function placeholder(dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const ext = path.extname(dest).slice(1).toLowerCase();
  const tmp = `${dest}.tmp.${ext === 'jpeg' ? 'jpg' : ext}`;
  try {
    await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=0xe7e2da:s=64x36', '-frames:v', '1', tmp]);
    fs.renameSync(tmp, dest);
  } catch {
    fs.rmSync(tmp, { force: true });
  }
}

async function startImages(s, list) {
  for (const im of list) {
    const abs = inside(s.id, im.path);
    if (!fs.existsSync(abs)) await placeholder(abs);
    const entry = { path: im.path, prompt: im.prompt, aspect: im.aspect, status: 'pending', at: now() };
    try {
      const item = await runRole('t2i', { prompt: im.prompt, aspect_ratio: im.aspect }, null, { title: `🌐 ${s.title} — ${path.basename(im.path)}`, meta: { siteId: s.id } });
      entry.itemId = item.id;
      if (item.status === 'failed') Object.assign(entry, { status: 'failed', error: item.error || 'فشل التوليد' });
    } catch (e) {
      Object.assign(entry, { status: 'failed', error: e.message });
    }
    s.images = [...(s.images || []).filter((x) => x.path !== im.path), entry];
  }
}

async function copyAssets(s, assets, sources, designRefs, failed) {
  const done = [];
  for (const a of assets) {
    const ref = a.crop ? designRefs[a.index - 1]?.value : sources[a.index - 1];
    const src = ref && isLocalRef(ref) ? localPath(ref) : null;
    if (!src || !fs.existsSync(src)) continue;
    try {
      await convertImage(src, inside(s.id, a.path), a.crop);
      done.push(a.path);
    } catch (e) {
      failed.push({ path: a.path, op: 'asset', reason: e.message });
    }
  }
  return done;
}

// متابعة صور المواقع: عند اكتمال التوليد تُنسخ الصورة لمكانها في المشروع
let checking = false;
export async function checkSiteImages() {
  if (checking) return;
  checking = true;
  try {
    for (const s of all()) {
      let changed = false;
      for (const im of s.images || []) {
        if (im.status !== 'pending') continue;
        const it = getItem(im.itemId);
        if (!it) Object.assign(im, { status: 'failed', error: 'عنصر التوليد غير موجود' });
        else if (it.status === 'failed') Object.assign(im, { status: 'failed', error: it.error || 'فشل التوليد' });
        else if (it.status === 'completed') {
          const o = it.outputs?.find((x) => x.type === 'image') || it.outputs?.[0];
          const src = o?.local ? localPath(o.local) : null;
          if (src && fs.existsSync(src)) {
            await convertImage(src, inside(s.id, im.path));
            Object.assign(im, { status: 'done', doneAt: now() });
          } else Object.assign(im, { status: 'failed', error: 'الصورة لم تُحفظ على الجهاز' });
        } else continue;
        changed = true;
      }
      if (changed) persist(s);
    }
  } catch (e) {
    console.error('[sites] images', e.message);
  } finally {
    checking = false;
  }
}
export const startSiteWatcher = (ms = 2500) => setInterval(checkSiteImages, ms);

// ---------- العلامة التجارية ----------
const brandOf = (s) => (s.useBrand ? getSettings().brands.find((b) => b.id === s.brandId) || null : null);
function brandText(b) {
  if (!b) return '';
  return [
    b.name && `Name: ${b.name}`,
    b.description && `Business: ${b.description}`,
    b.audience && `Audience: ${b.audience}`,
    b.colors && `Brand colors: ${b.colors}`,
    b.tone && `Tone: ${b.tone}`,
    b.language && `Content language/dialect: ${b.language}`,
    b.handles && `Social accounts: ${b.handles}`,
  ].filter(Boolean).join('\n');
}
// شعار العلامة يُنسخ للمشروع قبل البناء ليستخدمه النموذج
function brandLogo(s) {
  const b = brandOf(s);
  if (!b?.logoLocal || !isLocalRef(b.logoLocal)) return '';
  const src = localPath(b.logoLocal);
  if (!fs.existsSync(src)) return '';
  const ext = path.extname(src).slice(1).toLowerCase().replace('jpeg', 'jpg') || 'png';
  const rel = `public/assets/brand-logo.${ext}`;
  const dest = inside(s.id, rel);
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  return rel;
}

// ---------- سجل المحادثة كسياق للنموذج ----------
function historyOf(s, upto) {
  const out = [];
  for (const m of s.messages.slice(0, upto).slice(-10)) {
    if (m.role === 'user') out.push({ role: 'user', content: `${m.kind === 'brief' ? 'Original website request: ' : ''}${m.text || ''}${m.images?.length ? `\n[${m.images.length} image(s) were attached]` : ''}` });
    else if (m.error) out.push({ role: 'assistant', content: `(That request failed: ${m.error})` });
    else out.push({ role: 'assistant', content: `${m.text || '…'}${m.changes?.length ? `\n[Files changed: ${m.changes.map((c) => `${c.op} ${c.path}`).join(', ')}]` : ''}` });
  }
  return out;
}

const dataUris = (refs, max) => Promise.all(refs.map((r) => thumbDataUri(r, max)));

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
function titleOf(html) {
  const raw = /<title[^>]*>([^<]{2,160})<\/title>/i.exec(html || '')?.[1] || '';
  return raw.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m, k) => ENTITIES[k]).replace(/\s+/g, ' ').trim().slice(0, 60);
}

// ---------- تنفيذ طلب (بناء أو تعديل أو إصلاح) ----------
const jobs = new Map();
const isTooLong = (e) => /max_tokens|maximum.*tokens|too (many|large).*tokens/i.test(e?.message || '');

function launch(s, kind, fn) {
  if (jobs.has(s.id)) throw new Error('الموقع مشغول بطلب آخر الآن — انتظر حتى ينتهي أو أوقفه');
  const job = { kind, startedAt: Date.now(), text: '', files: [], round: 1, phase: kind === 'mockups' ? 'mockups' : 'writing', note: '', ctrl: new AbortController() };
  jobs.set(s.id, job);
  s.pending = { kind, at: now() };
  persist(s);
  fn(s.id, job)
    .catch((e) => console.error('[sites]', e))
    .finally(() => jobs.delete(s.id));
  return job;
}

async function runTurn(id, job) {
  let msg = { role: 'assistant', at: now() };
  let usd = 0;
  try {
    const s = find(id);
    msg.model = s.model;
    const { files, binaries } = readProject(id);
    const build = files.size === 0;
    const upto = s.messages.map((m) => m.role).lastIndexOf('user');
    const last = s.messages[upto] || {};
    let logo = '';
    let sources = [];
    let content;
    const designRefs = s.mode === 'images' ? (s.refs || []).slice(0, 12) : [];
    const designs = [];
    for (const r of designRefs) designs.push({ url: await thumbDataUri(r.value, 1600), label: r.label || '' });
    if (build) {
      logo = brandLogo(s);
      sources = s.assets || [];
      const notes = s.messages.filter((m) => m.role === 'user' && m.kind !== 'brief').map((m) => (m.note ?? m.text) || '').filter(Boolean);
      const mockup = s.chosenMockup?.local ? await thumbDataUri(s.chosenMockup.local, 1400).catch(() => null) : null;
      content = buildContent({ brief: s.brief, mode: s.mode, notes, designs, mockup, assets: await dataUris(sources, 1400) });
    } else {
      sources = (last.images || []).slice(0, 6);
      const dump = projectDump(files, binaries.map((b) => ({ path: b.path, prompt: (s.images || []).find((i) => i.path === b.path)?.prompt })));
      content = editContent({ dump, text: last.text, fix: !!last.fix, logs: last.fix ? runInfo(id).logs : [], images: await dataUris(sources, 1600), designs });
    }
    const system = builderSystem({ brand: brandText(brandOf(s)), aiImages: !!s.aiImages, logo, assetCount: sources.length, designCount: designs.length });
    let messages = [{ role: 'system', content: system }, ...(build ? [] : historyOf(s, upto)), { role: 'user', content }];
    const opts = { allowImages: !!s.aiImages, assetCount: sources.length, designCount: designs.length };

    const blocks = [];
    let text = '';
    let cut = null;
    let repaired = false;
    let maxTokens = modelOf(s.model).price ? OPEN_MAX_TOKENS : MAX_TOKENS;
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      job.round = round;
      job.phase = 'writing';
      // عبر أي مزوّد تمر هذه الجولة (يظهر في الطلب الجاري مع فرق السعر)؛ direct: نموذج ليس له طريق عبر kie.ai أصلاً
      const route = chatRoute(s.model);
      if (route.provider !== job.via) Object.assign(job, { via: route.provider, why: route.why, direct: !route.kieModel, factor: route.provider === 'openrouter' ? await openrouterFactor(s.model) : null });
      let raw = '';
      const parser = createParser({
        onText: (t) => { job.text += t; },
        onStart: (b) => { job.files.push({ path: b.path, op: b.op, chars: 0, done: !['file', 'edit'].includes(b.op) }); },
        onProgress: (b) => { const f = job.files.findLast((x) => x.path === b.path && !x.done); if (f) f.chars = b.chars; },
        onBlock: (b) => { const f = job.files.findLast((x) => x.path === b.path && !x.done); if (f) f.done = true; },
      });
      let out;
      try {
        out = await streamChat({
          model: s.model, messages, signal: job.ctrl.signal, maxTokens, kind: 'site', ref: s.id,
          onDelta: (d) => { raw += d; parser.push(d); },
          onSwitch: ({ why }) => {
            Object.assign(job, { via: 'openrouter', why });
            openrouterFactor(s.model).then((f) => { job.factor = f; }, () => {});
          },
        });
      } catch (e) {
        // نموذج لا يقبل هذا الحد من التوكنات: نعيد الجولة بحد أقل (قبل أن يبدأ أي رد)
        if (!raw && maxTokens > 16000 && isTooLong(e) && !job.ctrl.signal.aborted) {
          maxTokens = maxTokens > MAX_TOKENS ? MAX_TOKENS : 16000;
          round--;
          continue;
        }
        throw e;
      }
      const res = parser.end();
      usd += Number(out.usd) || 0;
      msg.provider = out.provider || msg.provider;
      if (out.note) msg.note = out.note;
      if (res.text) text += (text ? '\n\n' : '') + res.text;
      blocks.push(...res.blocks);
      cut = res.incomplete;
      if (cut) {
        const f = job.files.findLast((x) => x.path === cut.path && !x.done);
        if (f) f.cut = true;
      }
      if ((out.finishReason === 'length' || cut) && round < MAX_ROUNDS) {
        job.note = 'الرد طويل — يكمل كتابة الباقي…';
        const done = [...new Set(blocks.filter((b) => b.op === 'file' || b.op === 'edit').map((b) => b.path))];
        messages = [...messages, { role: 'assistant', content: raw }, { role: 'user', content: continuePrompt(done, cut?.path) }];
        continue;
      }
      // تعديلات لم يُعثر على نصها: جولة واحدة يكتب فيها تلك الملفات كاملة
      const retry = repaired || round >= MAX_ROUNDS ? [] : applyBlocks(files, blocks, opts).failed.filter((f) => f.retry);
      if (retry.length) {
        repaired = true;
        job.note = 'يعيد كتابة ملفات لم ينطبق تعديلها…';
        messages = [...messages, { role: 'assistant', content: raw }, { role: 'user', content: repairPrompt(retry) }];
        continue;
      }
      break;
    }

    job.phase = 'applying';
    const result = applyBlocks(files, blocks, opts);
    if (cut) result.failed.push({ path: cut.path, op: cut.op, reason: 'انقطع الرد قبل اكتمال هذا الملف' });
    const site = find(id);
    Object.assign(msg, { text, usd, changes: result.changes, failed: result.failed.map(({ retry, ...f }) => f) });
    if (result.changes.length) {
      writeProject(id, result.files, result.changes);
      msg.version = saveVersion(site, result.files, last.text || (build ? 'بناء الموقع' : 'تعديل'));
      // موقع بلا اسم من المستخدم: يأخذ اسم صفحته الرئيسية
      const pageTitle = build && site.autoTitle ? titleOf(result.files.get('public/index.html')) : '';
      if (pageTitle) Object.assign(site, { title: pageTitle, autoTitle: false });
    }
    if (result.assets.length) msg.assets = await copyAssets(site, result.assets, sources, designRefs, msg.failed);
    if (result.images.length) {
      await startImages(site, result.images);
      msg.images = result.images.map((i) => i.path);
    }
    if (!result.changes.length && !result.images.length && !msg.assets?.length && !text) msg.error = 'لم يُرجع النموذج أي ملفات — أعد المحاولة أو وضّح الطلب';
    else if (build && !result.changes.length) msg.error = 'لم تُكتب ملفات الموقع — أعد المحاولة';

    // تشغيل الموقع بعد البناء، وإعادة تشغيله إن تغيّر الخادم (تغييرات public/ تظهر بتحديث المعاينة فقط)
    if (msg.version) {
      const r = runInfo(id);
      const backend = result.changes.some((c) => !c.path.startsWith('public/'));
      if (build || r.status !== 'running' || backend) {
        job.phase = 'starting';
        await startProject(site).catch((e) => console.error('[sites] run', e.message));
      }
    }
  } catch (e) {
    const stopped = job.ctrl.signal.aborted;
    msg = { ...msg, error: stopped ? 'أوقفت الطلب — لم يتغير شيء في الموقع' : e.message, stopped: stopped || undefined };
    // ما صُرف قبل التوقف: جولات مكتملة + تقدير الجولة الموقوفة (المزوّد يحاسب عليها ولا يُرجع استهلاكها)
    if (usd + (Number(e.usd) || 0) > 0) msg.usd = usd + (Number(e.usd) || 0);
    if (e.usdEstimated) msg.usdEstimated = true;
    if (!msg.provider && e.provider) msg.provider = e.provider;
  }
  const site = all().find((x) => x.id === id);
  if (!site) return;
  site.messages.push(msg);
  delete site.pending;
  persist(site);
}

// اتجاهات تصميم ترسمها نماذج الصور قبل البرمجة
async function runMockups(id, job, { count = 3, note = '' } = {}) {
  const msg = { role: 'assistant', at: now(), kind: 'mockups' };
  try {
    const s = find(id);
    const brand = brandText(brandOf(s));
    const user = [s.brief, note && `ملاحظات العميل على التصاميم: ${note}`, brand && `\nBrand:\n${brand}`].filter(Boolean).join('\n');
    const r = await completeJSON({ model: activeChatModel(), system: mockupSystem(count), user, purpose: 'site', ref: s.id });
    const dirs = (Array.isArray(r.directions) ? r.directions : []).filter((d) => d?.prompt).slice(0, count);
    if (!dirs.length) throw new Error('لم يقترح النموذج أي اتجاه تصميم — أعد المحاولة');
    const round = Math.max(0, ...(s.mockups || []).map((m) => m.round || 0)) + 1;
    let started = 0;
    for (const d of dirs) {
      if (job.ctrl.signal.aborted) break;
      const entry = { id: uid('m_'), name: String(d.name || 'تصميم').slice(0, 40), style: String(d.style || '').slice(0, 200), prompt: String(d.prompt).slice(0, 2500), round, at: now() };
      try {
        const item = await runRole('t2i', { prompt: entry.prompt, aspect_ratio: '9:16' }, null, { title: `🌐 ${s.title} — تصميم «${entry.name}»`, meta: { siteId: s.id } });
        entry.itemId = item.id;
        started++;
      } catch (e) {
        entry.error = e.message;
      }
      s.mockups = [...(s.mockups || []), entry];
    }
    if (!started) throw new Error(s.mockups.findLast((m) => m.error)?.error || 'تعذّر رسم التصاميم');
    const howMany = started === 1 ? 'اتجاهاً واحداً' : started === 2 ? 'اتجاهين' : `${started} اتجاهات`;
    msg.text = `رسمت لك ${howMany} للتصميم — تظهر الصور خلال دقيقة تقريباً. اختر اللي يعجبك وأبرمجه لك، أو اطلب غيرها.`;
    msg.round = round;
  } catch (e) {
    msg.error = job.ctrl.signal.aborted ? 'أوقفت رسم التصاميم' : e.message;
  }
  const site = all().find((x) => x.id === id);
  if (!site) return;
  site.messages.push(msg);
  delete site.pending;
  persist(site);
}

// طلب انقطع لأن التطبيق أُغلق أثناءه
export function recoverSites() {
  for (const s of all()) {
    if (!s.pending) continue;
    s.messages.push({ role: 'assistant', at: now(), kind: s.pending.kind === 'mockups' ? 'mockups' : undefined, error: 'انقطع الطلب لأن التطبيق أُغلق أثناءه — اضغط «أعد المحاولة»' });
    delete s.pending;
    persist(s);
  }
}

// ---------- العرض ----------
function itemView(itemId) {
  const it = itemId && getItem(itemId);
  if (!it) return { status: itemId ? 'missing' : 'failed' };
  const o = it.outputs?.find((x) => x.type === 'image') || it.outputs?.[0];
  return { status: it.status, src: o?.local || o?.url || '', error: it.error || '', progress: it.progress };
}

function costOf(s) {
  const llm = load('costs', []).filter((c) => c.ref === s.id).reduce((t, c) => t + (Number(c.usd) || 0), 0);
  const media = library().filter((i) => i.meta?.siteId === s.id).reduce((t, i) => t + (Number(i.cost) || 0), 0);
  return Math.round((llm + media) * 1000) / 1000;
}

function view(s) {
  const job = jobs.get(s.id);
  const { files, binaries } = listing(s.id);
  const { pending, storeToken, storePort, ...rest } = s;
  return {
    ...rest,
    files,
    binaries,
    mockups: (s.mockups || []).map((m) => ({ ...m, ...(m.error ? { status: 'failed' } : itemView(m.itemId)) })),
    images: (s.images || []).map((im) => (im.status === 'pending' ? { ...im, progress: getItem(im.itemId)?.progress } : im)),
    job: job ? { kind: job.kind, phase: job.phase, startedAt: job.startedAt, text: job.text, files: job.files, round: job.round, note: job.note, via: job.via, why: job.why, direct: !!job.direct, factor: job.factor ? Math.round(job.factor * 10) / 10 : null } : null,
    busy: !!job || !!pending,
    run: runInfo(s.id),
    cost: costOf(s),
  };
}

function cover(s) {
  const img = (s.images || []).find((i) => i.status === 'done');
  if (img) return `/api/sites/${s.id}/raw?path=${encodeURIComponent(img.path)}&v=${encodeURIComponent(img.doneAt || '')}`;
  const m = s.chosenMockup?.itemId ? itemView(s.chosenMockup.itemId) : null;
  if (m?.src) return m.src;
  return s.refs?.[0]?.value || (s.mockups || []).map((x) => itemView(x.itemId)).find((x) => x.src)?.src || '';
}

const listView = (s) => ({
  id: s.id, title: s.title, mode: s.mode, model: s.model, version: s.version || 0, createdAt: s.createdAt, updatedAt: s.updatedAt,
  busy: jobs.has(s.id), running: runInfo(s.id).status === 'running', cover: cover(s), stage: s.version ? 'site' : (s.mockups || []).length ? 'mockups' : 'new',
});

const slugOf = (s) => (s.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || `site-${s.id.slice(-6)}`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- إنشاء الموقع وطلبات التعديل (من صفحة بناء المواقع أو من المساعد الذكي) ----------
// النماذج غير Claude ليس لها طريق إلا OpenRouter: بلا مفتاحه يُرفض الطلب فوراً بدل أن يبدأ ثم يفشل
function checkKeys(model) {
  const m = modelOf(model);
  if (m.price && !getSettings().openrouterKey) throw new Error(`${m.name} يعمل عبر OpenRouter فقط — أضف مفتاح OpenRouter في الإعدادات، أو اختر نموذج Claude`);
}

async function createManagedStore(input = {}, studioPort) {
  if (input.reference) storeImage(input.reference, 'صورة التصميم');
  const logo = storeImage(input.logo, 'صورة الشعار');
  const originalLogo = input.logoOriginal ? storeImage(input.logoOriginal, 'الشعار الأصلي') : '';
  const hero = input.hero ? storeImage(input.hero, 'صورة الواجهة') : '';
  const settings = storeSettings(input.design || {}, input.title);
  settings.fieldAccess = storeData.fieldAccess(input.fieldAccess || {});
  settings.logoPlacement = input.logoPlacement === 'center' ? 'center' : 'start';
  settings.showBrandName = input.showBrandName !== false;
  const plan = Array.isArray(input.design?.navigationPlan) ? input.design.navigationPlan : [];
  const titles = new Set();
  const pages = [];
  for (const entry of plan.slice(0, 12)) {
    const title = typeof entry?.title === 'string' ? entry.title.trim().slice(0, 80) : '';
    if (!title || titles.has(title)) continue;
    titles.add(title);
    const kind = entry.kind === 'collection' ? 'collection' : 'content';
    const category = kind === 'collection' ? (typeof entry.category === 'string' && entry.category.trim().slice(0, 80) || title) : '';
    pages.push({ id: crypto.randomUUID(), title, kind, category, showInMenu: true, published: false });
  }
  const site = {
    id: uid('w_'), title: settings.name, mode: 'managed', createdAt: now(), model: DEFAULT_MODEL,
    refs: input.reference ? [{ value: input.reference, label: 'مرجع تصميم المتجر' }] : [], version: 0, versions: [],
    storeDesignVersion: STORE_DESIGN_VERSION,
    storeDraftPages: pages.map(({ id, title }) => ({ id, title })),
    storeToken: crypto.randomBytes(32).toString('hex'), storePort: studioPort,
    adminPassword: crypto.randomBytes(8).toString('hex'), messages: [],
  };
  const root = projectDir(site.id);
  fs.mkdirSync(root, { recursive: true });
  fs.cpSync(STORE_TEMPLATE, root, { recursive: true });
  const addAsset = (source, name) => {
    if (!source) return '';
    const relative = `/assets/brand/${name}${path.extname(source).toLowerCase()}`;
    const dest = path.join(root, 'public', relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(source, dest);
    return relative;
  };
  settings.logo = addAsset(logo, 'logo');
  if (originalLogo && originalLogo !== logo) addAsset(originalLogo, 'logo-original');
  settings.heroImage = addAsset(hero, 'hero');
  if (!site.refs.length && input.hero) site.refs.push({ value: input.hero, label: 'صورة المنتج' });
  fs.writeFileSync(path.join(root, 'store-config.json'), JSON.stringify(pages.length ? { settings, pages } : settings, null, 2));
  const { files } = readProject(site.id);
  const version = saveVersion(site, files, 'إنشاء متجر بلوحة إدارة المحتوى');
  site.messages.push({ role: 'assistant', at: now(), version, text: 'المتجر جاهز للمعاينة. افتح لوحة الإدارة لتضيف الصفحات والمنتجات والعروض والبانرات.' });
  persist(site);
  await startProject(site).catch((e) => console.error('[sites] run', e.message));
  return site;
}

export async function upgradeManagedDesign(id, { studioPort, fixLogo = false } = {}) {
  const site = find(id);
  if (site.mode !== 'managed') throw new Error('هذا المشروع ليس متجرًا قابلًا للتخصيص');
  if (jobs.has(id)) throw new Error('انتظر حتى ينتهي الطلب الجاري');
  const needsUpgrade = (site.storeDesignVersion || 1) < STORE_DESIGN_VERSION;
  if (!needsUpgrade && !fixLogo) return site;
  const root = projectDir(id);
  const { files } = readProject(id);
  const template = needsUpgrade ? walk(STORE_TEMPLATE) : [];
  const changes = [];
  if (template.length) {
    const baseline = readVersion(id, 1);
    for (const rel of template) {
      const update = fs.readFileSync(path.join(STORE_TEMPLATE, rel), 'utf8').replace(/\r\n/g, '\n');
      if (files.get(rel) === update) continue;
      if (files.get(rel) !== baseline.get(rel)) throw new Error(`تعديل خاص موجود في ${rel}. هذا الملف يحتاج دمجًا قبل تحديث المحرّر.`);
      changes.push({ path: rel, op: files.has(rel) ? 'update' : 'create' });
      files.set(rel, update);
    }
  }
  const configPath = path.join(root, 'store-config.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const storedPath = path.join(root, 'storage', 'store.json');
  let newLogo;
  if (fixLogo) {
    const catalog = fs.existsSync(storedPath) ? JSON.parse(fs.readFileSync(storedPath, 'utf8')) : null;
    const logo = (catalog?.settings || config.settings || config).logo;
    const publicLogo = typeof logo === 'string' && /^\/assets\/(?:[\w-]+\/)*[\w-]+\.(?:png|jpe?g|webp)$/i.test(logo);
    const uploadedLogo = typeof logo === 'string' && /^\/media\/[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(logo);
    if (!publicLogo && !uploadedLogo) throw new Error('أضف شعارًا من لوحة المتجر أولًا');
    const source = publicLogo ? path.join(root, 'public', logo) : path.join(root, 'storage', logo);
    const [prepared] = await prepareStoreLogo(source, { monochrome: false });
    if (!prepared) throw new Error('ما ظهرت خلفية بيضاء قابلة للإزالة تلقائيًا من الشعار');
    const hash = crypto.createHash('sha256').update(prepared.bytes).digest('hex').slice(0, 12);
    newLogo = { path: `/assets/brand/logo-transparent-${hash}.png`, bytes: prepared.bytes };
  }
  const running = runInfo(id).status === 'running';
  if (running) await stopSite(id);
  if (newLogo) {
    const imagePath = path.join(root, 'public', newLogo.path);
    fs.mkdirSync(path.dirname(imagePath), { recursive: true });
    fs.writeFileSync(imagePath, newLogo.bytes);
    const updates = { logo: newLogo.path, logoPlacement: 'center', showBrandName: false };
    Object.assign(config.settings || config, updates);
    files.set('store-config.json', JSON.stringify(config, null, 2));
    changes.push({ path: 'store-config.json', op: 'update' });
    if (fs.existsSync(storedPath)) {
      const catalog = JSON.parse(fs.readFileSync(storedPath, 'utf8'));
      Object.assign(catalog.settings, updates);
      const tmp = storedPath + '.design-update.tmp';
      fs.writeFileSync(tmp, JSON.stringify(catalog));
      fs.renameSync(tmp, storedPath);
    }
  }
  writeProject(id, files, changes);
  site.storeDesignVersion = STORE_DESIGN_VERSION;
  const n = saveVersion(site, files, newLogo ? 'تحديث محرّر التصميم وتجهيز الشعار' : 'تحديث محرّر التصميم');
  site.messages.push({ role: 'assistant', kind: 'manual', text: 'تم تحديث محرّر التصميم لهذا المتجر.', changes, version: n, at: now() });
  persist(site);
  if (running) await startProject(site, studioPort);
  return site;
}

export function createSite(b = {}) {
  const model = SITE_MODELS.some((m) => m.id === b.model) ? b.model : DEFAULT_MODEL;
  checkKeys(model);
  const mode = b.mode === 'images' ? 'images' : 'design';
  const brief = String(b.brief || '').trim().slice(0, 8000);
  const refs = (Array.isArray(b.refs) ? b.refs : []).filter((x) => isLocalRef(x?.value)).slice(0, 12).map((x) => ({ value: x.value, label: String(x.label || '').slice(0, 120) }));
  if (mode === 'images' && !refs.length) throw new Error('أرفق صور التصاميم أولاً');
  if (!brief && !refs.length) throw new Error('اكتب وصف الموقع');
  const via = b.via === 'assistant' ? 'assistant' : undefined;
  const s = {
    id: uid('w_'),
    title: (String(b.title || '').trim() || brief.split('\n')[0] || 'موقع جديد').slice(0, 60),
    autoTitle: !String(b.title || '').trim(),
    createdAt: now(),
    mode,
    brief,
    refs,
    assets: (Array.isArray(b.assets) ? b.assets : []).filter(isLocalRef).slice(0, 10),
    model,
    aiImages: !!b.aiImages,
    useBrand: !!b.useBrand,
    brandId: getSettings().activeBrandId || '',
    adminPassword: crypto.randomBytes(4).toString('hex'),
    version: 0,
    versions: [],
    messages: [{ role: 'user', kind: 'brief', text: brief, images: refs.map((x) => x.value), via, at: now() }],
    mockups: [],
    images: [],
  };
  fs.mkdirSync(projectDir(s.id), { recursive: true });
  persist(s);
  if (mode === 'design' && b.drawFirst) launch(s, 'mockups', (id, job) => runMockups(id, job, { count: clamp(Number(b.mockups) || 3, 2, 4) }));
  else launch(s, 'build', runTurn);
  return find(s.id);
}

// طلب تعديل بالمحادثة (أو إصلاح الأخطاء من سجل الخادم)
export function sendSiteMessage(id, b = {}) {
  const s = find(id);
  if (jobs.has(s.id)) throw new Error('الموقع مشغول بطلب آخر الآن');
  checkKeys(s.model);
  const fix = !!b.fix;
  const text = String(b.text || '').trim().slice(0, 8000);
  const images = (Array.isArray(b.images) ? b.images : []).filter(isLocalRef).slice(0, 6);
  if (!text && !images.length && !fix) throw new Error('اكتب طلبك');
  s.messages.push({ role: 'user', text: text || (fix ? '🐞 صلّح الأخطاء اللي في سجل الخادم' : ''), images, fix: fix || undefined, via: b.via === 'assistant' ? 'assistant' : undefined, at: now() });
  launch(s, fix ? 'fix' : 'edit', runTurn);
  return find(s.id);
}

// ---------- أدوات المساعد الذكي ----------
// النموذج بسعر المسار الحالي، مع تنبيه للمساعد إن كان Claude سيمر عبر OpenRouter الأغلى
async function priced(id, problems) {
  const m = await routedModel(modelOf(id), await catalog());
  if (m.route.provider === 'openrouter' && !m.route.direct) problems.push(`البرمجة تمر الآن عبر OpenRouter (${m.route.why}) — أغلى من kie.ai بحوالي ${m.route.factor}×، والتكلفة المقدّرة محسوبة على ذلك`);
  return m;
}
// أسماء مختصرة يستخدمها المساعد (أو العميل في كلامه) لكل نموذج؛ الأخص أولاً (codex قبل gpt)
const MODEL_WORDS = [
  ['fable', 'anthropic/claude-fable-5'], ['opus', 'anthropic/claude-opus-5.5'], ['sonnet', 'anthropic/claude-sonnet-5.5'], ['claude', 'anthropic/claude-fable-5'],
  ['codex', 'openai/gpt-5.3-codex'], ['astra', 'openai/gpt-6.2-astra'], ['sol', 'openai/gpt-6.2-sol'], ['terra', 'openai/gpt-6.1-terra'], ['gpt', 'openai/gpt-6.2-sol'], ['openai', 'openai/gpt-6.2-sol'],
  ['argon', 'google/gemini-4-argon'], ['neon', 'google/gemini-4-neon'], ['hydrogen', 'google/gemini-4-hydrogen'], ['gemini', 'google/gemini-4-argon'],
  ['grok', 'x-ai/grok-4.7'], ['kimi', 'moonshotai/kimi-k3.1-pro'], ['glm', 'z-ai/glm-5.4'], ['qwen', 'qwen/qwen4-max'], ['minimax', 'minimax/minimax-m4'], ['mistral', 'mistralai/mistral-large-4-0'], ['deepseek', 'deepseek/deepseek-v4.1-flash'],
];
function pickModel(v) {
  const k = String(v || '').toLowerCase().trim();
  const exact = SITE_MODELS.find((m) => m.id === v || m.name.toLowerCase() === k);
  if (exact) return exact.id;
  return MODEL_WORDS.find(([w]) => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(k))?.[1] || DEFAULT_MODEL;
}
const hasImageKey = () => !!(getSettings().kieKey || getSettings().piapiKey);

function pickSite(ref) {
  const v = String(ref || '').trim();
  const list = all();
  const s = list.find((x) => x.id === v) || list.find((x) => x.title === v) || (v && list.find((x) => x.title.includes(v)));
  if (!s) throw new Error(list.length ? 'ما لقيت هذا الموقع — اعرض قائمة المواقع لمعرفة معرّفه' : 'لا توجد مواقع بعد');
  return s;
}

// صورة من المحادثة (مرفوعة، أو من المكتبة، أو رابط عام يُنزَّل) كملف على الجهاز
async function localImage(url) {
  const v = String(url || '').trim();
  if (!v) return null;
  if (isLocalRef(v)) return isImageFile(v) && fs.existsSync(localPath(v)) ? v : null;
  const known = knownLocal(v);
  if (known) return isImageFile(known) ? known : null;
  for (const it of library()) for (const o of it.outputs || []) if (o.url === v && o.local && isImageFile(o.local) && fs.existsSync(localPath(o.local))) return o.local;
  return downloadImage(v);
}

async function localImages(urls, max, problems) {
  const out = [];
  for (const u of (Array.isArray(urls) ? urls : []).slice(0, max)) {
    try {
      const l = await localImage(u);
      if (l) out.push(l);
      else problems.push(`صورة غير مدعومة (png/jpg/webp فقط): ${String(u).slice(0, 80)}`);
    } catch (e) {
      problems.push(`تعذّر استخدام صورة: ${e.message}`);
    }
  }
  return out;
}

// صورة تصميم طويلة تُقسَّم لأجزاء مقروءة للنموذج (كما تفعل صفحة «موقع جديد» في المتصفح)
async function sliceDesign(local, label, { maxW = 1400, ratio = 1.25, overlap = 60, maxParts = 8 } = {}) {
  const file = localPath(local);
  const { width: w0, height: h0 } = probe(file);
  if (!w0 || !h0) return [{ value: local, label }];
  const scale = Math.min(1, maxW / w0);
  const W = Math.max(2, Math.round((w0 * scale) / 2) * 2);
  const H = Math.round(h0 * scale);
  const target = Math.round(W * ratio);
  const n = H <= target * 1.3 ? 1 : Math.min(maxParts, Math.ceil((H - overlap) / (target - overlap)));
  if (n === 1) return [{ value: local, label }];
  const h = Math.ceil((H + (n - 1) * overlap) / n / 2) * 2;
  const tmpDir = path.join(DATA_DIR, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const parts = [];
  for (let k = 0; k < n; k++) {
    const y = Math.max(0, Math.min(k * (h - overlap), H - h));
    const cropY = Math.round(y / scale);
    const cropH = Math.min(h0 - cropY, Math.round(h / scale));
    const tmp = path.join(tmpDir, `${uid('cut_')}.jpg`);
    try {
      await runFfmpeg(['-i', file, '-filter_complex', `color=white:s=${W}x${h}[bg];[0:v]crop=${w0}:${cropH}:0:${cropY},scale=${W}:${h}[fg];[bg][fg]overlay=shortest=1`, '-frames:v', '1', '-q:v', '3', tmp]);
      const { local: part } = await uploadDataUrl(`data:image/jpeg;base64,${fs.readFileSync(tmp).toString('base64')}`, 'design.jpg', true);
      parts.push({ value: part, label: `${label} (part ${k + 1} of ${n})` });
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  return parts;
}

export async function assistantBuild(a = {}) {
  const st = getSettings();
  if (!st.kieKey && !st.openrouterKey) throw new Error('بناء المواقع يحتاج مفتاح kie.ai أو OpenRouter في الإعدادات');
  const problems = [];
  const designs = await localImages(a.design_image_urls, 12, problems);
  if (a.design_image_urls?.length && !designs.length) throw new Error(`تعذّر استخدام صور التصاميم — ${problems.join(' · ')}`);
  const labels = Array.isArray(a.design_labels) ? a.design_labels : [];
  let refs = [];
  for (const [i, local] of designs.entries()) refs.push(...(await sliceDesign(local, String(labels[i] || `تصميم ${i + 1}`).trim().slice(0, 40))));
  if (refs.length > 12) {
    problems.push(`صور التصاميم صارت ${refs.length} جزءاً بعد تقسيم الصفحات الطويلة — أُخذت أول 12`);
    refs = refs.slice(0, 12);
  }
  const assets = await localImages(a.asset_image_urls, 10, problems);
  const imageKey = hasImageKey();
  const drawFirst = !!a.draw_designs_first && !refs.length;
  if (drawFirst && !imageKey) throw new Error('رسم التصاميم أولاً يحتاج مفتاح kie.ai أو PiAPI في الإعدادات');
  const aiImages = a.ai_images !== false && imageKey;
  if (a.ai_images !== false && !imageKey) problems.push('الصور المولّدة للموقع أُطفئت لأنها تحتاج مفتاح kie.ai أو PiAPI');
  const s = createSite({ mode: refs.length ? 'images' : 'design', brief: a.brief, title: a.title, refs, assets, model: pickModel(a.model), aiImages, useBrand: !!a.use_brand && !!st.activeBrandId, drawFirst, mockups: a.designs_count, via: 'assistant' });
  const m = await priced(s.model, problems);
  return {
    site: {
      id: s.id,
      title: s.title,
      model: m.name,
      stage: drawFirst ? 'drawing design directions now — the user picks one in the «بناء المواقع» page, then it gets coded' : 'building now (usually 2–6 minutes)',
      design_images: refs.length,
      asset_images: assets.length,
      ai_images: s.aiImages,
      brand: s.useBrand,
      estimated_cost_usd: m.newUsd,
    },
    warnings: problems,
  };
}

export async function assistantEdit(a = {}) {
  const s = pickSite(a.site_id);
  if (!s.version && (s.mockups || []).length && !s.chosenMockup && !jobs.has(s.id)) throw new Error('الموقع ينتظر اختيار تصميم من التصاميم المرسومة — اختره من صفحة «بناء المواقع» أولاً');
  const problems = [];
  const images = await localImages(a.image_urls, 6, problems);
  const out = sendSiteMessage(s.id, { text: a.request, images, fix: !!a.fix_errors, via: 'assistant' });
  const m = await priced(out.model, problems);
  const stage = a.fix_errors ? 'fixing the server errors now' : out.version ? 'editing now (usually 1–3 minutes)' : 'building now (usually 2–6 minutes)';
  return { site: { id: out.id, title: out.title, model: m.name, stage, estimated_cost_usd: out.version ? m.editUsd : m.newUsd }, warnings: problems };
}

export function assistantList() {
  return {
    sites: all().slice(0, 30).map((s) => {
      const job = jobs.get(s.id);
      const r = runInfo(s.id);
      const last = s.messages.findLast((m) => m.role === 'assistant');
      const status = job
        ? job.kind === 'mockups' ? 'drawing design directions now' : s.version ? 'editing now' : 'building now'
        : !s.version
          ? (s.mockups || []).length ? 'waiting for the user to pick a drawn design' : last?.error ? `build failed: ${last.error}` : 'not built yet'
          : r.status === 'crashed' ? `server crashed: ${r.error || ''}` : r.status === 'running' ? 'ready and running' : 'ready (server stopped)';
      return {
        id: s.id,
        title: s.title,
        status,
        version: s.version || 0,
        model: modelOf(s.model).name,
        preview_url: r.status === 'running' ? `http://localhost:${r.port}/` : '',
        last_reply: last && !last.error ? String(last.text || '').slice(0, 300) : '',
        cost_usd: costOf(s),
        updated_at: s.updatedAt,
      };
    }),
  };
}

// ---------- الواجهة البرمجية ----------
export function sitesRouter(h) {
  const r = express.Router();

  r.get('/models', h(async (req, res) => res.json({ models: await siteModels(), defaultModel: DEFAULT_MODEL })));
  r.get('/', (req, res) => res.json(all().map(listView)));

  r.post('/', h(async (req, res) => res.json(view(createSite(req.body)))));
  r.post('/store-designs', h(async (req, res) => res.json(await proposeStoreDesigns(req.body))));
  r.get('/store-preview/:file', h(async (req, res) => {
    if (!STORE_PREVIEW_FILES.has(req.params.file)) return res.sendStatus(404);
    res.set('Cache-Control', 'no-store');
    res.sendFile(path.join(STORE_TEMPLATE, 'public', req.params.file));
  }));
  r.post('/store-logo/prepare', h(async (req, res) => {
    res.json({ variants: await preparedLogoRefs(storeImage(req.body?.logo, 'صورة الشعار')) });
  }));
  r.post('/store-logo/redesign', h(async (req, res) => {
    const body = req.body || {};
    storeImage(body.logo, 'صورة الشعار');
    const direction = typeof body.request === 'string' ? body.request.trim().slice(0, 800) : '';
    const item = await runRole('edit', {
      prompt: `Professional brand logo exploration from the supplied original. Keep the exact brand wording and recognizable symbol unless the requested direction explicitly changes them. Center a single clean mark on a flat pure white field with plenty of margin. No shadows or mockups. Direction: ${direction || 'simplify balance and refine the silhouette for a web header'}.`,
      aspect_ratio: '1:1', images: [body.logo], image: body.logo,
    }, null, { title: 'اقتراح شعار للمتجر', meta: { studioStoreLogo: true } });
    res.json({ id: item.id });
  }));
  r.get('/store-logo/:id', h(async (req, res) => {
    const item = getItem(req.params.id);
    if (!item?.meta?.studioStoreLogo) return res.sendStatus(404);
    const state = itemView(item.id);
    res.json({ ...state, src: isLocalRef(state.src) ? state.src : '' });
  }));
  r.post('/managed-store', h(async (req, res) => res.json(view(await createManagedStore(req.body, req.socket.localPort)))));
  r.post('/:id/upgrade-design', h(async (req, res) => res.json(view(await upgradeManagedDesign(req.params.id, { studioPort: req.socket.localPort })))));
  r.post('/:id/store-ai', h(async (req, res) => {
    const s = all().find((site) => site.id === req.params.id && site.mode === 'managed');
    const expected = s?.storeToken;
    const token = (req.get('authorization') || '').match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
    if (!expected || !token || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token))) {
      return res.status(403).json({ error: 'صلاحية الذكاء الاصطناعي غير متوفرة لهذا الموقع' });
    }
    res.json(await handleStoreAI(s.id, req.body));
  }));

  r.get('/:id', h(async (req, res) => res.json(view(find(req.params.id)))));

  r.put('/:id', h(async (req, res) => {
    const s = find(req.params.id);
    const b = req.body || {};
    if (typeof b.title === 'string' && b.title.trim()) Object.assign(s, { title: b.title.trim().slice(0, 80), autoTitle: false });
    if (SITE_MODELS.some((m) => m.id === b.model)) {
      checkKeys(b.model);
      s.model = b.model;
    }
    if (typeof b.aiImages === 'boolean') s.aiImages = b.aiImages;
    persist(s);
    res.json(view(s));
  }));

  r.delete('/:id', h(async (req, res) => {
    const id = req.params.id;
    find(id);
    jobs.get(id)?.ctrl.abort();
    await stopSite(id);
    fs.rmSync(path.join(SITES_DIR, id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    save('sites', all().filter((x) => x.id !== id));
    res.json({ ok: true });
  }));

  // طلب تعديل بالمحادثة (أو إصلاح الأخطاء من سجل الخادم)
  r.post('/:id/message', h(async (req, res) => res.json(view(sendSiteMessage(req.params.id, req.body)))));

  // اختيار تصميم من التصاميم المرسومة (أو البرمجة بدونها) ثم البناء
  r.post('/:id/choose', h(async (req, res) => {
    const s = find(req.params.id);
    if (jobs.has(s.id)) throw new Error('الموقع مشغول بطلب آخر الآن');
    checkKeys(s.model);
    const note = String(req.body.text || '').trim().slice(0, 4000);
    let label = '⚡ ابرمجه بدون تصميم مرسوم';
    if (req.body.mockupId) {
      const m = (s.mockups || []).find((x) => x.id === req.body.mockupId);
      const it = m && itemView(m.itemId);
      if (!it?.src || it.status !== 'completed') throw new Error('التصميم لم يكتمل رسمه بعد');
      const o = getItem(m.itemId).outputs.find((x) => x.type === 'image') || getItem(m.itemId).outputs[0];
      if (!o?.local) throw new Error('صورة التصميم غير محفوظة على الجهاز');
      s.chosenMockup = { id: m.id, itemId: m.itemId, name: m.name, local: o.local };
      label = `✓ اخترت تصميم «${m.name}»`;
    } else s.chosenMockup = null;
    s.messages.push({ role: 'user', kind: 'choose', text: note ? `${label}\n${note}` : label, note, images: s.chosenMockup ? [s.chosenMockup.local] : [], at: now() });
    launch(s, 'build', runTurn);
    res.json(view(find(s.id)));
  }));

  r.post('/:id/mockups', h(async (req, res) => {
    const s = find(req.params.id);
    const note = String(req.body.text || '').trim().slice(0, 4000);
    s.messages.push({ role: 'user', kind: 'mockups', text: note ? `🎨 ارسم تصاميم غيرها\n${note}` : '🎨 ارسم تصاميم غيرها', note, at: now() });
    launch(s, 'mockups', (id, job) => runMockups(id, job, { count: clamp(Number(req.body.count) || 3, 2, 4), note }));
    res.json(view(find(s.id)));
  }));

  r.post('/:id/stop', h(async (req, res) => {
    const s = find(req.params.id);
    jobs.get(s.id)?.ctrl.abort();
    res.json(view(s));
  }));

  // إعادة آخر طلب فشل أو انقطع
  r.post('/:id/retry', h(async (req, res) => {
    const s = find(req.params.id);
    const lastAssistant = s.messages.findLast((m) => m.role === 'assistant');
    const lastUser = s.messages.findLast((m) => m.role === 'user');
    if (lastAssistant?.kind === 'mockups' && lastAssistant.error) launch(s, 'mockups', (id, job) => runMockups(id, job, { note: lastUser?.note || '' }));
    else {
      checkKeys(s.model);
      launch(s, s.version ? (lastUser?.fix ? 'fix' : 'edit') : 'build', runTurn);
    }
    res.json(view(find(s.id)));
  }));

  r.get('/:id/file', h(async (req, res) => {
    const s = find(req.params.id);
    const p = safePath(req.query.path);
    const abs = inside(s.id, p);
    if (!fs.existsSync(abs)) throw new Error('الملف غير موجود');
    res.json({ path: p, content: fs.readFileSync(abs, 'utf8') });
  }));

  // تعديل يدوي من محرر الكود (بلا تكلفة) — نسخة جديدة
  r.put('/:id/file', h(async (req, res) => {
    const s = find(req.params.id);
    if (jobs.has(s.id)) throw new Error('انتظر حتى ينتهي الطلب الجاري');
    const p = safePath(req.body.path);
    const content = String(req.body.content ?? '');
    if (content.length > 1_000_000) throw new Error('الملف كبير جداً');
    const { files } = readProject(s.id);
    const changes = [{ path: p, op: files.has(p) ? 'update' : 'create' }];
    files.set(p, content.replace(/\r\n/g, '\n'));
    writeProject(s.id, files, changes);
    const n = saveVersion(s, files, `✏️ تعديل يدوي: ${p}`);
    s.messages.push({ role: 'assistant', kind: 'manual', at: now(), text: `حفظت تعديلك اليدوي على ${p} (النسخة ${n}).`, changes, version: n });
    persist(s);
    if (!p.startsWith('public/') && runInfo(s.id).status === 'running') await startProject(s, req.socket.localPort);
    res.json(view(s));
  }));

  // استرجاع نسخة سابقة كنسخة جديدة (لا يُحذف شيء من السجل)
  r.post('/:id/restore', h(async (req, res) => {
    const s = find(req.params.id);
    if (jobs.has(s.id)) throw new Error('انتظر حتى ينتهي الطلب الجاري');
    const n = Number(req.body.n);
    const target = readVersion(s.id, n);
    const { files } = readProject(s.id);
    const changes = [];
    for (const [p, c] of target) if (files.get(p) !== c) changes.push({ path: p, op: files.has(p) ? 'update' : 'create' });
    for (const p of files.keys()) if (!target.has(p)) changes.push({ path: p, op: 'delete' });
    writeProject(s.id, target, changes);
    const v = saveVersion(s, target, `↩️ استرجاع النسخة ${n}`);
    s.messages.push({ role: 'assistant', kind: 'restore', at: now(), text: `رجّعت الموقع لما كان عليه في النسخة ${n} (صارت النسخة ${v}).`, changes, version: v });
    persist(s);
    if (runInfo(s.id).status === 'running' && changes.some((c) => !c.path.startsWith('public/'))) await startProject(s, req.socket.localPort);
    res.json(view(s));
  }));

  r.post('/:id/run', h(async (req, res) => {
    const s = find(req.params.id);
    if (!walk(projectDir(s.id)).length) throw new Error('لا توجد ملفات لتشغيلها بعد');
    await startProject(s, req.socket.localPort);
    res.json(view(s));
  }));

  r.post('/:id/run/stop', h(async (req, res) => {
    const s = find(req.params.id);
    await stopSite(s.id);
    res.json(view(s));
  }));

  // صور المشروع فقط (لا تُخدم صفحات الموقع من أصل الاستوديو)
  r.get('/:id/raw', h(async (req, res) => {
    const s = find(req.params.id);
    const p = safePath(req.query.path, { image: true });
    const abs = inside(s.id, p);
    if (!fs.existsSync(abs)) return res.status(404).end();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(abs);
  }));

  r.get('/:id/download', h(async (req, res) => {
    const s = find(req.params.id);
    const root = projectDir(s.id);
    const slug = slugOf(s);
    const paths = walk(root);
    const storeFile = 'storage/store.json';
    if (s.mode === 'managed') {
      if (fs.existsSync(path.join(root, storeFile))) paths.push(storeFile);
      for (const file of walk(path.join(root, 'storage/media'))) {
        if (/^[a-f0-9]{64}\.(jpg|png|webp)$/.test(file)) paths.push(`storage/media/${file}`);
      }
      const bytes = paths.reduce((total, p) => total + fs.statSync(path.join(root, p)).size, 0);
      if (bytes > 200 * 1024 * 1024) throw new Error('ملفات المتجر تتجاوز حجم التنزيل عبر ZIP. افتح مجلد المشروع وانسخ مجلد المتجر مع ملفاته.');
    }
    const entries = paths.map((p) => {
      const abs = path.join(root, p);
      let data = fs.readFileSync(abs);
      if (s.mode === 'managed' && p === storeFile) data = Buffer.from(JSON.stringify({ ...JSON.parse(data), imageJobs: {} }));
      return { name: `${slug}/${p}`, data, date: fs.statSync(abs).mtime };
    });
    if (!entries.length) throw new Error('لا توجد ملفات بعد');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}.zip"; filename*=UTF-8''${encodeURIComponent(`${s.title}.zip`)}`);
    res.end(zip(entries));
  }));

  r.post('/:id/open', h(async (req, res) => {
    const s = find(req.params.id);
    const dir = projectDir(s.id);
    fs.mkdirSync(dir, { recursive: true });
    const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    spawn(cmd, [dir], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    res.json({ ok: true, dir });
  }));

  return r;
}
