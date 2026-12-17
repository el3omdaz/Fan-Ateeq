// المخرج الذكي: يحوّل فكرة المستخدم (وصوره المرقّمة) إلى خطة مشاهد، يرسم لها ستوري بورد (لوحة لكل مشهد)
// يراجعه المستخدم، ثم ينفذها مشهداً مشهداً: لوحة البداية ← الحوار (صوت عربي) ← الفيديو ← مزامنة الشفاه،
// مع استمرارية بين المشاهد (كل مشهد يمكن أن يبدأ من آخر لقطة في المشهد السابق)، ثم يُجمع الإعلان في المونتاج.
// كل خطوة مدفوعة تُحفظ مع بصمة مدخلاتها («نقطة حفظ»): عند الاستكمال أو بعد إعادة تشغيل التطبيق أو تعديل جزء
// من المشهد يُعاد استخدام ما لم تتغير مدخلاته، فلا يُدفع ثمن التوليد نفسه مرتين.
// ولكل مشهد محادثة «ناقش المخرج» (director-chat.js) تنتج مقترح تعديل يعيد تنفيذ الجزء المتأثر فقط، مع حفظ النسخة السابقة.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { save, uid, getSettings, UPLOAD_DIR } from './store.js';
import { brandContext } from './prompts.js';
import { allFamilies, runMode, runRole } from './catalog.js';
import { getItem, refreshItem } from './piapi.js';
import { localPath, isLocalRef, uploadLocal, canHost } from './upload.js';
import { FAMILIES } from './models.js';
import { chooseProvider, providerName } from './router.js';
import { probe } from './montage.js';
import { speakToLibrary } from './voice.js';
import { all, persist, find, sleep, clamp, now, round2, POLL_MS, StopSignal, runFfmpeg, sigOf, SPEC_KEYS, pick, boardPrompt, needsBoard, boardSig, voiceSig, endValue, applyChanges } from './director-core.js';
import { planShots } from './director-plan.js';
import { discussShot } from './director-chat.js';
import { briefTurn } from './director-brief.js';

const KLING_ASPECTS = ['16:9', '9:16', '1:1'];
// تكلفة تقريبية للوحة ستوري بورد واحدة (صورة)
const BOARD_USD = 0.05;

// الإنتاجات الجارية الآن، والمطلوب إيقافها، ومحادثات المشاهد التي ينتظر ردّها
const running = new Set();
const stops = new Set();
const chatBusy = new Set();
const checkStop = (pid) => {
  if (pid && stops.has(pid)) throw new StopSignal();
};
const launch = (job) => job.catch((e) => console.error('[director]', e.message));
const gateOn = (p) => p.gates?.board !== false;
const idleStatus = (p) => (p.shots.every((s) => s.state?.status === 'done') ? 'ready' : 'planned');
const shotIndex = (p, sid) => {
  const i = p.shots.findIndex((s) => s.id === sid);
  if (i < 0) throw new Error('المشهد غير موجود');
  return i;
};

// ---------- التكلفة ----------
// بدائل كل خطوة بالترتيب الذي يجربه المخرج (kie.ai أولاً، و PiAPI عند الحاجة)
const TALK_CHAIN = ['kling-avatar/avatar', 'omnihuman/omni', 'infinitalk/talk'];
const LIPSYNC_CHAIN = (force) => (force === 'piapi' ? ['kling-lipsync/lipsync', 'volc-lipsync/lipsync'] : ['volc-lipsync/lipsync', 'kling-lipsync/lipsync']);

// أول بديل له مزوّد متاح، مع سعره
function firstRoute(chain, values, force) {
  let first = null;
  for (const ref of chain) {
    const [fid, mid] = ref.split('/');
    const r = stepRoute(fid, mid, values, force);
    if (r.provider) return r;
    first ??= r;
  }
  return first || { usd: null, provider: '' };
}

// مزوّد خطوة وسعرها كما سيختارهما الموجّه فعلاً
function stepRoute(fid, mid, values, force) {
  const fam = FAMILIES.find((f) => f.id === fid);
  const mode = fam?.modes.find((m) => m.id === mid);
  const r = mode ? chooseProvider(fam, mode, values, { force }) : null;
  if (r?.chosen) return { usd: r.chosen.usd ?? null, provider: r.chosen.provider };
  // لا مزوّد متاح الآن (مفتاح/رصيد/عطل): نعرض السعر المتوقع وننبّه
  return { usd: r?.options.find((o) => o.usd != null)?.usd ?? null, provider: '' };
}

const shotForce = (s) => (s.provider && s.provider !== 'auto' ? s.provider : undefined);

// خطوات مشهد واحد وأسعارها التقريبية
function shotCost(p, s) {
  const hostable = canHost();
  const q = p.quality === 'high' ? 'pro' : 'std';
  const force = shotForce(s);
  const talking = s.kind === 'talking' && s.dialogue && hostable;
  const video = talking
    ? firstRoute(TALK_CHAIN, { image_url: 'x', local_dubbing_url: 'x', audio_url: 'x', mode: q, _audioSeconds: s.duration }, force)
    : stepRoute('kling', 'i2v', { version: '3.0', image_url: 'x', image_tail_url: s.end ? 'x' : '', duration_a: s.duration, mode: q }, force);
  const lipsync = s.dialogue && !talking && hostable ? firstRoute(LIPSYNC_CHAIN(force), { video_url: 'x', audio_url: 'x', local_dubbing_url: 'x', _audioSeconds: s.duration, _videoSeconds: s.duration }, force) : null;
  return {
    video,
    lipsync,
    board: needsBoard(s) ? BOARD_USD : 0,
    voice: s.dialogue ? 0.002 : 0,
    rehost: hostable ? 0 : 0.004 * ((s.start.from !== 'generate' ? 1 : 0) + (s.end ? 1 : 0)),
  };
}

// التكلفة التقريبية للخطة (لعرضها قبل البدء) مع المزوّد المتوقع لكل مشهد، وما بقي منها
export function estimate(p) {
  let total = 0;
  let remaining = 0;
  let boardsDue = 0;
  const byProvider = {};
  const perShot = [];
  const perShotProvider = [];
  let noProvider = false;
  for (const s of p.shots) {
    const c = shotCost(p, s);
    const steps = [c.video, c.lipsync].filter(Boolean);
    let usd = c.board + c.voice + c.rehost;
    for (const st of steps) {
      usd += st.usd ?? 0;
      if (st.provider) byProvider[st.provider] = (byProvider[st.provider] || 0) + (st.usd ?? 0);
    }
    total += usd;
    perShot.push(round2(usd));
    perShotProvider.push(steps[0].provider);
    if (steps.some((st) => !st.provider)) noProvider = true;
    if (s.state?.status !== 'done') {
      const due = c.board && !boardReady(p, s) ? c.board : 0;
      boardsDue += due;
      remaining += usd - c.board + due;
    }
  }
  if (p.music) {
    total += 0.05;
    if (!p.musicItemId) remaining += 0.05;
  }
  for (const k of Object.keys(byProvider)) byProvider[k] = round2(byProvider[k]);
  return { total: round2(total), remaining: round2(remaining), boards: round2(boardsDue), perShot, perShotProvider, byProvider, lipsync: canHost(), noProvider };
}

