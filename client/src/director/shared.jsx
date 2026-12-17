// ثوابت وعناصر صغيرة مشتركة بين شاشات المخرج الذكي
export const STATUS = {
  planned: { t: 'الخطة جاهزة', c: 'info' },
  running: { t: 'يُصوَّر الآن…', c: 'accent' },
  ready: { t: 'كل المشاهد جاهزة', c: 'free' },
  failed: { t: 'توقف بسبب خطأ', c: 'err' },
  paused: { t: 'متوقف — اضغط استكمل', c: 'err' },
};
export const SHOT_STATUS = { pending: 'بالانتظار', running: 'جارٍ', done: 'جاهز', failed: 'فشل' };
export const PROVIDER_NAME = { kie: 'kie.ai', piapi: 'PiAPI' };
export const usd = (n) => `$${Number(n || 0).toFixed(2)}`;

// ما يملكه المستخدم من المشهد ويُرسل للخادم عند الحفظ (الحالة واللوحات والنسخ والمحادثة يملكها الخادم)
const SPEC_KEYS = ['id', 'title', 'summary', 'camera', 'kind', 'start', 'end', 'prompt', 'frame', 'duration', 'dialogue', 'provider'];
export const specOf = (s) => Object.fromEntries(SPEC_KEYS.filter((k) => s[k] !== undefined).map((k) => [k, s[k]]));

// وصف اللقطة الأولى (لوحة الستوري بورد) — وللإنتاجات الأقدم وصف صورة البداية أو وصف الحركة
export const framePrompt = (s) => s.frame || s.start?.prompt || s.prompt || '';
export const startLabel = (s) => (s.start?.from === 'ref' ? `صورتك ${s.start.index}` : s.start?.from === 'previous' ? 'آخر لقطة من المشهد السابق' : 'لوحة مرسومة');
export const ASPECT_CSS = { '16:9': '16 / 9', '9:16': '9 / 16', '1:1': '1 / 1' };

export const STALE_TEXT = {
  edited: 'عدّلت المشهد بعد تصويره — أعد تصويره ليظهر التعديل',
  previous: 'المشهد السابق أُعيد تصويره — هذا المشهد يبدأ من لقطته القديمة',
};

export function RefThumb({ value, n }) {
  if (!value) return <span className="faint">—</span>;
  return (
    <span className="ref-thumb">
      <img src={value} alt="" />
      {n && <i>{n}</i>}
    </span>
  );
}

// شارة حالة المشهد
export function ShotBadge({ s }) {
  const st = s.state || { status: 'pending' };
  return (
    <span className={`badge ${st.status === 'done' ? 'free' : st.status === 'failed' ? 'err' : st.status === 'running' ? 'accent' : ''}`}>
      {st.status === 'running' && <span className="spinner" style={{ width: 10, height: 10 }} />} {SHOT_STATUS[st.status] || st.status}
      {st.step ? ` · ${st.step}` : ''}
    </span>
  );
}
