import { classicalFingerprint, classicalMindlingId, classicalPublicKey } from './identity.js';
import { base64url, decodeBytes, ECDSA_SHA256, P256, sha384, signPostQuantum, utf8, verifyPostQuantumAsync } from './qdna-crypto.js';

export const MAX_CERTIFICATE_BYTES = 16_384;
export const QDNA_FINGERPRINT = /^[a-f0-9]{96}$/i;
const FORMAT = 'mindling-qdna';
const ALGORITHMS = { classical: 'ECDSA-P256-SHA256', postQuantum: 'ML-DSA-65' };
const ORIGIN_SOURCES = ['recorded-origin', 'preserved-legacy-selections', 'unavailable'];

function canonicalManifest(manifest) {
  const { version, mindlingId, activation, activatedAt, algorithms, keys, classicalFingerprint, qdnaFingerprint, originDNA } = manifest;
  return {
    version, mindlingId, activation, activatedAt,
    algorithms: { classical: algorithms.classical, postQuantum: algorithms.postQuantum },
    keys: { classical: classicalPublicKey(keys.classical), postQuantum: keys.postQuantum },
    classicalFingerprint, qdnaFingerprint,
    originDNA: { source: originDNA.source, fingerprint: originDNA.fingerprint }
  };
}

function serializeCertificate({ format, manifest, signatures }) {
  return JSON.stringify({
    format, manifest: canonicalManifest(manifest),
    signatures: { classical: signatures.classical, postQuantum: signatures.postQuantum }
  });
}

const signedBytes = manifest => utf8(`mindling-qdna-identity-v1\n${JSON.stringify(canonicalManifest(manifest))}`);
const fingerprintOf = (keys,activation) => sha384(JSON.stringify([activation==='sandbox'?'mindling-qdna-sandbox-fingerprint-v1':activation==='pilot'?'mindling-qdna-pilot-fingerprint-v1':'mindling-qdna-fingerprint-v1',
  ALGORITHMS.classical, classicalPublicKey(keys.classical), ALGORITHMS.postQuantum, keys.postQuantum]));

export async function makeQdnaCertificate(identity, { activation, originDNA, postQuantum }) {
  const keys = { classical: classicalPublicKey(identity.publicKey), postQuantum: base64url(postQuantum.publicKey) };
  const classicalHash = await classicalFingerprint(keys.classical);
  if (classicalMindlingId(classicalHash) !== identity.mindlingId) throw Error('The saved classical identity does not match.');
  const manifest = {
    version: 1, mindlingId: identity.mindlingId, activation, activatedAt: new Date().toISOString(),
    algorithms: ALGORITHMS, keys, classicalFingerprint: classicalHash, qdnaFingerprint: await fingerprintOf(keys,activation), originDNA
  };
  const message = signedBytes(manifest);
  const signer = await crypto.subtle.importKey('jwk', identity.privateKey, P256, false, ['sign']);
  const classical = new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256, signer, message));
  const signatures = { classical: base64url(classical), postQuantum: base64url(signPostQuantum(message, postQuantum.secretKey)) };
  return serializeCertificate({ format: FORMAT, manifest, signatures });
}

