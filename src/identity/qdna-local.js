import { classicalFingerprint, classicalPublicKey } from './identity.js';
import { base64url, matchesPostQuantumKey, newPostQuantumKey, P256, sealPostQuantumKey, sha384 } from './qdna-crypto.js';
import { makeQdnaCertificate, verifyQdnaCertificate } from './qdna-certificate.js';
import { originPathways } from '../pathways/pathways.js';

function originSnapshot(mind) {
  const { choices, source } = originPathways(mind);
  return { source: choices.length ? source : 'unavailable', choices: choices.sort() };
}

export async function prepareLocalQdna(identity, mind, activation) {
  if (!globalThis.crypto?.subtle) throw Error('Q-DNA requires Web Crypto in a secure browser context.');
  const origin = originSnapshot(mind);
  const originSalt = origin.source === 'unavailable' ? null : crypto.getRandomValues(new Uint8Array(32));
  const originDNA = { source: origin.source, fingerprint: originSalt === null ? null :
    await sha384(JSON.stringify(['mindling-qdna-origin-v1', base64url(originSalt), origin.source, origin.choices])) };
  const postQuantum = newPostQuantumKey();
  try {
    const certificate = await makeQdnaCertificate(identity, { activation, originDNA, postQuantum });
    const verification = await verifyQdnaCertificate(certificate);
    if (!verification.valid) throw Error('Q-DNA signature verification failed.');
    const envelope = await sealPostQuantumKey(postQuantum.secretKey, verification.manifest);
    return { id: identity.mindlingId, version: 1, fingerprint: verification.manifest.qdnaFingerprint, certificate, envelope, originSalt };
  } finally { postQuantum.secretKey.fill(0); }
}

const samePublicKey = (left, right) => left && right &&
  JSON.stringify(classicalPublicKey(left)) === JSON.stringify(classicalPublicKey(right));

async function localStatus({ marker, record, identity }, mindlingId, onProgress) {
  const damaged = { state: 'unavailable', message: 'Previously established Q-DNA is missing or damaged.' };
  if (record?.version !== 1 || record.id !== mindlingId || marker?.fingerprint !== record.fingerprint) return damaged;
  let result;
  try { result = await verifyQdnaCertificate(record.certificate, onProgress); }
  catch { return damaged; }
  if (!result.valid) return { state: 'error', message: 'The saved certificate failed verification.', result };
  const { manifest } = result;
  if (manifest.mindlingId !== mindlingId || manifest.qdnaFingerprint !== record.fingerprint ||
      identity?.mindlingId !== mindlingId || !identity.publicKey ||
      await classicalFingerprint(identity.publicKey) !== manifest.classicalFingerprint) return damaged;
  const keysUnavailable = { ...damaged, result, message: 'Certificate signatures verified. Local signing keys are unavailable or damaged.' };
  try {
    if (!samePublicKey(identity.publicKey, identity.privateKey) ||
        !await matchesPostQuantumKey(record.envelope, manifest)) return keysUnavailable;
    await crypto.subtle.importKey('jwk', identity.privateKey, P256, false, ['sign']);
  } catch { return keysUnavailable; }
  return { state: 'verified', result, certificate: record.certificate };
}

export async function ensureLocalQdna(db, mind, isCurrent, onProgress) {
  if (!globalThis.crypto?.subtle) return { state: 'unavailable', message: 'Q-DNA requires Web Crypto in a secure browser context.' };
  const snapshot = await db.readQdna(mind.id);
  if (snapshot.marker || snapshot.record) return localStatus(snapshot, mind.id, onProgress);
  const { identity } = snapshot;
  if (!identity?.privateKey || identity.mindlingId !== mind.id) {
    return { state: 'unavailable', message: 'The saved classical signing key is unavailable.' };
  }
  if (!isCurrent()) return null;
  const origin = JSON.stringify(originSnapshot(mind));
  const record = await prepareLocalQdna(identity, mind, 'migration');
  if (!isCurrent()) return null;
  const saved = await db.commitQdnaMigration(record, (current, classical) => isCurrent() &&
    classical?.mindlingId === mind.id && samePublicKey(classical.publicKey, identity.publicKey) &&
    classical.privateKey?.d === identity.privateKey.d && JSON.stringify(originSnapshot(current)) === origin);
  return localStatus(saved, mind.id, onProgress);
}
