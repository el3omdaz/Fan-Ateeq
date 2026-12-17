import { call, element as el, picture, productUrl } from './common.js';

const $ = (id) => document.getElementById(id);
const field = (form, name) => form.elements.namedItem(name);
const tabs = [...document.querySelectorAll('[data-tab]')];
const state = { settings: {}, products: [], offers: [], pages: [], ai: {} };
const editors = {};
const settingsImages = {};
const appearanceOptions = {
  typography: ['خط العناوين', [['serif', 'كلاسيكي'], ['modern', 'حديث'], ['editorial', 'تحريري']]],
  density: ['المسافات', [['airy', 'واسعة'], ['balanced', 'متوازنة'], ['compact', 'مدمجة']]],
  heroAlign: ['محاذاة العنوان', [['start', 'البداية'], ['center', 'الوسط'], ['end', 'النهاية']]],
  buttonStyle: ['شكل الزر', [['solid', 'ممتلئ'], ['outline', 'بإطار']]],
  columns: ['أعمدة المنتجات', [[2, 'عمودان'], [3, 'ثلاثة أعمدة'], [4, 'أربعة أعمدة']]],
};
const defaultAppearance = { typography: 'serif', density: 'balanced', heroAlign: 'start', buttonStyle: 'solid', columns: 3 };
const colors = { background: 'لون الخلفية', accent: 'لون التفاصيل' };
const appearanceFields = [...Object.keys(appearanceOptions), ...Object.keys(colors)];
const settingsFields = ['name', 'headline', 'tagline', 'cta', 'announcement', 'style', 'currency', 'logoPlacement', ...appearanceFields];
const themeFields = new Set(['style', ...appearanceFields]);
const editorTypes = {
  product: { collection: 'products', label: 'المنتج', text: ['name', 'category', 'tagline', 'description'], check: 'published' },
  offer: { collection: 'offers', label: 'العرض', text: ['title', 'description', 'href'], check: 'active' },
  page: { collection: 'pages', label: 'الصفحة', text: ['title', 'kind', 'category', 'headline', 'body', 'layout'], check: 'published' },
};
const IMAGE_MAX = 8 * 1024 * 1024;
const IMPORT_CHUNK = 20;
const permittedImage = (file) => /\.(jpe?g|png|webp)$/i.test(file.name) && (!file.type || /^image\/(jpe?g|png|webp)$/i.test(file.type));
let uploadCount = 0;
let importing = false;
let selection = [];
let menuDraft;
let heroHref = '';
let previewReady = false;
let initialRoute = true;
const route = new URLSearchParams(location.search);

const permission = (key) => state.settings.fieldAccess?.[key] || 'editable';
const canEdit = (key) => permission(key) !== 'site';
const settingGroup = (key) => themeFields.has(key) ? 'theme' : ['logoPlacement', 'showBrandName'].includes(key) ? 'logo' : key;
const canEditSetting = (key) => permission(settingGroup(key)) === 'editable';
const canEditPage = (key) => canEdit('pages') && (key === 'headline' ? canEdit('headline')
  : key === 'image' ? canEdit('heroImage')
  : key === 'layout' || appearanceFields.includes(key) ? canEdit('theme')
  : true);

function appearanceControls(target, inherit) {
  const controls = Object.entries(appearanceOptions).map(([key, [label, options]]) =>
    el('label', { text: label }, el('select', { name: key },
      inherit && el('option', { value: '', text: 'من مظهر المتجر' }),
      ...options.map(([value, text]) => el('option', { value, text })),
    )),
  );
  if (inherit) {
    for (const [key, label] of Object.entries(colors)) {
      controls.push(el('label', { text: label }, el('input', {
        name: key, type: 'text', dir: 'ltr', maxlength: 7, placeholder: '#0d201d', pattern: '#[0-9a-fA-F]{6}',
      })));
    }
  }
  target.replaceChildren(...controls);
}

function valueFor(key, value) {
  return key === 'columns' && value ? Number(value) : value;
}

function setFieldAccess(control, allowed, scope) {
  control.disabled = !allowed;
  const label = control.closest('label');
  if (!label) return;
  label.querySelector('.field-access')?.remove();
  if (!allowed) label.append(el('span', { className: 'field-access', text: scope === 'page' ? 'قابل للتعديل من الصفحة' : 'محدد في تصميم المتجر' }));
}

function button(text, click, attrs) {
  const node = el('button', { type: 'button', text, ...attrs });
  node.addEventListener('click', click);
  return node;
}

function status(node, message, error = false) {
  node.textContent = message;
  node.classList.toggle('error', error);
  node.hidden = !message && node.id === 'notice';
}
const notify = (message, error) => status($('notice'), message, error);

function lock(form) {
  if (form.dataset.busy) return null;
  form.dataset.busy = 'yes';
  const controls = [...form.elements].filter((node) => !node.disabled);
  for (const node of controls) node.disabled = true;
  return () => {
    delete form.dataset.busy;
    for (const node of controls) node.disabled = false;
  };
}

function tab(name) {
  for (const item of tabs) {
    const id = item.dataset.tab;
    item.setAttribute('aria-pressed', String(id === name));
    $(id + '-panel').hidden = id !== name;
  }
  if (name === 'settings') renderHeroDestination();
}

function replace(kind, item) {
  const list = state[editorTypes[kind].collection];
  const index = list.findIndex(({ id }) => id === item.id);
  if (index < 0) list.push(item);
  else list[index] = item;
}

