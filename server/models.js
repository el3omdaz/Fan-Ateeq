// كتالوج نماذج PiAPI — مبني على توثيق piapi.ai (نوفمبر 2026)
// كل «عائلة» تظهر كبطاقة في الواجهة، وكل «وضع» تبويب داخلها.
// حقل الوضع: key = اسم الحقل في الواجهة، path = مكانه في الطلب (الافتراضي input.<key>)،
// as = دوره الدلالي لربطه تلقائياً من المحادثة والمسلسلات، showIf = إظهار مشروط.
// تمت إزالة النماذج المتوقفة رسمياً: Midjourney و Suno و Sora 2.
// العائلات ذات provider: 'kie' متوفرة في kie.ai فقط (Suno، ElevenLabs، InfiniteTalk، مزامنة الفيديو)،
// وباقي العائلات يختار لها الموجّه بين kie.ai و PiAPI (انظر kie.js و router.js).

// ---------- أدوات بناء الحقول ----------
const prompt = (o = {}) => ({ key: 'prompt', label: 'الوصف (البرومبت)', type: 'textarea', required: true, as: 'prompt', placeholder: 'صف ما تريد بالتفصيل…', ...o });
const negative = (o = {}) => ({ key: 'negative_prompt', label: 'ما لا تريده (Negative)', type: 'textarea', rows: 2, advanced: true, ...o });
const sel = (key, label, options, def, o = {}) => ({ key, label, type: 'select', options, default: def, ...o });
const aspect = (options, def, o = {}) => sel('aspect_ratio', 'المقاس', options, def, { as: 'aspect', ...o });
const image = (key, label, o = {}) => ({ key, label, type: 'image', as: 'image', ...o });
const images = (key, label, max, o = {}) => ({ key, label, type: 'images', max, as: 'images', ...o });
const video = (key, label, o = {}) => ({ key, label, type: 'video', as: 'video', ...o });
const audio = (key, label, o = {}) => ({ key, label, type: 'audio', as: 'audio', ...o });
const videos = (key, label, max, o = {}) => ({ key, label, type: 'videos', max, as: 'videos', ...o });
const audios = (key, label, max, o = {}) => ({ key, label, type: 'audios', max, as: 'audios', ...o });
const FLUX_LORAS = ['anime', 'art', 'disney', 'realism', 'scenery', 'mjv6', 'cyberpunk-anime-style', 'graphic-portrait', 'moebius-style', 'ob3d-isometric-3d-room', 'paper-quilling-and-layering-style', 'collage-artstyle', 'fractal-geometry', 'galactixy-illustrations-style', 'mat-miller-art', 'creepcute', 'deco-pulse', 'faetastic-details', 'geometric-woman', 'deep-sea-particle-enhencer'];
const toggle = (key, label, def = false, o = {}) => ({ key, label, type: 'toggle', default: def, ...o });
const slider = (key, label, min, max, def, o = {}) => ({ key, label, type: 'slider', min, max, default: def, ...o });
const num = (key, label, o = {}) => ({ key, label, type: 'number', ...o });
const seed = (o = {}) => num('seed', 'Seed (لتكرار نفس النتيجة)', { advanced: true, ...o });
const secs = (arr) => arr.map((v) => ({ value: v, label: `${parseFloat(v)} ث` }));

const R_ALL = ['1:1', '4:5', '3:4', '2:3', '9:16', '16:9', '3:2', '4:3', '5:4', '21:9'];
const R_VID = ['16:9', '9:16', '1:1'];

// ================= الصور =================
const nanoFields = (maxImgs, ratios, withRes = true, formats = ['png', 'jpg']) => [
  prompt(),
  images('image_urls', 'صور مرجعية / للتعديل (اختياري)', maxImgs, { ordered: true, help: 'أضف صورة منتج أو شخصية للحفاظ على نفس الشكل، أو صورة لتعديلها. يمكنك الإشارة لها في الوصف بـ «الصورة 1» و«الصورة 2».' }),
  aspect(ratios, '1:1'),
  ...(withRes ? [sel('resolution', 'الدقة', ['1K', '2K', '4K'], '1K')] : []),
  sel('output_format', 'الصيغة', formats, formats[0], { advanced: true }),
];

