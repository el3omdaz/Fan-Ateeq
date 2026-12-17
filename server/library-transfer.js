// Pure operations: preserve asset IDs, paths and codes; never copy/delete media.
export function transfer(all,{source,target,ids,mode='move'}){
 const s=all.find(c=>c.id===source),t=all.find(c=>c.id===target);
 if(!s||!t||s===t||!['move','link'].includes(mode)||!Array.isArray(ids)||!ids.length)throw Error('اختر مكتبة وملفات صالحة');
 const keys=[...new Set(ids)], assets=keys.map(id=>s.assets.find(a=>a.id===id));
 if(assets.some(a=>!a))throw Error('بعض العناصر لم تعد في المكتبة الأصلية');
 const added=assets.filter(a=>!t.assets.some(b=>b.id===a.id));
 return all.map(c=>c===t?{...c,assets:[...c.assets,...added.map(a=>({...a}))]}:c===s&&mode==='move'?{...c,assets:c.assets.filter(a=>!keys.includes(a.id))}:c);
}
export function moveFolder(all,id,parentId){
 const c=all.find(x=>x.id===id); if(!c||parentId!==null&&!all.some(x=>x.id===parentId))throw Error('مكتبة غير موجودة');
 const seen=new Set([id]); for(let p=parentId;p;){if(seen.has(p))throw Error('لا يمكن نقل مكتبة داخل نفسها أو أحد فروعها');seen.add(p);p=all.find(x=>x.id===p)?.parentId;}
 return all.map(x=>x===c?{...x,parentId}:x);
}
