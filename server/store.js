// تخزين محلي بسيط بملفات JSON داخل مجلد data
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// مجلد البيانات قابل للتغيير (--data=مسار) لتشغيل نسخة اختبار دون لمس بياناتك
const argData = process.argv.find((a) => a.startsWith('--data='))?.slice(7);
export const DATA_DIR = path.resolve(argData || process.env.STUDIO_DATA_DIR || path.join(__dirname, '..', 'data'));
export const MEDIA_DIR = path.join(DATA_DIR, 'media');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

for (const dir of [DATA_DIR, MEDIA_DIR, UPLOAD_DIR]) fs.mkdirSync(dir, { recursive: true });

const cache = new Map();
const timers = new Map();

function fileOf(name) {
  return path.join(DATA_DIR, `${name}.json`);
}

export function load(name, fallback) {
  if (cache.has(name)) return cache.get(name);
  let value = fallback;
  try {
    value = JSON.parse(fs.readFileSync(fileOf(name), 'utf8'));
  } catch {
    // الملف غير موجود أو تالف: نبدأ بالقيمة الافتراضية
  }
  cache.set(name, value);
  return value;
}

// حفظ مؤجّل لتقليل الكتابة على القرص، مع كتابة ذرّية عبر ملف مؤقت
export function save(name, value) {
  cache.set(name, value);
  clearTimeout(timers.get(name));
  timers.set(
    name,
    setTimeout(() => {
      const tmp = fileOf(name) + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
      fs.renameSync(tmp, fileOf(name));
    }, 150)
  );
}

export function flushAll() {
  for (const [name, t] of timers) {
    clearTimeout(t);
    const tmp = fileOf(name) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cache.get(name), null, 2), 'utf8');
    fs.renameSync(tmp, fileOf(name));
  }
  timers.clear();
}

export function uid(prefix = '') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ---------- الإعدادات ----------
const DEFAULT_SETTINGS = {
  piapiKey: '',
  openrouterKey: '',
  kieKey: '',
  // توجيه المزوّد: auto = الأنسب لكل طلب (السعر، القدرة، الرفع، الرصيد) · piapi · kie
  providerMode: 'auto',
  chatModel: 'anthropic/claude-sonnet-5.5',
  // auto: نماذج Claude عبر kie.ai (أرخص) والباقي عبر OpenRouter · openrouter: دائماً OpenRouter
  chatProvider: 'auto',
  freeMode: false,
  freeChatModel: 'openrouter/free',
  roles: {},
  serviceMode: 'public',
  rehostImages: true,
  monthlyBudget: 0,
  brands: [],
  activeBrandId: '',
};

export const BRAND_DEFAULTS = { name: '', description: '', audience: '', colors: '', tone: 'احترافي وجذاب', language: 'العربية', handles: '', logoUrl: '', logoLocal: '' };

export function getSettings() {
  const s = load('settings', {});
  const out = { ...DEFAULT_SETTINGS, ...s };
  // ترحيل الإعداد القديم (علامة واحدة) إلى قائمة العلامات
  if (!out.brands.length && s.brand && (s.brand.name || s.brand.description)) {
    out.brands = [{ id: 'b_default', ...BRAND_DEFAULTS, ...s.brand }];
    out.activeBrandId = 'b_default';
    delete out.brand;
    save('settings', out);
  }
  for (const [k,e] of Object.entries({piapiKey:"PIAPI_API_KEY",kieKey:"KIE_API_KEY",openrouterKey:"OPENROUTER_API_KEY"})) if(process.env[e]) out[k]=process.env[e];
  return out;
}

// العلامة النشطة حالياً (أو قيم فارغة إن لم توجد علامات)
export function activeBrand() {
  const s = getSettings();
  return s.brands.find((b) => b.id === s.activeBrandId) || s.brands[0] || { id: '', ...BRAND_DEFAULTS };
}

export function updateSettings(patch) {
  const next = { ...DEFAULT_SETTINGS, ...load("settings", {}), ...patch };
  for (const [k,e] of Object.entries({piapiKey:"PIAPI_API_KEY",kieKey:"KIE_API_KEY",openrouterKey:"OPENROUTER_API_KEY"})) if(process.env[e]) delete next[k];
  save('settings', next);
  return next;
}

export function maskKey(k) {
  if (!k) return '';
  return '••••••••';
}