function parseCertificate(text) {
  if (typeof text !== 'string' || text.length > MAX_CERTIFICATE_BYTES || utf8(text).length > MAX_CERTIFICATE_BYTES) {
    throw Error('Certificate exceeds the 16 KiB limit.');
  }
  const encoded = text.endsWith('\n') ? text.slice(0, -1) : text;
  let certificate;
  try { certificate = JSON.parse(encoded); }
  catch { throw Error('Certificate is not valid JSON.'); }
  const manifest = certificate?.manifest;
  if (certificate?.format !== FORMAT || manifest?.version !== 1) throw Error('Unsupported Q-DNA certificate format or version.');
  const { mindlingId, activation, activatedAt, algorithms, keys, classicalFingerprint, qdnaFingerprint, originDNA } = manifest;
  if (algorithms?.classical !== ALGORITHMS.classical || algorithms?.postQuantum !== ALGORITHMS.postQuantum) {
    throw Error('Both supported signature algorithms are required.');
  }
  const time = typeof activatedAt === 'string' ? Date.parse(activatedAt) : NaN;
  if (typeof mindlingId !== 'string' || !/^ML-(?:[A-F0-9]{4}-){2}[A-F0-9]{4}$/.test(mindlingId) ||
      !['genesis', 'migration', 'sandbox', 'pilot'].includes(activation) ||
      !Number.isFinite(time) || new Date(time).toISOString() !== activatedAt ||
      typeof classicalFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(classicalFingerprint) ||
      typeof qdnaFingerprint !== 'string' || !/^[a-f0-9]{96}$/.test(qdnaFingerprint) ||
      !ORIGIN_SOURCES.includes(originDNA?.source) ||
      (originDNA.source === 'unavailable' ? originDNA.fingerprint !== null :
        typeof originDNA.fingerprint !== 'string' || !/^[a-f0-9]{96}$/.test(originDNA.fingerprint))) {
    throw Error('Invalid Q-DNA identity manifest.');
  }
  if (keys?.classical?.crv !== 'P-256' || keys.classical.kty !== 'EC') throw Error('Invalid P-256 public key.');
  decodeBytes(keys.classical.x, 32);
  decodeBytes(keys.classical.y, 32);
  const pqKey = decodeBytes(keys.postQuantum, 1952);
  const ecSignature = decodeBytes(certificate.signatures?.classical, 64);
  const pqSignature = decodeBytes(certificate.signatures?.postQuantum, 3309);
  if (encoded !== serializeCertificate(certificate)) throw Error('Certificate is not in the original Q-DNA export format.');
  return { manifest, pqKey, ecSignature, pqSignature };
}

// Certificate verification is timeless for this immutable self-signed format.
// Only exact public certificate bytes are cached, never a message verdict or authorization.
const certificateCache=new Map();let cacheHits=0,cacheMisses=0;
export const certificatePerformance=()=>({hits:cacheHits,misses:cacheMisses,entries:certificateCache.size});
export async function verifyQdnaCertificate(text,onProgress){
  if(typeof onProgress==='function'||typeof window==='undefined'||typeof text!=='string'||text.length>MAX_CERTIFICATE_BYTES)return verifyCertificate(text,onProgress);
  let task=certificateCache.get(text);
  if(task){cacheHits++;certificateCache.delete(text);certificateCache.set(text,task);}
  else{
    cacheMisses++;task=verifyCertificate(text);certificateCache.set(text,task);
    const evict=()=>{if(certificateCache.get(text)===task)certificateCache.delete(text);};
    task.then(result=>{if(!result.valid)evict();},evict);
    while(certificateCache.size>64)certificateCache.delete(certificateCache.keys().next().value);
  }
  // Callers cannot mutate another caller's verified manifest.
  return structuredClone(await task);
}
async function verifyCertificate(text, onProgress) {
  if (!globalThis.crypto?.subtle) throw Error('Web Crypto is unavailable in this browser context.');
  const { manifest, pqKey, ecSignature, pqSignature } = parseCertificate(text);
  const message = signedBytes(manifest);
  const report = (phase, valid) => {
    try { onProgress?.({ phase, valid }); }
    catch { /* Presentation callbacks cannot change the certificate verdict. */ }
  };
  report('classical');
  const key = await crypto.subtle.importKey('jwk', manifest.keys.classical, P256, false, ['verify']).catch(() => null);
  const classical = key !== null && await crypto.subtle.verify(ECDSA_SHA256, key, ecSignature, message);
  report('classical', classical);
  report('postQuantum');
  const postQuantum = await verifyPostQuantumAsync(pqSignature, message, pqKey);
  report('postQuantum', postQuantum);
  report('binding');
  const classicalHash = await classicalFingerprint(manifest.keys.classical);
  const binding = classicalHash === manifest.classicalFingerprint && classicalMindlingId(classicalHash) === manifest.mindlingId &&
    await fingerprintOf(manifest.keys,manifest.activation) === manifest.qdnaFingerprint;
  report('binding', binding);
  return { valid: classical && postQuantum && binding, classical, postQuantum, binding, manifest };
}
