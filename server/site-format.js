// صيغة ملفات المواقع التي يكتبها نموذج اللغة، وتطبيقها بأمان على مشروع الموقع.
// كل علامة في سطر مستقل، وما خارج الكتل كلام للمستخدم:
//   [[FILE: path]] … [[END FILE]]                              ملف كامل (جديد أو بديل)
//   [[EDIT: path]] [[FIND]] … [[REPLACE]] … [[END EDIT]]        بحث واستبدال (يتكرر داخل الكتلة)
//   [[DELETE: path]]                                          حذف ملف
//   [[IMAGE: path | aspect | English prompt]]                 صورة يولّدها الاستوديو بنماذج الصور
//   [[ASSET: path | #n]]                                      صورة المستخدم رقم n تُنسخ للمشروع
//   [[ASSET: path | design #n | x y width height]]             قص جزء بصري من التصميم بمقياس 1000
import path from 'node:path';

const RX = {
  file: /^\[\[\s*FILE\s*:\s*(.+?)\s*\]\]$/i,
  endFile: /^\[\[\s*END\s*FILE\s*\]\]$/i,
  edit: /^\[\[\s*EDIT\s*:\s*(.+?)\s*\]\]$/i,
  find: /^\[\[\s*FIND\s*\]\]$/i,
  replace: /^\[\[\s*REPLACE\s*\]\]$/i,
  endEdit: /^\[\[\s*END\s*EDIT\s*\]\]$/i,
  del: /^\[\[\s*DELETE\s*:\s*(.+?)\s*\]\]$/i,
  image: /^\[\[\s*IMAGE\s*:\s*(.+?)\s*\]\]$/i,
  asset: /^\[\[\s*ASSET\s*:\s*(.+?)\s*\]\]$/i,
};
const opens = (t) => RX.file.test(t) || RX.edit.test(t) || RX.del.test(t) || RX.image.test(t) || RX.asset.test(t);

export const MAX_FILE_CHARS = 600_000;
export const MAX_FILES = 200;
export const ASPECTS = ['1:1', '4:3', '3:4', '16:9', '9:16', '4:5', '3:2', '2:3'];

// نموذج أحاط محتوى الملف بأسوار markdown رغم التعليمات: نزيلها
function unfence(lines) {
  if (lines.length >= 2 && /^```[\w-]*\s*$/.test(lines[0].trim()) && /^```\s*$/.test(lines[lines.length - 1].trim())) return lines.slice(1, -1);
  return lines;
}