function encode(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('تعذّر قراءة الصورة.'));
    reader.readAsDataURL(file);
  });
}

async function upload(file) {
  if (!permittedImage(file)) throw new Error('اختر صورة JPG أو PNG أو WebP.');
  if (file.size > IMAGE_MAX) throw new Error('اختر صورة حجمها 8 ميغابايت أو أقل.');
  let dataUrl = await encode(file);
  if (!file.type) {
    const ext = file.name.split('.').pop().toLowerCase();
    dataUrl = dataUrl.replace(/^data:[^;]+;/, 'data:image/' + (ext === 'jpg' ? 'jpeg' : ext) + ';');
  }
  const { url } = await call('/api/admin/upload', 'POST', { name: file.name, dataUrl });
  return url;
}

function mediaTile({ label, value, update, error, selected, choose }) {
  const img = picture(value);
  const preview = el('div', { className: 'media-preview' }, img || el('span', { text: 'بدون صورة' }));
  const commands = el('div', { className: 'actions' });
  if (update) {
    const input = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
    const picker = el('label', { className: 'picker', text: img ? 'استبدل' : 'ارفع صورة' }, input);
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      uploadCount++;
      input.disabled = true;
      picker.firstChild.textContent = 'جارٍ الرفع…';
      try {
        update(await upload(file));
      } catch (err) {
        error(err.message);
      } finally {
        uploadCount--;
        input.disabled = false;
        input.value = '';
        picker.firstChild.textContent = img ? 'استبدل' : 'ارفع صورة';
      }
    });
    commands.append(picker);
    if (img) commands.append(button('إزالة من العرض', () => update('')));
  }
  if (choose) commands.append(button(selected ? 'مستخدمة' : 'استخدم هذه الصورة', choose, { disabled: selected }));
  return el('div', { className: 'media-tile' + (selected ? ' media-selected' : '') },
    el('strong', { className: 'media-title', text: label }), preview, commands,
  );
}

function thumbnail(path) {
  return el('div', { className: 'thumbnail' }, picture(path, '', { loading: 'lazy' }));
}

function row({ image, title, summary, commands }) {
  return el('article', { className: 'catalog-row' }, thumbnail(image),
    el('div', { className: 'catalog-main' }, el('strong', { text: title }), el('span', { className: 'summary', text: summary })),
    el('div', { className: 'actions' }, ...commands),
  );
}

function categoryOptions() {
  const names = new Set([...state.products, ...state.pages].map(({ category }) => category).filter(Boolean));
  $('category-list').replaceChildren(...[...names].sort((a, b) => a.localeCompare(b, 'ar')).map((name) => el('option', { value: name })));
}

const pagePath = (item) => '/pages/' + encodeURIComponent(item.id);

function destinationEditor(value, update, label = 'الوجهة') {
  const options = [
    ['', 'اختر وجهة'],
    ['/', 'الرئيسية'],
    ['/#catalog', 'جميع المنتجات'],
    ['/#offers', 'العروض الخاصة'],
    ...state.pages.map((item) => [pagePath(item), item.title + (item.published ? '' : ' (مسودة)')]),
    ...state.products.filter((item) => item.published).map((item) => [productUrl(item), 'منتج · ' + item.name]),
    ['custom', 'رابط آخر'],
  ];
  const select = el('select', { 'aria-label': label }, ...options.map(([value, text]) => el('option', { value, text })));
  select.value = options.some(([choice]) => choice === value) ? value : 'custom';
  const input = el('input', {
    type: 'text', dir: 'ltr', maxlength: 600, placeholder: 'https://… أو /path', 'aria-label': 'عنوان الرابط',
  });
  input.value = select.value === 'custom' ? value : '';
  input.hidden = select.value !== 'custom';
  select.addEventListener('change', () => {
    input.hidden = select.value !== 'custom';
    update(input.hidden ? select.value : input.value.trim());
    if (!input.hidden) input.focus();
  });
  input.addEventListener('input', () => update(input.value.trim()));
  return el('div', { className: 'destination' }, el('label', { text: label }, select), input);
}

function renderMenu() {
  const navigation = state.settings.navigation || [];
  const rows = navigation.map((entry, index) => {
    const target = state.pages.find((page) => pagePath(page) === entry.href);
    return row({
      title: entry.label,
      summary: target ? target.title + (target.published ? '' : ' · مسودة') : entry.href || 'بانتظار اختيار وجهة',
      commands: [
        target && button(canEdit('pages') ? 'حرّر الصفحة' : 'معاينة الصفحة', () => openEditor('page', target, !canEdit('pages'))),
        canEdit('pages') && button('الوجهة', () => openMenu(index), { 'aria-label': 'وجهة ' + entry.label }),
      ],
    });
  });
  $('admin-menu').replaceChildren(...(rows.length ? rows : [el('p', { className: 'empty', text: 'أضف اسم زر مثل «رجالي»، ثم أنشئ صفحته أو اختر وجهته.' })]));
  const unlinked = [...new Set(state.products.map(({ category }) => category).filter(Boolean))]
    .filter((category) => !state.pages.some((item) => item.kind === 'collection' && item.category === category));
  $('category-pages').replaceChildren(...(canEdit('pages') ? unlinked : []).map((category) =>
    button('+ صفحة لـ ' + category, () => openMenu(-1, { label: category, href: '' })),
  ));
}

