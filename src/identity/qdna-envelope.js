import { verifyQdnaCertificate } from './qdna-certificate.js';
import { decodeBytes, ECDSA_SHA256, P256, sha384Bytes, utf8, verifyPostQuantum } from './qdna-crypto.js';

export const MAX_ARTIFACT_BYTES = 32_768;
export const MAX_TEXT_BYTES = 65_536;
export const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;
export const CHALLENGE_DURATION = 5 * 60_000;
export const CLOCK_SKEW = 30_000;
export const FINGERPRINT = /^[a-f0-9]{96}$/;
const DOMAINS = { 'proof-of-life': 'mindling-qdna-proof-of-life-v2', 'quantum-signature': 'mindling-qdna-signature-v2' };
const CONTENT_TYPES = new Set(['message', 'mindling-text', 'document']);

const isHash = value => typeof value === 'string' && value.length === 96 && FINGERPRINT.test(value);
const isTime = value => Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;

export function signingPurpose(value) {
  if (typeof value !== 'string' || value !== value.trim() || !value || value.length > 160 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw Error('Enter a single signing purpose of up to 160 characters.');
  }
  return value;
}

export function parseCanonical(text, normalize, maximum = MAX_ARTIFACT_BYTES) {
  if (typeof text !== 'string' || text.length > maximum || utf8(text).length > maximum) throw Error('The artifact is too large.');
  const encoded = text.endsWith('\n') ? text.slice(0, -1) : text;
  let value;
  try { value = JSON.parse(encoded); }
  catch { throw Error('The artifact is not valid JSON.'); }
  const canonical = normalize(value);
  if (encoded !== JSON.stringify(canonical)) throw Error('The artifact has an invalid canonical format.');
  return canonical;
}

export function canonicalChallenge(challenge) {
  const { version, kind, nonce, fingerprint, purpose, issuedAt, expiresAt } = challenge ?? {};
  if (version !== 2 || kind !== 'life-challenge' || !isHash(fingerprint) || !isTime(issuedAt) || !isTime(expiresAt) ||
      expiresAt <= issuedAt || expiresAt - issuedAt > CHALLENGE_DURATION) throw Error('Invalid Proof of Life challenge.');
  decodeBytes(nonce, 32);
  return { version, kind, nonce, fingerprint, purpose: signingPurpose(purpose), issuedAt, expiresAt };
}

export function parseChallenge(text) {
  return parseCanonical(text, canonicalChallenge, 4096);
}

export function assertChallengeFresh(challenge, now = Date.now()) {
  if (challenge.issuedAt > now + CLOCK_SKEW || now >= challenge.expiresAt) throw Error('The challenge expired or its clock is out of sync.');
}

export async function describeContent(contentType, bytes) {
  const max = contentType === 'document' ? MAX_DOCUMENT_BYTES : MAX_TEXT_BYTES;
  if (!CONTENT_TYPES.has(contentType) || !(bytes instanceof Uint8Array) || !bytes.length || bytes.length > max) {
    throw Error(contentType === 'document' ? 'Select a document between 1 byte and 16 MiB.' : 'Enter text of up to 64 KiB.');
  }
  return { contentType, byteLength: bytes.length, contentDigest: await sha384Bytes(bytes) };
}

function canonicalPayload(kind, payload) {
  const { fingerprint, operationId, previous, purpose, signedAt } = payload ?? {};
  if (!isHash(fingerprint) || !isHash(previous) || !isTime(signedAt)) throw Error('Invalid signing envelope.');
  const common = { fingerprint, operationId, previous, purpose: signingPurpose(purpose), signedAt };
  if (kind === 'proof-of-life') {
    if (!isHash(payload.challengeDigest) || operationId !== payload.challengeDigest) throw Error('Invalid challenge binding.');
    return { ...common, challengeDigest: payload.challengeDigest };
  }
  if (kind !== 'quantum-signature') throw Error('Unsupported signing protocol.');
  decodeBytes(operationId, 16);
  const { contentType, byteLength, contentDigest } = payload;
  const max = contentType === 'document' ? MAX_DOCUMENT_BYTES : MAX_TEXT_BYTES;
  if (!CONTENT_TYPES.has(contentType) || !Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > max || !isHash(contentDigest)) {
    throw Error('Invalid signed content metadata.');
  }
  return { ...common, contentType, byteLength, contentDigest };
}

export function artifactMessage(kind, payload) {
  return utf8(`${DOMAINS[kind]}\n${JSON.stringify(canonicalPayload(kind, payload))}`);
}

export function canonicalArtifact({ version, kind, payload, certificate, signatures } = {}) {
  if (version !== 2 || !Object.hasOwn(DOMAINS, kind) || typeof certificate !== 'string') throw Error('Unsupported Q-DNA artifact.');
  const { classical, postQuantum } = signatures ?? {};
  decodeBytes(classical, 64);
  decodeBytes(postQuantum, 3309);
  return { version, kind, payload: canonicalPayload(kind, payload), certificate, signatures: { classical, postQuantum } };
}

export function parseArtifact(text) {
  return parseCanonical(text, value => canonicalArtifact(value ?? {}));
}

export function reportPhase(progress, phase, valid) {
  try { progress?.({ phase, valid }); }
  catch { /* Visualization is separate from the cryptographic result. */ }
}

export async function verifyArtifactSignatures(artifact, manifest, progress) {
  if (artifact.payload.fingerprint !== manifest.qdnaFingerprint) throw Error('The artifact does not match the certificate identity.');
  const message = artifactMessage(artifact.kind, artifact.payload);
  reportPhase(progress, 'classical');
  const publicKey = await crypto.subtle.importKey('jwk', manifest.keys.classical, P256, false, ['verify']);
  const classical = await crypto.subtle.verify(ECDSA_SHA256, publicKey, decodeBytes(artifact.signatures.classical, 64), message);
  reportPhase(progress, 'classical', classical);
  reportPhase(progress, 'postQuantum');
  const postQuantum = verifyPostQuantum(decodeBytes(artifact.signatures.postQuantum, 3309), message, decodeBytes(manifest.keys.postQuantum, 1952));
  reportPhase(progress, 'postQuantum', postQuantum);
  if (!classical || !postQuantum) throw Error('Both signatures must be valid.');
  return { classical, postQuantum, valid: true };
}

export async function verifyArtifact(artifact, expectedKind, progress) {
  if (artifact.kind !== expectedKind) throw Error('The artifact uses a different signing protocol.');
  const certificate = await verifyQdnaCertificate(artifact.certificate);
  if (!certificate.valid) throw Error('The V1 identity certificate is invalid.');
  const result = await verifyArtifactSignatures(artifact, certificate.manifest, progress);
  return { ...result, manifest: certificate.manifest };
}

export async function verifyContent(artifact, bytes, progress) {
  if (artifact.kind !== 'quantum-signature') throw Error('This is not a Quantum Signature.');
  const actual = await describeContent(artifact.payload.contentType, bytes);
  if (actual.contentDigest !== artifact.payload.contentDigest || actual.byteLength !== artifact.payload.byteLength) {
    throw Error('The content differs from the signed bytes.');
  }
  return verifyArtifact(artifact, 'quantum-signature', progress);
}
