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
const failures=new Map();
const queue=[];
let running=0;
function pump(){while(running<2&&queue.length){running++;const job=queue.shift();job().finally(()=>{running--;pump();});}}
const watermark=new URL('./catalog-watermark.png',import.meta.url);
const grid=new URL('./catalog-watermark-grid.png',import.meta.url);
import {fileURLToPath} from 'node:url';
function renderImage(file,tmp){return new Promise((resolve,reject)=>{
 const filter="[0:v]scale=640:640:force_original_aspect_ratio=decrease,pad=640:640:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,setpts=PTS-STARTPTS[base];[1:v]format=rgba,setpts=PTS-STARTPTS[wm];[base][wm]overlay=0:0:shortest=1[out]";
 const args=['-nostdin','-hide_banner','-loglevel','warning','-threads','1','-i',file,'-loop','1','-framerate','25','-i',fileURLToPath(grid),'-filter_complex_threads','1','-filter_complex',filter,'-map','[out]','-frames:v','1','-c:v','mjpeg','-threads','1','-q:v','5','-f','image2pipe','pipe:1'];
 const child=spawn(ffmpegBinary(),args,{stdio:['ignore','pipe','pipe']});
 let stderr='',chunks=[],size=0;
 child.stdout.on('data',b=>{size+=b.length;if(size>8*1024*1024)child.kill('SIGKILL');else chunks.push(b);});
 child.stderr.on('data',b=>{stderr=(stderr+b).slice(-4000);});
 const timer=setTimeout(()=>child.kill('SIGKILL'),30000);
 child.once('error',e=>{clearTimeout(timer);reject(e);});
 child.once('close',(code,signal)=>{clearTimeout(timer);try{const buf=Buffer.concat(chunks);if(code!==0||buf.length<4||buf[0]!==255||buf[1]!==216||buf.at(-2)!==255||buf.at(-1)!==217)throw Error(`Image preview exit=${code} signal=${signal} bytes=${size}: ${stderr}`);fs.writeFileSync(tmp,buf,{flag:'wx'});resolve();}catch(e){reject(e);}});
});}
function render(file,type,tmp){if(type==='image')return renderImage(file,tmp);return new Promise((resolve,reject)=>{
 const visual=type!=='audio';
 const filter="[0:v]scale=w='min(640,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2[base];[1:v][base]scale2ref=w=main_w*0.75:h=ow/7.89[wm][bg];[bg][wm]overlay=(W-w)/2:H-h-4[out]";
 const args=visual?['-i',file,'-i',fileURLToPath(watermark),'-filter_complex_threads','1','-filter_complex',filter,'-map','[out]',...(type==='image'?['-frames:v','1','-q:v','5','-update','1']:['-map','0:a?','-t','30','-c:v','libx264','-pix_fmt','yuv420p','-preset','fast','-crf','30','-c:a','aac','-b:a','64k','-movflags','+faststart'])]:['-i',file,'-t','20','-vn','-b:a','48k'];
 let child;try{child=spawn(ffmpegBinary(),['-nostdin','-hide_banner','-loglevel','error','-y',...args,tmp],{stdio:['ignore','ignore','pipe']});}catch(e){reject(e);return;}
 let stderr='';child.stderr.on('data',b=>{stderr=(stderr+b).slice(-4000)});
 const timer=setTimeout(()=>child.kill('SIGKILL'),120000);
 child.once('error',e=>{clearTimeout(timer);reject(e)});
 child.once('close',(code,signal)=>{clearTimeout(timer);if(code===0&&fs.existsSync(tmp)&&fs.statSync(tmp).size>0)resolve();else reject(Error(`FFmpeg preview ${code??signal}: ${stderr}`));});
});}
export async function preview(file,type){
 if(!['image','video','audio'].includes(type))throw Error('unsupported');
 const st=fs.statSync(file),key=crypto.createHash('sha256').update(file+':'+st.mtimeMs+':'+st.size+':v5:'+type).digest('hex');
 const ext={image:'.jpg',video:'.mp4',audio:'.mp3'}[type],dest=path.join(dir,key+ext),tmp=path.join(dir,key+'.'+crypto.randomBytes(8).toString('hex')+'.tmp'+ext);
 if(fs.existsSync(dest)&&fs.statSync(dest).size>0)return dest;if(pending.has(key))return pending.get(key);
 const now=Date.now();for(const [k,v] of failures)if(v<=now)failures.delete(k);if(failures.has(key))throw Error('preview temporarily unavailable');
 if(queue.length>=100)throw Error('preview queue full');
 const task=new Promise((resolve,reject)=>{queue.push(async()=>{try{await render(file,type,tmp);fs.renameSync(tmp,dest);resolve(dest);}catch(e){failures.set(key,Date.now()+60000);reject(e);}finally{try{fs.rmSync(tmp,{force:true});}catch(e){console.error('preview cleanup',e.message);}}});});
 pending.set(key,task);pump();try{return await task;}finally{pending.delete(key);}
}
