// نماذج بناء المواقع وتقدير تكلفتها.
// - Claude: عبر kie.ai (أرخص)، ويرجع تلقائياً لـ OpenRouter عند العطل. أسعاره هنا محسوبة على kie.ai
//   وتُضرب بسعر OpenRouter الفعلي إن مرّ عبره.
// - البقية (Codex وGPT وGemini وغيرها): عبر OpenRouter مباشرة دائماً برصيدك هناك. price بالدولار لكل مليون توكن
//   من قائمة OpenRouter في 8 ديسمبر 2026، ويُحدَّث من قائمته الحية عند عرض الأسعار. كلها تقرأ الصور (تصاميمك ومرفقاتك).
export const SITE_MODELS = [
  { id: 'anthropic/claude-fable-5', group: 'Claude', name: 'Claude Fable 5', badge: 'الأقوى', features: 'أفضل تصميم وأدق نقل من صورك — للمتاجر ولوحات التحكم والمواقع الكبيرة', newUsd: '0.6–1', editUsd: '0.2' },
  { id: 'anthropic/claude-opus-5.5', group: 'Claude', name: 'Claude Opus 5.5', badge: 'قوي وأرخص', features: 'ممتاز لأغلب المواقع والتعديلات، بأقل من نصف التكلفة', newUsd: '0.25–0.4', editUsd: '0.1' },
  { id: 'anthropic/claude-sonnet-5.5', group: 'Claude', name: 'Claude Sonnet 5.5', badge: 'سريع واقتصادي', features: 'لصفحات الهبوط البسيطة والتعديلات الصغيرة السريعة', newUsd: '0.12–0.2', editUsd: '0.05' },

  { id: 'openai/gpt-5.3-codex', group: 'OpenAI', name: 'GPT-5.3 Codex', badge: 'Codex', features: 'نموذج OpenAI المتخصص في البرمجة — مشاريع كاملة وباك إند', price: { in: 1.75, out: 14 } },
  { id: 'openai/gpt-6.2-astra', group: 'OpenAI', name: 'GPT-6.2 Astra', badge: 'الأقوى عند OpenAI', features: 'أعلى نماذج OpenAI للمشاريع الصعبة — والأغلى بينها', price: { in: 8, out: 40 } },
  { id: 'openai/gpt-6.2-sol', group: 'OpenAI', name: 'GPT-6.2 Sol', badge: 'متوازن', features: 'قوي ومتعدد الاستخدامات بسعر متوسط', price: { in: 2, out: 10 } },
  { id: 'openai/gpt-6.1-terra', group: 'OpenAI', name: 'GPT-6.1 Terra', badge: 'يفهم التصاميم', features: 'متوسط السعر، وقوي في فهم لقطات الشاشة والتصاميم', price: { in: 1, out: 5 } },

  { id: 'google/gemini-4-argon', group: 'Gemini', name: 'Gemini 4 Argon', badge: 'الأقوى عند Google', features: 'نموذج Google الرائد للبرمجة المعقدة', price: { in: 4, out: 20 } },
  { id: 'google/gemini-4-neon', group: 'Gemini', name: 'Gemini 4 Neon', badge: 'للبرمجة والويب', features: 'سريع وبسعر متوسط، مبني للبرمجة', price: { in: 3, out: 15 } },
  { id: 'google/gemini-4-hydrogen', group: 'Gemini', name: 'Gemini 4 Hydrogen', badge: 'اقتصادي', features: 'سريع وأرخص، للمواقع البسيطة والتعديلات', price: { in: 1.5, out: 7.5 } },

  { id: 'x-ai/grok-4.7', group: 'أخرى', name: 'Grok 4.7', badge: 'يراجع عمله', features: 'رائد xAI للمشاريع البرمجية الطويلة', price: { in: 2, out: 6 } },
  { id: 'moonshotai/kimi-k3.1-pro', group: 'أخرى', name: 'Kimi K3.1 Pro', badge: 'مفتوح المصدر', features: 'رائد Moonshot للبرمجة الطويلة، وقراءة الملفات عنده رخيصة جداً', price: { in: 0.25, out: 8.1 } },
  { id: 'z-ai/glm-5.4', group: 'أخرى', name: 'GLM 5.4', badge: 'رخيص', features: 'رائد Z.ai، وأول نموذج منه يقرأ الصور', price: { in: 1.4, out: 4.4 } },
  { id: 'qwen/qwen4-max', group: 'أخرى', name: 'Qwen4 Max', badge: 'رخيص', features: 'رائد علي بابا، يقرأ الصور والفيديو', price: { in: 1.42, out: 4.27 } },
  { id: 'minimax/minimax-m4', group: 'أخرى', name: 'MiniMax M4', badge: 'رخيص · مفتوح المصدر', features: 'رائد MiniMax للمشاريع البرمجية الكبيرة', price: { in: 0.8, out: 3.1 } },
  { id: 'mistralai/mistral-large-4-0', group: 'أخرى', name: 'Mistral Large 4', badge: 'رخيص جداً', features: 'رائد Mistral الأوروبي للبرمجة والتفكير', price: { in: 0.7, out: 2.1 } },
  { id: 'deepseek/deepseek-v4.1-flash', group: 'أخرى', name: 'DeepSeek V4.1 Flash', badge: 'الأرخص', features: 'نموذج صغير ورخيص جداً للتجارب السريعة', price: { in: 0.05, out: 0.48 } },
];

// حد الكتابة: النماذج غير Claude «تفكر» قبل الكتابة ويُحسب تفكيرها من نفس الحد، فتحتاج مساحة أكبر
export const MAX_TOKENS = 32000;
export const OPEN_MAX_TOKENS = 64000;

export const fmtUsd = (n) => (n < 0.01 ? '0.01' : String(n < 1 ? Math.round(n * 100) / 100 : Math.round(n * 10) / 10));
export const scaleUsd = (v, f) => String(v).replace(/\d+(?:\.\d+)?/g, (n) => fmtUsd(Number(n) * f));

// مدى تقريبي لتكلفة نموذج يُحاسَب بالتوكن مباشرة، من أحجام طلبات حقيقية في الاستوديو مع هامش للتفكير:
// موقع جديد ≈ 25–50 ألف توكن قراءة و40–70 ألف كتابة، والتعديل ≈ 30–60 ألف قراءة و3–12 ألف كتابة
const TOKENS = { build: { in: [25e3, 50e3], out: [40e3, 70e3] }, edit: { in: [30e3, 60e3], out: [3e3, 12e3] } };
export function usdRange(price, kind) {
  const t = TOKENS[kind];
  const [lo, hi] = [0, 1].map((i) => fmtUsd((t.in[i] * price.in + t.out[i] * price.out) / 1e6));
  return lo === hi ? lo : `${lo}–${hi}`;
}
