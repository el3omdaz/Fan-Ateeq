import fs from 'node:fs';
import { runRole } from './catalog.js';
import { thumbDataUri } from './director-core.js';
import { chatRoute, completeJSON } from './llm.js';
import { getItem } from './piapi.js';
import { activeChatModel } from './prompts.js';
import { getSettings } from './store.js';
import { localPath, toDataUri, uploadDataUrl } from './upload.js';
import sharedAI from './store-template/src/store-ai.cjs';

const {
  COPY_SYSTEM, productFacts, normalizeCopy, imagePrompt, validateImageData, MAX_IMAGE,
  PAGE_DESIGN_SYSTEM, designPageInput, pageDesignResults,
} = sharedAI;
const missing = () => ({ status: 'failed', error: 'مهمة تحسين الصورة غير موجودة' });

function configured(model) {
  const settings = getSettings();
  return {
    copy: !!(chatRoute(model).provider === 'kie' ? settings.kieKey : settings.openrouterKey),
    image: !!(settings.kieKey || settings.piapiKey || settings.openrouterKey),
  };
}

async function checkImage(siteId, jobId) {
  if (typeof jobId !== 'string' || !/^it_[a-z0-9]{6,40}$/i.test(jobId)) return missing();
  const item = getItem(jobId);
  if (!item || item.meta?.siteId !== siteId || item.meta?.storeProductImage !== true) return missing();
  if (item.status === 'failed' || item.status === 'cancelled') {
    return { status: 'failed', error: 'ما قدر المزوّد يحسّن الصورة. راجع تفاصيل المهمة في مكتبة الاستوديو.' };
  }
  if (item.status !== 'completed') return { status: 'pending' };
  const ref = item.outputs?.find((output) => output.type === 'image' && /^\/media\/[a-z0-9_-]+\.(png|jpe?g|webp)$/i.test(output.local || ''))?.local;
  if (!ref) return { status: 'failed', error: 'المزوّد ما رجّع ملف صورة محفوظ في الاستوديو' };
  try {
    const bytes = fs.statSync(localPath(ref)).size;
    const data = bytes > MAX_IMAGE ? await thumbDataUri(ref, 1600) : toDataUri(ref);
    return { status: 'completed', dataUrl: validateImageData(data).dataUrl };
  } catch {
    return { status: 'failed', error: 'تعذّر قراءة الصورة المحسّنة من مكتبة الاستوديو' };
  }
}

export async function handleStoreAI(siteId, body = {}) {
  const model = activeChatModel();
  const capabilities = configured(model);
  switch (body?.action) {
    case 'capabilities':
      return capabilities;
    case 'copy': {
      if (!capabilities.copy) throw new Error('اضبط مفتاح نموذج المحادثة في إعدادات الاستوديو');
      const result = await completeJSON({
        model, system: COPY_SYSTEM, user: JSON.stringify(productFacts(body.product)), purpose: 'site', ref: siteId,
      });
      return normalizeCopy(result);
    }
    case 'designPage': {
      const input = designPageInput(body);
      if (!capabilities.copy || body.useAI === false) return pageDesignResults(input);
      try {
        const result = await completeJSON({
          model, system: PAGE_DESIGN_SYSTEM, user: JSON.stringify(input), purpose: 'site', ref: siteId,
        });
        return pageDesignResults(input, result);
      } catch {
        return { ...pageDesignResults(input), notice: 'تعذّر توليد تصاميم الذكاء الآن. عرضنا لك بدائل جاهزة من هوية المتجر.' };
      }
    }
    case 'startImage': {
      if (!capabilities.image) throw new Error('اضبط مزوّد الصور في إعدادات الاستوديو');
      const product = productFacts(body.product);
      const { type, dataUrl } = validateImageData(body.dataUrl);
      const { local } = await uploadDataUrl(dataUrl, `store-product.${type}`, true);
      const item = await runRole('edit', { prompt: imagePrompt(product), aspect_ratio: '1:1', images: [local], image: local }, null, {
        title: `تحسين صورة منتج — ${product.name}`,
        meta: { siteId, storeProductImage: true },
      });
      return { jobId: item.id };
    }
    case 'checkImage':
      return checkImage(siteId, body.jobId);
    default:
      throw new Error('طلب الذكاء الاصطناعي غير معروف');
  }
}