// ---------- التخطيط ----------
export async function createProduction({ brief, refs = [], aspect = '16:9', duration = 20, quality = 'standard', dialect = 'سعودية/خليجية', voiceGender = 'female', storyboard = true }) {
  if (!brief?.trim()) throw new Error('اكتب فكرة الإعلان');
  const opts = { aspect: KLING_ASPECTS.includes(aspect) ? aspect : '16:9', duration: clamp(Number(duration) || 20, 5, 90), quality, dialect, voiceGender, brand: brandContext() };
  const refList = refs.filter(Boolean).slice(0, 10).map((value, i) => ({ value, label: `الصورة ${i + 1}` }));
  const id = uid('pr');
  const plan = await planShots({ brief, refList, opts, ref: id });
  const p = {
    id,
    brief,
    refs: refList,
    aspect: opts.aspect,
    duration: opts.duration,
    quality,
    dialect,
    brandId: getSettings().activeBrandId || '',
    ...plan,
    // بوابة الستوري بورد: لا يبدأ تصوير الفيديو من لوحة لم يرها العميل
    gates: { board: true },
    status: 'planned',
    createdAt: now(),
  };
  p.estimate = estimate(p);
  persist(p);
  // المخرج يرسم الستوري بورد مباشرة بعد الخطة (صور فقط) ليراجعه العميل قبل الفيديو
  if (storyboard !== false) launch(runBoards(p.id));
  return p;
}

// ---------- أدوات التنفيذ ----------
async function waitItem(id, timeoutMs = 25 * 60000, pid = null) {
  let t0 = Date.now();
  let tries = 0;
  for (;;) {
    const it = getItem(id);
    if (!it) throw new Error('عنصر التوليد غير موجود');
    if (it.status === 'completed') return it;
    if (it.status === 'failed') throw new Error(it.error || 'فشل التوليد');
    // الإيقاف لا يلغي المهمة عند المزوّد: تبقى في نقطة الحفظ ويُكمل انتظارها عند الاستكمال
    checkStop(pid);
    if ((it.attempts?.length || 0) !== tries) {
      tries = it.attempts.length;
      t0 = Date.now();
    }
    if (Date.now() - t0 > timeoutMs) throw new Error('انتهت مهلة انتظار التوليد');
    await refreshItem(it).catch(() => {});
    await sleep(POLL_MS);
  }
}

// عنصر مكتبة مكتمل وله ناتج
const itemOk = (id) => {
  const it = id && getItem(id);
  return it?.status === 'completed' && it.outputs?.length ? it : null;
};

// مرجع الناتج: رابطه العام إن وُجد وإلا مساره المحلي (المحرك يتكفل بالباقي)
const outRef = (it, type) => {
  const o = it.outputs.find((x) => x.type === type) || it.outputs[0];
  return o?.url || o?.local || null;
};
const outSrc = (it, type) => {
  const o = it?.outputs?.find((x) => x.type === type) || it?.outputs?.[0];
  return o?.local || o?.url || '';
};

// مدة فيديو محفوظ محلياً (غير المحفوظ نعدّه كافياً)
function videoSeconds(item) {
  const o = item.outputs.find((x) => x.type === 'video') || item.outputs[0];
  if (!o?.local || !fs.existsSync(localPath(o.local))) return Infinity;
  return probe(localPath(o.local)).duration || Infinity;
}

// آخر لقطة من فيديو المشهد السابق (للاستمرارية)
async function lastFrame(videoItem, tag) {
  const o = videoItem.outputs.find((x) => x.type === 'video') || videoItem.outputs[0];
  if (!o?.local) throw new Error('فيديو المشهد السابق غير محفوظ محلياً');
  const name = `frame_${tag}_${Date.now().toString(36)}.jpg`;
  await runFfmpeg(['-sseof', '-0.2', '-i', localPath(o.local), '-frames:v', '1', '-q:v', '2', path.join(UPLOAD_DIR, name)]);
  return `/uploads/${name}`;
}

// أين نُفّذت الخطوة ولماذا (يظهر تحت المشهد)
function routeNote(label, it) {
  if (!it?.route) return '';
  const moved = it.attempts?.length ? ` (بعد فشل ${it.attempts.map((a) => providerName(a.provider)).join(' و')})` : '';
  return `${label} عبر ${providerName(it.source)}${moved} — ${it.route.reason}`;
}

// المخرج يجرب البدائل بالترتيب: يتخطى ما لا مزوّد متاح له، وإن فشل بديل ينتقل للتالي
async function runChain(chain, opts, onStart, pid) {
  const errors = [];
  for (const [ref, values] of chain) {
    const [fid, mid] = ref.split('/');
    const { fam, mode } = await famMode(fid, mid);
    if (!chooseProvider(fam, mode, values, { force: opts.forceProvider })?.chosen) continue;
    try {
      const it = await runMode(fam, mode, values, opts);
      onStart(it);
      return await waitItem(it.id, undefined, pid);
    } catch (e) {
      if (e.stop) throw e;
      errors.push(`${fam.name}: ${e.message}`);
    }
  }
  throw new Error(errors.join(' · ') || 'لا يوجد نموذج متاح لهذه الخطوة — أضف مفتاح kie.ai أو PiAPI');
}

// صوت الحوار ممدوداً بصمت حتى طول فيديو المشهد (مزامنة kie.ai تقص الناتج على طول الصوت)
async function paddedVoice(voiceLocal, videoItem) {
  const o = videoItem.outputs.find((x) => x.type === 'video') || videoItem.outputs[0];
  const secs = o?.local ? probe(localPath(o.local)).duration : 0;
  if (!secs) throw new Error('مدة الفيديو غير معروفة');
  const name = `pad_${uid()}.mp3`;
  await runFfmpeg(['-i', localPath(voiceLocal), '-af', `apad=whole_dur=${secs.toFixed(2)}`, '-ar', '44100', '-b:a', '128k', path.join(UPLOAD_DIR, name)]);
  return { url: await uploadLocal(`/uploads/${name}`), secs };
}

async function famMode(fid, mid) {
  const fam = (await allFamilies()).find((f) => f.id === fid);
  const mode = fam?.modes.find((m) => m.id === mid);
  if (!mode) throw new Error(`النموذج ${fid}/${mid} غير متاح`);
  return { fam, mode };
}

// تنفيذ عدة مهام بتوازٍ محدود؛ الإيقاف يمنع بدء مهام جديدة ثم يُرفع بعد استقرار الجارية
async function pool(items, size, fn) {
  const queue = [...items];
  let stop = null;
  await Promise.all(
    Array.from({ length: Math.min(size, queue.length) }, async () => {
      while (queue.length && !stop) {
        const x = queue.shift();
        try {
          await fn(x);
        } catch (e) {
          stop ||= e;
        }
      }
    })
  );
  if (stop) throw stop;
}

