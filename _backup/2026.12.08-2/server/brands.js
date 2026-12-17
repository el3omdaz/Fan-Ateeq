// العلامات التجارية: لكل عميل هويته، ويُنسب كل عمل للعلامة النشطة
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getSettings, updateSettings, uid, BRAND_DEFAULTS, UPLOAD_DIR } from './store.js';

const FIELDS = Object.keys(BRAND_DEFAULTS);
const pick = (body) => Object.fromEntries(FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, String(body[k] ?? '')]));

export function brandsRouter() {
  const r = express.Router();

  r.get('/', (req, res) => {
    const s = getSettings();
    res.json({ brands: s.brands, activeBrandId: s.activeBrandId || s.brands[0]?.id || '' });
  });

  r.post('/', (req, res) => {
    const s = getSettings();
    const fields = pick(req.body);
    if (!fields.name?.trim()) return res.status(400).json({ error: 'اكتب اسم العلامة' });
    const brand = { id: uid('b_'), ...BRAND_DEFAULTS, ...fields };
    const brands = [...s.brands, brand];
    // أول علامة تصبح النشطة تلقائياً
    updateSettings({ brands, activeBrandId: s.activeBrandId || brand.id });
    res.json(brand);
  });

  r.put('/:id', (req, res) => {
    const s = getSettings();
    const idx = s.brands.findIndex((b) => b.id === req.params.id);
    if (idx < 0) return res.status(404).json({ error: 'العلامة غير موجودة' });
    const brands = s.brands.slice();
    brands[idx] = { ...brands[idx], ...pick(req.body) };
    if (!brands[idx].name.trim()) return res.status(400).json({ error: 'اسم العلامة مطلوب' });
    updateSettings({ brands });
    res.json(brands[idx]);
  });

  r.delete('/:id', (req, res) => {
    const s = getSettings();
    const gone = s.brands.find((b) => b.id === req.params.id);
    const brands = s.brands.filter((b) => b.id !== req.params.id);
    const activeBrandId = s.activeBrandId === req.params.id ? brands[0]?.id || '' : s.activeBrandId;
    updateSettings({ brands, activeBrandId });
    // حذف ملف الشعار المحلي إن لم تستخدمه علامة أخرى
    if (gone?.logoLocal && !brands.some((b) => b.logoLocal === gone.logoLocal)) {
      fs.rm(path.join(UPLOAD_DIR, path.basename(gone.logoLocal)), { force: true }, () => {});
    }
    res.json({ ok: true, activeBrandId });
  });

  r.post('/:id/activate', (req, res) => {
    const s = getSettings();
    if (!s.brands.some((b) => b.id === req.params.id)) return res.status(404).json({ error: 'العلامة غير موجودة' });
    updateSettings({ activeBrandId: req.params.id });
    res.json({ ok: true });
  });

  return r;
}