function openMenu(index = -1, entry = state.settings.navigation?.[index]) {
  const form = $('menu-form');
  const original = state.settings.navigation?.[index];
  menuDraft = { index, label: entry?.label || '', href: entry?.href || '', originalLabel: original?.label, originalHref: original?.href };
  field(form, 'label').value = menuDraft.label;
  status($('menu-status'), '');
  $('delete-menu').hidden = index < 0;
  $('menu-destination').replaceChildren(destinationEditor(menuDraft.href, (href) => { menuDraft.href = href; }));
  $('menu-dialog').showModal();
}

async function saveMenu(remove = false) {
  const form = $('menu-form');
  const label = field(form, 'label').value.trim();
  if (!remove && !label) return field(form, 'label').reportValidity();
  const unlock = lock(form);
  if (!unlock) return;
  const navigation = [...(state.settings.navigation || [])];
  const { index, href } = menuDraft;
  if (remove) navigation.splice(index, 1);
  else if (index === -1) navigation.push({ label, href });
  else navigation[index] = { label, href };
  try {
    ({ settings: state.settings } = await call('/api/admin/settings', 'PUT', { navigation }));
    $('menu-dialog').close();
    renderMenu();
    notify(remove ? 'تمت إزالة الرابط من القائمة.' : 'تم حفظ زر القائمة.');
  } catch (error) { status($('menu-status'), error.message, true); } finally { unlock(); }
}

function renderLists() {
  categoryOptions();
  renderMenu();
  const products = state.products.map((item) => row({
    image: item.image, title: item.name,
    summary: [item.category, item.price == null ? '' : [item.price, state.settings.currency].join(' '), item.published ? 'منشور' : 'مسودة'].filter(Boolean).join(' · '),
    commands: [
      item.published && el('a', { className: 'button', href: productUrl(item), target: '_blank', rel: 'noopener', text: 'افتح' }),
      canEdit('products') && button('تحرير', () => openEditor('product', item), { 'aria-label': 'تحرير ' + item.name }),
    ],
  }));
  const offers = state.offers.map((item) => row({
    image: item.image, title: item.title, summary: item.active ? 'ظاهر في المتجر' : 'مخفي',
    commands: [canEdit('offers') && button('تحرير', () => openEditor('offer', item), { 'aria-label': 'تحرير ' + item.title })],
  }));
  const pages = state.pages.map((item) => row({
    image: item.image, title: item.title,
    summary: [(item.kind === 'collection' ? 'قسم ' + item.category : 'محتوى'), item.published ? 'منشورة' : 'مسودة'].join(' · '),
    commands: [
      item.kind === 'collection' && canEdit('products') && button('رفع منتجات', () => {
        field($('import-form'), 'category').value = item.category;
        tab('import');
        field($('import-form'), 'category').focus();
      }, { 'aria-label': 'رفع منتجات لصفحة ' + item.title, disabled: importing }),
      item.published && el('a', { className: 'button', href: '/pages/' + encodeURIComponent(item.id), target: '_blank', rel: 'noopener', text: 'افتح' }),
      canEdit('pages') && button('تحرير', () => openEditor('page', item), { 'aria-label': 'تحرير ' + item.title }),
      button(canEdit('pages') ? 'صمّم الصفحة' : 'معاينة الصفحة', () => openEditor('page', item, true), { 'aria-label': 'معاينة التصميم · ' + item.title }),
    ],
  }));
  for (const [id, rows, message] of [
    ['admin-products', products, 'أضف منتجًا أو ارفع صور المنتجات دفعة واحدة.'],
    ['admin-offers', offers, 'أضف عرضك الأول ليظهر في الرئيسية.'],
    ['admin-pages', pages, 'أضف صفحة محتوى أو قسمًا جديدًا للمنتجات.'],
  ]) $(id).replaceChildren(...(rows.length ? rows : [el('p', { className: 'empty', text: message })]));
}

function renderSettings() {
  const form = $('settings');
  let locked = false;
  for (const key of settingsFields) {
    const control = field(form, key);
    const allowed = canEditSetting(key);
    control.value = state.settings[key] ?? defaultAppearance[key] ?? (key === 'logoPlacement' ? 'start' : '');
    setFieldAccess(control, allowed, permission(settingGroup(key)));
    if (!allowed) locked = true;
  }
  const brandName = field(form, 'showBrandName');
  brandName.checked = state.settings.showBrandName !== false;
  setFieldAccess(brandName, canEditSetting('showBrandName'), permission('logo'));
  locked ||= ['logo', 'heroImage', 'bannerImage'].some((key) => !canEditSetting(key));
  $('settings-access').hidden = !locked;
  $('settings-access').textContent = 'بعض الخيارات لها صلاحيات محددة في تصميم المتجر.';
  for (const key of ['logo', 'heroImage', 'bannerImage']) settingsImages[key] = state.settings[key] || '';
  $('store-name').textContent = state.settings.name || 'إدارة المتجر';
  heroHref = state.settings.ctaHref || '';
  renderHeroDestination();
  renderSettingsMedia();
}

function renderHeroDestination() {
  const control = destinationEditor(heroHref, (href) => { heroHref = href; }, 'وجهة زر الواجهة');
  for (const input of control.querySelectorAll('select, input')) input.disabled = !canEditSetting('cta');
  $('hero-destination').replaceChildren(control);
}

