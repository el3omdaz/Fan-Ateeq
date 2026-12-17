import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';

const Ctx = createContext(null);

export function StoreProvider({ children }) {
  const [settings, setSettings] = useState(null);
  const [catalog, setCatalog] = useState({ categories: [], models: [] });
  const [library, setLibrary] = useState([]);
  const [toasts, setToasts] = useState([]);
  const [viewing, setViewing] = useState(null);
  const prevStatus = useRef(new Map());

  const toast = useCallback((text, kind = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'err' ? 7000 : 4000);
  }, []);

  const loadSettings = useCallback(async () => setSettings(await api.get('/api/settings')), []);

  // تبديل العلامة التجارية النشطة
  const activateBrand = useCallback(async (id) => {
    try {
      await api.post(`/api/brands/${id}/activate`);
      await loadSettings();
    } catch (e) {
      toast(e.message, 'err');
    }
  }, [loadSettings, toast]);
  const loadCatalog = useCallback(async () => {
    try {
      setCatalog(await api.get('/api/catalog'));
    } catch (e) {
      toast(e.message, 'err');
    }
  }, [toast]);

  const loadLibrary = useCallback(async () => {
    const items = await api.get('/api/library');
    // إشعار عند اكتمال أو فشل مهمة كانت جارية
    for (const it of items) {
      const before = prevStatus.current.get(it.id);
      if (before && before !== it.status) {
        if (it.status === 'completed') toast(`✓ اكتمل: ${it.title || it.model}`, 'ok');
        if (it.status === 'failed') toast(`✕ فشل: ${it.title || it.model} — ${it.error || ''}`, 'err');
      }
      prevStatus.current.set(it.id, it.status);
    }
    setLibrary(items);
    return items;
  }, [toast]);

  useEffect(() => {
    loadSettings().catch((e) => toast(e.message, 'err'));
    loadCatalog();
    loadLibrary().catch(() => {});
  }, [loadSettings, loadCatalog, loadLibrary]);

  const active = library.filter((i) => i.status === 'processing' || i.status === 'pending');
  const hasActive = active.length > 0;

  // تحديث دوري: أسرع عند وجود مهام جارية
  useEffect(() => {
    const t = setInterval(() => loadLibrary().catch(() => {}), hasActive ? 3000 : 15000);
    return () => clearInterval(t);
  }, [hasActive, loadLibrary]);

  const value = useMemo(
    () => ({ settings, setSettings, loadSettings, activateBrand, catalog, loadCatalog, library, setLibrary, loadLibrary, active, toast, toasts, viewing, setViewing }),
    [settings, loadSettings, activateBrand, catalog, loadCatalog, library, loadLibrary, active, toast, toasts, viewing]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useStore = () => useContext(Ctx);
