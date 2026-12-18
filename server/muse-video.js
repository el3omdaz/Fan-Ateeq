import fs from 'node:fs';
import path from 'node:path';
import { BASE } from './openrouter.js';
import { getSettings, MEDIA_DIR } from './store.js';
import { upsertItem, registerRefresher } from './piapi.js';
export const MUSE_MODEL = 'meta/muse-video-2';
const ratios = ['16:9','9:16','1:1','4:3','3:4','21:9'];
export function museBody(values, images = []) {
  const duration = Number(values.duration ?? 5), aspect_ratio = values.aspect_ratio || '16:9';
  if (!Number.isInteger(duration) || duration < 4 || duration > 30 || !ratios.includes(aspect_ratio)) throw new Error('مدة أو مقاس غير صالح');
  if (!String(values.prompt || '').trim() || images.length > 20) throw new Error('أدخل وصفاً صالحاً وحتى 20 صورة');
  return {model:MUSE_MODEL,prompt:values.prompt,duration,aspect_ratio,resolution:'720p', ...(images.length ? {input_references:images.map(url=>({type:'image_url',image_url:{url}}))}: {})};
}
function safeUrl(link) {
  const u = new URL(link), base = new URL(BASE);
  if(u.origin !== base.origin || !u.pathname.startsWith(base.pathname.replace(/\/$/,'')+'/videos/') || u.username || u.password) throw new Error('رابط فيديو غير موثوق');
  return u.href;
}
async function request(url, body) {
  const key = getSettings().openrouterKey;
  if (!key) throw new Error('مفتاح OpenRouter مطلوب');
  const res = await fetch(url,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(90000),...(body?{body:JSON.stringify(body)}:{})});
  if(!res.ok) throw new Error(`OpenRouter HTTP ${res.status}: ${(await res.text()).slice(0,300)}`);
  return res;
}
export async function submitMuse(item, body) {
  try {
    const data = await (await request(`${BASE}/videos`,body)).json();
    if(!data.id || !data.polling_url) throw new Error('لم يرجع المزوّد رقم المهمة');
    return upsertItem({id:item.id,taskId:data.id,pollingUrl:safeUrl(data.polling_url),status:'processing',sentAt:new Date().toISOString()});
  } catch(e) { upsertItem({id:item.id,status:'failed',error:e.message}); throw e; }
}
const last = new Map();
registerRefresher('openrouter',async item=>{
  if(item.model!==MUSE_MODEL || !item.pollingUrl) return item;
  if(Date.now()-(last.get(item.id)||0)<30000) return item;
  last.set(item.id,Date.now());
  const data=await (await request(safeUrl(item.pollingUrl))).json();
  if(['failed','cancelled','expired'].includes(data.status)){last.delete(item.id);return upsertItem({id:item.id,status:'failed',error:String(data.error?.message||data.error||data.status)});}
  if(data.status!=='completed') return item;
  const url=data.unsigned_urls?.[0];
  if(!url) throw new Error('لم يرجع المزوّد ملف الفيديو');
  const response=await request(safeUrl(url));
  const bytes=Buffer.from(await response.arrayBuffer());
  if(bytes.length<12 || bytes.toString('ascii',4,8)!=='ftyp') throw new Error('ملف الفيديو غير صالح');
  const name=`${item.id}_0.mp4`;
  fs.writeFileSync(path.join(MEDIA_DIR,name+'.tmp'),bytes);fs.renameSync(path.join(MEDIA_DIR,name+'.tmp'),path.join(MEDIA_DIR,name));
  last.delete(item.id);
  return upsertItem({id:item.id,status:'completed',outputs:[{type:'video',local:`/media/${name}`,url:null}],finishedAt:new Date().toISOString(),...(Number.isFinite(Number(data.usage?.cost))?{cost:Number(data.usage.cost)}:{})});
});