// محلل متدفق: يُغذّى بأجزاء الرد كما تصل، ويبلّغ عن بداية كل ملف وتقدّمه ونهايته
export function createParser({ onText, onStart, onProgress, onBlock } = {}) {
  let buf = '';
  let cur = null;
  let text = '';
  const blocks = [];

  const close = () => {
    const b = cur;
    cur = null;
    if (b.op === 'file') {
      const lines = unfence(b.lines);
      blocks.push({ op: 'file', path: b.path, content: lines.length ? `${lines.join('\n')}\n` : '' });
    } else {
      blocks.push({ op: 'edit', path: b.path, pairs: b.pairs.map((p) => ({ find: p.find.join('\n'), replace: p.replace.join('\n') })) });
    }
    onBlock?.(blocks[blocks.length - 1], b);
  };
  const single = (b) => {
    blocks.push(b);
    onStart?.(b);
    onBlock?.(b, b);
  };

  const line = (raw) => {
    const l = raw.replace(/\r$/, '');
    const t = l.trim();
    if (cur) {
      if (cur.op === 'file' ? RX.endFile.test(t) : RX.endEdit.test(t)) return close();
      // كتلة جديدة قبل إغلاق السابقة: نعدّ السابقة منتهية
      if (opens(t)) {
        close();
        return line(raw);
      }
      if (cur.op === 'file') cur.lines.push(l);
      else if (RX.find.test(t)) {
        cur.pairs.push({ find: [], replace: [] });
        cur.part = 'find';
        return;
      } else if (RX.replace.test(t)) {
        if (!cur.pairs.length) cur.pairs.push({ find: [], replace: [] });
        cur.part = 'replace';
        return;
      } else if (cur.pairs.length) cur.pairs[cur.pairs.length - 1][cur.part].push(l);
      cur.chars += l.length + 1;
      onProgress?.(cur);
      return;
    }
    let m;
    if ((m = RX.file.exec(t))) {
      cur = { op: 'file', path: m[1], lines: [], chars: 0 };
      return onStart?.(cur);
    }
    if ((m = RX.edit.exec(t))) {
      cur = { op: 'edit', path: m[1], pairs: [], part: 'find', chars: 0 };
      return onStart?.(cur);
    }
    if ((m = RX.del.exec(t))) return single({ op: 'delete', path: m[1] });
    if ((m = RX.image.exec(t))) {
      const [p, aspect, ...rest] = m[1].split('|').map((s) => s.trim());
      return single({ op: 'image', path: p, aspect, prompt: rest.join(' | ').trim() });
    }
    if ((m = RX.asset.exec(t))) {
      const [p, source, crop] = m[1].split('|').map((s) => s.trim());
      return single({ op: 'asset', path: p, source: source || '', ...(crop === undefined ? {} : { crop }) });
    }
    // علامات يتيمة وأسوار markdown لا تظهر للمستخدم
    if (RX.endFile.test(t) || RX.endEdit.test(t) || RX.find.test(t) || RX.replace.test(t) || /^```/.test(t)) return;
    text += `${l}\n`;
    onText?.(`${l}\n`);
  };

  return {
    push(chunk) {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        line(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    },
    // نهاية الرد: كتلة ما زالت مفتوحة تعني أن الرد انقطع قبل اكتمالها، فلا تُطبَّق
    end() {
      if (buf) line(buf);
      buf = '';
      const incomplete = cur ? { op: cur.op, path: cur.path } : null;
      cur = null;
      return { text: text.replace(/\n{3,}/g, '\n\n').trim(), blocks, incomplete };
    },
  };
}

// ---------- المسارات ----------
const TEXT_EXT = new Set(['html', 'htm', 'css', 'js', 'mjs', 'cjs', 'json', 'md', 'txt', 'svg', 'xml', 'webmanifest', 'csv', 'yml', 'yaml']);
const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp']);
const DOTFILES = new Set(['.gitignore', '.env.example', '.nvmrc', '.node-version']);
const BARE = new Set(['Procfile', 'LICENSE', 'Dockerfile']);
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const ROOT_BLOCKED = new Set(['storage', 'node_modules', '.git']);

const extOf = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');
export const isTextPath = (p) => {
  const base = p.split('/').pop();
  return TEXT_EXT.has(extOf(base)) || DOTFILES.has(base) || BARE.has(base);
};
export const isImagePath = (p) => IMAGE_EXT.has(extOf(p.split('/').pop()));

// مسار نسبي آمن داخل المشروع (أحرف إنجليزية، بلا «..» ولا مسارات مطلقة ولا مجلدات محجوزة)
export function safePath(raw, { image = false } = {}) {
  const p = String(raw || '').trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '');
  const bad = (why) => new Error(`مسار غير مقبول «${String(raw).slice(0, 80)}»: ${why}`);
  if (!p || p.length > 160 || /[\0-\x1f]/.test(p)) throw bad('فارغ أو طويل جداً');
  if (p.startsWith('/') || p.includes(':')) throw bad('يجب أن يكون نسبياً داخل المشروع');
  const norm = path.posix.normalize(p);
  if (norm.split('/').includes('..')) throw bad('يخرج من مجلد المشروع');
  if (!/^[A-Za-z0-9._\-/]+$/.test(norm)) throw bad('أحرف إنجليزية وأرقام فقط');
  const segs = norm.split('/');
  if (segs.length > 7) throw bad('مجلدات متداخلة كثيراً');
  if (ROOT_BLOCKED.has(segs[0])) throw bad(`المجلد ${segs[0]} محجوز`);
  segs.forEach((s, i) => {
    if (!s || RESERVED.test(s)) throw bad('اسم محجوز في ويندوز');
    if (s.startsWith('.') && !(i === segs.length - 1 && DOTFILES.has(s))) throw bad('ملفات ومجلدات مخفية');
  });
  if (image) {
    if (!isImagePath(norm)) throw bad('الصور بصيغة jpg أو png أو webp فقط');
    if (segs[0] !== 'public') throw bad('الصور تكون داخل public/');
  } else if (!isTextPath(norm)) throw bad('نوع الملف غير مسموح');
  return norm;
}

// ---------- البحث والاستبدال ----------
// تطابق حرفي أولاً، ثم سطراً بسطر بتجاهل المسافات في نهاية الأسطر، ثم بتجاهل المسافات البادئة.
// النص المتكرر غامض فيُرفض بدل تعديل الموضع الخطأ.
function replaceOnce(text, find, repl) {
  const i = text.indexOf(find);
  if (i >= 0) return text.indexOf(find, i + 1) < 0 ? text.slice(0, i) + repl + text.slice(i + find.length) : null;
  const lines = text.split('\n');
  const target = find.split('\n');
  while (target.length && !target[0].trim()) target.shift();
  while (target.length && !target[target.length - 1].trim()) target.pop();
  if (!target.length) return null;
  for (const norm of [(s) => s.trimEnd(), (s) => s.trim()]) {
    const want = target.map(norm);
    const hits = [];
    for (let k = 0; k + want.length <= lines.length && hits.length < 2; k++) {
      let ok = true;
      for (let j = 0; j < want.length && ok; j++) ok = norm(lines[k + j]) === want[j];
      if (ok) hits.push(k);
    }
    if (hits.length === 1) return [...lines.slice(0, hits[0]), ...repl.split('\n'), ...lines.slice(hits[0] + want.length)].join('\n');
    if (hits.length > 1) return null;
  }
  return null;
}

export function applyEdit(content, pairs) {
  let out = String(content ?? '').replace(/\r\n/g, '\n');
  const failed = [];
  pairs.forEach((p, i) => {
    const find = String(p.find ?? '').replace(/\r\n/g, '\n');
    const repl = String(p.replace ?? '').replace(/\r\n/g, '\n');
    // بحث فارغ = إضافة في نهاية الملف
    if (!find.trim()) {
      out = `${out}${out && !out.endsWith('\n') ? '\n' : ''}${repl}\n`;
      return;
    }
    const r = replaceOnce(out, find, repl);
    if (r == null) failed.push(i);
    else out = r;
  });
  return { content: out, failed };
}

const normAspect = (a) => (ASPECTS.includes(String(a || '').trim()) ? String(a).trim() : '16:9');

// تطبيق كتل الرد على نسخة من ملفات المشروع النصية (لا يكتب على القرص).
// كتلة تعديل يفشل أي جزء منها لا يُطبَّق منها شيء؛ وفشل ملف يُلغى إن كتبته كتلة لاحقة بنجاح (جولة الإصلاح).
export function applyBlocks(current, blocks, { allowImages = false, assetCount = 0, designCount = 0 } = {}) {
  const files = new Map(current);
  const lower = new Map([...files.keys()].map((k) => [k.toLowerCase(), k]));
  const keyOf = (p) => lower.get(p.toLowerCase()) || p;
  const changes = new Map();
  let failed = [];
  const images = new Map();
  const assets = new Map();
  const touch = (k) => {
    lower.set(k.toLowerCase(), k);
    changes.set(k, current.has(k) ? 'update' : 'create');
    failed = failed.filter((f) => f.path !== k);
  };
  for (const b of blocks) {
    let p;
    try {
      p = safePath(b.path, { image: b.op === 'image' || b.op === 'asset' });
    } catch (e) {
      failed.push({ path: String(b.path || ''), op: b.op, reason: e.message });
      continue;
    }
    if (b.op === 'file') {
      if (b.content.length > MAX_FILE_CHARS) {
        failed.push({ path: p, op: 'file', reason: 'الملف كبير جداً' });
        continue;
      }
      const k = keyOf(p);
      if (!files.has(k) && files.size >= MAX_FILES) {
        failed.push({ path: p, op: 'file', reason: `الحد الأقصى ${MAX_FILES} ملف` });
        continue;
      }
      files.set(k, b.content);
      touch(k);
    } else if (b.op === 'edit') {
      const k = keyOf(p);
      if (!files.has(k)) {
        failed.push({ path: p, op: 'edit', reason: 'الملف غير موجود', retry: true });
        continue;
      }
      const r = applyEdit(files.get(k), b.pairs);
      if (!b.pairs.length || r.failed.length) {
        failed.push({ path: k, op: 'edit', reason: b.pairs.length ? `لم يُعثر على النص المطلوب تعديله (${r.failed.length} من ${b.pairs.length})` : 'تعديل فارغ', retry: true });
        continue;
      }
      files.set(k, r.content);
      touch(k);
    } else if (b.op === 'delete') {
      const k = keyOf(p);
      if (!files.has(k)) continue;
      files.delete(k);
      lower.delete(k.toLowerCase());
      if (current.has(k)) changes.set(k, 'delete');
      else changes.delete(k);
    } else if (b.op === 'image') {
      if (!allowImages) {
        failed.push({ path: p, op: 'image', reason: 'توليد صور الموقع غير مفعّل لهذا الموقع' });
        continue;
      }
      if (!String(b.prompt || '').trim()) {
        failed.push({ path: p, op: 'image', reason: 'بدون وصف للصورة' });
        continue;
      }
      images.set(p, { path: p, aspect: normAspect(b.aspect), prompt: String(b.prompt).trim().slice(0, 1500) });
    } else if (b.op === 'asset') {
      const design = /^design\s+#(\d+)$/i.exec(b.source);
      if (design || b.crop !== undefined) {
        const n = Number(design?.[1]);
        const crop = /^\d{1,4}(?:\s+\d{1,4}){3}$/.test(b.crop) ? b.crop.split(/\s+/).map(Number) : [];
        const [x, y, w, h] = crop;
        if (!n || n > designCount || !w || !h || x + w > 1000 || y + h > 1000 || (w === 1000 && h === 1000)) {
          failed.push({ path: p, op: 'asset', reason: 'رقم تصميم أو مساحة قص غير صالحة' });
          continue;
        }
        assets.set(p, { path: p, index: n, crop });
        continue;
      }
      const n = Number(String(b.source || '').replace(/[^0-9]/g, ''));
      if (!n || n > assetCount) {
        failed.push({ path: p, op: 'asset', reason: `لا توجد صورة مرفقة برقم ${b.source || '—'}` });
        continue;
      }
      assets.set(p, { path: p, index: n });
    }
  }
  return {
    files,
    changes: [...changes].map(([p, op]) => ({ path: p, op })),
    failed,
    images: [...images.values()].slice(0, 10),
    assets: [...assets.values()],
  };
}