// ---------- الستوري بورد ----------
// لكل مشهد لوحة تُظهر لقطته الأولى: صورة العميل إن بدأ منها، وإلا لوحة تُرسم من وصف اللقطة (frame).
// لوحة المشهد الذي «يُولَّد» هي نفسها صورة بدايته الفعلية؛ ولوحة المشهد الذي يكمل من سابقه معاينة فقط.

// هل لوحة المشهد مرسومة ومطابقة لوصفه الحالي
export function boardReady(p, s) {
  if (!needsBoard(s)) return true;
  return !!(s.board?.itemId && s.board.sig === boardSig(p, s) && itemOk(s.board.itemId));
}

// مطابقة حالة اللوحة مع عنصرها في المكتبة (قد يكتمل في الخلفية بعد إيقاف أو إعادة تشغيل)
function reconcileBoard(p, s) {
  const b = s.board;
  if (!b || b.status !== 'running') return false;
  const it = b.itemId && getItem(b.itemId);
  if (it?.status === 'completed') b.status = 'done';
  else if (it?.status === 'failed') Object.assign(b, { status: 'failed', error: it.error || 'فشل رسم اللوحة' });
  else if (!it && !running.has(p.id)) Object.assign(b, { status: 'failed', error: 'توقف رسم اللوحة قبل إرسالها — أعد رسمها' });
  else return false;
  return true;
}

// إنتاج أقدم من الستوري بورد: صورة البداية التي وُلّدت للمشهد وقتها هي لوحته (بلا رسم جديد ولا تكلفة)
function adoptStill(p, s) {
  if (s.board || s.start?.from !== 'generate' || !itemOk(s.state?.stillItemId)) return false;
  s.board = { status: 'done', sig: boardSig(p, s), prompt: boardPrompt(s), itemId: s.state.stillItemId, error: '', at: s.state.startedAt || now() };
  return true;
}

// ما تعرضه الواجهة عن لوحة المشهد
function boardView(p, s) {
  if (!needsBoard(s)) return { kind: 'ref', status: 'done', src: p.refs[s.start.index - 1]?.value || '' };
  const kind = s.start.from === 'previous' ? 'preview' : 'frame';
  const history = (s.boards || []).map((h) => ({ itemId: h.itemId, src: outSrc(itemOk(h.itemId), 'image'), at: h.at })).filter((h) => h.src);
  const b = s.board;
  if (!b) return { kind, status: 'none', src: '', history };
  const src = outSrc(itemOk(b.itemId), 'image');
  // لوحة حُذف ملفها من المكتبة تُعرض كأنها لم تُرسم
  if (b.status === 'done' && !src) return { kind, status: 'none', src: '', history };
  return { kind, status: b.status, src, itemId: b.itemId || '', error: b.error || '', stale: b.status === 'done' && b.sig !== boardSig(p, s), history };
}

const ANCHOR_NOTE = 'Use the reference image only to keep the same characters, wardrobe, product design, art direction and color grade. Create a NEW frame with this composition:';

// مدخلات رسم اللوحة: صور العميل المرجعية إن وُجدت، وإلا أول لوحة مرسومة تصير مرجعاً لما بعدها ليثبت الأسلوب والشخصيات
function boardInputs(p, i) {
  const prompt = boardPrompt(p.shots[i]);
  const refs = p.refs.map((r) => r.value);
  if (refs.length) return { role: 'edit', params: { prompt, images: refs, image: refs[0], aspect_ratio: p.aspect } };
  const anchor = p.shots.slice(0, i).map((s) => needsBoard(s) && itemOk(s.board?.itemId)).find(Boolean);
  if (anchor) {
    const a = outRef(anchor, 'image');
    return { role: 'edit', params: { prompt: `${ANCHOR_NOTE} ${prompt}`, images: [a], image: a, aspect_ratio: p.aspect } };
  }
  return { role: 't2i', params: { prompt, images: [], image: undefined, aspect_ratio: p.aspect } };
}

// رسم لوحة مشهد (أو إعادة استخدام المطابقة لوصفه الحالي)؛ اللوحة السابقة تبقى في السجل ويمكن استرجاعها
async function drawBoard(p, i, { force = false } = {}) {
  const s = p.shots[i];
  const sig = boardSig(p, s);
  let b = s.board;
  // لوحة مطابقة للوصف الحالي: الجاهزة تُستخدم كما هي، والجارية عند المزوّد يُكمل انتظارها بلا طلب جديد
  if (!force && b?.itemId && b.sig === sig) {
    const it = getItem(b.itemId);
    if (it && it.status !== 'failed') {
      try {
        const done = await waitItem(it.id, 10 * 60000, p.id);
        if (b.status !== 'done') {
          Object.assign(b, { status: 'done', error: '' });
          persist(p);
        }
        return done;
      } catch (e) {
        if (e.stop) throw e;
      }
    }
  }
  if (itemOk(b?.itemId)) s.boards = [{ itemId: b.itemId, sig: b.sig, prompt: b.prompt || '', at: b.at }, ...(s.boards || []).filter((h) => h.itemId !== b.itemId)].slice(0, 8);
  b = s.board = { status: 'running', sig, prompt: boardPrompt(s), itemId: '', error: '', at: now() };
  persist(p);
  try {
    const { role, params } = boardInputs(p, i);
    const still = await runRole(role, params, null, { title: `${p.title} · لوحة ${i + 1}`, meta: { productionId: p.id, shotId: s.id, category: 'image', board: true }, forceProvider: shotForce(s) });
    b.itemId = still.id;
    persist(p);
    const done = await waitItem(still.id, 10 * 60000, p.id);
    b.status = 'done';
    persist(p);
    return done;
  } catch (e) {
    // عند الإيقاف تبقى اللوحة الجارية عند المزوّد وتُلتقط لاحقاً
    if (e.stop) throw e;
    Object.assign(b, { status: 'failed', error: e.message });
    persist(p);
    throw e;
  }
}

// رسم الستوري بورد: كل اللوحات الناقصة أو التي تغيّر وصفها، أو لوحة مشهد واحد
async function runBoards(id, { only = null, force = false } = {}) {
  if (running.has(id)) throw new Error('الإنتاج قيد التنفيذ بالفعل');
  running.add(id);
  const p = find(id);
  p.status = 'running';
  p.stage = 'board';
  p.error = '';
  persist(p);
  try {
    const targets = (only != null ? [only] : p.shots.map((_, i) => i)).filter((i) => {
      const s = p.shots[i];
      if (!needsBoard(s)) return false;
      return only != null || (s.state?.status !== 'done' && (force || !boardReady(p, s)));
    });
    const errors = [];
    const draw = async (i) => {
      try {
        await drawBoard(p, i, { force });
      } catch (e) {
        if (e.stop) throw e;
        errors.push(`اللوحة ${i + 1}: ${e.message}`);
      }
    };
    // بلا صور مرجعية: اللوحة الأولى تُرسم وحدها لتصير مرجعاً لباقي اللوحات
    if (!p.refs.length && targets.length > 1 && boardInputs(p, targets[0]).role === 't2i') await draw(targets.shift());
    await pool(targets, 3, draw);
    p.status = idleStatus(p);
    p.error = errors.join(' · ');
  } catch (e) {
    p.status = e.stop ? 'paused' : idleStatus(p);
    if (!e.stop) p.error = e.message;
  } finally {
    running.delete(id);
    stops.delete(id);
    persist(p);
  }
}

