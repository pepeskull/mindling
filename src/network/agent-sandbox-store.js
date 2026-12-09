// Dedicated sandbox database; never open production storage.
const NAME='mindling-agent-sandbox-v1';
export async function openAgentSandbox(instance=null){
 if(instance!==null&&(typeof instance!=='string'||!/^[a-zA-Z0-9_-]{1,32}$/.test(instance)))throw Error('Invalid sandbox instance');
 const name=instance===null?NAME:NAME+'-'+instance;
 const db=await new Promise((resolve,reject)=>{
  const r=indexedDB.open(name,1);
  r.onupgradeneeded=()=>r.result.createObjectStore('state');
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
 });
 db.onversionchange=()=>db.close();
 const read=()=>new Promise((resolve,reject)=>{
  const r=db.transaction('state').objectStore('state').get('agent');
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
 });
 const compareSave=(expected,next)=>new Promise((resolve,reject)=>{
  const tx=db.transaction('state','readwrite'),store=tx.objectStore('state'),r=store.get('agent');let conflict=false;
  r.onsuccess=()=>{
   if((r.result?.revision??null)!==expected){conflict=true;tx.abort();return;}
   if(next===null)store.delete('agent');else store.put({...next,revision:(expected??0)+1},'agent');
  };
  tx.oncomplete=()=>resolve();tx.onabort=()=>reject(Error(conflict?'Sandbox changed in another tab':'Sandbox write failed'));
 });
 return {name,read,compareSave,close:()=>db.close()};
}