function renderSettingsMedia() {
  $('settings-media').replaceChildren(...[
    ['logo', 'الشعار'], ['heroImage', 'صورة الواجهة'], ['bannerImage', 'صورة البانر'],
  ].map(([key, label]) => mediaTile({
    label: canEditSetting(key) ? label : label + (permission(key) === 'page' ? ' · يعدّل من الصفحة' : ' · محدد للموقع'),
    value: settingsImages[key], error: (msg) => notify(msg, true),
    update: canEditSetting(key) ? (url) => { settingsImages[key] = url; renderSettingsMedia(); } : undefined,
  })));
}

function editorMessage(kind, message, error = false) {
  status($(kind + '-status'), message, error);
}

function renderEditorMedia(kind) {
  const draft = editors[kind];
  const contents = [mediaTile({
    label: kind === 'product' ? 'الصورة المعروضة' : kind === 'page' && !canEditPage('image') ? 'الصورة المعتمدة للموقع' : 'الصورة',
    value: draft.image || '',
    update: kind === 'page' && !canEditPage('image') ? undefined : (url) => {
      draft.image = url;
      if (kind === 'product' && url && !draft.originalImage) draft.originalImage = url;
      renderEditorMedia(kind);
      if (kind === 'page') sendPagePreview();
    },
    error: (msg) => editorMessage(kind, msg, true),
  })];
  if (kind === 'product') {
    for (const [key, label] of [['originalImage', 'صورتك الأصلية'], ['imageCandidate', 'الصورة المقترحة']]) {
      if (draft[key]) contents.push(mediaTile({
        label, value: draft[key], selected: draft.image === draft[key],
        choose: () => { draft.image = draft[key]; renderEditorMedia(kind); },
      }));
    }
  }
  $(kind + '-media').replaceChildren(...contents);
}

function openEditor(kind, item = {}, designMode = false) {
  const type = editorTypes[kind];
  const form = $(kind + '-form');
  form.reset();
  const draft = { ...item };
  if (kind === 'page') {
    draft.links = (item.links || []).map((link) => ({ ...link }));
    draft.designSession = item.designSession || { variants: [], selected: null, instructions: '', count: 3, device: 'desktop', path: '' };
  }
  editors[kind] = draft;
  for (const key of type.text) field(form, key).value = item[key] ?? ({ kind: 'collection', layout: 'inherit' }[key] || '');
  field(form, type.check).checked = !!item[type.check];
  $(kind + '-heading').textContent = item.id ? 'تحرير ' + type.label : 'إضافة ' + type.label;
  $('delete-' + kind).hidden = !item.id;
  editorMessage(kind, '');
  if (kind === 'product') {
    field(form, 'price').value = item.price ?? '';
    $('product-ai').replaceChildren(
      button('اكتب وصفًا بالذكاء الاصطناعي', () => editWithAI('copy'), { disabled: !item.id || !state.ai.copy }),
      button('اقترح صورة احترافية', () => editWithAI('image'), { disabled: !item.id || !state.ai.image }),
      !item.id && el('span', { className: 'hint', text: 'احفظ المنتج أولًا لاستخدام أدوات الذكاء الاصطناعي.' }),
    );
  }
  if (kind === 'page') {
    field(form, 'showInMenu').checked = item.showInMenu !== false;
    for (const key of appearanceFields) field(form, key).value = item[key] ?? '';
    updatePageKind();
    renderPageLinks();
    configurePageEditor();
    $('page-appearance').open = false;
    $('page-design').open = designMode;
    renderPageDesigner();
    status($('design-status'), draft.designSession.notice || '');
  }
  renderEditorMedia(kind);
  if (!$(kind + '-dialog').open) $(kind + '-dialog').showModal();
  if (kind === 'page' && designMode) {
    sendPagePreview();
    if (designEditable()) $('design-instructions').focus();
    else $('design-desktop').focus();
  }
}

function renderPageLinks() {
  const links = editors.page.links;
  $('add-page-link').disabled = links.length >= 20;
  $('page-links').replaceChildren(...links.map((link, index) => {
    const title = el('input', { type: 'text', maxlength: 80, required: true, value: link.label });
    title.addEventListener('input', () => { link.label = title.value.trim(); });
    const appearance = el('select', {},
      el('option', { value: 'link', text: 'رابط نصي' }),
      el('option', { value: 'button', text: 'زر' }),
    );
    appearance.value = link.appearance;
    appearance.addEventListener('change', () => { link.appearance = appearance.value; });
    return el('div', { className: 'page-link-row' },
      el('label', { text: 'النص الظاهر' }, title),
      el('label', { text: 'طريقة العرض' }, appearance),
      destinationEditor(link.href, (href) => { link.href = href; }),
      el('div', { className: 'actions' },
        button('أنشئ صفحة للوجهة', () => {
          if (uploadCount || !title.reportValidity()) return;
          const parent = { ...editors.page, ...bodyFor('page') };
          openEditor('page', { title: link.label, kind: 'content', showInMenu: false, back: { parent, index } });
        }),
        button('إزالة الرابط', () => { links.splice(index, 1); renderPageLinks(); }),
      ),
    );
  }));
}

function updatePageKind() {
  $('page-category').hidden = field($('page-form'), 'kind').value !== 'collection';
}

function designEditable() {
  return canEditPage('layout') || canEditPage('body') || canEditPage('headline');
}