// ---------- تصوير المشاهد ----------
// بداية المشهد كما تدخل بصمة الفيديو: صورة العميل، أو فيديو المشهد السابق، أو لوحته
function startKeyOf(p, i) {
  const s = p.shots[i];
  if (s.start.from === 'ref') return `ref:${p.refs[s.start.index - 1]?.value || ''}`;
  if (s.start.from === 'previous') return `prev:${p.shots[i - 1]?.state?.finalItemId || ''}`;
  return `board:${s.board?.itemId || ''}`;
}

// هل تغيّرت مدخلات فيديو المشهد عمّا صُوِّر به (was = مدخلات آخر تصوير)؟ يعيد السبب أو نصاً فارغاً
function videoDiff(p, i, was) {
  const s = p.shots[i];
  if (was.kd !== s.kind || was.pr !== s.prompt || was.d !== s.duration || was.e !== endValue(p, s) || was.a !== p.aspect || was.q !== p.quality || was.f !== (shotForce(s) || '')) return 'edited';
  // أفاتار يتكلم: الفيديو مولّد من الصوت نفسه
  if (was.t && was.t !== voiceSig(p, s)) return 'edited';
  if (was.k !== startKeyOf(p, i)) return s.start.from === 'previous' && String(was.k).startsWith('prev:') ? 'previous' : 'edited';
  return '';
}

// مشهد مصوَّر لم تعد نتيجته تطابق مواصفاته: عُدّل بعد تصويره، أو أُعيد تصوير المشهد الذي يبدأ منه
function staleReason(p, i) {
  const s = p.shots[i];
  const st = s.state || {};
  const was = st.ck?.video?.in;
  if (st.status !== 'done' || !was) return '';
  if (s.start.from === 'generate' && !boardReady(p, s)) return 'edited';
  const diff = videoDiff(p, i, was);
  if (diff) return diff;
  return !was.t && (st.ck.voice?.sig || '') !== voiceSig(p, s) ? 'edited' : '';
}