const IMAGE = [
  {
    id: 'nano-banana',
    urlOnly: true,
    name: 'Nano Banana',
    category: 'image',
    desc: 'Gemini من جوجل — الأفضل للتعديل ودمج الصور وثبات الشخصيات والكتابة العربية.',
    badge: 'موصى به',
    modes: [
      { id: 'nb2', label: 'Nano Banana 2', model: 'gemini', task_type: 'nano-banana-2', roles: ['t2i', 'edit'], price: '$0.06 (1K) · $0.08 (2K) · $0.12 (4K)', fields: nanoFields(14, [...R_ALL, '1:4', '4:1', '1:8', '8:1'], true, ['png', 'jpg', 'webp']) },
      { id: 'nb-pro', label: 'Pro', model: 'gemini', task_type: 'nano-banana-pro', roles: ['t2i', 'edit'], price: '$0.105 (1K/2K) · $0.18 (4K)', fields: [...nanoFields(14, R_ALL, true, ['png', 'jpeg']), sel('safety_level', 'مستوى الأمان', ['low', 'medium', 'high'], 'high', { advanced: true })] },
      { id: 'nb21', label: '2.1 (اقتصادي)', model: 'gemini', task_type: 'nano-banana-2.1', roles: ['t2i', 'edit'], price: '$0.03 (1K) · $0.04 (2K) · $0.09 (4K)', fields: nanoFields(9, R_ALL, true, ['png', 'jpg']) },
      { id: 'flash', label: '2.5 Flash', model: 'gemini', task_type: 'gemini-2.5-flash-image', roles: ['t2i', 'edit'], price: '$0.03', fields: nanoFields(9, R_ALL, false, ['jpeg', 'png']) },
    ],
  },
  {
    id: 'gpt-image',
    name: 'GPT Image',
    category: 'image',
    desc: 'نماذج OpenAI — ممتازة للتصاميم الإعلانية والنصوص داخل الصورة.',
    modes: [
      {
        id: 'generate', label: 'توليد', provider: 'piapi-gpt', gpt: 'generate', roles: ['t2i'], price: 'حسب التوكنز (~$0.03–0.08 للصورة)',
        fields: [
          sel('gmodel', 'النموذج', ['gpt-image-2', 'gpt-image-2.5', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-1.5', 'gpt-image-1'], 'gpt-image-2', { dropdown: true, required: true }),
          prompt(),
          sel('size', 'المقاس', [{ value: '1024x1024', label: 'مربع 1:1' }, { value: '1024x1536', label: 'طولي 2:3' }, { value: '1536x1024', label: 'عرضي 3:2' }], '1024x1024', { as: 'aspect' }),
          sel('quality', 'الجودة', ['low', 'medium', 'high', 'auto'], 'medium', { showIf: { gmodel: ['gpt-image-2.5', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-1.5', 'gpt-image-1'] } }),
        ],
      },
      {
        id: 'edit', label: 'تعديل / دمج', provider: 'piapi-gpt', gpt: 'edit', roles: ['edit'], price: 'حسب التوكنز + الصور المدخلة',
        fields: [
          sel('gmodel', 'النموذج', ['gpt-image-2', 'gpt-image-2.5', 'gpt-image-1.5', 'gpt-image-1'], 'gpt-image-2', { dropdown: true, required: true }),
          prompt({ placeholder: 'مثال: ضع المنتج من الصورة الأولى على طاولة رخامية بإضاءة الغروب' }),
          images('images', 'الصور (حتى 16)', 16, { required: true, ordered: true }),
          image('mask', 'قناع التعديل (اختياري)', { as: undefined, advanced: true, noAuto: true, help: 'PNG بنفس مقاس الصورة الأولى — الجزء الشفاف هو الذي يُعدَّل فقط.' }),
          sel('size', 'المقاس', [{ value: '1024x1024', label: 'مربع 1:1' }, { value: '1024x1536', label: 'طولي 2:3' }, { value: '1536x1024', label: 'عرضي 3:2' }], '1024x1024', { as: 'aspect' }),
          sel('quality', 'الجودة', ['low', 'medium', 'high', 'auto'], 'medium', { showIf: { gmodel: ['gpt-image-2.5', 'gpt-image-1.5', 'gpt-image-1'] } }),
        ],
      },
    ],
  },
  {
    id: 'seedream',
    urlOnly: true,
    noRealFaces: true,
    name: 'Seedream 5',
    category: 'image',
    desc: 'من ByteDance — صور واقعية بدقة عالية وتعديل بالمراجع.',
    modes: [
      {
        id: 'lite', label: 'Lite', model: 'seedream', task_type: 'seedream-5-lite', roles: ['t2i', 'edit'], price: '$0.052',
        fields: [prompt(), images('image_urls', 'صور مرجعية (اختياري)', 10), aspect(R_ALL, '1:1'), sel('size', 'الدقة', ['2K', '3K'], '2K'), sel('output_format', 'الصيغة', ['jpeg', 'png'], 'jpeg', { advanced: true }),
          sel('variant', 'الوضع', [{ value: 'std', label: 'عادي', set: { task_type: 'seedream-5-lite' } }, { value: 'lr', label: 'أقل قيوداً', set: { task_type: 'seedream-5-lite-less-restriction' } }], 'std', { advanced: true, setOnly: true, help: '«أقل قيوداً» مراجعة محتوى أخف، لكن الصور المرجعية التي فيها وجوه واقعية تُرفض في الوضعين.' })],
      },
      {
        id: 'pro', label: 'Pro', model: 'seedream', task_type: 'seedream-5-pro', roles: ['t2i', 'edit'], price: '$0.068 (1K) · $0.136 (2K)',
        fields: [prompt(), images('image_urls', 'صور مرجعية (اختياري)', 10), aspect(R_ALL, '1:1'), sel('size', 'الدقة', ['1K', '2K'], '1K'), sel('output_format', 'الصيغة', ['jpeg', 'png'], 'jpeg', { advanced: true }),
          sel('variant', 'الوضع', [{ value: 'std', label: 'عادي', set: { task_type: 'seedream-5-pro' } }, { value: 'lr', label: 'أقل قيوداً', set: { task_type: 'seedream-5-pro-less-restriction' } }], 'std', { advanced: true, setOnly: true })],
      },
    ],
  },
  {
    id: 'flux',
    name: 'Flux',
    category: 'image',
    desc: 'Black Forest Labs — سريع ورخيص جداً، مع Kontext للتعديل و LoRA للأساليب.',
    modes: [
      { id: 'schnell', label: 'Schnell (الأرخص)', model: 'Qubico/flux1-schnell', task_type: 'txt2img', roles: ['t2i'], price: '$0.0015', sizeFromAspect: { max: 1344 }, fields: [prompt(), aspect(R_ALL, '1:1'), slider('batch_size', 'عدد الصور', 1, 4, 1), negative()] },
      { id: 'dev', label: 'Dev', model: 'Qubico/flux1-dev', task_type: 'txt2img', roles: ['t2i'], price: '$0.015', sizeFromAspect: { max: 1344 }, fields: [prompt(), aspect(R_ALL, '1:1'), negative(), slider('guidance_scale', 'الالتزام بالوصف', 1.5, 5, 3.5, { step: 0.1, advanced: true }), slider('steps', 'الخطوات', 10, 50, 28, { advanced: true })] },
      { id: 'img2img', label: 'صورة ← صورة', model: 'Qubico/flux1-dev', task_type: 'img2img', price: '$0.015', fields: [prompt(), image('image', 'الصورة الأصلية', { required: true }), slider('denoise', 'قوة التغيير', 0.1, 1, 0.7, { step: 0.05, help: 'كلما زادت ابتعدت النتيجة عن الأصل' }), negative()] },
      { id: 'kontext', label: 'Kontext (تعديل)', model: 'Qubico/flux1-dev-advanced', task_type: 'kontext', roles: ['edit'], b64: true, price: '$0.02', sizeFromAspect: { max: 1344 }, fields: [prompt({ placeholder: 'مثال: غيّر لون الجاكيت إلى أحمر واجعل الخلفية شاطئ' }), image('image', 'الصورة', { required: true }), aspect(R_ALL, '1:1'), slider('steps', 'الخطوات', 10, 40, 28, { advanced: true })] },
      {
        id: 'lora', label: 'أساليب LoRA', model: 'Qubico/flux1-dev-advanced', task_type: 'txt2img-lora', price: '$0.02', sizeFromAspect: { max: 1344 },
        fields: [prompt(), sel('lora', 'الأسلوب', FLUX_LORAS, 'realism', { required: true, path: 'input.lora_settings', wrap: 'lora_type', wrapExtra: { lora_strength: 1 } }), aspect(R_ALL, '1:1'), negative()],
      },
      {
        id: 'lora-img', label: 'أسلوب على صورة', model: 'Qubico/flux1-dev-advanced', task_type: 'img2img-lora', price: '$0.02',
        fields: [prompt(), image('image', 'الصورة الأصلية', { required: true }), sel('lora', 'الأسلوب', FLUX_LORAS, 'realism', { required: true, dropdown: true, path: 'input.lora_settings', wrap: 'lora_type', wrapExtra: { lora_strength: 1 } }), slider('denoise', 'قوة التغيير', 0.1, 1, 0.7, { step: 0.05 }), negative()],
      },
      {
        id: 'redux', label: 'تنويعات من صورة', model: 'Qubico/flux1-dev-advanced', task_type: 'redux-variation', price: '$0.02',
        note: 'يأخذ روح الصورة المرجعية (الألوان والأسلوب والتكوين) ويولّد تنويعات جديدة حسب وصفك.',
        fields: [prompt({ placeholder: 'مثال: نفس الأسلوب لكن على شاطئ وقت الغروب' }), image('image', 'الصورة المرجعية', { required: true })],
      },
      {
        id: 'controlnet', label: 'ControlNet (وضعية/حواف)', model: 'Qubico/flux1-dev-advanced', task_type: 'controlnet-lora', price: '$0.02',
        note: 'ينسخ الوضعية أو الحواف أو العمق من صورة مرجعية ويرسم فوقها وصفك — ممتاز لتثبيت وقفة الموديل أو شكل المنتج.',
        fields: [
          prompt(),
          image('control_image', 'صورة التحكم', { required: true, path: 'input.control_net_settings.0.control_image' }),
          sel('control_type', 'نوع التحكم', [{ value: 'openpose', label: 'وضعية الجسم' }, { value: 'depth', label: 'العمق' }, { value: 'canny', label: 'حواف حادة' }, { value: 'soft_edge', label: 'حواف ناعمة' }], 'depth', { required: true, path: 'input.control_net_settings.0.control_type' }),
          slider('control_strength', 'قوة التحكم', 0.1, 1, 0.5, { step: 0.05, path: 'input.control_net_settings.0.control_strength' }),
          sel('lora', 'الأسلوب', FLUX_LORAS, 'realism', { required: true, dropdown: true, path: 'input.lora_settings', wrap: 'lora_type', wrapExtra: { lora_strength: 1 } }),
          negative(),
        ],
      },
      {
        id: 'outpaint', label: 'توسيع الصورة', model: 'Qubico/flux1-dev-advanced', task_type: 'fill-outpaint', price: '$0.02',
        note: 'يكمل ما حول الصورة بذكاء — مثلاً تحويل صورة منتج مربعة إلى ستوري طولي.',
        fixed: { input: { custom_settings: [{ setting_type: 'outpaint' }] } },
        fields: [
          prompt({ placeholder: 'صف المشهد المحيط، مثال: رف خشبي في مقهى دافئ' }),
          image('image', 'الصورة', { required: true }),
          sel('expand', 'اتجاه التوسيع', [
            { value: 'tall', label: 'طولي (ستوري)', set: { 'input.custom_settings.0.outpaint_top': 384, 'input.custom_settings.0.outpaint_bottom': 384, 'input.custom_settings.0.outpaint_left': 0, 'input.custom_settings.0.outpaint_right': 0 } },
            { value: 'wide', label: 'عرضي (يوتيوب)', set: { 'input.custom_settings.0.outpaint_left': 384, 'input.custom_settings.0.outpaint_right': 384, 'input.custom_settings.0.outpaint_top': 0, 'input.custom_settings.0.outpaint_bottom': 0 } },
            { value: 'all', label: 'من كل الجهات', set: { 'input.custom_settings.0.outpaint_left': 192, 'input.custom_settings.0.outpaint_right': 192, 'input.custom_settings.0.outpaint_top': 192, 'input.custom_settings.0.outpaint_bottom': 192 } },
            { value: 'custom', label: 'مخصص' },
          ], 'tall', { setOnly: true, required: true }),
          slider('outpaint_top', 'أعلى (بكسل)', 0, 768, 256, { step: 64, path: 'input.custom_settings.0.outpaint_top', showIf: { expand: 'custom' } }),
          slider('outpaint_bottom', 'أسفل (بكسل)', 0, 768, 256, { step: 64, path: 'input.custom_settings.0.outpaint_bottom', showIf: { expand: 'custom' } }),
          slider('outpaint_left', 'يسار (بكسل)', 0, 768, 0, { step: 64, path: 'input.custom_settings.0.outpaint_left', showIf: { expand: 'custom' } }),
          slider('outpaint_right', 'يمين (بكسل)', 0, 768, 0, { step: 64, path: 'input.custom_settings.0.outpaint_right', showIf: { expand: 'custom' }, help: 'مجموع المساحة المضافة يجب أن يبقى أقل من مليون بكسل تقريباً.' }),
        ],
      },
    ],
  },
  {
    id: 'qwen-image',
    name: 'Qwen Image',
    category: 'image',
    desc: 'من علي بابا — ممتاز للنصوص داخل الصور وتعديل الصور بالأوامر.',
    modes: [
      { id: 't2i', label: 'توليد', model: 'Qubico/qwen-image-2.1', task_type: 'txt2img', roles: ['t2i'], price: '$0.015', sizeFromAspect: { max: 1344 }, fields: [prompt(), aspect(R_ALL, '1:1'), slider('steps', 'الخطوات', 1, 16, 8, { advanced: true }), seed()] },
      { id: 'edit', label: 'تعديل', model: 'Qubico/qwen-image', task_type: 'image-edit', roles: ['edit'], price: '$0.025', fields: [prompt({ placeholder: 'مثال: اكتب «خصم 50%» بخط عريض أعلى الصورة' }), image('image1', 'الصورة الأساسية', { required: true }), image('image2', 'صورة إضافية (اختياري)', { as: 'images.1' }), image('image3', 'صورة إضافية (اختياري)', { as: 'images.2', advanced: true }), slider('denoise', 'قوة التغيير', 0, 1, 1, { step: 0.05, advanced: true })] },
    ],
  },
  {
    id: 'z-image',
    name: 'Z-Image Turbo',
    category: 'image',
    desc: 'الأرخص على الإطلاق — مناسب للتجارب السريعة والأفكار.',
    modes: [{ id: 't2i', label: 'توليد', model: 'Qubico/z-image', task_type: 'txt2img', roles: ['t2i'], price: '~$0.004 للصورة', sizeFromAspect: { max: 1440 }, fields: [prompt(), aspect(R_ALL, '1:1'), slider('batch_size', 'عدد الصور', 1, 4, 1), negative(), seed()] }],
  },
  {
    id: 'minimax-image',
    name: 'MiniMax Image-01',
    category: 'image',
    desc: 'حتى 9 صور في طلب واحد بسعر منخفض.',
    modes: [{ id: 't2i', label: 'توليد', model: 'minimax', task_type: 'image-01', roles: ['t2i'], price: '$0.01 للصورة', fields: [prompt(), aspect(['1:1', '16:9', '4:3', '3:2', '2:3', '3:4', '9:16', '21:9'], '1:1'), slider('n', 'عدد الصور', 1, 9, 1), toggle('prompt_optimizer', 'تحسين البرومبت تلقائياً', true, { advanced: true })] }],
  },
];

// ================= الفيديو =================
const K_NEW = ['3.0', '3.0-turbo'];
const K_OLD = ['2.6', '2.5'];
const klingVersion = sel('version', 'الإصدار', [
  { value: '3.0', label: '3.0 (موصى به)' },
  { value: '3.0-turbo', label: '3.0 Turbo' },
  { value: '4.0', label: '4.0 (الأعلى جودة)' },
  { value: '4.0-flash', label: '4.0 Flash' },
  { value: '2.6', label: '2.6' },
  { value: '2.5', label: '2.5 (اقتصادي)' },
], '3.0', { dropdown: true, required: true });
const klingDurations = [
  slider('duration_a', 'المدة (ثانية)', 3, 15, 5, { path: 'input.duration', as: 'duration', showIf: { version: K_NEW } }),
  slider('duration_b', 'المدة (ثانية)', 3, 30, 5, { path: 'input.duration', as: 'duration', showIf: { version: '4.0' } }),
  slider('duration_c', 'المدة (ثانية)', 3, 20, 5, { path: 'input.duration', as: 'duration', showIf: { version: '4.0-flash' } }),
  sel('duration_d', 'المدة', secs([5, 10]), 5, { path: 'input.duration', as: 'duration', showIf: { version: K_OLD } }),
];
const klingCommon = (withImage) => [
  klingVersion,
  prompt(),
  ...(withImage
    ? [
        image('image_url', 'صورة البداية', { required: true }),
        image('image_tail_url', 'صورة النهاية (اختياري)', { as: 'end_image', showIf: { version: ['3.0', '3.0-turbo', '4.0', '2.6', '2.5'] }, help: 'في 2.6 و2.5 تتطلب الوضع الاحترافي' }),
        images('keyframe_urls', 'إطارات مفتاحية بالترتيب (4.0)', 8, { as: undefined, ordered: true, showIf: { version: '4.0' }, help: 'لقطات وسطية يمر بها الفيديو بالترتيب — المجموع مع البداية والنهاية حتى 10.' }),
      ]
    : []),
  ...klingDurations,
  aspect(R_VID, '16:9', { key: 'aspect_ratio', showIf: { version: [...K_NEW, ...K_OLD] } }),
  aspect([...R_VID, '21:9'], '16:9', { key: 'aspect_ratio_x', path: 'input.aspect_ratio', showIf: { version: ['4.0', '4.0-flash'] } }),
  sel('mode', 'الجودة', [{ value: 'std', label: 'قياسي 720p' }, { value: 'pro', label: 'احترافي 1080p' }], 'std', { showIf: { version: ['3.0', '3.0-turbo', '4.0', '2.6', '2.5'] } }),
  toggle('enable_audio', 'توليد صوت مع الفيديو', false, { omitIfFalse: true, showIf: { version: ['3.0', '2.6'] }, help: 'في 2.6 يتطلب الوضع الاحترافي' }),
  negative({ showIf: { version: [...K_NEW, ...K_OLD] } }),
];
const KLING_PRICE = '3.0: $0.10/ث (720p) · $0.15/ث (1080p) · 4.0: $0.17–0.25/ث · 2.6: $0.20 لكل 5ث';

const seedanceVariant = (fastOk = true) => sel('variant', 'السرعة/الجودة', [
  { value: 'seedance-2', label: 'جودة كاملة', set: { task_type: 'seedance-2' } },
  ...(fastOk ? [
    { value: 'seedance-2-fast', label: 'سريع', set: { task_type: 'seedance-2-fast' } },
    { value: 'seedance-2-mini', label: 'اقتصادي', set: { task_type: 'seedance-2-mini' } },
  ] : []),
  { value: 'seedance-2-lr', label: 'جودة كاملة · أقل قيوداً', set: { task_type: 'seedance-2-less-restriction', 'input.auto_upload_assets': true } },
  ...(fastOk ? [{ value: 'seedance-2-fast-lr', label: 'سريع · أقل قيوداً', set: { task_type: 'seedance-2-fast-less-restriction', 'input.auto_upload_assets': true } }] : []),
], 'seedance-2-fast', { setOnly: true, dropdown: true, required: true, help: '«أقل قيوداً» مراجعة محتوى أخف (+10%)، لكنه لا يقبل الوجوه الواقعية أيضاً.' });
const seedanceRes = sel('resolution', 'الدقة', ['480p', '720p', '1080p'], '720p', { help: '1080p للجودة الكاملة فقط' });
const SEEDANCE_PRICE = 'كامل: $0.20/ث (720p) · سريع: $0.096/ث · اقتصادي: $0.084/ث';

const veoVariant = (i2v) => sel('variant', 'الإصدار', [
  { value: '3.1-fast', label: 'Veo 3.1 Fast', set: { model: 'veo3.1', task_type: 'veo3.1-video-fast' } },
  { value: '3.1', label: 'Veo 3.1', set: { model: 'veo3.1', task_type: 'veo3.1-video' } },
  { value: '3-fast', label: 'Veo 3 Fast', set: { model: 'veo3', task_type: 'veo3-video-fast' } },
  { value: '3', label: 'Veo 3', set: { model: 'veo3', task_type: 'veo3-video' } },
], '3.1-fast', { setOnly: true, required: true, help: i2v ? 'صورة النهاية والمراجع متاحة في 3.1 فقط' : undefined });

const VIDEO = [
  { id:'muse-video-2', name:'Muse Video 2', category:'video', provider:'openrouter', desc:'Meta · 720p · صوت متزامن · حتى 20 مرجع صورة', modes:[
    {id:'t2v',label:'نص ← فيديو',model:'meta/muse-video-2',roles:['t2v'],price:'$0.08/ث',fields:[prompt(),sel('duration','المدة',secs(Array.from({length:27},(_,i)=>i+4)),5,{as:'duration'}),aspect(['16:9','9:16','1:1','4:3','3:4','21:9'],'16:9')]},
    {id:'i2v',label:'صور مرجعية ← فيديو',model:'meta/muse-video-2',roles:['i2v'],price:'$0.08/ث',fields:[prompt(),images('images','الصور المرجعية',20,{required:true}),sel('duration','المدة',secs(Array.from({length:27},(_,i)=>i+4)),5,{as:'duration'}),aspect(['16:9','9:16','1:1','4:3','3:4','21:9'],'16:9')]}
  ]},
  {
    id: 'kling',
    urlOnly: true,
    name: 'Kling',
    category: 'video',
    desc: 'الأشهر للإعلانات — حركة طبيعية، صوت، حتى 30 ثانية في الإصدار 4.0.',
    badge: 'موصى به',
    modes: [
      { id: 't2v', label: 'نص ← فيديو', model: 'kling', task_type: 'video_generation', roles: ['t2v'], price: KLING_PRICE, fields: klingCommon(false) },
      { id: 'i2v', label: 'صورة ← فيديو', model: 'kling', task_type: 'video_generation', roles: ['i2v'], price: KLING_PRICE, fields: klingCommon(true) },
      {
        id: 'sequence', label: 'تسلسل صور', model: 'kling', task_type: 'video_generation', price: '4.0: $0.17/ث (720p) · $0.25/ث (1080p)',
        note: 'ارفع صور المشهد مرقّمة (1، 2، 3…): الأولى بداية الفيديو والأخيرة نهايته والبقية لقطات يمر بها بالترتيب — في فيديو واحد متصل.',
        fixed: { input: { version: '4.0' } },
        fields: [
          prompt({ placeholder: 'صف الحركة بين اللقطات، مثال: الكاميرا تتبع البطل وهو يدخل المقهى ثم يجلس ويبتسم' }),
          images('frames', 'صور المشهد بالترتيب (2–10)', 10, { required: true, ordered: true, sequence: { first: 'input.image_url', middle: 'input.keyframe_urls', last: 'input.image_tail_url' }, help: 'تُرتَّب تلقائياً حسب الأرقام في أسماء الملفات، ويمكنك تعديل الترتيب بالأسهم.' }),
          slider('duration', 'المدة (ثانية)', 3, 30, 10, { as: 'duration', help: 'كلما زادت اللقطات احتجت مدة أطول لانتقال طبيعي.' }),
          aspect([...R_VID, '21:9'], '16:9'),
          sel('mode', 'الجودة', [{ value: 'std', label: 'قياسي 720p' }, { value: 'pro', label: 'احترافي 1080p' }], 'std'),
        ],
      },
      {
        id: 'omni', label: 'Omni (مراجع)', model: 'kling', task_type: 'omni_video_generation', price: '3.0: $0.10–0.20/ث · 4.0: $0.17–0.25/ث',
        note: 'أشر للصور في البرومبت بـ @image_1 و @image_2… وللفيديو بـ @video',
        fields: [
          sel('version', 'الإصدار', ['3.0', '4.0', '4.0-flash'], '3.0', { required: true }),
          prompt({ placeholder: 'مثال: @image_1 يمشي في سوق شعبي ويحمل المنتج من @image_2' }),
          images('images', 'صور مرجعية', 10, { ordered: true, refTag: '@image_{n}', help: 'حتى 4 صور فقط إذا أضفت فيديو مرجعياً.' }),
          video('video', 'فيديو مرجعي', { showIf: { version: '3.0' }, refTag: '@video' }),
          videos('videos', 'فيديوهات مرجعية', 5, { as: undefined, ordered: true, refTag: '@video_{n}', showIf: { version: ['4.0', '4.0-flash'] }, help: 'MP4 من 3 إلى 30 ثانية لكل فيديو، والمجموع حتى 30 ثانية.' }),
          audios('audio_urls', 'أصوات مرجعية', 3, { as: undefined, ordered: true, refTag: 'audio_{n}', showIf: { version: '4.0' }, help: 'MP3/WAV من 5 إلى 30 ثانية — لتقليد صوت أو موسيقى.' }),
          toggle('keep_original_audio', 'الإبقاء على صوت الفيديو المرجعي', false, { omitIfFalse: true, advanced: true, help: 'في 4.0 يتطلب إيقاف «توليد صوت».' }),
          sel('resolution', 'الدقة', ['720p', '1080p'], '720p'),
          slider('duration_a', 'المدة (ثانية)', 3, 15, 5, { path: 'input.duration', as: 'duration', showIf: { version: '3.0' } }),
          slider('duration_b', 'المدة (ثانية)', 3, 30, 5, { path: 'input.duration', as: 'duration', showIf: { version: '4.0' } }),
          slider('duration_c', 'المدة (ثانية)', 3, 20, 5, { path: 'input.duration', as: 'duration', showIf: { version: '4.0-flash' } }),
          aspect(R_VID, '16:9', { showIf: { version: '3.0' } }),
          aspect([...R_VID, '21:9', 'auto'], 'auto', { key: 'aspect_ratio_x', path: 'input.aspect_ratio', showIf: { version: ['4.0', '4.0-flash'] } }),
          toggle('enable_audio', 'توليد صوت', false),
        ],
      },
      {
        id: 'turbo', label: 'Turbo 2.5', model: 'kling-turbo', task_type: 'video_generation', roles: ['t2v', 'i2v'], price: '$0.28 (5ث) · $0.56 (10ث)',
        fields: [prompt(), image('start_image_url', 'صورة البداية (اختياري)'), image('end_image_url', 'صورة النهاية (اختياري)', { as: 'end_image', advanced: true }), sel('duration', 'المدة', secs([5, 10]), 5, { as: 'duration' }), aspect(R_VID, '16:9'), negative()],
      },
    ],
  },
  {
    id: 'seedance',
    urlOnly: true,
    noRealFaces: true,
    name: 'Seedance',
    category: 'video',
    desc: 'من ByteDance — سينمائي بصوت، مراجع متعددة (صور/فيديو/صوت)، حتى 30 ثانية.',
    modes: [
      { id: 's2-t2v', label: 'نص ← فيديو', model: 'seedance', task_type: 'seedance-2-fast', roles: ['t2v'], price: SEEDANCE_PRICE, fixed: { input: { mode: 'text_to_video' } },
        fields: [seedanceVariant(), prompt(), slider('duration', 'المدة (ثانية)', 4, 15, 5, { as: 'duration' }), aspect(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], '16:9'), seedanceRes, toggle('audio', 'توليد صوت', true)] },
      { id: 's2-i2v', label: 'صورة ← فيديو', model: 'seedance', task_type: 'seedance-2-fast', roles: ['i2v'], price: SEEDANCE_PRICE, fixed: { input: { mode: 'first_last_frames' } },
        fields: [seedanceVariant(), prompt(), images('image_urls', 'صورة البداية (+ صورة النهاية اختياري)', 2, { required: true, ordered: true, help: 'الصورة رقم 1 بداية الفيديو والرقم 2 نهايته.' }), slider('duration', 'المدة (ثانية)', 4, 15, 5, { as: 'duration' }), aspect(['auto', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], 'auto'), seedanceRes, toggle('audio', 'توليد صوت', true)] },
      { id: 's2-ref', label: 'مراجع متعددة', model: 'seedance', task_type: 'seedance-2-fast', price: SEEDANCE_PRICE, fixed: { input: { mode: 'omni_reference' } }, note: 'أشر للمراجع في البرومبت: @image1 و @image2 و @video1',
        fields: [seedanceVariant(), prompt(), images('image_urls', 'صور مرجعية', 9, { required: true, ordered: true, refTag: '@image{n}' }), videos('video_urls', 'فيديوهات مرجعية', 3, { as: undefined, ordered: true, refTag: '@video{n}', help: 'MP4/MOV — للحركة أو أسلوب التصوير.' }), audios('audio_urls', 'أصوات مرجعية', 3, { as: undefined, ordered: true, refTag: '@audio{n}', help: 'MP3/WAV بإجمالي حتى 15 ثانية، ولا تُستخدم بدون صورة أو فيديو.' }), slider('duration', 'المدة (ثانية)', 4, 15, 5, { as: 'duration' }), aspect(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], '16:9'), seedanceRes, toggle('audio', 'توليد صوت', true)] },
      { id: 's25', label: 'Seedance 2.5', model: 'seedance', task_type: 'seedance-2.5', roles: [], price: '$0.15/ث (480p) · $0.35/ث (720p) · $0.80/ث (1080p)', note: 'أحدث إصدار: حتى 30 ثانية ومراجع كثيرة. أشر لها بـ @image1 و @video1',
        fields: [
          sel('variant', 'الوضع', [{ value: 'std', label: 'عادي', set: { task_type: 'seedance-2.5' } }, { value: 'lr', label: 'أقل قيوداً', set: { task_type: 'seedance-2.5-less-restriction', 'input.auto_upload_assets': true } }], 'std', { setOnly: true }),
          prompt(), images('image_urls', 'صور مرجعية', 30, { ordered: true, refTag: '@image{n}' }), videos('video_urls', 'فيديوهات مرجعية', 10, { as: undefined, ordered: true, refTag: '@video{n}', help: 'MP4/MOV من 2 إلى 30 ثانية، والمجموع حتى 30 ثانية.' }), audios('audio_urls', 'أصوات مرجعية', 10, { as: undefined, ordered: true, refTag: '@audio{n}', help: 'MP3/WAV بإجمالي حتى 30 ثانية — يمكن استخدام الصوت وحده.' }),
          slider('duration', 'المدة (ثانية)', 4, 30, 5, { as: 'duration' }), aspect(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'], '16:9'), sel('resolution', 'الدقة', ['480p', '720p', '1080p'], '720p'),
        ] },
    ],
  },
  {
    id: 'veo',
    name: 'Google Veo 3',
    category: 'video',
    desc: 'من جوجل — واقعية عالية جداً مع صوت وحوار مدمج.',
    modes: [
      { id: 't2v', label: 'نص ← فيديو', model: 'veo3.1', task_type: 'veo3.1-video-fast', roles: ['t2v'], price: 'Fast: $0.09/ث مع صوت · عادي: $0.24/ث مع صوت',
        fields: [veoVariant(false), prompt({ help: 'للحوار: اكتب الجملة بين علامتي تنصيص مع وصف المتكلم.' }), aspect(['16:9', '9:16'], '16:9'), sel('duration', 'المدة', secs(['4s', '6s', '8s']), '8s', { as: 'duration' }), sel('resolution', 'الدقة', ['720p', '1080p'], '720p'), toggle('generate_audio', 'توليد صوت وحوار', true), negative(), seed()] },
      { id: 'i2v', label: 'صورة ← فيديو', model: 'veo3.1', task_type: 'veo3.1-video-fast', roles: ['i2v'], price: 'Fast: $0.09/ث مع صوت · عادي: $0.24/ث مع صوت',
        fields: [veoVariant(true), prompt(), image('image_url', 'صورة البداية', { required: true }), image('tail_image_url', 'صورة النهاية (اختياري)', { as: 'end_image', showIf: { variant: ['3.1-fast', '3.1'] } }), images('reference_image_urls', 'صور مرجعية للثبات (3.1)', 3, { as: undefined, noAuto: true, showIf: { variant: ['3.1-fast', '3.1'] }, help: 'لثبات شخصية أو منتج — تعمل بمقاس 16:9 ومدة 8 ثوانٍ فقط وتلغي صورة النهاية.' }), aspect(['16:9', '9:16'], undefined, { help: 'اتركه فارغاً ليتبع مقاس الصورة' }), sel('duration', 'المدة', secs(['4s', '6s', '8s']), '8s', { as: 'duration' }), sel('resolution', 'الدقة', ['720p', '1080p'], '720p'), toggle('generate_audio', 'توليد صوت وحوار', true)] },
    ],
  },
  {
    id: 'hailuo',
    name: 'Hailuo (MiniMax)',
    category: 'video',
    desc: 'حركة ديناميكية وفيزياء ممتازة بسعر مناسب.',
    modes: [
      { id: 't2v', label: 'نص ← فيديو', model: 'hailuo', task_type: 'video_generation', roles: ['t2v'], price: '$0.23 (6ث/768) · Fast: $0.16',
        fields: [sel('model', 'الإصدار', [{ value: 'v2.3', label: 'v2.3' }, { value: 'v2.3-fast', label: 'v2.3 Fast' }], 'v2.3'), prompt(), sel('duration', 'المدة', secs([6, 10]), 6, { as: 'duration' }), sel('resolution', 'الدقة', [{ value: 768, label: '768p' }, { value: 1080, label: '1080p (6ث فقط)' }], 768), toggle('expand_prompt', 'توسيع البرومبت تلقائياً', false, { advanced: true })] },
      { id: 'i2v', label: 'صورة ← فيديو', model: 'hailuo', task_type: 'video_generation', roles: ['i2v'], price: '$0.23 (6ث/768) · Fast: $0.16',
        fields: [sel('model', 'الإصدار', [{ value: 'v2.3', label: 'v2.3' }, { value: 'v2.3-fast', label: 'v2.3 Fast' }], 'v2.3'), prompt(), image('image_url', 'الصورة', { required: true }), sel('duration', 'المدة', secs([6, 10]), 6, { as: 'duration' }), sel('resolution', 'الدقة', [{ value: 768, label: '768p' }, { value: 1080, label: '1080p (6ث فقط)' }], 768), toggle('expand_prompt', 'توسيع البرومبت تلقائياً', false, { advanced: true })] },
    ],
  },
  {
    id: 'wan',
    name: 'Wan 2.6',
    category: 'video',
    desc: 'من علي بابا — حتى 15 ثانية، لقطات متعددة، ويقبل ملف صوت.',
    modes: [
      { id: 't2v', label: 'نص ← فيديو', model: 'Wan', task_type: 'wan26-txt2video', roles: ['t2v'], price: '$0.08/ث (720P) · $0.12/ث (1080P)',
        fields: [prompt(), aspect(['16:9', '9:16', '1:1', '4:3', '3:4'], '16:9'), sel('duration', 'المدة', secs([5, 10, 15]), 5, { as: 'duration' }), sel('resolution', 'الدقة', ['720P', '1080P'], '720P'), sel('shot_type', 'اللقطات', [{ value: 'single', label: 'لقطة واحدة' }, { value: 'multi', label: 'لقطات متعددة' }], 'single'), toggle('audio', 'توليد صوت', true), audio('audio_url', 'ملف صوت (اختياري)', { advanced: true }), negative(), seed()] },
      { id: 'i2v', label: 'صورة ← فيديو', model: 'Wan', task_type: 'wan26-img2video', roles: ['i2v'], price: '$0.08/ث (720P) · $0.12/ث (1080P)',
        fields: [prompt(), image('image', 'الصورة', { required: true, b64: true }), sel('duration', 'المدة', secs([5, 10, 15]), 5, { as: 'duration' }), sel('resolution', 'الدقة', ['720P', '1080P'], '720P'), sel('shot_type', 'اللقطات', [{ value: 'single', label: 'لقطة واحدة' }, { value: 'multi', label: 'لقطات متعددة' }], 'single'), toggle('audio', 'توليد صوت', true), audio('audio_url', 'ملف صوت (اختياري)', { advanced: true }), negative(), seed()] },
    ],
  },
  {
    id: 'minimax-h3',
    b64: true,
    name: 'MiniMax H3',
    category: 'video',
    desc: 'رخيص جداً — حتى 15 ثانية.',
    modes: [
      { id: 't2v', label: 'نص ← فيديو', model: 'Qubico/minimax-h3', task_type: 'txt2video', roles: ['t2v'], price: '~$0.03–0.07/ث', fields: [prompt(), slider('duration', 'المدة (ثانية)', 5, 15, 5, { as: 'duration' }), aspect(R_VID, '16:9'), seed()] },
      { id: 'i2v', label: 'صورة ← فيديو', model: 'Qubico/minimax-h3', task_type: 'img2video', roles: ['i2v'], price: '~$0.03–0.07/ث', fields: [prompt(), image('image', 'الصورة', { required: true }), slider('duration', 'المدة (ثانية)', 5, 15, 5, { as: 'duration' }), aspect(R_VID, '16:9'), seed()] },
    ],
  },
  {
    id: 'luma',
    name: 'Luma Ray 2',
    category: 'video',
    desc: 'Dream Machine — لقطات سينمائية ناعمة وحلقات متكررة (Loop).',
    modes: [
      { id: 't2v', label: 'نص ← فيديو', model: 'luma', task_type: 'video_generation', roles: ['t2v'], price: '$0.20 (5ث) · $0.40 (9ث)', fixed: { input: { model: 'ray-v2' } },
        fields: [prompt(), sel('duration', 'المدة', secs([5, 9]), 5, { as: 'duration' }), aspect(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], '16:9'), toggle('loop', 'فيديو متكرر (Loop)', false)] },
      { id: 'i2v', label: 'صورة ← فيديو', model: 'luma', task_type: 'video_generation', roles: ['i2v'], price: '$0.20 (5ث) · $0.40 (9ث)', fixed: { input: { model: 'ray-v2' } },
        fields: [prompt(), image('start_image', 'صورة البداية', { required: true }), image('end_image', 'صورة النهاية (اختياري)', { as: 'end_image' }), sel('duration', 'المدة', secs([5, 9]), 5, { as: 'duration' }), aspect(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], '16:9'), toggle('loop', 'فيديو متكرر (Loop)', false)] },
    ],
  },
  {
    id: 'wanx',
    b64: true,
    name: 'WanX 2.2 + مؤثرات',
    category: 'video',
    desc: 'Wan 2.1/2.2 مفتوح المصدر: تحريك الكاميرا، إطارات مفتاحية، ومؤثرات LoRA.',
    modes: [
      { id: 't2v', label: 'نص ← فيديو', model: 'Qubico/wanx', task_type: 'wan22-txt2video-14b', roles: ['t2v'], price: '$0.28', fields: [prompt(), aspect(['16:9', '9:16'], '16:9'), negative()] },
      { id: 'i2v', label: 'صورة ← فيديو', model: 'Qubico/wanx', task_type: 'wan22-img2video-14b', roles: ['i2v'], price: '$0.28', fields: [prompt(), image('image', 'الصورة', { required: true }), aspect(['16:9', '9:16'], '16:9'), negative()] },
      { id: 'keyframe', label: 'بداية ونهاية', model: 'Qubico/wanx', task_type: 'img2video-14b-keyframe', price: '$0.28', fields: [prompt(), image('start_image', 'صورة البداية', { required: true }), image('end_image', 'صورة النهاية', { required: true, as: 'end_image' }), aspect(['16:9', '9:16'], '16:9'), negative()] },
      {
        id: 'camera', label: 'حركة كاميرا', model: 'Qubico/wanx', task_type: 'img2video-14b-control-camera', price: '$0.28',
        fields: [prompt(), image('image', 'الصورة', { required: true }), sel('camera', 'حركة الكاميرا', [
          { value: 'zoom_in', label: 'تقريب' }, { value: 'zoom_out', label: 'إبعاد' }, { value: 'pan_left', label: 'يسار' }, { value: 'pan_right', label: 'يمين' }, { value: 'pan_up', label: 'أعلى' }, { value: 'pan_down', label: 'أسفل' },
          { value: 'tilt_up', label: 'إمالة لأعلى' }, { value: 'tilt_down', label: 'إمالة لأسفل' }, { value: 'roll_clockwise', label: 'دوران مع عقارب الساعة' }, { value: 'roll_anticlockwise', label: 'دوران عكسي' }, { value: 'static', label: 'ثابتة' },
        ], 'zoom_in', { dropdown: true, required: true, path: 'input.control_camera_settings', wrap: 'motion_type', wrapExtra: { motion_speed: 0.2 } }), aspect(['16:9', '9:16'], '16:9')],
      },
      {
        id: 'lora-i2v', label: 'مؤثرات على صورة', model: 'Qubico/wanx', task_type: 'img2video-14b-lora', price: '$0.28',
        fields: [prompt({ required: false, as: 'prompt', help: 'اختياري — وصف بسيط للمشهد' }), image('image', 'الصورة', { required: true }), sel('effect', 'المؤثر', [
          { value: 'rotation-effect', label: 'دوران 360' }, { value: 'live-wallpaper', label: 'خلفية حية' }, { value: 'squish-effect', label: 'ضغط' }, { value: 'cakeify-effect', label: 'تحويل لكيكة' }, { value: 'pixel-art', label: 'بكسل آرت' },
          { value: 'super-saiyan-effect', label: 'سوبر سايان' }, { value: 'inflate-effect', label: 'نفخ' }, { value: 'deflate-effect', label: 'تفريغ' }, { value: 'crush-effect', label: 'سحق' }, { value: 'particalize-effect', label: 'تفتت جزيئات' },
        ], 'rotation-effect', { dropdown: true, required: true, path: 'input.lora_settings', wrap: 'lora_type', wrapExtra: { lora_strength: 1 } }), aspect(['16:9', '9:16'], '16:9')],
      },
      {
        id: 'lora-t2v', label: 'أسلوب فني', model: 'Qubico/wanx', task_type: 'txt2video-14b-lora', price: '$0.28',
        fields: [prompt(), sel('style', 'الأسلوب', [{ value: 'ghibli', label: 'جيبلي' }, { value: 'flat-color', label: 'ألوان مسطحة' }], 'ghibli', { required: true, path: 'input.lora_settings', wrap: 'lora_type', wrapExtra: { lora_strength: 1 } }), aspect(['16:9', '9:16'], '16:9')],
      },
    ],
  },
  {
    id: 'hunyuan',
    name: 'Hunyuan Video',
    category: 'video',
    desc: 'من Tencent — رخيص جداً للتجارب السريعة.',
    modes: [
      { id: 'fast', label: 'سريع', model: 'Qubico/hunyuan', task_type: 'fast-txt2video', roles: ['t2v'], price: '$0.03', fields: [prompt(), aspect(R_VID, '16:9')] },
      { id: 't2v', label: 'نص ← فيديو', model: 'Qubico/hunyuan', task_type: 'txt2video', roles: ['t2v'], price: '$0.09', fields: [prompt(), aspect(R_VID, '16:9')] },
      { id: 'i2v', label: 'صورة ← فيديو', model: 'Qubico/hunyuan', task_type: 'img2video-concat', roles: ['i2v'], price: '$0.09', fields: [prompt(), image('image', 'الصورة', { required: true }), aspect(R_VID, '16:9')] },
    ],
  },
  {
    id: 'skyreels',
    b64: true,
    name: 'SkyReels',
    category: 'video',
    desc: 'تحريك الصور بأسلوب سينمائي للبشر والشخصيات.',
    modes: [{ id: 'i2v', label: 'صورة ← فيديو', model: 'Qubico/skyreels', task_type: 'img2video', roles: ['i2v'], price: '$0.15', fields: [prompt(), image('image', 'الصورة', { required: true }), aspect(R_VID, '16:9'), negative(), slider('guidance_scale', 'الالتزام بالوصف', 0.5, 10, 3.5, { step: 0.5, advanced: true })] }],
  },
  {
    id: 'framepack',
    b64: true,
    name: 'FramePack',
    category: 'video',
    desc: 'فيديو طويل من صورة (10–30 ثانية) بسعر منخفض.',
    modes: [{ id: 'i2v', label: 'صورة ← فيديو طويل', model: 'Qubico/framepack', task_type: 'img2video', roles: ['i2v'], price: '$0.03/ث', fields: [prompt(), image('start_image', 'صورة البداية', { required: true }), image('end_image', 'صورة النهاية (اختياري)', { as: 'end_image' }), slider('duration', 'المدة (ثانية)', 10, 30, 10, { as: 'duration' }), negative()] }],
  },
  {
    id: 'kling-effects',
    urlOnly: true,
    name: 'مؤثرات Kling',
    category: 'video',
    desc: 'قوالب فيديو جاهزة من صورة: عناق، قلب، صاروخ، تحويل لدمية، وغيرها.',
    modes: [{
      id: 'effects', label: 'مؤثرات', model: 'kling', task_type: 'effects', price: 'غالباً $0.26 (قياسي) · $0.46 (احترافي)',
      fields: [
        image('image_url', 'الصورة', { required: true }),
        sel('effect', 'المؤثر', ['squish', 'expansion', 'jellycat_oversea', 'figure', 'hearting', 'rocket', 'fighting', 'birthday', 'water', 'surfing', 'wing', 'skate', 'unexpected', 'broom', 'alien', 'ride', 'emoji', 'aerialist', 'superstar', 'love', 'propose', 'handheart', 'kiss', 'kisskissmouth', 'trampoline', 'guessheart', 'vstack', 'vlog', 'parachute', 'zoomout', 'zoomin', 'baseball', 'earthtravel', 'guardian', 'whitemodel', 'partical', 'chasing', 'cinetrans', 'ziplining', 'littleanimals', 'bullet', 'elevator', 'parade', 'boomerangcard', 'cookie', 'crazyanimal', 'thinkingrightknow', 'feltfigurines', 'icesculptrans', 'freestyle', 'colormixing', 'skyfall', 'wealth_dance', 'plush_horse', 'real_horse'], 'hearting', { required: true, dropdown: true, help: 'بعض المؤثرات تتطلب الوضع الاحترافي وبعضها القياسي فقط.' }),
        prompt({ required: false, help: 'مطلوب لمؤثرات: rocket, hearting, fighting, birthday, water' }),
        toggle('professional_mode', 'الوضع الاحترافي', false),
      ],
    }],
  },
  {
    id: 'kling-motion',
    urlOnly: true,
    name: 'تحريك بالرقص (Motion)',
    category: 'video',
    desc: 'انقل حركة فيديو أو رقصة جاهزة إلى شخصيتك.',
    modes: [{
      id: 'motion', label: 'نقل الحركة', model: 'kling', task_type: 'motion_control', price: '2.6: $0.065/ث · 3.0: $0.195/ث',
      fields: [
        image('image_url', 'صورة الشخصية', { required: true }),
        video('video_url', 'فيديو الحركة (أو اختر رقصة جاهزة)'),
        sel('preset_motion', 'رقصة جاهزة', ['Cute Baby Dance', 'Nezha', 'Heart Gesture Dance', 'Motorcycle Dance', 'Subject 3 Dance', 'Ghost Step Dance', 'Martial Arts', 'Running', 'Poping'], undefined, { dropdown: true }),
        sel('version', 'الإصدار', ['2.6', '3.0'], '2.6'),
        sel('mode', 'الجودة', [{ value: 'std', label: 'قياسي' }, { value: 'pro', label: 'احترافي' }], 'std'),
        prompt({ required: false, advanced: true }),
        toggle('keep_original_sound', 'الإبقاء على صوت الفيديو', false, { advanced: true }),
      ],
    }],
  },
  {
    id: 'ai-hug',
    name: 'عناق AI',
    category: 'video',
    desc: 'صورة فيها شخصان ← فيديو يتعانقان فيه.',
    modes: [{ id: 'hug', label: 'عناق', model: 'Qubico/hug-video', task_type: 'image_to_video', price: 'منخفض', fields: [image('image_url', 'صورة فيها شخصان', { required: true })] }],
  },
];

// ================= مزامنة الشفاه =================
const LIPSYNC = [
  {
    id: 'kling-lipsync',
    urlOnly: true,
    name: 'Kling Lip Sync',
    category: 'lipsync',
    desc: 'فيديو فيه وجه + ملف صوت ← الشخصية تتكلم بالصوت. الأفضل للمسلسلات.',
    badge: 'موصى به',
    modes: [{ id: 'lipsync', label: 'فيديو + صوت', model: 'kling', task_type: 'lip_sync', roles: ['lipsync'], price: '$0.10 لكل 5 ثوانٍ', note: 'يجب أن يظهر وجه واضح وثابت في معظم الفيديو. الصوت أقل من 60 ثانية.',
      fields: [video('video_url', 'فيديو الشخصية', { required: true }), audio('local_dubbing_url', 'الصوت (mp3/wav)', { required: true })] }],
  },
  {
    id: 'omnihuman',
    name: 'OmniHuman 1.5',
    category: 'lipsync',
    desc: 'صورة + صوت ← شخص يتكلم أو يغني بحركة جسم طبيعية.',
    modes: [{ id: 'omni', label: 'صورة + صوت', model: 'omni-human', task_type: 'omni-human-1.5', roles: ['lipsync'], price: '$0.13 لكل ثانية صوت', note: 'الصوت أقل من 35 ثانية.',
      fields: [image('image_url', 'صورة الشخص', { required: true }), audio('audio_url', 'الصوت', { required: true }), prompt({ required: false, help: 'اختياري: وصف الحركة والانفعال' }), toggle('fast_mode', 'وضع سريع', false), seed()] }],
  },
  {
    id: 'kling-avatar',
    urlOnly: true,
    name: 'Kling Avatar',
    category: 'lipsync',
    desc: 'صورة + صوت ← أفاتار متكلم (مقدم إعلان، UGC).',
    modes: [{ id: 'avatar', label: 'صورة + صوت', model: 'kling', task_type: 'avatar', roles: ['lipsync'], price: '$0.052/ث (قياسي) · $0.104/ث (احترافي)',
      fields: [image('image_url', 'صورة الشخص', { required: true }), audio('local_dubbing_url', 'الصوت', { required: true }), prompt({ required: false }), sel('mode', 'الجودة', [{ value: 'std', label: 'قياسي' }, { value: 'pro', label: 'احترافي' }], 'std')] }],
  },
  {
    id: 'infinitalk',
    provider: 'kie',
    name: 'InfiniteTalk',
    category: 'lipsync',
    desc: 'صورة + صوت ← شخص يتكلم بحركة طبيعية — الأرخص (من $0.015/ث)، والصوت حتى 15 ثانية.',
    badge: 'kie.ai',
    modes: [{ id: 'talk', label: 'صورة + صوت', roles: ['lipsync'], price: '$0.015/ث (480p) · $0.06/ث (720p)', note: 'الصوت حتى 15 ثانية.',
      fields: [image('image_url', 'صورة الشخص', { required: true }), audio('audio_url', 'الصوت (حتى 15 ثانية)', { required: true }), prompt({ required: false, help: 'اختياري: وصف الحركة والانفعال' }), sel('resolution', 'الدقة', ['480p', '720p'], '720p')] }],
  },
  {
    id: 'volc-lipsync',
    provider: 'kie',
    name: 'مزامنة شفاه على فيديو',
    category: 'lipsync',
    desc: 'فيديو + صوت ← نفس الفيديو والشخص يتكلم بالصوت الجديد (Volcengine).',
    badge: 'kie.ai',
    modes: [{ id: 'lipsync', label: 'فيديو + صوت', roles: ['lipsync'], price: '$0.04/ث', note: 'صوت واضح بدون موسيقى (حتى 10MB). طول الناتج = طول الصوت.',
      fields: [video('video_url', 'فيديو الشخصية', { required: true }), audio('audio_url', 'الصوت', { required: true }), sel('mode', 'نوع المشهد', [{ value: 'basic', label: 'عادي / فيه حركة' }, { value: 'lite', label: 'شخص واحد من الأمام' }], 'basic')] }],
  },
];

// ================= الأغاني والصوت =================
// إصدارات Suno في kie.ai
const SUNO_MODEL = sel('model', 'الإصدار', [{ value: 'V6', label: 'V6 — الأفضل' }, { value: 'V6_MINI', label: 'V6 Mini — أسرع' }, { value: 'V6_WILD', label: 'V6 Wild — أجرأ' }], 'V6', { advanced: true });
// أصوات ElevenLabs (معرّفاتها في kie.ai)
const EL_VOICES = [
  { value: 'Z3R5wn05IrDiVCyEkUrK', label: 'نسائي — Arabella' }, { value: 'FGY2WhTYpPnrIDTdsKH5', label: 'نسائي — Laura' },
  { value: 'hpp4J3VqNfWAUOO0d1Us', label: 'نسائي — Bella' }, { value: 'TC0Zp7WVFzhA8zpTlRqV', label: 'نسائي — Aria' },
  { value: 'lcMyyd2HUfFzxdCaC4Ta', label: 'نسائي — Lucy' }, { value: 'pPdl9cQBQq4p6mRkZy2Z', label: 'نسائي — Emma' },
  { value: 'uYXf8XasLslADfZ2MB4u', label: 'نسائي — Hope' }, { value: '1wGbFxmAM3Fgw63G1zZJ', label: 'نسائي — Allison' },
  { value: 'EkK5I93UQWFDigLMpZcX', label: 'رجالي — James' }, { value: 'nPczCjzI2devNBz1zQrb', label: 'رجالي — Brian' },
  { value: 'TX3LPaxmHKxFdv7VOQHJ', label: 'رجالي — Liam' }, { value: 'N2lVS1w4EtoT3dr4eOWO', label: 'رجالي — Callum' },
  { value: 'zYcjlYFOd3taleS0gkk3', label: 'رجالي — Edward' }, { value: 'vBKc2FfBKJfcZNyEt1n6', label: 'رجالي — Finn' },
  { value: 'hqfrgApggtO1785R4Fsn', label: 'رجالي — Theodore' }, { value: 'MJ0RnG71ty4LH3dvNfSd', label: 'رجالي — Leon' },
];
const AUDIO = [
  {
    id: 'gpt-voice',
    name: 'تعليق صوتي عربي (OpenAI)',
    category: 'audio',
    b64: true,
    desc: 'أفضل نطق عربي بلهجتك مع أداء تمثيلي (دهشة، همس، حماس…) — عبر OpenRouter.',
    badge: 'عربي',
    modes: [{
      id: 'tts', label: 'نص ← صوت', provider: 'openrouter-tts', roles: ['tts'], rejects: ['audio'], price: '≈ $0.001 للجملة',
      fields: [
        { key: 'text', label: 'النص (يُقرأ حرفياً)', type: 'textarea', rows: 5, required: true, as: 'text', placeholder: 'مثال: شلووون؟!' },
        sel('voice', 'الصوت', [
          { value: 'shimmer', label: 'أنثى 1' }, { value: 'coral', label: 'أنثى 2' }, { value: 'nova', label: 'أنثى 3' }, { value: 'sage', label: 'أنثى 4' },
          { value: 'onyx', label: 'ذكر 1' }, { value: 'ash', label: 'ذكر 2' }, { value: 'echo', label: 'ذكر 3' }, { value: 'verse', label: 'ذكر 4' },
        ], 'shimmer', { dropdown: true, required: true }),
        { key: 'direction', label: 'الإحساس والأداء (لا يُقرأ)', type: 'text', placeholder: 'مثال: دهشة وصدمة مضحكة، همس دافئ، حماس…' },
        { key: 'dialect', label: 'اللهجة', type: 'text', default: 'سعودية/خليجية' },
        sel('model', 'الجودة', [{ value: 'openai/gpt-audio', label: 'عالية' }, { value: 'openai/gpt-audio-mini', label: 'اقتصادية' }], 'openai/gpt-audio'),
      ],
    }],
  },
  {
    id: 'suno',
    provider: 'kie',
    name: 'Suno V6',
    category: 'audio',
    desc: 'أغاني كاملة بصوت بشري (تدعم العربية) من كلماتك أو من وصف، أو موسيقى بدون كلام — نسختان لكل طلب.',
    badge: 'kie.ai',
    modes: [
      { id: 'lyrics', label: 'بكلماتي', roles: ['music'], price: '$0.06 (نسختان)',
        fields: [
          { key: 'lyrics', label: 'الكلمات', type: 'textarea', rows: 8, required: true, as: 'lyrics', placeholder: '[Verse]\n...\n[Chorus]\n...' },
          { key: 'style', label: 'الأسلوب الموسيقي', type: 'text', as: 'tags', placeholder: 'khaleeji pop, oud, upbeat, female vocal' },
          { key: 'title', label: 'اسم الأغنية', type: 'text', as: 'title' },
          sel('vocal_gender', 'صوت المغني', [{ value: '', label: 'تلقائي' }, { value: 'f', label: 'نسائي' }, { value: 'm', label: 'رجالي' }], ''),
          SUNO_MODEL,
          { key: 'negative_tags', label: 'أساليب لا تريدها', type: 'text', advanced: true },
        ] },
      { id: 'describe', label: 'من وصف', roles: ['music'], price: '$0.06 (نسختان)',
        fields: [prompt({ label: 'وصف الأغنية', placeholder: 'أغنية خليجية حماسية عن القهوة الصباحية' }), { key: 'style', label: 'الأسلوب (اختياري)', type: 'text', placeholder: 'khaleeji pop, oud' }, SUNO_MODEL] },
      { id: 'instrumental', label: 'بدون كلام', roles: ['music'], requires: ['instrumental'], price: '$0.06 (نسختان)',
        fields: [prompt({ label: 'وصف الموسيقى', placeholder: 'cinematic arabic strings, epic, slow build' }), { key: 'title', label: 'الاسم (اختياري)', type: 'text', as: 'title' }, slider('duration', 'المدة (ثانية)', 10, 240, 30, { as: 'duration' }), SUNO_MODEL] },
    ],
  },
  {
    id: 'elevenlabs',
    provider: 'kie',
    name: 'ElevenLabs',
    category: 'audio',
    desc: 'تعليق صوتي بأصوات بشرية واقعية جداً — v3 يدعم العربية والانفعالات.',
    badge: 'kie.ai',
    modes: [
      { id: 'v3', label: 'Eleven v3', roles: ['tts'], rejects: ['audio'], price: '$0.07 لكل 1000 حرف', note: 'أضف انفعالات بين أقواس مربعة بالإنجليزي داخل النص، مثل [excited] أو [whispers].',
        fields: [
          { key: 'text', label: 'النص', type: 'textarea', rows: 5, required: true, as: 'text' },
          sel('voice', 'الصوت', EL_VOICES, 'Z3R5wn05IrDiVCyEkUrK', { dropdown: true }),
          sel('language_code', 'اللغة', [{ value: 'ar', label: 'العربية' }, { value: '', label: 'تلقائي' }, { value: 'en', label: 'English' }], 'ar'),
          sel('stability', 'الأداء', [{ value: '0', label: 'إبداعي' }, { value: '0.5', label: 'متوازن' }, { value: '1', label: 'ثابت' }], '0.5'),
        ] },
      { id: 'v2', label: 'Multilingual v2', roles: ['tts'], rejects: ['audio'], price: '$0.06 لكل 1000 حرف',
        fields: [
          { key: 'text', label: 'النص', type: 'textarea', rows: 5, required: true, as: 'text' },
          sel('voice', 'الصوت', EL_VOICES, 'Z3R5wn05IrDiVCyEkUrK', { dropdown: true }),
          slider('stability', 'الثبات', 0, 1, 0.5, { step: 0.05 }),
          slider('similarity_boost', 'التشابه مع الصوت', 0, 1, 0.75, { step: 0.05, advanced: true }),
          slider('style', 'المبالغة في الأداء', 0, 1, 0, { step: 0.05, advanced: true }),
          slider('speed', 'السرعة', 0.7, 1.2, 1, { step: 0.05 }),
        ] },
    ],
  },
  {
    id: 'udio',
    name: 'Udio',
    category: 'audio',
    desc: 'أغاني كاملة بصوت بشري — من وصف أو من كلماتك، أو موسيقى بدون كلام.',
    badge: 'موصى به',
    modes: [
      { id: 'lyrics', label: 'بكلماتي', model: 'music-u', task_type: 'generate_music', roles: ['music'], price: '$0.05', fixed: { input: { lyrics_type: 'user', seed: -1 } },
        fields: [prompt({ label: 'الأسلوب الموسيقي', path: 'input.gpt_description_prompt', placeholder: 'khaleeji pop, upbeat, oud, male vocal', rows: 2 }), { key: 'lyrics', label: 'الكلمات', type: 'textarea', rows: 8, required: true, as: 'lyrics', placeholder: '[Verse]\n...\n[Chorus]\n...' }, { key: 'negative_tags', label: 'أساليب لا تريدها', type: 'text', advanced: true }] },
      { id: 'describe', label: 'من وصف', model: 'music-u', task_type: 'generate_music', roles: ['music'], price: '$0.05', fixed: { input: { lyrics_type: 'generate', seed: -1 } },
        fields: [prompt({ label: 'وصف الأغنية', path: 'input.gpt_description_prompt', placeholder: 'أغنية خليجية حماسية عن القهوة الصباحية' }), { key: 'negative_tags', label: 'أساليب لا تريدها', type: 'text', advanced: true }] },
      { id: 'instrumental', label: 'بدون كلام', model: 'music-u', task_type: 'generate_music', roles: ['music'], requires: ['instrumental'], price: '$0.05', fixed: { input: { lyrics_type: 'instrumental', seed: -1 } },
        fields: [prompt({ label: 'وصف الموسيقى', path: 'input.gpt_description_prompt', placeholder: 'cinematic arabic strings, epic, slow build' }), { key: 'negative_tags', label: 'أساليب لا تريدها', type: 'text', advanced: true }] },
      { id: 'write', label: 'كتابة كلمات', model: 'music-u', task_type: 'generate_lyrics', price: 'منخفض', fields: [prompt({ label: 'فكرة الكلمات' })] },
    ],
  },
  {
    id: 'ace-step',
    b64: true,
    name: 'ACE-Step',
    category: 'audio',
    desc: 'موسيقى وأغاني حتى 4 دقائق بسعر زهيد جداً، وتحويل أسلوب أغنية.',
    modes: [
      { id: 't2a', label: 'نص ← موسيقى', model: 'Qubico/ace-step', task_type: 'txt2audio', roles: ['music'], price: '~$0.0005/ث',
        fields: [prompt({ label: 'الأسلوب', path: 'input.style_prompt', placeholder: 'arabic pop, darbuka, oud, energetic', rows: 2 }), { key: 'lyrics', label: 'الكلمات (اتركها [inst] لموسيقى بدون كلام)', type: 'textarea', rows: 6, default: '[inst]', as: 'lyrics' }, slider('duration', 'المدة (ثانية)', 10, 240, 30, { as: 'duration' }), { key: 'negative_style_prompt', label: 'أساليب لا تريدها', type: 'text', advanced: true }] },
      { id: 'a2a', label: 'تحويل أسلوب أغنية', model: 'Qubico/ace-step', task_type: 'audio2audio', price: '~$0.0005/ث',
        fields: [prompt({ label: 'الأسلوب الجديد', path: 'input.style_prompt' }), audio('style_audio', 'الأغنية الأصلية', { required: true }), { key: 'lyrics', label: 'الكلمات (اختياري)', type: 'textarea', rows: 4, as: 'lyrics' }] },
      { id: 'edit', label: 'تعديل أغنية', model: 'Qubico/ace-step', task_type: 'edit', price: '~$0.0005/ث',
        note: 'غيّر أسلوب أو كلمات أغنية موجودة مع الحفاظ على لحنها.',
        fields: [audio('audio', 'الأغنية', { required: true }), prompt({ label: 'أسلوبها الحالي', path: 'input.style_prompt', rows: 2, placeholder: 'guitar and piano' }), { key: 'edit_style_prompt', label: 'الأسلوب الجديد', type: 'textarea', rows: 2, required: true, placeholder: 'guitar and piano, pop' }, { key: 'lyrics', label: 'كلماتها الحالية', type: 'textarea', rows: 3, default: '[inst]' }, { key: 'edit_lyrics', label: 'الكلمات الجديدة', type: 'textarea', rows: 3, default: '[inst]' }] },
      { id: 'extend', label: 'تمديد أغنية', model: 'Qubico/ace-step', task_type: 'extend', price: '~$0.0005/ث',
        fields: [audio('audio', 'الأغنية', { required: true }), prompt({ label: 'أسلوب الأغنية', path: 'input.style_prompt', rows: 2 }), slider('left_extend_duration', 'إضافة قبل البداية (ثانية)', 0, 120, 0, { required: true }), slider('right_extend_duration', 'إضافة بعد النهاية (ثانية)', 0, 120, 30, { required: true }), { key: 'lyrics', label: 'كلمات الجزء الجديد (اختياري)', type: 'textarea', rows: 3 }, negative()] },
    ],
  },
  {
    id: 'diffrhythm',
    b64: true,
    name: 'DiffRhythm',
    category: 'audio',
    desc: 'أغنية كاملة بكلمات مؤقتة بصيغة LRC.',
    modes: [{ id: 'song', label: 'أغنية', model: 'Qubico/diffrhythm', task_type: 'txt2audio-base', price: '$0.02',
      fields: [sel('length', 'الطول', [{ value: 'base', label: 'قصيرة (~1.3 د)', set: { task_type: 'txt2audio-base' } }, { value: 'full', label: 'كاملة (~4.4 د)', set: { task_type: 'txt2audio-full' } }], 'base', { setOnly: true }),
        prompt({ label: 'الأسلوب', path: 'input.style_prompt', rows: 2 }),
        { key: 'lyrics', label: 'الكلمات بتوقيت LRC', type: 'textarea', rows: 6, as: 'lyrics', placeholder: '[00:10.00] السطر الأول\n[00:15.00] السطر الثاني' },
        audio('style_audio', 'أغنية مرجعية للأسلوب (اختياري)', { advanced: true })] }],
  },
  {
    id: 'seed-audio',
    b64: true,
    name: 'Seed Audio (تعليق صوتي)',
    category: 'audio',
    desc: 'نص ← صوت طبيعي، مع استنساخ صوتك من عينة، أو صوت يناسب صورة شخصية.',
    badge: 'تعليق صوتي',
    modes: [{ id: 'tts', label: 'نص ← صوت', model: 'byteaudio', task_type: 'seed-audio-1.0', roles: ['tts'], price: '$0.002/ث', fixed: { input: { format: 'mp3' } },
      fields: [
        { key: 'text', label: 'النص', type: 'textarea', rows: 5, required: true, as: 'text', placeholder: 'اكتب النص الذي سيُقرأ…', help: 'حتى 2048 حرفاً.' },
        audios('voice_audio', 'عينات أصوات للاستنساخ (حتى 3، كل عينة ≤30 ثانية)', 3, { ordered: true, refTag: '@Audio{n}', path: 'input.references', wrap: 'audio_url', wrapB64: 'audio_data', help: 'مع أكثر من صوت اكتب @Audio1 و @Audio2 داخل النص للتبديل بينها.' }),
        image('voice_image', 'أو: صوت يناسب صورة شخصية', { path: 'input.references', wrap: 'image_url', wrapB64: 'image_data', as: 'voice_image', help: 'لا تستخدم العينة الصوتية والصورة معاً.' }),
        slider('speech_rate', 'السرعة', -50, 100, 0, { advanced: true }),
        slider('pitch_rate', 'طبقة الصوت', -12, 12, 0, { advanced: true }),
      ] }],
  },
  {
    id: 'f5-tts',
    b64: true,
    name: 'F5-TTS (استنساخ صوت)',
    category: 'audio',
    desc: 'اقرأ أي نص بصوت أي شخص من عينة قصيرة.',
    modes: [{ id: 'clone', label: 'استنساخ', model: 'Qubico/tts', task_type: 'zero-shot', roles: ['tts'], price: '$0.025 لكل 1000 حرف',
      fields: [{ key: 'text', label: 'النص', type: 'textarea', rows: 5, required: true, as: 'text', path: 'input.gen_text' }, audio('ref_audio', 'عينة الصوت', { required: true }), { key: 'ref_text', label: 'نص العينة (اختياري)', type: 'text', advanced: true }] }],
  },
  {
    id: 'minimax-speech',
    name: 'MiniMax Speech',
    category: 'audio',
    desc: 'أصوات معلّقين جاهزة (إنجليزي/صيني).',
    modes: [{ id: 'tts', label: 'نص ← صوت', model: 'minimax', task_type: 'speech-2.8-turbo', price: '$0.09 لكل 1000 حرف', fixed: { input: { response_format: 'mp3' } },
      fields: [{ key: 'text', label: 'النص', type: 'textarea', rows: 5, required: true, as: 'text' }, sel('voice', 'الصوت', ['English_expressive_narrator', 'English_Graceful_Lady', 'English_Insightful_Speaker', 'English_radiant_girl', 'English_Persuasive_Man', 'Chinese (Mandarin)_Lyrical_Voice', 'Chinese (Mandarin)_HK_Flight_Attendant'], 'English_expressive_narrator', { required: true, dropdown: true }), slider('speed', 'السرعة', 0.5, 2, 1, { step: 0.1 })] }],
  },
  {
    id: 'mmaudio',
    b64: true,
    name: 'MMAudio (صوت لفيديو)',
    category: 'audio',
    desc: 'أضف مؤثرات صوتية واقعية لفيديو صامت.',
    modes: [{ id: 'v2a', label: 'فيديو ← صوت', model: 'Qubico/mmaudio', task_type: 'video2audio', price: '$0.0005/ث (حتى 30ث)',
      fields: [prompt({ placeholder: 'waves crashing, seagulls, light wind' }), video('video', 'الفيديو', { required: true }), negative(), slider('steps', 'الخطوات', 20, 50, 25, { advanced: true })] }],
  },
  {
    id: 'kling-sound',
    urlOnly: true,
    name: 'مؤثرات صوتية (Kling)',
    category: 'audio',
    desc: 'نص ← مؤثر صوتي أو موسيقى قصيرة (4 نتائج).',
    modes: [{ id: 'sfx', label: 'نص ← صوت', model: 'kling', task_type: 'sound', price: '$0.07', fields: [prompt({ placeholder: 'crowd cheering in a stadium' }), sel('duration', 'المدة', secs([5, 10]), 10, { as: 'duration' })] }],
  },
];

// ================= الأدوات =================
const TOOLS = [
  {
    id: 'upscale',
    b64: true,
    name: 'تكبير الدقة',
    category: 'tools',
    desc: 'كبّر الصورة 2× أو 4× أو 8× مع تحسين الوجوه، أو كبّر الفيديو.',
    modes: [
      { id: 'image', label: 'صورة', model: 'Qubico/image-toolkit', task_type: 'upscale', roles: ['tool'], price: '$0.001 لكل ميغابكسل', fields: [image('image', 'الصورة (حتى 2048px)', { required: true }), sel('scale', 'التكبير', [{ value: 2, label: '2×' }, { value: 4, label: '4×' }, { value: 8, label: '8×' }], 2, { required: true }), toggle('face_enhance', 'تحسين الوجوه', false)] },
      { id: 'video', label: 'فيديو', model: 'Qubico/video-toolkit', task_type: 'upscale', roles: ['tool'], price: '$0.0003 لكل إطار', note: 'تكبير 2× — فيديو MP4 حتى 720p و10MB.', fields: [video('video', 'الفيديو', { required: true })] },
    ],
  },
  {
    id: 'bg-remove',
    b64: true,
    name: 'إزالة الخلفية',
    category: 'tools',
    desc: 'خلفية شفافة لصور المنتجات، أو إزالة خلفية فيديو.',
    modes: [
      { id: 'image', label: 'صورة', model: 'Qubico/image-toolkit', task_type: 'background-remove', roles: ['tool'], price: '$0.001', fields: [image('image', 'الصورة', { required: true }), sel('rmbg_model', 'المحرك', ['RMBG-2.0', 'BEN2', 'RMBG-1.4'], 'RMBG-2.0')] },
      { id: 'video', label: 'فيديو', model: 'Qubico/video-toolkit', task_type: 'background-remove', roles: ['tool'], price: '$0.0004 لكل إطار', fields: [video('video', 'الفيديو (حتى 20MB)', { required: true }), toggle('invert_output', 'عكس (إبقاء الخلفية فقط)', false, { advanced: true })] },
      { id: 'segment', label: 'قص عنصر بالوصف', model: 'Qubico/image-toolkit', task_type: 'segment', price: '$0.01 لكل ميغابكسل', note: 'يقص العناصر التي تسميها فقط (بالإنجليزية)، مثل: clothes, shoes',
        fields: [image('image', 'الصورة (حتى 3072px)', { required: true }), prompt({ label: 'العناصر المطلوبة', placeholder: 'clothes, shoes', rows: 2 }), { key: 'negative_prompt', label: 'عناصر تُستبعد', type: 'text', default: 'background', required: true, ltr: true }, slider('segment_factor', 'تكبير/تصغير الحواف', -30, 30, 0, { required: true })] },
    ],
  },
  {
    id: 'face-swap',
    b64: true,
    name: 'تبديل الوجه',
    category: 'tools',
    desc: 'ضع وجه شخصيتك على صورة أو فيديو.',
    modes: [
      { id: 'image', label: 'في صورة', model: 'Qubico/image-toolkit', task_type: 'face-swap', roles: ['tool'], price: '$0.01', fields: [image('target_image', 'الصورة الهدف', { required: true }), image('swap_image', 'الوجه الجديد', { required: true, as: 'second' })] },
      { id: 'video', label: 'في فيديو', model: 'Qubico/video-toolkit', task_type: 'face-swap', roles: ['tool'], price: '$0.004 لكل إطار', note: 'MP4 حتى 10MB و720p و600 إطار.', fields: [video('target_video', 'الفيديو الهدف', { required: true, b64: false }), image('swap_image', 'الوجه الجديد', { required: true, as: 'second' })] },
      { id: 'multi', label: 'عدة وجوه', model: 'Qubico/image-toolkit', task_type: 'multi-face-swap', price: '$0.015', note: 'ترقيم الوجوه يبدأ من 0 من اليسار لليمين.',
        fields: [image('target_image', 'الصورة الهدف', { required: true }), image('swap_image', 'صورة الوجوه الجديدة', { required: true, as: 'second' }), { key: 'swap_faces_index', label: 'أرقام الوجوه من الصورة الجديدة', type: 'text', default: '0,1', required: true, ltr: true }, { key: 'target_faces_index', label: 'أرقام الوجوه في الصورة الهدف', type: 'text', default: '0,1', required: true, ltr: true }] },
    ],
  },
  {
    id: 'try-on',
    urlOnly: true,
    name: 'تجربة الملابس',
    category: 'tools',
    desc: 'ألبس الموديل قطعة ملابس من صورتها (Kling Virtual Try-On).',
    modes: [{ id: 'tryon', label: 'تجربة', model: 'kling', task_type: 'ai_try_on', roles: ['tool'], price: '$0.07 للصورة',
      fields: [image('model_input', 'صورة الشخص', { required: true }), image('dress_input', 'فستان/قطعة كاملة', { as: 'second' }), image('upper_input', 'أو: قطعة علوية'), image('lower_input', 'و/أو: قطعة سفلية'), slider('batch_size', 'عدد النتائج', 1, 4, 1)] }],
  },
  {
    id: 'video-clean',
    urlOnly: true,
    name: 'تنظيف الفيديو',
    category: 'tools',
    desc: 'إزالة الترجمة المحروقة أو العلامة المائية من الفيديو.',
    modes: [
      { id: 'subtitle', label: 'إزالة الترجمة', model: 'Qubico/video-toolkit', task_type: 'remove-subtitle', roles: ['tool'], price: '$0.006/ث', note: 'رابط عام فقط، حتى 600 ثانية.', fields: [video('video', 'الفيديو', { required: true })] },
      { id: 'watermark', label: 'إزالة العلامة المائية', model: 'seedance', task_type: 'remove-watermark', roles: ['tool'], price: '$0.008/ث', fields: [video('video_url', 'الفيديو (حتى 100MB)', { required: true })] },
    ],
  },
  {
    id: '3d',
    b64: true,
    name: 'مجسمات 3D',
    category: 'tools',
    desc: 'حوّل صورة منتج أو شخصية إلى مجسم GLB ثلاثي الأبعاد.',
    modes: [
      { id: 'trellis2', label: 'Trellis 2', model: 'Qubico/trellis2', task_type: 'image-to-3d', roles: ['tool'], price: '$0.10', fields: [image('image', 'الصورة', { required: true }), seed()] },
      { id: 'trellis-img', label: 'Trellis (عدة زوايا)', model: 'Qubico/trellis', task_type: 'image-to-3d', roles: ['tool'], price: '$0.02', fields: [images('images', 'صور لنفس الشيء من زوايا مختلفة', 4, { required: true, ordered: true, help: 'صورة واحدة تكفي، والزوايا الإضافية تحسّن الدقة.' }), seed()] },
      { id: 'trellis-txt', label: 'نص ← 3D', model: 'Qubico/trellis', task_type: 'text-to-3d', price: '$0.04', fields: [prompt(), seed()] },
      { id: 'meshy', label: 'Meshy (احترافي)', model: 'meshy', task_type: 'image-to-3d', roles: ['tool'], price: '$0.72 (مع خامات 2K)', fields: [image('image_url', 'الصورة', { required: true }), toggle('should_texture', 'مع الخامات والألوان', true), sel('texture_resolution', 'دقة الخامات', ['2k', '4k', '8k'], '2k')] },
      { id: 'pixal', label: 'Pixal3D', model: 'Qubico/pixal3d', task_type: 'image-to-3d', roles: ['tool'], price: '$0.25', fields: [image('image', 'الصورة', { required: true })] },
    ],
  },
  {
    id: 'caption',
    b64: true,
    name: 'وصف الصورة (برومبت عكسي)',
    category: 'tools',
    desc: 'استخرج وصفاً أو برومبت من أي صورة لتعيد توليد شيء مشابه.',
    modes: [{ id: 'joy', label: 'وصف', model: 'Qubico/joycaption', task_type: 'joycaption-beta-one', roles: ['tool'], price: '$0.01',
      fields: [image('image', 'الصورة', { required: true }), sel('prompt_style', 'نوع الوصف', ['Descriptive', 'Stable Diffusion Prompt', 'MidJourney', 'Product Listing', 'Social Media Post', 'Straightforward', 'Art Critic'], 'Stable Diffusion Prompt', { dropdown: true }), sel('caption_length', 'الطول', ['any', 'short', 'medium', 'long'], 'medium')] }],
  },
];

export const FAMILIES = [...IMAGE, ...VIDEO, ...LIPSYNC, ...AUDIO, ...TOOLS];

// النموذج الافتراضي لكل دور (العائلة/الوضع) بالترتيب — يُستخدم أول ما يتوفر له المدخلات المطلوبة
export const ROLE_DEFAULTS = {
  t2i: ['nano-banana/nb2', 'seedream/lite', 'gpt-image/generate'],
  edit: ['nano-banana/nb2', 'seedream/lite', 'gpt-image/edit', 'openrouter-image', 'qwen-image/edit'],
  t2v: ['kling/t2v', 'seedance/s2-t2v', 'veo/t2v'],
  i2v: ['kling/i2v', 'seedance/s2-i2v', 'veo/i2v', 'wan/i2v', 'minimax-h3/i2v'],
  music: ['suno/instrumental', 'suno/lyrics', 'suno/describe', 'udio/instrumental', 'udio/lyrics', 'udio/describe'],
  tts: ['gpt-voice/tts', 'elevenlabs/v3', 'seed-audio/tts', 'f5-tts/clone'],
  lipsync: ['volc-lipsync/lipsync', 'kling-lipsync/lipsync', 'kling-avatar/avatar', 'omnihuman/omni', 'infinitalk/talk'],
};