function configurePageEditor() {
  const form = $('page-form');
  for (const key of [...editorTypes.page.text, ...appearanceFields, 'showInMenu', 'published']) {
    const control = field(form, key);
    setFieldAccess(control, canEditPage(key), 'site');
  }
  $('save-page').hidden = !canEdit('pages');
  $('delete-page').hidden = !editors.page.id || !canEdit('pages');
  $('page-links').closest('fieldset').disabled = !canEdit('pages');
  const limits = [
    !canEditPage('headline') && 'عنوان الواجهة',
    !canEditPage('image') && 'الصورة',
    !canEditPage('layout') && 'التوزيع والمظهر',
  ].filter(Boolean);
  $('page-access').hidden = !limits.length;
  $('page-access').textContent = limits.length ? 'عناصر يحددها تصميم المتجر · ' + limits.join('، ') : '';
  $('design-request').hidden = !designEditable();
}

function variantValues(variant) {
  const values = {};
  if (!variant) return values;
  for (const key of ['layout', 'headline', 'body', ...appearanceFields]) {
    if (canEditPage(key) && Object.hasOwn(variant, key) && variant[key] !== undefined) values[key] = variant[key];
  }
  return values;
}

function previewPage() {
  const draft = editors.page;
  return { ...draft, ...bodyFor('page', true), id: draft.id || 'design-draft', published: true, designSession: undefined, back: undefined, menuLink: undefined };
}

function sendPagePreview() {
  if (!previewReady || !$('page-dialog').open || !$('page-design').open || !editors.page) return;
  const session = editors.page.designSession;
  const currentPage = { ...previewPage(), ...variantValues(session.variants[session.selected]) };
  const pages = [...state.pages.filter(({ id }) => id !== currentPage.id).map((page) => ({ ...page, published: true })), currentPage];
  const data = {
    settings: state.settings,
    products: state.products.filter((product) => product.published),
    offers: state.offers.filter((offer) => offer.active),
    pages,
  };
  $('design-preview').contentWindow.postMessage({ type: 'store-design-preview', data, path: session.path || pagePath(currentPage) }, location.origin);
}

function renderDesignDestination() {
  const session = editors.page.designSession;
  const path = session.path;
  const target = path && state.pages.find((page) => pagePath(page) === path && page.id !== editors.page.id);
  $('design-destination').replaceChildren(...[
    path && button('ارجع للصفحة اللي تصممها', () => {
      session.path = '';
      renderDesignDestination();
      sendPagePreview();
    }),
    target && el('a', { className: 'button', href: '/admin?panel=pages&designPage=' + encodeURIComponent(target.id), target: '_blank', rel: 'noopener', text: 'افتح محرر ' + target.title }),
  ].filter(Boolean));
}

function pagePreviewDevice(device) {
  editors.page.designSession.device = device;
  $('design-preview-stage').dataset.device = device;
  $('design-desktop').setAttribute('aria-pressed', String(device === 'desktop'));
  $('design-mobile').setAttribute('aria-pressed', String(device === 'mobile'));
}

function applyPageVariant(index) {
  const form = $('page-form');
  const session = editors.page.designSession;
  for (const [key, value] of Object.entries(variantValues(session.variants[index]))) field(form, key).value = value ?? '';
  session.selected = null;
  session.path = '';
  renderPageDesigner();
  status($('design-status'), 'تم تطبيق البديل على المسودة. احفظ الصفحة لتثبيت التعديلات.');
}

function renderPageDesigner() {
  const session = editors.page.designSession;
  $('design-instructions').value = session.instructions;
  $('design-count').value = session.count;
  $('page-revise').disabled = session.selected == null;
  $('design-options').replaceChildren(...session.variants.map((variant, index) =>
    el('article', { className: 'design-option' + (session.selected === index ? ' selected' : '') },
      el('strong', { text: variant.label || 'تصميم ' + (index + 1) }),
      variant.detail && el('p', { className: 'hint', text: variant.detail }),
      el('div', { className: 'actions' },
        button('عاين', () => {
          session.selected = index;
          session.path = '';
          renderPageDesigner();
          $('design-options').children[index]?.querySelector('button')?.focus();
        }, { 'aria-pressed': String(session.selected === index), 'aria-label': 'عاين ' + (variant.label || 'التصميم ' + (index + 1)) }),
        designEditable() && button('اعتمد للمسودة', () => applyPageVariant(index)),
      ),
    ),
  ));
  pagePreviewDevice(session.device);
  renderDesignDestination();
  sendPagePreview();
}

async function generatePageDesigns(revise = false) {
  if (!designEditable() || uploadCount) return;
  const form = $('page-form');
  if (!field(form, 'title').reportValidity()) return;
  const { designSession: session } = editors.page;
  const request = $('design-instructions').value.trim();
  if (revise && (!request || session.selected == null)) return $('design-instructions').focus();
  const countInput = $('design-count');
  if (!revise && (!countInput.reportValidity() || !Number.isInteger(countInput.valueAsNumber))) return countInput.focus();
  session.instructions = request;
  if (!revise) session.count = countInput.valueAsNumber;
  const base = revise ? session.variants[session.selected] : undefined;
  const page = previewPage();
  const unlock = lock(form);
  if (!unlock) return;
  status($('design-status'), revise ? 'جارٍ تعديل البديل…' : 'جارٍ تجهيز بدائل الصفحة…');
  try {
    const result = await call('/api/admin/designs', 'POST', { page, request, count: revise ? 1 : session.count, base, useAI: true });
    if (!result.variants?.length) throw new Error('ما وصل أي بديل قابل للمعاينة.');
    session.selected = revise ? session.variants.length : 0;
    session.variants = revise ? [...session.variants, ...result.variants] : result.variants;
    session.path = '';
    renderPageDesigner();
    session.notice = result.notice || '';
    status($('design-status'), session.notice);
  } catch (error) {
    status($('design-status'), error.message, true);
  } finally {
    unlock();
    $('page-revise').disabled = session.selected == null;
  }
}

