// Loaded only by browser entrypoints, never the Vercel verifier import graph.
import {verifyPostQuantum,installPublicVerification} from './qdna-crypto.js';
import './qdna-browser-signing.js';
let verifyWorker=null,workerUnavailable=false,requestId=0;
const pendingVerifications=new Map();let workerChecks=0,localChecks=0;
const verificationPerformance=()=>({workerActive:Boolean(verifyWorker),workerChecks,localChecks,pending:pendingVerifications.size});
function stopVerificationWorker(){
 verifyWorker?.terminate();verifyWorker=null;workerUnavailable=true;
 for(const [id,job] of pendingVerifications){clearTimeout(job.timer);pendingVerifications.delete(id);try{localChecks++;job.resolve(verifyPostQuantum(...job.args));}catch(e){job.reject(e);}}
}
function getVerificationWorker(){
 if(workerUnavailable||typeof window==='undefined'||typeof Worker!=='function')return null;
 if(verifyWorker)return verifyWorker;
 try{verifyWorker=new Worker(new URL('./qdna-verify-worker.js',import.meta.url),{type:'module'});
  verifyWorker.onmessage=({data})=>{const job=pendingVerifications.get(data?.id);if(!job)return;pendingVerifications.delete(data.id);clearTimeout(job.timer);if(data.error)job.reject(Error('Post-quantum verification failed.'));else{workerChecks++;job.resolve(data.valid===true);}};
  verifyWorker.onerror=stopVerificationWorker;verifyWorker.onmessageerror=stopVerificationWorker;
  return verifyWorker;
 }catch{workerUnavailable=true;return null;}
}
async function verifyPostQuantumAsync(signature,message,publicKey){
 const worker=getVerificationWorker();if(!worker||pendingVerifications.size>=128){localChecks++;return verifyPostQuantum(signature,message,publicKey);}
 const args=[signature.slice(),message.slice(),publicKey.slice()],id=++requestId;
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(stopVerificationWorker,30000);pendingVerifications.set(id,{args,resolve,reject,timer});
  try{worker.postMessage({id,signature:args[0],message:args[1],publicKey:args[2]});}catch{stopVerificationWorker();}
 });
}

installPublicVerification(verifyPostQuantumAsync,verificationPerformance);
