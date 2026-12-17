# إضافة نموذج أو مزوّد جديد

> قاعدة من وثيقة الخطة: لا تُعرض ميزة على أنها مدعومة إلا بعد التحقق من التوثيق الرسمي للمزوّد وأسعاره وشروطه وقت الإضافة.

## الصورة العامة

```
الواجهة / المخرج / المحادثة
        │  runMode(fam, mode, values)  أو  runRole(role, params)
        ▼
server/catalog.js   ← يتحقق من الحقول ويجهّز الملفات المرجعية
        │  chooseProvider()            server/router.js  (kie.ai أولاً، PiAPI عند الحاجة أو الفشل)
        ├─ server/kie.js      محوّل لكل نموذج: supports · price · build
        └─ server/piapi.js    buildBody() من تعريف الوضع في models.js
        ▼
عنصر في المكتبة (library.json) يتابعه المتابع الخلفي حتى يكتمل ويُنزَّل ناتجه محلياً
```

الوكلاء (المخرج، المحادثة، المسلسلات) لا يعرفون المزوّد: يطلبون «دوراً» (`t2i`, `edit`, `i2v`, `music`, `tts`, `lipsync`…) والكتالوج يختار.

## 1) نموذج جديد عند PiAPI

أضف «عائلة» أو «وضعاً» في `server/models.js` — يظهر تلقائياً في الواجهة:

```js
{
  id: 'my-model', name: 'My Model', category: 'video', desc: '…',
  // urlOnly: يحتاج روابط عامة للملفات · b64: يقبل الملفات مباشرة
  modes: [{
    id: 'i2v', label: 'صورة ← فيديو', model: 'vendor/model', task_type: 'img2video',
    roles: ['i2v'],                      // ليستخدمه المساعد والمسلسلات تلقائياً
    price: '$0.10/ث',                    // نص العرض؛ السعر المحسوب في pricing.js
    fields: [prompt(), image('image', 'الصورة', { required: true }),
             slider('duration', 'المدة', 3, 10, 5, { as: 'duration' }), aspect(['16:9', '9:16'], '16:9')],
  }],
}
```

- `key` اسم الحقل، `path` مكانه في الطلب (الافتراضي `input.<key>`)، `as` دوره الدلالي (`prompt`, `image`, `end_image`, `duration`, `aspect`…) لربطه تلقائياً، `showIf` إظهار مشروط.
- أضف سعره المحسوب في `server/pricing.js` (`piapiPrice`) إن كان يعتمد على المدة أو الدقة؛ وإلا يُقرأ أول رقم بالدولار من نص `price`.
- لتفضيله لدور معيّن: `ROLE_DEFAULTS` في آخر `models.js`.

## 2) نفس النموذج متوفر في kie.ai

أضف محوّلاً في `KIE_ADAPTERS` داخل `server/kie.js` بالمفتاح `'<familyId>/<modeId>'`:

```js
'my-model/i2v': {
  label: 'My Model',
  supports: (v) => (v.duration > 10 ? { ok: false, why: 'حتى 10 ثوانٍ في kie.ai' } : { ok: true }),
  price: (v) => Number(v.duration || 5) * 0.07,                // بالدولار، لاختيار الأرخص وعرض التقدير
  build: (v) => ({ model: 'vendor/my-model', input: { prompt: v.prompt, image_url: v.image, duration: String(v.duration) } }),
},
```

الموجّه يختار kie.ai أولاً إن كان `supports` يقبل الطلب، ويحوّل إلى PiAPI تلقائياً عند الرفض أو الفشل. نموذج متوفر في kie.ai فقط: ضع `provider: 'kie'` على العائلة.

## 3) مزوّد ثالث جديد

1. ملف عميل جديد على نمط `kie.js`: إرسال المهمة (يعيد `{ taskId, model, taskType, input }`) + `registerRefresher('<source>', fn)` لمتابعتها وتخزين النتائج بـ `storeOutputs`.
2. في `router.js`: أضفه إلى `routeOptions` (هل يصلح، السعر، الملاحظات) وإلى ترتيب الاختيار في `chooseProvider`، وإلى `NAMES` و`health`.
3. في `catalog.js`: فرع في `sendTo()` يبني طلبه.
4. مفتاحه في `store.js` (`DEFAULT_SETTINGS`) وفي قائمة المسموح بتعديله في `index.js`، وحقله في صفحة الإعدادات. المفاتيح تبقى في الخادم ولا تُرسل للمتصفح إلا مقنّعة.
5. اجعل عنوانه قابلاً للتبديل بمتغير بيئة، وأضف مساره إلى `test/helpers/mock-providers.js` حتى تغطيه الاختبارات ووضع التجربة.

## 4) المخرج الذكي

- صور الستوري بورد تمر عبر الدورين `edit` (بمرجعيات) و`t2i`؛ الموسيقى عبر `music`.
- الفيديو حالياً ثابت على `kling/i2v` (الإصدار 3.0)، والشخصية المتكلمة على السلسلة `TALK_CHAIN`، ومزامنة مشاهد الحركة على `LIPSYNC_CHAIN` في `server/director.js`. لإضافة بديل في سلسلة: أضف مرجعه `'<familyId>/<modeId>'` وقيمه في الموضع نفسه.
- اختيار نموذج الفيديو لكل مشهد مؤجَّل (انظر `DECISIONS.md` بند 8).

## 5) قبل الاعتماد

- `npm test` (يجب أن يبقى أخضر)، ثم جرّب النموذج الجديد فعلياً بطلب واحد صغير وسجّل تكلفته الفعلية من صفحة التكاليف.
- حدّث نص السعر وتاريخ التحقق في التعليق أعلى `models.js` / `pricing.js`.
