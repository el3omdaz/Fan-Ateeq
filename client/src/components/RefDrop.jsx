import { useRef, useState } from 'react';
import { mediaTypeOf, sortByNumber, uploadRef } from '../api.js';
import { useStore } from '../store.jsx';
import { defaultsOf, mediaOf, MULTI, visible } from './DynamicForm.jsx';

const ICON = { image: '🖼️', video: '🎬', audio: '🎵' };
const NAME = { image: 'صور', video: 'فيديو', audio: 'صوت' };

// عدد الملفات التي يقبلها الوضع من كل نوع (حسب الحقول الظاهرة حالياً)
export function refCapacity(mode, values) {
  const cap = { image: 0, video: 0, audio: 0 };
  for (const f of mode?.fields || []) {
    const t = mediaOf(f);
    if (!t || f.noAuto || !visible(f, values)) continue;
    cap[t] += MULTI.includes(f.type) ? f.max || 10 : 1;
  }
  return cap;
}

// أقصى سعة مراجع في أي وضع من أوضاع العائلة (لشارات بطاقات النماذج)
export function familyCapacity(fam) {
  const cap = { image: 0, video: 0, audio: 0 };
  for (const m of fam.modes) {
    const c = refCapacity(m, defaultsOf(m));
    for (const t of Object.keys(cap)) cap[t] = Math.max(cap[t], c[t]);
  }
  return cap;
}

export function CapacityBadges({ cap }) {
  const parts = Object.entries(cap).filter(([, n]) => n > 0);
  if (!parts.length) return null;
  return (
    <span className="ref-badges" title="المراجع التي يقبلها">
      {parts.map(([t, n]) => <span key={t}>{ICON[t]}{n > 1 ? n : ''}</span>)}
    </span>
  );
}

// توزيع الملفات المرفوعة على حقول الوضع بالترتيب:
// الأولى للحقل الأول، وإن وُجد حقل «صورة النهاية» يأخذ آخر صورة (1 بداية … N نهاية)
export function distribute(mode, values, files) {
  const next = {};
  const cur = (k) => (k in next ? next[k] : values[k]);
  const fields = (mode.fields || []).filter((f) => mediaOf(f) && !f.noAuto && visible(f, values));
  const hasRoom = (f) => (MULTI.includes(f.type) ? (cur(f.key) || []).length < (f.max || 10) : !cur(f.key));
  const queue = files.slice();
  // صورة النهاية تأخذ آخر صورة إن كان هناك أكثر من صورة
  const endField = fields.find((f) => f.as === 'end_image' && hasRoom(f));
  const images = queue.filter((x) => x.t === 'image');
  if (endField && images.length > 1) {
    const last = images[images.length - 1];
    next[endField.key] = last.url;
    queue.splice(queue.indexOf(last), 1);
  }
  let overflow = 0;
  for (const file of queue) {
    const field = fields.find((f) => mediaOf(f) === file.t && f !== endField && hasRoom(f)) || (endField && file.t === 'image' && hasRoom(endField) ? endField : null);
    if (!field) {
      overflow++;
      continue;
    }
    next[field.key] = MULTI.includes(field.type) ? [...(cur(field.key) || []), file.url] : file.url;
  }
  return { next, overflow };
}

// كم ملفاً يتسع له الوضع من مجموعة الأنواع المطلوبة
function fitScore(cap, counts) {
  return Object.entries(counts).reduce((s, [t, n]) => s + Math.min(n, cap[t] || 0), 0);
}

// هل يقبل النموذج ملفاتك المحلية مباشرة (بدون رفعها للحصول على رابط عام)
export function acceptsLocal(fam, mode) {
  const modes = mode ? [mode] : fam.modes;
  return fam.provider === 'openrouter' || modes.some((m) => m.provider === 'piapi-gpt' || (!(m.urlOnly ?? fam.urlOnly) && (m.b64 ?? fam.b64 ?? (m.fields || []).some((f) => f.b64))));
}

