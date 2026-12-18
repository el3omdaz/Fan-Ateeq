import {useEffect,useState} from 'react';
import {api} from '../api.js';
import {MediaPreview} from './ui.jsx';
export default function LibrarySidebar({onPick,accept,disabled=false}){
 const [open,O]=useState(false),[list,L]=useState([]),[expanded,E]=useState({}),[q,Q]=useState(''),[selected,S]=useState([]),[error,R]=useState('');
 const reload=()=>api.get('/api/collections').then(x=>{L(x);R('')}).catch(e=>R(e.message));
 useEffect(()=>{if(open)reload()},[open]);
 const all=[...new Map(list.flatMap(c=>c.assets||[]).map(a=>[a.id,a])).values()];
 const allowed=a=>!accept||accept.includes(a.type);
 const match=a=>allowed(a)&&`${a.title} ${a.code||''} ${a.description||''}`.toLowerCase().includes(q.toLowerCase());
 const tile=a=><label key={a.id} className="quick-asset"><MediaPreview output={a}/><span><input type="checkbox" checked={selected.includes(a.id)} onChange={e=>S(v=>e.target.checked?[...v,a.id]:v.filter(i=>i!==a.id))}/> {a.title}</span></label>;
 const tree=(parent=null,seen=[])=>list.filter(c=>(c.parentId||null)===parent&&!seen.includes(c.id)).map(c=><div key={c.id} className="quick-folder"><button type="button" className="btn sm block" onClick={()=>E(v=>({...v,[c.id]:!v[c.id]}))}>{expanded[c.id]?'▼':'◀'} 📁 {c.name} ({c.assets?.length||0})</button>{expanded[c.id]&&<div className="quick-children"><div className="quick-grid">{(c.assets||[]).filter(match).map(tile)}</div>{tree(c.id,[...seen,c.id])}</div>}</div>);
 return <section className="quick-library"><button type="button" className="btn block" onClick={()=>O(!open)}>📚 مختصر مكتباتي {open?'−':'+'}</button>{open&&<div className="stack"><input className="input" placeholder="بحث بالاسم أو الرمز" value={q} onChange={e=>Q(e.target.value)}/><div className="row"><button className="btn sm" onClick={reload}>تحديث</button><button className="btn sm" onClick={()=>E({})}>طي الكل</button></div>{error&&<small role="alert">{error}</small>}<div className="quick-scroll">{q?<div className="quick-grid">{all.filter(match).map(tile)}</div>:tree()}</div><button className="btn primary block" disabled={disabled||!selected.length} onClick={()=>{onPick(all.filter(a=>selected.includes(a.id)&&allowed(a)));S([])}}>إضافة المحدد ({selected.length})</button></div>}</section>
}