async function runShot(p, i, force = {}) {
  const shot = p.shots[i];
  const ck = { ...(shot.state?.ck || {}) };
  const set = (patch) => {
    shot.state = { ...shot.state, ...patch };
    persist(p);
  };
  const title = `${p.title} · م${i + 1}`;
  const meta = { productionId: p.id, shotId: shot.id };
  // المزوّد: تلقائي (kie.ai أولاً و PiAPI عند الحاجة أو الفشل) أو ما اختاره المستخدم لهذا المشهد
  const forceProvider = shotForce(shot);
  set({ status: 'running', step: 'تجهيز اللقطة الأولى', error: '', note: '', route: '', startedAt: now(), finishedAt: '', finalItemId: '', videoItemId: '', lipsyncItemId: '', audioItemId: '', voiceOver: '', ck });

  // 1) صورة البداية
  let start = null;
  let startKey;
  let prevFinal = null;
  if (shot.start.from === 'ref') {
    start = p.refs[shot.start.index - 1]?.value;
    startKey = `ref:${start || ''}`;
  } else if (shot.start.from === 'previous') {
    const prev = p.shots[i - 1];
    prevFinal = prev?.state?.finalItemId && getItem(prev.state.finalItemId);
    if (!prevFinal || prevFinal.status !== 'completed') throw new Error('المشهد السابق لم يكتمل بعد — نفّذه أولاً');
    startKey = `prev:${prevFinal.id}`;
  } else {
    set({ step: 'رسم لوحة البداية' });
    const board = await drawBoard(p, i, { force: !!force.board });
    set({ stillItemId: board.id });
    start = outRef(board, 'image');
    startKey = `board:${board.id}`;
  }
  if (shot.start.from !== 'previous' && !start) throw new Error('لا توجد صورة بداية لهذا المشهد');
  const end = shot.end?.from === 'ref' ? p.refs[shot.end.index - 1]?.value : null;
  if (start) set({ startRef: start, endRef: end || '' });

  // 2) الحوار (يُعاد استخدام التسجيل إن لم يتغير النص والصوت والإحساس)
  let voice = null;
  const vs = voiceSig(p, shot);
  if (vs) {
    const kept = !force.voice && ck.voice?.sig === vs ? itemOk(ck.voice.itemId) : null;
    if (kept?.outputs[0]?.local && fs.existsSync(localPath(kept.outputs[0].local))) voice = kept;
    else {
      set({ step: 'تسجيل الحوار' });
      voice = await speakToLibrary({ text: shot.dialogue.text, voice: shot.dialogue.voice, direction: shot.dialogue.direction, dialect: p.dialect, title: `${title} · صوت`, meta: { ...meta, category: 'audio' } });
      ck.voice = { sig: vs, itemId: voice.id };
    }
    set({ audioItemId: voice.id, ck });
  }
  const duration = clamp(Math.ceil(Math.max(shot.duration, (voice?.duration || 0) + 0.8)), 3, 15);
  // مزامنة الشفاه تحتاج رابطاً عاماً للصوت (kie.ai يرفعه مجاناً، أو خطة PiAPI تسمح بالرفع)
  let audioUrl = null;
  if (voice && canHost()) audioUrl = await uploadLocal(voice.outputs[0].local).catch(() => null);
  checkStop(p.id);

  // 3) الفيديو: الشخصية تتكلم (أفاتار) أو مشهد حركة — وإن تعذّر الأفاتار يُصوَّر المشهد بالحركة
  const talking = shot.kind === 'talking' && !!audioUrl;
  const inputs = { k: startKey, e: end || '', pr: shot.prompt, d: shot.duration, a: p.aspect, q: p.quality, f: forceProvider || '', t: talking ? vs : '', kd: shot.kind };
  const vsig = sigOf(inputs);
  let video = null;
  let lipsynced = false;
  // نقطة حفظ الفيديو: نفس المدخلات ⇒ نستخدم الفيديو المحفوظ أو نكمل انتظار الجاري (بلا طلب مدفوع جديد)
  const keptVideo = !force.video && ck.video?.sig === vsig ? getItem(ck.video.itemId) : null;
  if (keptVideo && keptVideo.status !== 'failed') {
    set({ step: keptVideo.status === 'completed' ? 'استخدام الفيديو المحفوظ' : 'متابعة الفيديو الجاري', videoItemId: keptVideo.id });
    try {
      video = await waitItem(keptVideo.id, undefined, p.id);
      lipsynced = !!ck.video.lipsynced;
      // فيديو حركة أقصر من الحوار الجديد لا يصلح للمزامنة: يُعاد تصويره
      if (!lipsynced && voice && videoSeconds(video) + 0.3 < voice.duration) video = null;
    } catch (e) {
      if (e.stop) throw e;
      video = null;
    }
    if (video) set({ route: routeNote('الفيديو', video) });
  }
  if (!video) {
    if (shot.start.from === 'previous') {
      set({ step: 'أخذ آخر لقطة من المشهد السابق' });
      start = await lastFrame(prevFinal, shot.id);
      set({ startRef: start, endRef: end || '' });
    }
    if (talking) {
      set({ step: 'تحريك الشخصية وهي تتكلم' });
      const secs = voice.duration;
      const talk = { image_url: start, local_dubbing_url: audioUrl, audio_url: audioUrl, prompt: shot.prompt, mode: p.quality === 'high' ? 'pro' : 'std', resolution: '720p', _audioSeconds: secs };
      const onStart = (it) => {
        ck.video = { sig: vsig, in: inputs, itemId: it.id, lipsynced: true };
        set({ videoItemId: it.id, route: routeNote('الفيديو', it), ck });
      };
      try {
        video = await runChain(TALK_CHAIN.map((ref) => [ref, talk]), { title, meta: { ...meta, category: 'video' }, forceProvider }, onStart, p.id);
        set({ route: routeNote('الفيديو', video) });
        lipsynced = true;
      } catch (e) {
        if (e.stop) throw e;
        set({ note: `تعذّر تحريك الشخصية وهي تتكلم (${e.message}) — سيُصوَّر المشهد بالحركة` });
      }
    }
    if (!video) {
      set({ step: 'تصوير المشهد' });
      const { fam, mode } = await famMode('kling', 'i2v');
      const it = await runMode(fam, mode, {
        version: '3.0',
        prompt: shot.prompt,
        image_url: start,
        image_tail_url: end || '',
        duration_a: duration,
        aspect_ratio: p.aspect,
        mode: p.quality === 'high' ? 'pro' : 'std',
        negative_prompt: 'face morphing, identity change, extra fingers, distorted hands, flicker, sudden camera cut, text artifacts',
      }, { title, meta: { ...meta, category: 'video' }, forceProvider });
      ck.video = { sig: vsig, in: inputs, itemId: it.id, lipsynced: false };
      set({ videoItemId: it.id, route: routeNote('الفيديو', it), ck });
      video = await waitItem(it.id, undefined, p.id);
      set({ route: routeNote('الفيديو', video) });
    }
  }
  checkStop(p.id);

  // 4) مزامنة الشفاه لمشاهد الحركة التي فيها كلام
  let final = video;
  if (voice && !lipsynced && audioUrl) {
    const lsig = sigOf({ v: video.id, a: voice.id });
    let synced = null;
    const keptSync = ck.lipsync?.sig === lsig ? getItem(ck.lipsync.itemId) : null;
    if (keptSync && keptSync.status !== 'failed') {
      set({ step: 'مزامنة الشفاه', lipsyncItemId: keptSync.id });
      synced = await waitItem(keptSync.id, undefined, p.id).catch((e) => {
        if (e.stop) throw e;
        return null;
      });
    }
    if (!synced) {
      set({ step: 'مزامنة الشفاه' });
      try {
        const videoUrl = outRef(video, 'video');
        const pad = await paddedVoice(voice.outputs[0].local, video).catch(() => ({ url: audioUrl, secs: voice.duration }));
        const values = { 'volc-lipsync/lipsync': { video_url: videoUrl, audio_url: pad.url, mode: 'basic', _audioSeconds: pad.secs }, 'kling-lipsync/lipsync': { video_url: videoUrl, local_dubbing_url: audioUrl, _videoSeconds: duration } };
        const onStart = (it) => {
          ck.lipsync = { sig: lsig, itemId: it.id };
          set({ lipsyncItemId: it.id, ck });
        };
        synced = await runChain(LIPSYNC_CHAIN(forceProvider).map((ref) => [ref, values[ref]]), { title: `${title} · مزامنة`, meta: { ...meta, category: 'lipsync' }, forceProvider }, onStart, p.id);
      } catch (e) {
        if (e.stop) throw e;
        set({ note: `تعذّرت مزامنة الشفاه (${e.message}) — سيُضاف الصوت كتعليق صوتي` });
      }
    }
    if (synced) {
      final = synced;
      set({ route: [shot.state.route, routeNote('المزامنة', final)].filter(Boolean).join(' · ') });
      lipsynced = true;
    }
  }
  if (voice && !lipsynced && !shot.state.note) {
    set({ note: canHost() ? 'الصوت سيُضاف كتعليق صوتي' : 'الصوت سيُضاف كتعليق صوتي (مزامنة الشفاه تحتاج رابطاً عاماً للصوت — أضف مفتاح kie.ai ليرفعه مجاناً)' });
  }
  set({ status: 'done', step: '', finalItemId: final.id, lipsynced, voiceOver: voice && !lipsynced ? voice.outputs[0].local : '', finishedAt: now(), ck });
}

async function startMusic(p) {
  if (!p.music || (p.musicItemId && getItem(p.musicItemId)?.status !== 'failed')) return;
  try {
    const it = await runRole('music', { prompt: p.music, instrumental: true, duration: p.shots.reduce((t, s) => t + s.duration, 0) }, null, { title: `${p.title} · موسيقى`, meta: { productionId: p.id, category: 'audio' } });
    p.musicItemId = it.id;
    persist(p);
  } catch (e) {
    p.musicError = e.message;
    persist(p);
  }
}

async function runProduction(id, { only = null, force = {} } = {}) {
  if (running.has(id)) throw new Error('الإنتاج قيد التنفيذ بالفعل');
  running.add(id);
  const p = find(id);
  p.status = 'running';
  p.stage = 'shoot';
  p.error = '';
  persist(p);
  try {
    if (only == null) await startMusic(p);
    const order = only != null ? [only] : p.shots.map((_, i) => i).filter((i) => p.shots[i].state?.status !== 'done');
    for (const i of order) {
      try {
        checkStop(id);
        // لوحة المعاينة لمشهد يكمل من سابقه ليست مدخلاً للفيديو: تُحدَّث مع إعادة التنفيذ إن تغيّر وصفها
        if (only != null && force.preview && p.shots[i].start.from === 'previous') {
          await drawBoard(p, i, { force: !!force.board }).catch((e) => {
            if (e.stop) throw e;
          });
        }
        await runShot(p, i, only != null ? force : {});
      } catch (e) {
        const st = p.shots[i].state || {};
        if (e.stop) {
          // إيقاف بطلب المستخدم: المشهد يرجع للانتظار محتفظاً بنقاط حفظه ليُستكمل دون تكرار ما دُفع
          p.shots[i].state = { ...st, status: 'pending', step: '' };
          p.status = 'paused';
        } else {
          p.shots[i].state = { ...st, status: 'failed', step: '', error: e.message };
          p.status = 'failed';
          p.error = `المشهد ${i + 1}: ${e.message}`;
        }
        persist(p);
        return;
      }
    }
    p.status = idleStatus(p);
    persist(p);
  } finally {
    running.delete(id);
    stops.delete(id);
  }
}