export default function RefDrop({ fam, mode, values, onApply }) {
  const { toast, settings } = useStore();
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(0);
  const inputRef = useRef(null);
  const cap = refCapacity(mode, values);
  const famCap = familyCapacity(fam);
  if (!Object.values(famCap).some(Boolean)) return null;

  const accept = Object.entries(famCap).filter(([, n]) => n).map(([t]) => ({ image: 'image/png,image/jpeg,image/webp', video: 'video/mp4', audio: 'audio/mpeg,audio/wav,.mp3,.wav' })[t]).join(',');

  const handle = async (fileList) => {
    const files = sortByNumber([...fileList]).map((f) => ({ f, t: mediaTypeOf(f) }));
    const known = files.filter((x) => x.t);
    if (known.length < files.length) toast('بعض الملفات بصيغة غير مدعومة وتم تجاهلها', 'err');
    if (!known.length) return;
    const counts = known.reduce((m, x) => ({ ...m, [x.t]: (m[x.t] || 0) + 1 }), {});

    // اختيار الوضع الذي يتسع لأكبر عدد من الملفات (الحالي عند التساوي)
    let target = mode;
    let targetCap = cap;
    let best = fitScore(cap, counts);
    for (const m of fam.modes) {
      if (m.id === mode.id) continue;
      const c = refCapacity(m, defaultsOf(m));
      const score = fitScore(c, counts);
      if (score > best) {
        best = score;
        target = m;
        targetCap = c;
      }
    }
    const unsupported = Object.keys(counts).filter((t) => !targetCap[t]);
    if (unsupported.length) toast(`${fam.name} لا يقبل مراجع من نوع: ${unsupported.map((t) => NAME[t]).join('، ')}`, 'err');
    const usable = known.filter((x) => targetCap[x.t]);
    if (!usable.length) return;

    setBusy(usable.length);
    const uploaded = [];
    for (const x of usable) {
      try {
        uploaded.push({ t: x.t, url: await uploadRef(x.f, toast) });
      } catch (e) {
        toast(`${x.f.name}: ${e.message}`, 'err');
      } finally {
        setBusy((b) => b - 1);
      }
    }
    if (!uploaded.length) return;
    const base = target.id === mode.id ? values : defaultsOf(target);
    const { next, overflow } = distribute(target, base, uploaded);
    onApply(target, next);
    const placed = uploaded.length - overflow;
    toast(`أُضيف ${placed} ملف${target.id !== mode.id ? ` — تم التحويل إلى «${target.label}» لأنه يتسع لها` : ''}`, 'ok');
    if (overflow) toast(`${overflow} ملفات زائدة عن الحد الأقصى لم تُضف`, 'err');
  };

  const capText = Object.entries(cap).filter(([, n]) => n).map(([t, n]) => `${ICON[t]} ${n > 1 ? `حتى ${n} ` : ''}${NAME[t]}`).join(' · ');
  const otherTypes = Object.keys(famCap).filter((t) => famCap[t] && !cap[t]);

  return (
    <div
      className={`refdrop ${over ? 'over' : ''}`}
      onClick={() => inputRef.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); handle(e.dataTransfer.files); }}
    >
      {busy ? (
        <span className="row" style={{ justifyContent: 'center' }}><span className="spinner" /> جاري رفع {busy} ملف…</span>
      ) : (
        <>
          <b>📎 ملفات مرجعية</b>
          <span>اسحبها هنا أو اضغط — تُرتَّب حسب الأرقام في أسمائها (1، 2، 3…) وتُوزَّع على الحقول تلقائياً</span>
          <span className="faint">{capText ? `هذا الوضع يقبل: ${capText}` : 'هذا الوضع لا يقبل مراجع'}{otherTypes.length ? ` · أوضاع أخرى تقبل ${otherTypes.map((t) => ICON[t] + ' ' + NAME[t]).join(' و')}` : ''}</span>
          {fam.noRealFaces && (
            <span className="refwarn">🙅 {fam.name} يرفض أي صورة مرجعية فيها وجه بشري واقعي (حتى المولّد بالذكاء الاصطناعي). للأشخاص استخدم Kling أو Wan أو Veo، أو شخصيات بأسلوب رسم/أنمي.</span>
          )}
          {settings?.uploadBlocked && !settings?.kieKey && (mode.urlOnly ?? fam.urlOnly) && (
            settings.rehostImages !== false ? (
              <span className="refwarn">ℹ️ هذا النموذج يحتاج روابط عامة: صورك ستُستضاف تلقائياً عبر PiAPI عند التوليد (≈ $0.004 للصورة). الفيديو والصوت من جهازك لن يصلا إليه — الصق رابطاً عاماً لهما.</span>
            ) : (
              <span className="refwarn">⚠️ هذا النموذج يحتاج روابط عامة، وخطتك في PiAPI لا تسمح بالرفع — ملفات جهازك لن تصل إليه. فعّل «استضافة صوري تلقائياً» من الإعدادات، أو استخدم نموذجاً عليه 💾.</span>
            )
          )}
        </>
      )}
      <input ref={inputRef} type="file" multiple accept={accept} hidden onChange={(e) => { handle(e.target.files); e.target.value = ''; }} />
    </div>
  );
}