function bodyFor(kind, forPreview = false) {
  const type = editorTypes[kind];
  const draft = editors[kind];
  const form = $(kind + '-form');
  const data = Object.fromEntries(type.text.map((key) => [key, field(form, key).value.trim()]));
  data[type.check] = field(form, type.check).checked;
  data.image = draft.image || '';
  if (kind === 'product') {
    data.price = field(form, 'price').value === '' ? null : field(form, 'price').valueAsNumber;
    data.originalImage = draft.originalImage || '';
  }
  if (kind === 'page' && data.kind === 'collection' && !data.category) data.category = data.title;
  if (kind === 'page' && data.kind !== 'collection') data.category = '';
  if (kind === 'page') {
    data.showInMenu = field(form, 'showInMenu').checked;
    data.links = draft.links;
    if (draft.menuLink) data.menuLink = draft.menuLink;
    for (const key of appearanceFields) {
      if (!forPreview && !canEditPage(key)) continue;
      const value = valueFor(key, field(form, key).value.trim());
      if (value !== '') data[key] = value;
      else if (draft[key]) data[key] = null;
    }
    if (!forPreview) {
      for (const key of ['headline', 'image', 'layout']) if (!canEditPage(key)) delete data[key];
    }
  }
  return data;
}

function entityEndpoint(kind, id) {
  return '/api/admin/' + editorTypes[kind].collection + (id ? '/' + encodeURIComponent(id) : '');
}

async function saveItem(kind, data, id) {
  const response = await call(entityEndpoint(kind, id), id ? 'PUT' : 'POST', data);
  if (response.settings) state.settings = response.settings;
  const item = response[kind];
  replace(kind, item);
  renderLists();
  return item;
}

async function saveEditor(kind, event) {
  event.preventDefault();
  if (uploadCount) return editorMessage(kind, 'انتظر انتهاء رفع الصورة.', true);
  const data = bodyFor(kind);
  const unlock = lock(event.currentTarget);
  if (!unlock) return;
  try {
    const current = editors[kind];
    const saved = await saveItem(kind, data, current.id);
    if (kind === 'page' && current.back) {
      const { parent, index } = current.back;
      parent.links[index].href = pagePath(saved);
      openEditor('page', parent);
      editorMessage('page', 'تم إنشاء الصفحة وربطها هنا. احفظ هذه الصفحة لتثبيت الرابط.');
    } else $(kind + '-dialog').close();
    notify('تم الحفظ · ' + (saved.name || saved.title));
  } catch (error) {
    editorMessage(kind, error.message, true);
  } finally { unlock(); }
}

async function removeEditor(kind) {
  const draft = editors[kind];
  if (uploadCount || !draft.id) return;
  if (!window.confirm('حذف «' + (draft.name || draft.title) + '»؟')) return;
  const unlock = lock($(kind + '-form'));
  if (!unlock) return;
  try {
    await call(entityEndpoint(kind, draft.id), 'DELETE');
    const collection = editorTypes[kind].collection;
    state[collection] = state[collection].filter(({ id }) => id !== draft.id);
    renderLists();
    $(kind + '-dialog').close();
    notify('تم الحذف.');
  } catch (error) {
    editorMessage(kind, error.message, true);
  } finally { unlock(); }
}

async function productAI(id, mode) {
  const endpoint = entityEndpoint('product', id) + '/' + mode;
  if (mode === 'copy') return (await call(endpoint, 'POST', {})).product;
  const { jobId } = await call(endpoint, 'POST', {});
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const result = await call(endpoint + '/' + encodeURIComponent(jobId));
    if (result.status === 'completed') return result.product;
    if (result.status === 'failed') throw new Error(result.error || 'تعذّر تحسين الصورة.');
    await new Promise((resolve) => setTimeout(resolve, 2200));
  }
  throw new Error('الصورة ما زالت قيد المعالجة. افتح المنتج واضغط اقتراح صورة لمتابعتها.');
}

async function editWithAI(mode) {
  const form = $('product-form');
  const draft = editors.product;
  if (!draft.id || uploadCount || !form.reportValidity()) return;
  const data = bodyFor('product');
  const unlock = lock(form);
  if (!unlock) return;
  editorMessage('product', mode === 'copy' ? 'الذكاء الاصطناعي يكتب الوصف…' : 'جارٍ تجهيز صورة بديلة للمراجعة…');
  try {
    await saveItem('product', data, draft.id);
    const item = await productAI(draft.id, mode);
    replace('product', item);
    Object.assign(draft, item);
    if (mode === 'copy') {
      field(form, 'description').value = item.description;
      field(form, 'tagline').value = item.tagline;
    }
    renderEditorMedia('product');
    renderLists();
    editorMessage('product', mode === 'copy' ? 'تم حفظ النص. تقدر تعدّله من الحقول.' : 'الصورة جاهزة. اختر استخدامها ثم احفظ المنتج.');
  } catch (error) {
    editorMessage('product', error.message, true);
  } finally { unlock(); }
}