// عند تشغيل التطبيق: أي إنتاج كان جارياً توقف (نقاط الحفظ تبقى، فالاستكمال لا يكرر ما اكتمل أو ما زال جارياً عند المزوّد)
export function recoverProductions() {
  for (const p of all()) {
    if (p.status !== 'running') continue;
    p.status = 'paused';
    for (const s of p.shots) if (s.state?.status === 'running') s.state = { ...s.state, status: 'pending', step: '' };
    persist(p);
  }
}

// ---------- النسخ ----------
const STATE_KEEP = ['finalItemId', 'videoItemId', 'lipsyncItemId', 'audioItemId', 'stillItemId', 'startRef', 'endRef', 'lipsynced', 'voiceOver', 'route', 'note', 'startedAt', 'finishedAt', 'ck'];

// حفظ النتيجة الحالية للمشهد (ومواصفاتها) قبل إعادة تنفيذه — لا شيء يُمسح، وكل نسخة يمكن استرجاعها
function archiveVersion(shot, reason = '') {
  const st = shot.state || {};
  if (!st.finalItemId || !getItem(st.finalItemId)) return null;
  if (shot.versions?.[0]?.state?.finalItemId === st.finalItemId) return shot.versions[0];
  const v = { id: uid('v'), at: now(), reason, spec: structuredClone(pick(shot, SPEC_KEYS)), state: structuredClone(pick(st, STATE_KEEP)), board: shot.board ? { ...shot.board } : null };
  shot.versions = [v, ...(shot.versions || [])].slice(0, 12);
  return v;
}

function restoreVersion(shot, vid) {
  const v = (shot.versions || []).find((x) => x.id === vid);
  if (!v) throw new Error('النسخة غير موجودة');
  if (!itemOk(v.state?.finalItemId)) throw new Error('ملف هذه النسخة حُذف من المكتبة');
  archiveVersion(shot, 'استرجاع نسخة أقدم');
  shot.versions = shot.versions.filter((x) => x.id !== vid);
  for (const k of SPEC_KEYS) if (!(k in v.spec)) delete shot[k];
  Object.assign(shot, structuredClone(v.spec));
  if (v.board) shot.board = { ...v.board };
  shot.state = { ...structuredClone(v.state), status: 'done', step: '', error: '' };
}

function versionsView(shot) {
  return (shot.versions || []).map((v) => {
    const it = itemOk(v.state?.finalItemId);
    return { id: v.id, at: v.at, reason: v.reason || '', src: outSrc(it, 'video'), available: !!it, summary: v.spec?.summary || '', dialogue: v.spec?.dialogue?.text || '', duration: v.spec?.duration, lipsynced: !!v.state?.lipsynced };
  });
}

// ---------- مقترحات المخرج ----------
const STEP_NAMES = { board: 'اللوحة', voice: 'الصوت', video: 'الفيديو', lipsync: 'مزامنة الشفاه' };
const stepsLabel = (steps) => Object.keys(STEP_NAMES).filter((k) => steps[k]).map((k) => STEP_NAMES[k]).join(' + ');
const NO_STEPS = { board: false, voice: false, video: false, lipsync: false };

// ما الذي يُعاد تنفيذه لو طُبّق المقترح على المشهد، وتكلفته التقريبية — الجزء المتأثر فقط
export function redoPlan(p, i, prop) {
  const cur = p.shots[i];
  const st = cur.state || {};
  const changes = prop.changes || {};
  const redo = prop.redo || {};
  const filmed = ['done', 'failed'].includes(st.status) || !!st.finalItemId;
  const touches = !!redo.board || !!redo.video || ['frame', 'prompt', 'duration', 'kind', 'start', 'end', 'dialogue'].some((k) => k in changes);
  if (!touches) return { filmed, needsRun: false, steps: { ...NO_STEPS }, usd: 0, gate: false, label: '' };
  const next = applyChanges(structuredClone({ ...pick(cur, SPEC_KEYS), id: cur.id, board: cur.board, state: st }), changes);
  const after = { ...p, shots: p.shots.map((s, k) => (k === i ? next : s)) };
  const boardTouched = !!redo.board || 'frame' in changes || 'start' in changes;
  const steps = { ...NO_STEPS };
  let needsRun = false;
  if (!filmed) {
    steps.board = needsBoard(next) && boardTouched && (!!redo.board || !boardReady(after, next));
  } else {
    const ck = st.ck || {};
    const vs = voiceSig(p, next);
    const hostable = canHost();
    const talking = next.kind === 'talking' && !!vs && hostable;
    const was = ck.video?.in;
    steps.board = needsBoard(next) && (!!redo.board || (!boardReady(after, next) && (boardTouched || next.start.from === 'generate')));
    steps.voice = !!vs && vs !== ck.voice?.sig;
    steps.video = st.status !== 'done' || !!redo.video || (steps.board && next.start.from === 'generate') || !was || !!videoDiff(after, i, was) || (talking && !was.t);
    steps.lipsync = !!vs && hostable && !talking && (steps.video || steps.voice);
    needsRun = steps.video || steps.voice || steps.lipsync || !!cur.dialogue?.text !== !!next.dialogue?.text;
  }
  const c = shotCost(after, next);
  const usd = (steps.board ? BOARD_USD : 0) + (steps.voice ? c.voice : 0) + (steps.video ? c.video.usd ?? 0 : 0) + (steps.lipsync ? c.lipsync?.usd ?? 0 : 0);
  // لوحة بداية جديدة تُعرض على العميل قبل التصوير منها (إن كانت بوابة الستوري بورد مفعّلة)
  const gate = steps.board && next.start.from === 'generate' && needsRun && gateOn(p);
  return { filmed, needsRun, steps, usd: round2(usd), gate, label: stepsLabel(steps) };
}

const pendingProposal = (shot) => (shot.chat || []).map((m) => m.proposal).filter((x) => x?.status === 'pending').pop() || null;

