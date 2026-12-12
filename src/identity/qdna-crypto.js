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
let publicVerify=verifyPostQuantum,publicMetrics=()=>({workerActive:false,workerChecks:0,localChecks:0,pending:0});
// Registration is private to the browser's own trusted application modules.
export function installPublicVerification(verify,metrics){publicVerify=verify;publicMetrics=metrics;}
export const verificationPerformance=()=>publicMetrics();
export async function verifyPostQuantumAsync(signature,message,publicKey){return publicVerify(signature,message,publicKey);}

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
// The dedicated local signer receives only the encrypted envelope and a non-extractable wrapping key.
// The caller retains its lifecycle lock and performs authorization before and after the worker job.
let sealedSigner=null,signMetrics=()=>({workerActive:false,workerSigns:0,localSigns:0,pending:0});
export function installSealedSigning(signer,metrics){sealedSigner=signer;signMetrics=metrics;}
export const signingPerformance=()=>signMetrics();
export async function signSealedPostQuantum(message,envelope,manifest,assertAuthorized){
  if(!sealedSigner)return signSealedPostQuantumLocal(message,envelope,manifest,assertAuthorized);
  await assertAuthorized();
  const signature=await sealedSigner(message,envelope,manifest,assertAuthorized);
  await assertAuthorized();
  return signature;
}
export async function signSealedPostQuantumLocal(message, envelope, manifest, assertAuthorized) {
  const secretKey = await openPostQuantumKey(envelope, manifest);
  if (!secretKey) throw Error('The saved post-quantum key is unavailable.');
  try {
    if (base64url(ml_dsa65.getPublicKey(secretKey)) !== manifest.keys.postQuantum) throw Error('The saved post-quantum key does not match.');
    await assertAuthorized();
    return signPostQuantum(message, secretKey);
  } finally { secretKey.fill(0); }
}
