export function element(tag, { className, text, ...attrs } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  for (const [key, value] of Object.entries(attrs)) {
    if (value != null && value !== false) node.setAttribute(key, value === true ? '' : value);
  }
  if (children.length) node.append(...children.filter(Boolean));
  return node;
}

export function safePath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || /^[/\\]{2}/.test(value)) return '';
  try {
    const url = new URL(value, location.origin);
    return url.origin === location.origin ? url.pathname + url.search + url.hash : '';
  } catch {
    return '';
  }
}

export function linkOf(value) {
  const path = safePath(value);
  if (path) return path;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

export function picture(value, alt = '', attrs = {}) {
  const src = safePath(value);
  return src ? element('img', { ...attrs, src, alt }) : null;
}

export function productUrl(product) {
  return '/product/' + encodeURIComponent(product.id);
}

export async function call(path, method = 'GET', body) {
  let res;
  try {
    res = await fetch(path, {
      method, credentials: 'same-origin',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error('تعذّر الاتصال بالمتجر. جرّب مرة ثانية.');
  }
  const result = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(result.error || 'تعذّر إكمال الطلب.');
    error.status = res.status;
    throw error;
  }
  return result;
}
