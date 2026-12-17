// عداد التكلفة: تكلفة كل مهمة PiAPI/kie.ai + سجل تكاليف OpenRouter
import express from 'express';
import { load, save, uid, getSettings } from './store.js';
import { kieCredits, CREDIT_USD } from './kie.js';

const ledger = () => load('costs', []);

// تسجيل تكلفة استخدام نموذج لغة (محادثة، كتابة برومبت، سيناريو…)
// estimated: تقدير لطلب أُوقف قبل أن يُرجع المزوّد استهلاكه الفعلي
export function recordCost({ provider = 'openrouter', model, kind, usd, ref, estimated }) {
  const value = Number(usd);
  if (!value || !Number.isFinite(value)) return;
  const all = ledger();
  all.push({ id: uid('cost_'), at: new Date().toISOString(), provider, model, kind, usd: value, ref: ref || null, brandId: getSettings().activeBrandId || '', ...(estimated ? { estimated: true } : {}) });
  // الإبقاء على آخر 20 ألف سجل فقط
  save('costs', all.length > 20000 ? all.slice(-20000) : all);
}

// تقدير التوكنات من النص: ≈3 أحرف للتوكن (الكود الإنجليزي أقل، والعربي أكثر)، والصورة ≈1600 توكن
export const estimateTokens = (chars) => Math.ceil((Number(chars) || 0) / 3);
export function estimateInputTokens(messages = [], tools = []) {
  let chars = tools?.length ? JSON.stringify(tools).length : 0;
  let images = 0;
  for (const m of messages || []) {
    for (const p of Array.isArray(m.content) ? m.content : [{ text: m.content }]) {
      if (p?.type === 'image_url' || p?.type === 'image') images++;
      else chars += String(p?.text ?? '').length;
    }
    for (const c of m.tool_calls || []) chars += String(c.function?.arguments || '').length;
  }
  return estimateTokens(chars) + images * 1600;
}

const KIND_LABELS = { chat: 'المحادثة', prompt: 'كتابة البرومبتات', series: 'كتابة المسلسلات', calendar: 'تقويم المحتوى', image: 'صور OpenRouter', rehost: 'استضافة الصور المرجعية', director: 'تخطيط المخرج', 'director-chat': 'نقاش المخرج', site: 'بناء المواقع' };
// مفتاح اليوم بالتوقيت المحلي (وليس UTC) حتى تُحسب تكاليف منتصف الليل لليوم الصحيح
const pad2 = (n) => String(n).padStart(2, '0');
const dayKey = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

function bump(map, key, usd, extra = {}) {
  const cur = map.get(key) || { key, usd: 0, count: 0, ...extra };
  cur.usd += usd;
  cur.count += 1;
  map.set(key, cur);
}

const top = (map, n = 12) => [...map.values()].sort((a, b) => b.usd - a.usd).slice(0, n);

