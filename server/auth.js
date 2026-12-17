import crypto from 'node:crypto';
const password = process.env.APP_PASSWORD;
const secret = crypto.createHash('sha256').update('fan-ateeq-session:'+ (password || crypto.randomBytes(32).toString('hex'))).digest();
const sign = s => crypto.createHmac('sha256',secret).update(s).digest('hex');
const equal = (a,b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(),crypto.createHash('sha256').update(String(b)).digest());
export function auth(app){
 const attempts = new Map();
 app.get('/auth/status',(req,res)=>res.json({required:!!password,authenticated:!password||valid(req)}));
 function valid(req){const t=(req.headers.cookie||'').match(/(?:^|;\s*)fan_session=([^;]+)/)?.[1]||''; const [exp,nonce,sig]=t.split('.'); return !!sig && Number(exp)>Date.now() && equal(sig,sign(exp+'.'+nonce));}
 app.post('/auth/login',(req,res)=>{const key=req.ip; const now=Date.now(); let a=attempts.get(key); if(!a||a.until<now)a={n:0,until:now+900000}; if(a.n>=8)return res.status(429).json({error:'حاول لاحقاً'}); if(!password||!equal(req.body.password||'',password)){a.n++;attempts.set(key,a);return res.status(401).json({error:'كلمة المرور غير صحيحة'});} attempts.delete(key); const age=req.body.remember?2592000000:43200000; const s=(now+age)+'.'+crypto.randomBytes(16).toString('hex'); res.cookie('fan_session',s+'.'+sign(s),{httpOnly:true,sameSite:'strict',secure:!!process.env.RAILWAY_ENVIRONMENT,maxAge:age,path:'/'}).json({ok:true});});
 app.post('/auth/logout',(req,res)=>res.clearCookie('fan_session',{path:'/'}).json({ok:true}));
 app.use((req,res,next)=>{if(!password && process.env.RAILWAY_ENVIRONMENT)return res.status(503).send('APP_PASSWORD required'); if(password && /^(\/api(?:\/|$)|\/media(?:\/|$)|\/uploads(?:\/|$))/.test(req.path)&&!valid(req))return res.status(401).json({error:'سجل الدخول أولاً'}); if(password && !['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers['sec-fetch-site']==='cross-site')return res.sendStatus(403); next();});
}
