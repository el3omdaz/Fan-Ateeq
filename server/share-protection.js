import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DATA_DIR } from './store.js';
import { ffmpegBinary } from './montage.js';
const dir=path.join(DATA_DIR,'catalog-previews');
fs.mkdirSync(dir,{recursive:true});
export function passwordHash(password,salt=crypto.randomBytes(16).toString('hex')){return {salt,hash:crypto.scryptSync(password,salt,32).toString('hex')};}
const equal=(a,b)=>crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(),crypto.createHash('sha256').update(String(b)).digest());
const secret=crypto.createHash('sha256').update('catalog-session:'+ (process.env.APP_PASSWORD||crypto.randomBytes(32).toString('hex'))).digest();
const sign=(c,exp)=>crypto.createHmac('sha256',secret).update(c.token+':'+c.password?.hash+':'+exp).digest('hex');
const cookie=c=>'catalog_'+c.token;
export function authorized(q,c){if(!c.password)return true;const t=(q.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie(c)+'='))?.split('=')[1]||'';const [exp,sig]=t.split('.');return !!sig&&Number(exp)>Date.now()&&equal(sig,sign(c,exp));}
const attempts=new Map();
export function unlock(q,r,c){const now=Date.now();for(const [k,v] of attempts)if(v.until<now)attempts.delete(k);const key=c.token;const a=attempts.get(key)||{n:0,until:now+600000};if(a.n>=10)return r.sendStatus(429);const p=q.body.password;if(c.password&&(typeof p!=='string'||p.length>256||!equal(passwordHash(p,c.password.salt).hash,c.password.hash))){a.n++;attempts.set(key,a);return r.sendStatus(401);}attempts.delete(key);const exp=Math.min(c.expires,now+43200000);r.cookie(cookie(c),exp+'.'+sign(c,exp),{httpOnly:true,secure:!!process.env.RAILWAY_ENVIRONMENT,sameSite:'strict',maxAge:exp-now,path:'/'});r.json({ok:true});}
const pending=new Map();
export async function preview(file,type){if(!['image','video','audio'].includes(type))throw Error('unsupported');const st=fs.statSync(file);const key=crypto.createHash('sha256').update(file+':'+st.mtimeMs+':'+st.size+':v1').digest('hex');const ext={image:'.jpg',video:'.mp4',audio:'.mp3'}[type];const dest=path.join(dir,key+ext);if(fs.existsSync(dest))return dest;if(pending.has(key))return pending.get(key);if(pending.size>=2)throw Error('preview busy');const tmp=path.join(dir,key+'.tmp'+ext);const vf="scale=w='min(640,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,drawbox=x=0:y=ih-42:w=iw:h=42:color=black@0.65:t=fill,drawtext=text='FAN ATEEQ - PREVIEW':fontcolor=white:fontsize=18:x=(w-tw)/2:y=h-30";const args=type==='image'?['-vf',vf,'-frames:v','1','-q:v','5']:type==='video'?['-t','30','-vf',vf,'-c:v','libx264','-preset','fast','-crf','30','-c:a','aac','-b:a','64k','-movflags','+faststart']:['-t','20','-vn','-b:a','48k'];const task=new Promise((resolve,reject)=>{let child;try{child=spawn(ffmpegBinary(),['-nostdin','-y','-i',file,...args,tmp],{stdio:'ignore'});}catch(e){reject(e);return;}const timer=setTimeout(()=>child.kill('SIGKILL'),120000);child.once('error',e=>{clearTimeout(timer);reject(e)});child.once('exit',code=>{clearTimeout(timer);if(code===0){try{fs.renameSync(tmp,dest);resolve(dest)}catch(e){reject(e)}}else reject(Error('preview failed'));});}).finally(()=>{pending.delete(key);fs.rmSync(tmp,{force:true});});pending.set(key,task);return task;}