function selectFiles(event) {
  const files = [...event.currentTarget.files];
  if (!files.length) return;
  selection = files.filter(permittedImage).map((file) => ({ file }));
  const skipped = files.length - selection.length;
  $('selection').textContent = 'الصور المحددة: ' + selection.length + (skipped ? ' · ملفات غير مدعومة: ' + skipped : '');
  $('import-submit').textContent = 'استورد المنتجات';
  $('import-status').replaceChildren();
  event.currentTarget.value = '';
}

function importProgress(message) {
  const rows = selection.filter((item) => item.error || item.aiStatus).map((item) => el('li', {
    text: item.file.name + ' · ' + (item.error || item.aiStatus),
    className: item.error ? 'error' : '',
  }));
  $('import-status').replaceChildren(el('strong', { text: message }), rows.length && el('ul', {}, ...rows));
}

async function importImages(event) {
  event.preventDefault();
  if (importing) return;
  if (!selection.length) return importProgress('اختر صورًا أو مجلدًا أولًا.');
  const form = event.currentTarget;
  const data = new FormData(form);
  const category = String(data.get('category')).trim();
  if (!category) return importProgress('حدّد القسم.');
  if (selection.some((item) => item.product && item.product.category !== category)) {
    return importProgress('اختر الصور مرة ثانية لاستيرادها إلى قسم مختلف.');
  }
  const published = data.has('published');
  const copy = data.has('copy') && state.ai.copy;
  const image = data.get('imageMode') === 'ai' && state.ai.image;
  const unlock = lock(form);
  if (!unlock) return;
  importing = true;
  renderLists();
  try {
    let scanned = 0;
    for (const item of selection) {
      item.error = '';
      if (item.url) { scanned++; continue; }
      importProgress('جارٍ رفع الصور · ' + scanned + ' / ' + selection.length);
      try { item.url = await upload(item.file); } catch (error) { item.error = error.message; }
      scanned++;
    }
    const ready = selection.filter((item) => item.url && !item.product);
    for (let index = 0; index < ready.length; index += IMPORT_CHUNK) {
      const chunk = ready.slice(index, index + IMPORT_CHUNK);
      importProgress('جارٍ إضافة المنتجات إلى قسم «' + category + '»…');
      try {
        const { products } = await call('/api/admin/import', 'POST', {
          uploads: chunk.map(({ url, file }) => ({ url, name: file.name })), category, published,
        });
        for (const product of products) replace('product', product);
        for (const item of chunk) item.product = products.find((product) =>
          product.originalImage === item.url && product.importName === item.file.name,
        );
        for (const item of chunk) if (!item.product) item.error = 'تعذّر إنشاء المنتج.';
      } catch (error) {
        for (const item of chunk) item.error = error.message;
      }
    }
    renderLists();
    const imported = selection.filter((item) => item.product);
    for (const item of imported) {
      const issues = [];
      for (const [enabled, mode, label] of [[copy, 'copy', 'الوصف'], [image, 'image', 'الصورة']]) {
        if (!enabled || item[mode]) continue;
        item.aiStatus = 'جارٍ إعداد ' + label + '…';
        importProgress('المنتجات المستوردة: ' + imported.length + ' · تجهيز المحتوى التسويقي');
        try {
          item.product = await productAI(item.product.id, mode);
          item[mode] = true;
          replace('product', item.product);
        } catch (error) {
          issues.push(label + ' · ' + error.message);
        }
      }
      item.error = issues.join(' • ');
      item.aiStatus = item.image ? 'الصورة البديلة جاهزة للمراجعة' : item.copy ? 'تم حفظ الوصف التسويقي' : '';
    }
    const failed = selection.filter((item) => item.error).length;
    importProgress('المنتجات المستوردة: ' + imported.length + ' / ' + selection.length + (failed ? ' · تحتاج مراجعة: ' + failed : ''));
    $('import-submit').textContent = failed ? 'أعد محاولة العناصر المتبقية' : 'استورد المنتجات';
    if (!failed) selection = [];
  } finally {
    unlock();
    importing = false;
    renderLists();
  }
}

function setLoggedIn(active) {
  $('loading').hidden = true;
  $('login-panel').hidden = active;
  $('dashboard').hidden = !active;
  $('logout').hidden = !active;
}

function showPermissions() {
  $('add-product').hidden = !canEdit('products');
  document.querySelector('[data-tab="import"]').hidden = !canEdit('products');
  $('add-offer').hidden = !canEdit('offers');
  $('add-menu').hidden = !canEdit('pages');
  $('add-page').hidden = !canEdit('pages');
  const selected = tabs.find((item) => item.getAttribute('aria-pressed') === 'true');
  if (selected?.hidden) tab('products');
}

async function load() {
  try {
    Object.assign(state, await call('/api/admin'));
    setLoggedIn(true);
    $('bulk-image').disabled = !state.ai.image;
    $('bulk-copy').disabled = !state.ai.copy;
    $('ai-info').textContent = state.ai.image || state.ai.copy
      ? 'خيارات الذكاء الاصطناعي تستخدم رصيد المزود. الصور البديلة تُعرض للمراجعة وتبقى الصور الأصلية محفوظة.'
      : 'ميزات الذكاء الاصطناعي تحتاج ربط المزوّد. تقدر تستورد صورك وتحرّر المنتجات مباشرة.';
    showPermissions();
    renderSettings();
    renderLists();
    if (initialRoute) {
      initialRoute = false;
      const page = state.pages.find(({ id }) => id === route.get('designPage'));
      const panel = tabs.find((item) => item.dataset.tab === route.get('panel') && !item.hidden);
      if (panel) tab(panel.dataset.tab);
      if (page) {
        tab('pages');
        openEditor('page', page, true);
      }
    }
  } catch (error) {
    setLoggedIn(false);
    if (error.status !== 401) notify(error.message, true);
  }
}

