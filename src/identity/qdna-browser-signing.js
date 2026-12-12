// Separate trusted, same-origin worker for sealed signing. Verification remains public-only.
import {installSealedSigning,signSealedPostQuantumLocal} from './qdna-crypto.js';
let worker=null,unsupported=false,nextId=0,workerSigns=0,localSigns=0,totalMs=0,maxMs=0,errors=0;
const pending=new Map();
const metrics=()=>({workerActive:Boolean(worker),workerSigns,localSigns,pending:pending.size,totalMs,maxMs,errors});
function failWorker(){
 worker?.terminate();worker=null;unsupported=true;
 for(const [id,job] of pending){clearTimeout(job.timer);pending.delete(id);job.reject(Error('Sealed signing worker unavailable.'));errors++;}
}
function getWorker(){
 if(unsupported||typeof window==='undefined'||typeof Worker!=='function')return null;
 if(worker)return worker;
 try{
  worker=new Worker(new URL('./qdna-sign-worker.js',import.meta.url),{type:'module'});
  worker.onmessage=({data})=>{
   const job=pending.get(data?.id);if(!job)return;pending.delete(data.id);clearTimeout(job.timer);
   if(data.error||!(data.signature instanceof Uint8Array)||data.signature.length!==3309){errors++;job.reject(Error('Sealed signing failed.'));return;}
   workerSigns++;job.resolve(data.signature);
  };
  worker.onerror=failWorker;worker.onmessageerror=failWorker;return worker;
 }catch{unsupported=true;return null;}
}
async function sign(message,envelope,manifest,guard){
 const start=performance.now();
 try{
  const w=getWorker();
  if(!w){localSigns++;return await signSealedPostQuantumLocal(message,envelope,manifest,guard);}
  if(pending.size>=32)throw Error('Sealed signing queue full.');
  const id=++nextId;
  return await new Promise((resolve,reject)=>{
   const timer=setTimeout(failWorker,10000);pending.set(id,{resolve,reject,timer});
   // Structured clone of a non-extractable AES key and its encrypted envelope.
   // No plaintext secret, signing key export, network access or durable worker storage.
   try{w.postMessage({id,message,envelope,manifest});}catch{failWorker();}
  });
 }finally{const ms=performance.now()-start;totalMs+=ms;maxMs=Math.max(maxMs,ms);}
}
installSealedSigning(sign,metrics);