export function summary(days = 30, library = [], series = [], calendars = []) {
  const now = new Date();
  const since = new Date(now.getTime() - days * 86400000);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const today = dayKey(now);
  const settings = getSettings();
  const chats = load('chats', []);
  const productions = load('productions', []);
  const sites = load('sites', []);
  const brandName = (id) => settings.brands.find((b) => b.id === id)?.name || 'بدون علامة';

  // كل أحداث التكلفة: مهام الوسائط + سجل نماذج اللغة
  const events = [
    ...library.filter((i) => i.cost > 0).map((i) => ({
      at: i.finishedAt || i.createdAt, usd: i.cost, provider: ['openrouter', 'kie'].includes(i.source) ? i.source : 'piapi',
      model: i.modelName || i.model, kind: i.meta?.category || 'media', brandId: i.meta?.brandId || '',
      seriesId: i.meta?.seriesId, calendarId: i.meta?.calendarId, productionId: i.meta?.productionId, siteId: i.meta?.siteId, title: i.title || i.prompt?.slice(0, 60), itemId: i.id,
    })),
    ...ledger().map((c) => ({ ...c, title: KIND_LABELS[c.kind] || c.kind })),
  ];

  const inRange = events.filter((e) => new Date(e.at) >= since);
  const byDay = new Map();
  for (let d = days - 1; d >= 0; d--) byDay.set(dayKey(new Date(now.getTime() - d * 86400000)), 0);
  const byProvider = { kie: 0, piapi: 0, openrouter: 0 };
  const byModel = new Map();
  const byBrand = new Map();
  const byProject = new Map();
  const byKind = new Map();
  for (const e of inRange) {
    const k = dayKey(e.at);
    if (byDay.has(k)) byDay.set(k, byDay.get(k) + e.usd);
    byProvider[e.provider] = (byProvider[e.provider] || 0) + e.usd;
    bump(byModel, e.model || '—', e.usd);
    bump(byBrand, e.brandId || '', e.usd, { name: brandName(e.brandId) });
    bump(byKind, e.kind || '—', e.usd, { name: KIND_LABELS[e.kind] || { image: 'صور', video: 'فيديو', audio: 'صوت', lipsync: 'مزامنة شفاه', tools: 'أدوات' }[e.kind] || e.kind });
    if (e.seriesId) bump(byProject, `s:${e.seriesId}`, e.usd, { name: `🎞️ ${series.find((s) => s.id === e.seriesId)?.title || 'مسلسل محذوف'}` });
    if (e.calendarId) bump(byProject, `c:${e.calendarId}`, e.usd, { name: `📅 ${calendars.find((c) => c.id === e.calendarId)?.title || 'تقويم محذوف'}` });
    // إنتاجات المخرج: وسائط المشاهد واللوحات + تكلفة التخطيط ونقاش التعديل
    const prodId = e.productionId || (['director', 'director-chat'].includes(e.kind) ? e.ref : null);
    if (prodId) bump(byProject, `p:${prodId}`, e.usd, { name: `🎬 ${productions.find((x) => x.id === prodId)?.title || 'إنتاج محذوف'}` });
    if (e.kind === 'chat' && e.ref) bump(byProject, `chat:${e.ref}`, e.usd, { name: `💬 ${chats.find((c) => c.id === e.ref)?.title || 'محادثة'}` });
    // المواقع: كتابة الكود وأفكار التصاميم + صور التصاميم وصور الموقع
    const siteId = e.siteId || (e.kind === 'site' ? e.ref : null);
    if (siteId) bump(byProject, `w:${siteId}`, e.usd, { name: `🌐 ${sites.find((x) => x.id === siteId)?.title || 'موقع محذوف'}` });
  }
  const month = events.filter((e) => new Date(e.at) >= monthStart).reduce((s, e) => s + e.usd, 0);
  const todaySum = events.filter((e) => dayKey(e.at) === today).reduce((s, e) => s + e.usd, 0);
  const total = inRange.reduce((s, e) => s + e.usd, 0);
  return {
    days,
    total,
    today: todaySum,
    month,
    budget: Number(settings.monthlyBudget) || 0,
    byProvider,
    byDay: [...byDay.entries()].map(([date, usd]) => ({ date, usd })),
    byModel: top(byModel),
    byBrand: top(byBrand),
    byProject: top(byProject),
    byKind: top(byKind),
    recent: inRange.sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 25),
  };
}

// الأرصدة الحالية من المزوّدين
export async function balances() {
  const s = getSettings();
  const out = { kie: null, piapi: null, openrouter: null };
  if (s.kieKey) {
    try {
      const credits = await kieCredits();
      out.kie = { usd: credits * CREDIT_USD, credits };
    } catch (e) {
      out.kie = { error: e.message };
    }
  }
  if (s.piapiKey) {
    try {
      const r = await fetch('https://api.piapi.ai/account/info', { headers: { 'x-api-key': s.piapiKey } });
      const j = await r.json();
      const d = j.data || j;
      out.piapi = r.ok ? { usd: d.equivalent_in_usd != null ? Number(d.equivalent_in_usd) : null, credits: d.credits ?? null } : { error: `HTTP ${r.status}` };
    } catch (e) {
      out.piapi = { error: e.message };
    }
  }
  if (s.openrouterKey) {
    const headers = { Authorization: `Bearer ${s.openrouterKey}` };
    try {
      const r = await fetch('https://openrouter.ai/api/v1/credits', { headers });
      if (r.ok) {
        const d = (await r.json()).data || {};
        out.openrouter = { usd: Number(d.total_credits || 0) - Number(d.total_usage || 0), used: Number(d.total_usage || 0) };
      } else {
        const k = await fetch('https://openrouter.ai/api/v1/key', { headers });
        const d = (await k.json()).data || {};
        out.openrouter = k.ok ? { usd: d.limit_remaining ?? null, used: d.usage ?? null, free: !!d.is_free_tier } : { error: `HTTP ${k.status}` };
      }
    } catch (e) {
      out.openrouter = { error: e.message };
    }
  }
  return out;
}

export function costsRouter(h, getLibrary) {
  const r = express.Router();
  r.get('/', (req, res) => {
    const days = Math.max(1, Math.min(365, Number(req.query.days) || 30));
    res.json(summary(days, getLibrary(), load('series', []), load('calendars', [])));
  });
  r.get('/balances', h(async (req, res) => res.json(await balances())));
  return r;
}
