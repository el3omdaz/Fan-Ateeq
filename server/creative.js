import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { load,save,flushAll,uid,MEDIA_DIR,UPLOAD_DIR } from './store.js';
import { getItem,addItem,upsertItem } from './piapi.js';
const require=createRequire(import.meta.url);
const collections=()=>load('collections',[]);
function localFile(url){const m=/^\/(media|uploads)\/([^/]+)$/.exec(url||''); if(!m||m[2]==='..'||m[2]==='.')throw Error('الملف غير محفوظ على الخادم'); const p=path.join(m[1]==='media'?MEDIA_DIR:UPLOAD_DIR,m[2]); if(!fs.existsSync(p))throw Error('الملف غير موجود');return p;}
export function creativeRoutes(app,h){
 app.get('/api/collections',(q,r)=>r.json(collections()));
 app.post('/api/collections',h((q,r)=>{const name=String(q.body.name||'').trim().slice(0,100);if(!name)throw Error('اسم المكتبة مطلوب');const c={id:uid('col_'),name,assets:[]};save('collections',[...collections(),c]);flushAll();r.json(c);}));
 app.put('/api/collections/:id',h((q,r)=>{const c=collections().find(x=>x.id===q.params.id);if(!c)throw Error('المكتبة غير موجودة');if(q.body.name){c.name=String(q.body.name).trim().slice(0,100);}if(q.body.remove)c.assets=c.assets.filter(a=>a.id!==q.body.remove);if(q.body.output){const o=q.body.output;if(!['image','video'].includes(o.type))throw Error('نوع غير مدعوم');const src=localFile(o.local);const name=uid('asset_')+path.extname(src);fs.copyFileSync(src,path.join(MEDIA_DIR,name));c.assets.push({id:uid('a_'),type:o.type,local:'/media/'+name,title:String(q.body.title||'').slice(0,200)});}save('collections',collections());flushAll();r.json(c);}));
 app.delete('/api/collections/:id',h((q,r)=>{save('collections',collections().filter(c=>c.id!==q.params.id));flushAll();r.json({ok:true});}));
 app.post('/api/upscale',h((q,r)=>{const item=getItem(q.body.id);const o=item?.outputs?.[Number(q.body.index)||0];const height=Number(q.body.height);if(o?.type!=='video'||![720,1080,1440,2160].includes(height))throw Error('اختر فيديو ودقة صحيحة');const src=localFile(o.local);const it=addItem({source:'upscale',modelName:'FFmpeg • رفع الدقة',prompt:item.prompt,meta:{category:'video',originalId:item.id},status:'processing',cost:0});const name=it.id+'.mp4';const dest=path.join(MEDIA_DIR,name);let bin=process.env.FFMPEG_PATH;try{bin ||= require('ffmpeg-static');}catch{} if(!bin||!fs.existsSync(bin))bin='ffmpeg';const child=spawn(bin,['-nostdin','-y','-i',src,'-vf',`scale=w=if(gte(iw\\,ih)\\,-2\\,${height}):h=if(gte(iw\\,ih)\\,${height}\\,-2):flags=lanczos`,'-c:v','libx264','-preset','fast','-crf','18','-c:a','aac','-movflags','+faststart',dest],{stdio:'ignore'});child.on('error',()=>upsertItem({id:it.id,status:'failed',error:'FFmpeg unavailable'}));child.on('exit',code=>{if(code===0)upsertItem({id:it.id,status:'completed',outputs:[{type:'video',local:'/media/'+name}],finishedAt:new Date().toISOString()});else{fs.rmSync(dest,{force:true});upsertItem({id:it.id,status:'failed',error:'تعذر رفع الدقة'});}});r.json(it);}));
}