// تنفيذ مقترح: يحفظ النسخة الحالية، يطبّق القيم الجديدة، ثم يعيد تنفيذ الجزء المتأثر
function applyProposal(p, i, proposalId) {
  const shot = p.shots[i];
  const prop = (shot.chat || []).map((m) => m.proposal).find((x) => x?.id === proposalId);
  if (!prop) throw new Error('المقترح غير موجود');
  if (prop.status !== 'pending') throw new Error('هذا المقترح لم يعد متاحاً (نُفّذ أو استُبدل بمقترح أحدث)');
  if (running.has(p.id)) throw new Error('التنفيذ جارٍ الآن — انتظر حتى ينتهي أو أوقفه ثم نفّذ التعديل');
  const plan = redoPlan(p, i, prop);
  if (plan.needsRun) archiveVersion(shot, prop.summary);
  applyChanges(shot, prop.changes);
  Object.assign(prop, { status: 'applied', appliedAt: now(), plan });
  let ran = 'none';
  let text = 'حُفظ التعديل في مواصفات المشهد — لا شيء يحتاج إعادة تنفيذ.';
  if (plan.needsRun) {
    shot.state = { status: 'pending', ck: shot.state?.ck };
    ran = plan.gate ? 'board' : 'shoot';
    text = plan.gate ? 'نُفّذ التعديل: تُرسم لوحة البداية الجديدة الآن — راجعها ثم اضغط «صوّر المشهد». النسخة السابقة محفوظة.' : `نُفّذ التعديل: يُعاد الآن ${plan.label}. النسخة السابقة محفوظة ويمكن استرجاعها.`;
  } else if (plan.steps.board) {
    ran = 'board';
    text = 'نُفّذ التعديل: تُرسم اللوحة الجديدة الآن (اللوحة السابقة محفوظة).';
  }
  shot.chat.push({ id: uid('m'), role: 'note', text, at: now() });
  persist(p);
  if (ran === 'board') launch(runBoards(p.id, { only: i, force: !!prop.redo?.board }));
  if (ran === 'shoot') launch(runProduction(p.id, { only: i, force: { video: !!prop.redo?.video, board: !!prop.redo?.board, preview: plan.steps.board } }));
  return { ran, plan };
}

// ---------- المونتاج ----------
// مقاطع المونتاج النهائي بالترتيب
function assembly(p) {
  const clips = [];
  for (const s of p.shots) {
    const it = s.state?.finalItemId && getItem(s.state.finalItemId);
    if (!it || it.status !== 'completed') continue;
    const idx = Math.max(0, it.outputs.findIndex((o) => o.type === 'video'));
    clips.push({ itemId: it.id, output: idx, type: 'video', text: s.dialogue?.text || '', voice: s.state.voiceOver || '' });
  }
  if (p.endcard?.index) {
    const ref = p.refs[p.endcard.index - 1]?.value;
    if (ref) clips.push(isLocalRef(ref) ? { local: ref, type: 'image', duration: 3, text: p.endcard.text || '' } : { url: ref, type: 'image', duration: 3, text: p.endcard.text || '' });
  }
  const music = p.musicItemId && getItem(p.musicItemId)?.status === 'completed' ? { itemId: p.musicItemId, volume: 0.22 } : null;
  return { title: p.title, aspect: p.aspect, clips, music, missing: p.shots.length - clips.filter((c) => c.itemId).length };
}

// ---------- ما تراه الواجهة ----------
function view(p) {
  let changed = false;
  for (const s of p.shots) changed = adoptStill(p, s) || reconcileBoard(p, s) || changed;
  if (changed) persist(p);
  const open = p.shots.filter((s) => s.state?.status !== 'done');
  return {
    ...p,
    shots: p.shots.map((s, i) => ({ ...s, boardView: boardView(p, s), versions: versionsView(s), stale: staleReason(p, i), chatBusy: chatBusy.has(s.id), finalSrc: outSrc(itemOk(s.state?.finalItemId), 'video') })),
    running: running.has(p.id),
    stopping: stops.has(p.id),
    gates: { board: gateOn(p) },
    estimate: estimate(p),
    // الستوري بورد: كم لوحة جاهزة، وكم ينقص قبل التصوير (لوحات البداية) وكم ينقص إجمالاً (مع لوحات المعاينة)
    boardInfo: {
      total: p.shots.length,
      ready: p.shots.filter((s) => boardReady(p, s)).length,
      missing: open.filter((s) => s.start.from === 'generate' && !boardReady(p, s)).length,
      pending: open.filter((s) => !boardReady(p, s)).length,
    },
  };
}

