// رسم سطر الترجمة كصورة PNG شفافة في المتصفح — يضمن تشكيل الحروف العربية واتجاهها الصحيح
export async function renderSubtitle(text, width) {
  const size = Math.round(width * 0.046);
  const font = `700 ${size}px "IBM Plex Sans Arabic", Tahoma, sans-serif`;
  try {
    await document.fonts.load(font, text);
  } catch {
    /* نكمل بخط النظام */
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = font;
  const maxW = width * 0.84;
  // تقسيم النص إلى أسطر بحسب العرض
  const lines = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxW && line) {
        lines.push(line);
        line = word;
      } else line = test;
    }
    if (line) lines.push(line);
  }
  const shown = lines.slice(0, 3);
  const lineH = Math.round(size * 1.45);
  const padX = Math.round(size * 0.7);
  const padY = Math.round(size * 0.45);
  const textW = Math.max(...shown.map((l) => ctx.measureText(l).width), 10);
  canvas.width = Math.min(width, Math.ceil(textW + padX * 2));
  canvas.height = Math.ceil(shown.length * lineH + padY * 2);
  ctx.font = font;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  const r = Math.round(size * 0.4);
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(0, 0, canvas.width, canvas.height, r);
  else ctx.rect(0, 0, canvas.width, canvas.height);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'rtl';
  shown.forEach((l, i) => ctx.fillText(l, canvas.width / 2, padY + lineH * i + lineH / 2));
  return canvas.toDataURL('image/png');
}

export const FRAME_WIDTH = { '9:16': 1080, '16:9': 1920, '1:1': 1080, '4:5': 1080 };
