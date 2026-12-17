// تقدير تكلفة الطلب على PiAPI بالدولار حسب إعداداته الفعلية (المدة، الدقة، الصوت…)
// الأسعار من توثيق PiAPI (نوفمبر 2026). يعيد null إن تعذّر التقدير.

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const secs = (v, d) => num(String(v ?? '').replace(/s$/, ''), d);

// أول رقم بالدولار في نص السعر المعروض (احتياطي للنماذج غير المفصّلة)
function fromLabel(label) {
  const m = /\$\s*([\d.]+)/.exec(label || '');
  return m ? Number(m[1]) : null;
}

const KLING_RATE = {
  '4.0': { std: 0.1667, pro: 0.25 },
  '4.0-flash': { std: 0.1, pro: 0.1 },
  '3.0': { std: 0.1, pro: 0.15, audioStd: 0.15, audioPro: 0.2 },
  '3.0-turbo': { std: 0.13, pro: 0.19 },
};
const KLING_OLD = { std: { 5: 0.2, 10: 0.39 }, pro: { 5: 0.33, 10: 0.66 } };

function klingVideo(v) {
  const version = v.version || '3.0';
  const mode = v.mode === 'pro' ? 'pro' : 'std';
  const dur = num(v.duration_a ?? v.duration_b ?? v.duration_c ?? v.duration_d ?? v.duration, 5);
  if (KLING_RATE[version]) {
    const r = KLING_RATE[version];
    const audio = v.enable_audio && version === '3.0';
    return dur * (audio ? (mode === 'pro' ? r.audioPro : r.audioStd) : r[mode]);
  }
  const d = dur >= 10 ? 10 : 5;
  return KLING_OLD[mode][d] * (v.enable_audio ? 2 : 1);
}

const SEEDANCE = {
  'seedance-2': { '480p': 0.1, '720p': 0.2, '1080p': 0.5 },
  'seedance-2-fast': { '480p': 0.048, '720p': 0.096 },
  'seedance-2-mini': { '480p': 0.042, '720p': 0.084 },
  'seedance-2.5': { '480p': 0.15, '720p': 0.35, '1080p': 0.8 },
};

const NANO = {
  nb2: { '1K': 0.06, '2K': 0.08, '4K': 0.12 },
  'nb-pro': { '1K': 0.105, '2K': 0.105, '4K': 0.18 },
  nb21: { '1K': 0.03, '2K': 0.04, '4K': 0.09 },
  flash: { '1K': 0.03, '2K': 0.03, '4K': 0.03 },
};

export function piapiPrice(fam, mode, v = {}) {
  const f = fam.id;
  const m = mode.id;
  try {
    if (f === 'kling' && (m === 't2v' || m === 'i2v' || m === 'omni' || m === 'sequence')) {
      if (m === 'sequence') return num(v.duration, 10) * (v.mode === 'pro' ? 0.25 : 0.1667);
      return klingVideo(v);
    }
    if (f === 'kling' && m === 'turbo') return num(v.duration, 5) >= 10 ? 0.56 : 0.28;
    if (f === 'kling-avatar') return num(v._audioSeconds, 8) * (v.mode === 'pro' ? 0.104 : 0.052);
    if (f === 'kling-lipsync') return Math.ceil(num(v._videoSeconds, 5) / 5) * 0.1;
    if (f === 'omnihuman') return num(v._audioSeconds, 8) * 0.13;
    if (f === 'seedance') {
      const variant = String(v.variant || mode.task_type || 'seedance-2-fast').replace(/-lr$/, '').replace('-less-restriction', '');
      const table = m === 's25' ? SEEDANCE['seedance-2.5'] : SEEDANCE[variant] || SEEDANCE['seedance-2-fast'];
      const rate = table[v.resolution || '720p'] ?? Object.values(table).pop();
      const lr = /lr|less-restriction/.test(String(v.variant || '')) ? 1.1 : 1;
      return num(v.duration, 5) * rate * lr;
    }
    if (f === 'veo') {
      const fast = !/^(3\.1|3)$/.test(String(v.variant || '3.1-fast'));
      const rate = fast ? (v.generate_audio ? 0.09 : 0.06) : v.generate_audio ? 0.24 : 0.12;
      return secs(v.duration, 8) * rate;
    }
    if (f === 'hailuo') {
      const fast = v.model === 'v2.3-fast';
      const long = num(v.duration, 6) >= 10;
      if (num(v.resolution, 768) === 1080) return fast ? 0.26 : 0.4;
      return fast ? (long ? 0.26 : 0.16) : long ? 0.45 : 0.23;
    }
    if (f === 'wan') return num(v.duration, 5) * (v.resolution === '1080P' ? 0.12 : 0.08);
    if (f === 'minimax-h3') return num(v.duration, 5) * 0.05;
    if (f === 'luma') return num(v.duration, 5) >= 9 ? 0.4 : 0.2;
    if (f === 'nano-banana') return (NANO[m] || NANO.nb2)[v.resolution || '1K'] ?? 0.06;
    if (f === 'seedream') return m === 'pro' ? (v.size === '2K' ? 0.136 : 0.068) : 0.052;
    if (f === 'gpt-image') return 0.05;
    if (f === 'udio') return 0.05;
  } catch {
    /* نكمل بالسعر المعروض */
  }
  return fromLabel(mode.price);
}
