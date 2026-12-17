import { call, element as el, linkOf, picture, productUrl } from './common.js';

const main = document.getElementById('main');
const header = document.getElementById('header');
const footer = document.getElementById('footer');
const preview = document.documentElement.hasAttribute('data-preview');
const number = new Intl.NumberFormat('ar', { maximumFractionDigits: 3 });
const layouts = ['classic', 'editorial', 'gallery'];
const sections = ['hero', 'banner', 'offers', 'catalog'];
const appearance = ['background', 'accent', 'typography', 'density', 'heroAlign', 'buttonStyle', 'columns'];
const slug = (path, prefix) => {
  if (!path.startsWith(prefix)) return '';
  try { return decodeURIComponent(path.slice(prefix.length)); } catch { return ''; }
};
const pageUrl = (page) => '/pages/' + encodeURIComponent(page.id);
const link = (text, href, className, current = false) => el('a', {
  text, href, className, 'aria-current': current ? 'page' : null,
});

function visibleDestination(value, data) {
  const href = linkOf(value);
  const target = /^\/(pages|product)\/([a-f0-9-]+)(?=[/?#]|$)/.exec(href);
  if (!target) return href;
  const list = target[1] === 'pages' ? data.pages : data.products;
  return list.some(({ id }) => id === target[2]) ? href : '';
}

function lightColor(hex) {
  const linear = hex.slice(1).match(/../g).map((channel) => {
    const value = parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722 > 0.37;
}

function theme(settings) {
  const hex = (value, fallback) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : fallback;
  const choice = (value, allowed, fallback) => allowed.includes(value) ? value : fallback;
  const background = hex(settings.background, '#17231f');
  const accent = hex(settings.accent, '#dfbc83');
  const root = document.documentElement;
  const layout = choice(settings.style, layouts, 'classic');
  const columns = Number.isInteger(settings.columns) && settings.columns >= 2 && settings.columns <= 4 ? settings.columns : 4;
  root.style.setProperty('--background', background);
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-ink', lightColor(accent) ? '#181611' : '#fffdf7');
  root.style.setProperty('--columns', columns);
  root.dataset.scheme = lightColor(background) ? 'light' : 'dark';
  root.dataset.layout = layout;
  root.dataset.typography = choice(settings.typography, ['serif', 'modern', 'editorial'], 'serif');
  root.dataset.density = choice(settings.density, ['airy', 'balanced', 'compact'], 'balanced');
  root.dataset.heroAlign = choice(settings.heroAlign, ['start', 'center', 'end'], layout === 'gallery' ? 'center' : 'start');
  root.dataset.buttonStyle = choice(settings.buttonStyle, ['solid', 'outline'], layout === 'editorial' ? 'outline' : 'solid');
}

function pageTheme(settings, page) {
  if (!page) return settings;
  const style = layouts.includes(page.layout) ? page.layout : settings.style;
  const local = Object.fromEntries(appearance.flatMap((key) => page[key] == null || page[key] === '' || page[key] === 'inherit' ? [] : [[key, page[key]]]));
  return { ...settings, style, ...local };
}

function price(product, currency) {
  if (typeof product.price !== 'number') return '';
  return [number.format(product.price), currency].filter(Boolean).join(' ');
}

function collectionGrid(products, settings) {
  const grid = el('div', { className: 'products' });
  for (const product of products) {
    const image = picture(product.image, product.name, { loading: 'lazy', decoding: 'async' });
    const value = price(product, settings.currency);
    grid.append(el('article', { className: 'product' },
      el('a', { href: productUrl(product), className: 'product-link' },
        el('span', { className: 'product-image' }, image),
        el('span', { className: 'product-text' },
          el('span', { className: 'category', text: product.category }),
          el('strong', { text: product.name }),
          product.tagline && el('span', { className: 'product-tagline', text: product.tagline }),
          value && el('span', { className: 'price', text: value }),
        ),
      ),
    ));
  }
  return grid;
}

function catalog(products, settings, filter = false) {
  const section = el('section', { className: 'section', id: 'catalog' });
  const filters = filter ? [...new Set(products.map((product) => product.category).filter(Boolean))] : [];
  const rows = el('div');
  let buttons = [];

  function show(category = '') {
    const visible = category ? products.filter((product) => product.category === category) : products;
    rows.replaceChildren(visible.length ? collectionGrid(visible, settings) : el('p', { className: 'empty', text: 'لا توجد منتجات معروضة حاليًا.' }));
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.category === category));
  }

  if (filter) section.append(el('h2', { text: 'المنتجات' }));
  if (filters.length > 1) {
    buttons = ['', ...filters].map((category) => {
      const button = el('button', { type: 'button', text: category || 'الكل', 'data-category': category });
      button.addEventListener('click', () => show(category));
      return button;
    });
    section.append(el('div', { className: 'categories', 'aria-label': 'تصفية حسب القسم' }, ...buttons));
  }
  section.append(rows);
  show();
  return section;
}

function banner(settings) {
  const image = picture(settings.bannerImage, '', { loading: 'lazy', decoding: 'async' });
  if (!image && !settings.announcement) return null;
  return el('section', { className: 'banner', 'aria-label': 'البانر' }, image,
    settings.announcement && el('p', { text: settings.announcement, 'data-design-field': 'announcement' }),
  );
}

function offerSection(offers) {
  if (!offers.length) return null;
  const grid = el('div', { className: 'offers' });
  for (const offer of offers) {
    const href = linkOf(offer.href);
    grid.append(el('article', { className: 'offer' },
      picture(offer.image, '', { loading: 'lazy', decoding: 'async' }),
      el('div', { className: 'offer-content' },
        el('h3', { text: offer.title }),
        offer.description && el('p', { text: offer.description }),
        href && link('شاهد العرض', href, 'text-link'),
      ),
    ));
  }
  return el('section', { className: 'section', id: 'offers' }, el('h2', { text: 'العروض الخاصة' }), grid);
}

function home(data) {
  const { settings, products, offers } = data;
  const image = picture(settings.heroImage, '', { fetchpriority: 'high', decoding: 'async' });
  const hero = el('section', { className: 'hero' + (image ? ' has-image' : '') },
    el('div', { className: 'hero-copy' },
      el('h1', { text: settings.headline || settings.name, 'data-design-field': 'headline' }),
      settings.tagline && el('p', { className: 'hero-tagline', text: settings.tagline, 'data-design-field': 'tagline' }),
      link(settings.cta || 'تصفّح المنتجات', visibleDestination(settings.ctaHref, data) || '#catalog', 'primary'),
    ),
    image && el('div', { className: 'hero-art', 'data-design-field': 'heroImage' }, image),
  );
  const blocks = { hero, banner: banner(settings), offers: offerSection(offers), catalog: catalog(products, settings, true) };
  const order = Array.isArray(settings.sectionOrder) ? settings.sectionOrder.filter((key) => sections.includes(key)) : [];
  main.replaceChildren(...[...new Set([...order, ...sections])].map((key) => blocks[key]).filter(Boolean));
}

function subpage(page, data) {
  const { settings, products } = data;
  document.title = page.title + ' | ' + settings.name;
  const image = picture(settings.fieldAccess?.heroImage === 'site' ? settings.heroImage : page.image, '', { decoding: 'async', fetchpriority: 'high' });
  const headline = settings.fieldAccess?.headline === 'site' ? settings.headline : page.headline;
  const actions = (page.links || []).map((entry) => {
    const target = visibleDestination(entry.href, data);
    return target && link(entry.label, target, entry.appearance === 'button' ? 'primary' : 'text-link');
  }).filter(Boolean);
  main.replaceChildren(el('section', { className: 'subpage' + (image ? ' has-image' : '') },
    el('div', { className: 'subpage-copy' },
      link('الرئيسية', '/', 'text-link'),
      el('h1', { text: headline || page.title, 'data-design-field': 'headline' }),
      page.body && el('p', { className: 'long-copy', text: page.body, 'data-design-field': 'body' }),
      actions.length && el('div', { className: 'subpage-actions' }, ...actions),
    ),
    image && el('div', { className: 'subpage-art', 'data-design-field': 'image' }, image),
  ));
  if (page.kind === 'collection') {
    main.append(catalog(products.filter((product) => product.category === page.category), settings));
  }
}

function productPage(product, { settings, products, pages }) {
  const collection = pages.find((page) => page.kind === 'collection' && page.category === product.category);
  const image = picture(product.image, product.name, { fetchpriority: 'high', decoding: 'async' });
  const value = price(product, settings.currency);
  const related = products.filter((item) => item.id !== product.id && item.category === product.category).slice(0, 3);
  document.title = product.name + ' | ' + settings.name;
  main.replaceChildren(el('section', { className: 'detail' },
    el('div', { className: 'detail-copy' },
      link(collection?.title || 'جميع المنتجات', collection ? pageUrl(collection) : '/#catalog', 'text-link'),
      el('h1', { text: product.name }),
      product.tagline && el('p', { className: 'detail-tagline', text: product.tagline }),
      value && el('p', { className: 'price', text: value }),
      product.description && el('p', { className: 'long-copy', text: product.description }),
    ),
    image && el('div', { className: 'detail-art' }, image),
  ));
  if (related.length) main.append(el('section', { className: 'section' },
    el('h2', { text: 'من نفس القسم' }), collectionGrid(related, settings),
  ));
}

function notFound() {
  main.replaceChildren(el('section', { className: 'section error' },
    el('h1', { text: 'الصفحة غير متاحة' }), link('ارجع إلى الرئيسية', '/', 'primary'),
  ));
}

function render(data, target) {
  const url = new URL(target, location.origin);
  const path = url.pathname.replace(/\/$/, '') || '/';
  const { settings } = data;
  const currentPage = data.pages.find((item) => item.id === slug(path, '/pages/'));
  theme(pageTheme(settings, currentPage));
  document.title = settings.name || 'المتجر';
  const logo = picture(settings.logo, '', { decoding: 'async' });
  const menu = (settings.navigation || []).map((entry) => ({ label: entry.label, href: visibleDestination(entry.href, data) }))
    .filter(({ href }) => href);
  const destinations = new Set(menu.map(({ href }) => href));
  const headerLayout = settings.logoPlacement === 'center' ? 'header-inner header-centered' : 'header-inner';
  header.replaceChildren(el('div', { className: headerLayout },
    el('a', { href: '/', className: 'brand', 'aria-label': settings.name },
      logo, (settings.showBrandName !== false || !logo) && el('span', { text: settings.name }),
    ),
    el('nav', { 'aria-label': 'تنقل المتجر' },
      link('الرئيسية', '/', '', path === '/'),
      ...menu.map(({ label, href }) => link(label, href, '', href === path)),
      ...data.pages.filter((page) => page.showInMenu !== false && !destinations.has(pageUrl(page)))
        .map((page) => link(page.title, pageUrl(page), '', currentPage?.id === page.id)),
      link('المنتجات', '/#catalog'),
      !!data.offers.length && link('العروض', '/#offers'),
    ),
  ));
  footer.replaceChildren(el('span', { text: settings.name }), link('الرئيسية', '/'));
  footer.hidden = false;
  if (path === '/') home(data);
  else if (path.startsWith('/product/')) {
    const product = data.products.find((item) => item.id === slug(path, '/product/'));
    if (product) productPage(product, data);
    else notFound();
  } else if (currentPage) subpage(currentPage, data);
  else notFound();
  if (url.hash) {
    const anchor = document.getElementById(url.hash.slice(1));
    if (anchor) anchor.scrollIntoView();
  }
}

function showError(error) {
  main.replaceChildren(el('p', { className: 'loading', role: 'alert', text: error.message }));
}

function previewData(source) {
  return {
    settings: source.settings,
    products: Array.isArray(source.products) ? source.products : [],
    offers: Array.isArray(source.offers) ? source.offers : [],
    pages: Array.isArray(source.pages) ? source.pages : [],
  };
}

function startPreview() {
  let data;
  let target;
  const onMessage = (event) => {
    if (event.source !== window.parent || event.origin !== location.origin || event.data?.type !== 'store-design-preview') return;
    if (!event.data.data?.settings) return;
    const path = linkOf(event.data.path || '/');
    if (!path.startsWith('/')) return;
    try {
      data = previewData(event.data.data);
      target = path;
      render(data, target);
    } catch (error) {
      showError(error);
    }
  };

  window.addEventListener('message', onMessage);
  document.addEventListener('click', (event) => {
    const anchor = event.target.closest('a[href]');
    if (!anchor || !data) return;
    event.preventDefault();
    const href = anchor.getAttribute('href');
    if (href === '#main') return main.focus();
    const path = href.startsWith('#') ? target.split('#')[0] + href : linkOf(href);
    if (!path.startsWith('/')) return;
    const from = new URL(target, location.origin);
    const next = new URL(path, location.origin);
    target = path;
    if (from.pathname === next.pathname && next.hash) {
      document.getElementById(next.hash.slice(1))?.scrollIntoView();
    } else {
      render(data, target);
      if (!next.hash) window.scrollTo({ top: 0, behavior: 'instant' });
    }
    window.parent.postMessage({ type: 'store-design-navigate', path, label: anchor.textContent.trim() }, location.origin);
  });
  window.parent.postMessage({ type: 'store-design-ready' }, location.origin);
}

if (preview) startPreview();
else call('/api/store').then((data) => render(previewData(data), location.href)).catch(showError);