appearanceControls($('settings-layout'), false);
appearanceControls($('page-layout'), true);

const previewFrame = $('design-preview');
$('page-design').addEventListener('toggle', () => {
  if (!$('page-design').open) return;
  if (!previewFrame.hasAttribute('src')) previewFrame.src = '/design-preview.html';
  sendPagePreview();
});
window.addEventListener('message', (event) => {
  if (event.origin !== location.origin || event.source !== previewFrame.contentWindow || !editors.page) return;
  if (event.data?.type === 'store-design-ready') {
    previewReady = true;
    sendPagePreview();
  }
  if (event.data?.type === 'store-design-navigate' && $('page-dialog').open) {
    const path = event.data.path;
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return;
    const current = pagePath(previewPage());
    editors.page.designSession.path = path === current ? '' : path;
    renderDesignDestination();
  }
});
$('page-form').addEventListener('input', (event) => {
  const { target } = event;
  const session = editors.page.designSession;
  if (target === $('design-instructions')) session.instructions = target.value;
  else if (target === $('design-count')) {
    if (target.validity.valid && Number.isInteger(target.valueAsNumber)) session.count = target.valueAsNumber;
  } else sendPagePreview();
});
$('page-generate').addEventListener('click', () => generatePageDesigns());
$('page-revise').addEventListener('click', () => generatePageDesigns(true));
$('design-desktop').addEventListener('click', () => pagePreviewDevice('desktop'));
$('design-mobile').addEventListener('click', () => pagePreviewDevice('mobile'));

for (const item of tabs) item.addEventListener('click', () => tab(item.dataset.tab));
$('add-menu').addEventListener('click', () => openMenu());
$('close-menu').addEventListener('click', () => { if (!$('menu-form').dataset.busy) $('menu-dialog').close(); });
$('menu-dialog').addEventListener('cancel', (event) => { if ($('menu-form').dataset.busy) event.preventDefault(); });
$('menu-form').addEventListener('submit', (event) => { event.preventDefault(); void saveMenu(); });
$('delete-menu').addEventListener('click', () => saveMenu(true));
$('new-menu-page').addEventListener('click', () => {
  const form = $('menu-form');
  const label = field(form, 'label').value.trim();
  if (!label) return field(form, 'label').reportValidity();
  const intent = { ...menuDraft, label };
  $('menu-dialog').close();
  openEditor('page', { title: label, category: label, kind: 'collection', showInMenu: false, menuLink: intent });
});
$('add-page-link').addEventListener('click', () => {
  editors.page.links.push({ label: '', href: '', appearance: 'link' });
  renderPageLinks();
  $('page-links').lastElementChild?.querySelector('input').focus();
});
for (const kind of Object.keys(editorTypes)) {
  $('add-' + kind).addEventListener('click', () => openEditor(kind));
  $('delete-' + kind).addEventListener('click', () => removeEditor(kind));
  $(kind + '-form').addEventListener('submit', (event) => saveEditor(kind, event));
  const dialog = $(kind + '-dialog');
  const close = () => {
    if (uploadCount || $(kind + '-form').dataset.busy) return;
    const draft = editors[kind];
    if (kind === 'page' && draft.back) return openEditor('page', draft.back.parent);
    dialog.close();
    if (kind === 'page' && draft.menuLink) openMenu(draft.menuLink.index, draft.menuLink);
  };
  dialog.querySelector('[data-close]').addEventListener('click', () => {
    close();
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
}
field($('page-form'), 'kind').addEventListener('change', updatePageKind);
for (const input of $('import-form').querySelectorAll('input[type="file"]')) input.addEventListener('change', selectFiles);
$('import-form').addEventListener('submit', importImages);
$('login').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const password = field(form, 'password').value;
  const unlock = lock(form);
  if (!unlock) return;
  try {
    await call('/api/admin/login', 'POST', { password });
    form.reset();
    notify('');
    await load();
  } catch (error) { notify(error.message, true); } finally { unlock(); }
});
$('logout').addEventListener('click', async () => {
  if (importing || uploadCount) return notify('انتظر انتهاء العمليات الجارية.');
  try {
    await call('/api/admin/logout', 'POST', {});
    selection = [];
    $('import-status').replaceChildren();
    previewReady = false;
    previewFrame.removeAttribute('src');
    notify('');
    setLoggedIn(false);
  } catch (error) { notify(error.message, true); }
});
$('settings').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (uploadCount) return notify('انتظر انتهاء رفع الصورة.', true);
  const form = event.currentTarget;
  const data = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, valueFor(key, value)]));
  for (const [key, value] of Object.entries(settingsImages)) if (canEditSetting(key)) data[key] = value;
  if (canEditSetting('cta')) data.ctaHref = heroHref;
  if (canEditSetting('showBrandName')) data.showBrandName = field(form, 'showBrandName').checked;
  const unlock = lock(form);
  if (!unlock) return;
  try {
    ({ settings: state.settings } = await call('/api/admin/settings', 'PUT', data));
    renderSettings();
    renderLists();
    notify('تم حفظ مظهر المتجر.');
  } catch (error) { notify(error.message, true); } finally { unlock(); }
});
load();