export function directorRouter(h) {
  const r = express.Router();
  const respond = async (res, p, extra = {}) => {
    await sleep(300);
    res.json({ ...view(find(p.id)), ...extra });
  };

  r.get('/', (req, res) =>
    res.json(
      all().map((p) => ({
        id: p.id, title: p.title, logline: p.logline, status: p.status, stage: p.stage || '', running: running.has(p.id), shots: p.shots.length,
        done: p.shots.filter((s) => s.state?.status === 'done').length, boards: p.shots.filter((s) => boardReady(p, s)).length, aspect: p.aspect, createdAt: p.createdAt,
        cover: p.refs[0]?.value || p.shots.map((s) => outSrc(itemOk(s.board?.itemId), 'image')).find(Boolean) || '',
      }))
    )
  );
  r.get('/:id', h(async (req, res) => res.json(view(find(req.params.id)))));
  r.post('/brief', h(async (req, res) => res.json(await briefTurn(req.body || {}))));
  r.post('/', h(async (req, res) => res.json(view(await createProduction(req.body)))));

  r.put('/:id', h(async (req, res) => {
    const p = find(req.params.id);
    if (running.has(p.id)) throw new Error('لا يمكن التعديل أثناء التنفيذ');
    for (const k of ['title', 'logline', 'endcard', 'music', 'quality', 'aspect']) if (req.body[k] !== undefined) p[k] = req.body[k];
    if (req.body.gates && typeof req.body.gates === 'object') p.gates = { ...(p.gates || {}), board: req.body.gates.board !== false };
    if (Array.isArray(req.body.shots)) {
      // الواجهة ترسل مواصفات المشاهد فقط؛ الحالة واللوحات والنسخ والمحادثة يملكها الخادم ولا تُستبدل بنسخة أقدم من المتصفح
      const byId = new Map(p.shots.map((s) => [s.id, s]));
      p.shots = req.body.shots.map((incoming) => {
        const cur = byId.get(incoming.id) || { id: uid('sh'), provider: 'auto', state: { status: 'pending' } };
        const next = { ...cur, ...pick(incoming, SPEC_KEYS) };
        next.duration = clamp(Math.round(Number(next.duration) || 5), 3, 15);
        return next;
      });
    }
    persist(p);
    res.json(view(p));
  }));

  r.delete('/:id', (req, res) => {
    if (running.has(req.params.id)) return res.status(400).json({ error: 'أوقف التنفيذ أولاً' });
    save('productions', all().filter((x) => x.id !== req.params.id));
    res.json({ ok: true });
  });

  // رسم الستوري بورد: كل اللوحات الناقصة، أو إعادة رسم لوحة مشهد واحد
  r.post('/:id/board', h(async (req, res) => {
    const p = find(req.params.id);
    if (running.has(p.id)) throw new Error('انتظر حتى ينتهي التنفيذ الحالي');
    let only = null;
    if (req.body?.shotId) {
      only = shotIndex(p, req.body.shotId);
      if (!needsBoard(p.shots[only])) throw new Error('هذا المشهد يبدأ من صورتك نفسها — لا لوحة تُرسم له');
    }
    launch(runBoards(p.id, { only, force: req.body?.force ?? only != null }));
    await respond(res, p);
  }));

  // استرجاع لوحة سابقة من سجل لوحات المشهد
  r.post('/:id/shots/:sid/board/restore', h(async (req, res) => {
    const p = find(req.params.id);
    if (running.has(p.id)) throw new Error('انتظر حتى ينتهي التنفيذ الحالي');
    const s = p.shots[shotIndex(p, req.params.sid)];
    const old = (s.boards || []).find((x) => x.itemId === req.body?.itemId);
    if (!old || !itemOk(old.itemId)) throw new Error('اللوحة غير متوفرة');
    const cur = s.board;
    s.boards = [...(itemOk(cur?.itemId) ? [{ itemId: cur.itemId, sig: cur.sig, prompt: cur.prompt || '', at: cur.at }] : []), ...s.boards.filter((x) => x.itemId !== old.itemId)].slice(0, 8);
    // وصف اللوحة يرجع معها حتى تبقى مطابقة لوصفها
    if (old.prompt) applyChanges(s, { frame: old.prompt });
    s.board = { status: 'done', sig: boardSig(p, s), prompt: old.prompt || boardPrompt(s), itemId: old.itemId, error: '', at: old.at };
    persist(p);
    res.json(view(p));
  }));

  r.post('/:id/start', h(async (req, res) => {
    const p = find(req.params.id);
    if (running.has(p.id)) throw new Error('الإنتاج قيد التنفيذ بالفعل');
    const open = p.shots.filter((s) => s.state?.status !== 'done');
    if (!open.length) return res.json({ ...view(p), notice: 'done' });
    // بوابة الستوري بورد: لا يُصوَّر فيديو من لوحة لم تُرسم ويراجعها العميل
    const unseen = open.some((s) => s.start.from === 'generate' && !boardReady(p, s));
    if (gateOn(p) && unseen) {
      launch(runBoards(p.id));
      return respond(res, p, { notice: 'board' });
    }
    launch(runProduction(p.id));
    await respond(res, p);
  }));

  // إيقاف بعد الخطوة الجارية: المهام المرسلة للمزوّد تكتمل في المكتبة ويُكمل منها عند الاستكمال
  r.post('/:id/stop', h(async (req, res) => {
    const p = find(req.params.id);
    if (running.has(p.id)) stops.add(p.id);
    res.json(view(p));
  }));

  // تصوير مشهد واحد: لقطة جديدة (fresh) أو استكمال من نقاط حفظه
  r.post('/:id/shots/:sid/rerun', h(async (req, res) => {
    const p = find(req.params.id);
    const i = shotIndex(p, req.params.sid);
    if (running.has(p.id)) throw new Error('انتظر حتى ينتهي التنفيذ الحالي');
    const shot = p.shots[i];
    if (gateOn(p) && shot.start.from === 'generate' && !boardReady(p, shot)) {
      // اللوحة ناقصة أو تغيّر وصفها: تُرسم أولاً ليراجعها العميل ثم يصوّر منها
      launch(runBoards(p.id, { only: i }));
      return respond(res, p, { notice: 'board' });
    }
    archiveVersion(shot, 'إعادة التصوير');
    shot.state = { status: 'pending', ck: shot.state?.ck };
    persist(p);
    launch(runProduction(p.id, { only: i, force: { video: req.body?.fresh !== false } }));
    await respond(res, p);
  }));

  r.post('/:id/shots/:sid/versions/:vid/restore', h(async (req, res) => {
    const p = find(req.params.id);
    if (running.has(p.id)) throw new Error('انتظر حتى ينتهي التنفيذ الحالي');
    restoreVersion(p.shots[shotIndex(p, req.params.sid)], req.params.vid);
    p.status = idleStatus(p);
    persist(p);
    res.json(view(p));
  }));

  // ---------- ناقش المخرج ----------
  // رسالة من العميل على مشهد ← ردّ المخرج (نقاش، أو مقترح تعديل منظّم بانتظار الموافقة)
  r.post('/:id/shots/:sid/chat', h(async (req, res) => {
    const p = find(req.params.id);
    const i = shotIndex(p, req.params.sid);
    const shot = p.shots[i];
    const text = String(req.body?.message || '').trim().slice(0, 4000);
    if (chatBusy.has(shot.id)) throw new Error('المخرج يكتب ردّه الآن — انتظر لحظة');
    shot.chat ||= [];
    if (text) shot.chat.push({ id: uid('m'), role: 'user', text, at: now() });
    else if (!req.body?.retry || shot.chat.at(-1)?.role !== 'user') throw new Error('اكتب رسالتك للمخرج');
    persist(p);
    let executed = null;
    chatBusy.add(shot.id);
    try {
      // المقترح المعروض قبل هذه الرسالة: الموافقة الكتابية («نفّذ») لا تُقبل إلا على مقترح رآه العميل
      const shown = pendingProposal(shot);
      const out = await discussShot(p, i, { pending: shown, running: running.has(p.id) });
      const msg = { id: uid('m'), role: 'assistant', text: out.reply, at: now() };
      if (out.proposal) {
        for (const m of shot.chat) if (m.proposal?.status === 'pending') m.proposal.status = 'replaced';
        msg.proposal = { id: uid('pp'), status: 'pending', ...out.proposal, plan: redoPlan(p, i, out.proposal) };
      }
      shot.chat.push(msg);
      shot.chat = shot.chat.slice(-60);
      persist(p);
      const target = msg.proposal || shown;
      if (out.execute && shown && target && !running.has(p.id)) executed = applyProposal(p, i, target.id).ran;
    } finally {
      chatBusy.delete(shot.id);
    }
    await respond(res, p, { executed });
  }));

  r.post('/:id/shots/:sid/chat/apply', h(async (req, res) => {
    const p = find(req.params.id);
    const { ran } = applyProposal(p, shotIndex(p, req.params.sid), String(req.body?.proposalId || ''));
    await respond(res, p, { executed: ran });
  }));

  r.post('/:id/shots/:sid/chat/dismiss', h(async (req, res) => {
    const p = find(req.params.id);
    const shot = p.shots[shotIndex(p, req.params.sid)];
    const prop = (shot.chat || []).map((m) => m.proposal).find((x) => x?.id === req.body?.proposalId);
    if (prop?.status === 'pending') prop.status = 'dismissed';
    persist(p);
    res.json(view(p));
  }));

  r.delete('/:id/shots/:sid/chat', h(async (req, res) => {
    const p = find(req.params.id);
    const shot = p.shots[shotIndex(p, req.params.sid)];
    if (chatBusy.has(shot.id)) throw new Error('المخرج يكتب ردّه الآن — انتظر لحظة');
    shot.chat = [];
    persist(p);
    res.json(view(p));
  }));

  r.get('/:id/assembly', h(async (req, res) => res.json(assembly(find(req.params.id)))));
  return r;
}
