import { ml_dsa65 } from './vendor/ml-dsa65.js';

export const utf8 = value => new TextEncoder().encode(value);
export const P256 = { name: 'ECDSA', namedCurve: 'P-256' };
export const ECDSA_SHA256 = { name: 'ECDSA', hash: 'SHA-256' };

export function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodeBytes(value, length) {
  if (typeof value !== 'string' || value.length !== Math.ceil(length * 4 / 3) || !/^[\w-]+$/.test(value)) {
    throw Error('Invalid certificate encoding.');
  }
  const bytes = Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
  if (bytes.length !== length || base64url(bytes) !== value) throw Error('Invalid certificate encoding.');
  return bytes;
}

export async function sha384(value) {
  return sha384Bytes(utf8(value));
}

export async function sha384Bytes(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-384', bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function newPostQuantumKey() {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  try { return ml_dsa65.keygen(seed); }
  finally { seed.fill(0); }
}

export function signPostQuantum(message, secretKey) {
  // Noble uses fresh Web Crypto entropy by default for hedged FIPS 204 signing.
  return ml_dsa65.sign(message, secretKey);
}

export function verifyPostQuantum(signature, message, publicKey) {
  return ml_dsa65.verify(signature, message, publicKey);
}

// Public verification off the rendering thread. No signing key, envelope,
// credentials or state are ever passed to this worker. In Node and browsers
// without workers the original cryptographic check is used, never bypassed.
let verifyWorker=null,workerUnavailable=false,requestId=0;
const pendingVerifications=new Map();let workerChecks=0,localChecks=0;
export const verificationPerformance=()=>({workerActive:Boolean(verifyWorker),workerChecks,localChecks,pending:pendingVerifications.size});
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
export async function verifyPostQuantumAsync(signature,message,publicKey){
 const worker=getVerificationWorker();if(!worker||pendingVerifications.size>=128){localChecks++;return verifyPostQuantum(signature,message,publicKey);}
 const args=[signature.slice(),message.slice(),publicKey.slice()],id=++requestId;
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(stopVerificationWorker,30000);pendingVerifications.set(id,{args,resolve,reject,timer});
  try{worker.postMessage({id,signature:args[0],message:args[1],publicKey:args[2]});}catch{stopVerificationWorker();}
 });
}

function envelopeParameters(manifest, iv) {
  return {
    name: 'AES-GCM', iv,
    additionalData: utf8(JSON.stringify(['mindling-qdna-secret-v1', manifest.mindlingId,
      manifest.classicalFingerprint, manifest.qdnaFingerprint]))
  };
}

export async function sealPostQuantumKey(secretKey, manifest) {
  const wrappingKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(envelopeParameters(manifest, iv), wrappingKey, secretKey);
  return { wrappingKey, iv, ciphertext };
}

async function openPostQuantumKey(envelope, manifest) {
  const { wrappingKey, iv, ciphertext } = envelope ?? {};
  if (wrappingKey?.extractable !== false || wrappingKey?.type !== 'secret' ||
      wrappingKey.algorithm?.name !== 'AES-GCM' || wrappingKey.algorithm.length !== 256 ||
      !(iv instanceof Uint8Array) || iv.length !== 12 || !(ciphertext instanceof ArrayBuffer) ||
      ciphertext.byteLength !== ml_dsa65.lengths.secretKey + 16) return null;
  return new Uint8Array(await crypto.subtle.decrypt(envelopeParameters(manifest, iv), wrappingKey, ciphertext));
}

export async function matchesPostQuantumKey(envelope, manifest) {
  const secretKey = await openPostQuantumKey(envelope, manifest);
  if (!secretKey) return false;
  try { return base64url(ml_dsa65.getPublicKey(secretKey)) === manifest.keys.postQuantum; }
  finally { secretKey.fill(0); }
}

// Only the explicitly approved encrypted migration workflow uses this internal callback.
export async function withMigrationPostQuantumKey(envelope,manifest,assertAuthorized,encrypt){
  await assertAuthorized();
  const secret=await openPostQuantumKey(envelope,manifest);
  if(!secret)throw Error('The saved post-quantum key is unavailable.');
  try{if(base64url(ml_dsa65.getPublicKey(secret))!==manifest.keys.postQuantum)throw Error('Post-quantum key mismatch.');await assertAuthorized();return await encrypt(secret);}
  finally{secret.fill(0);}
}
export async function signSealedPostQuantum(message, envelope, manifest, assertAuthorized) {
  const secretKey = await openPostQuantumKey(envelope, manifest);
  if (!secretKey) throw Error('The saved post-quantum key is unavailable.');
  try {
    if (base64url(ml_dsa65.getPublicKey(secretKey)) !== manifest.keys.postQuantum) throw Error('The saved post-quantum key does not match.');
    await assertAuthorized();
    return signPostQuantum(message, secretKey);
  } finally { secretKey.fill(0); }
}
