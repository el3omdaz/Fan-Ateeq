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
export function reorder(all,{kind,id,anchor,collectionId,position='before'}){
 if(!['before','after'].includes(position)||id===anchor)throw Error('ترتيب غير صالح');
 const insert=(items)=>{const item=items.find(x=>x.id===id);if(!item||!items.some(x=>x.id===anchor))throw Error('عنصر غير موجود');const rest=items.filter(x=>x.id!==id);rest.splice(rest.findIndex(x=>x.id===anchor)+(position==='after'?1:0),0,item);return rest;};
 if(kind==='asset'){if(!all.some(x=>x.id===collectionId))throw Error('مكتبة غير موجودة');return all.map(x=>x.id===collectionId?{...x,assets:insert(x.assets)}:x);}
 if(kind==='folder'){const dest=all.find(x=>x.id===anchor);if(!dest)throw Error('مكتبة غير موجودة');return insert(moveFolder(all,id,dest.parentId||null));}
 throw Error('نوع غير صالح');
}
