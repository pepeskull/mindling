// Q-DNA V2.0: local, domain-separated hybrid memory seals.
// A seal proves the bytes saved at sealing time, not the truth of a memory.
import { verifyQdnaCertificate } from './qdna-certificate.js';
import { base64url, decodeBytes, ECDSA_SHA256, P256, sha384, signSealedPostQuantum, utf8, verifyPostQuantumAsync } from './qdna-crypto.js';
import { lifecycleLock } from './qdna-lifecycle.js';
import { projectVerifiedMemoryHistory } from './qdna-memory-history.js';

const DOMAIN = 'mindling-qdna-memory-seal-v1';
const HASH = /^[a-f0-9]{96}$/;
const MAX_SNAPSHOT_BYTES = 1024 * 1024;
export const memoryHeadId = fingerprint => 'qdna-memory-head:' + fingerprint;
export const memorySealId = (fingerprint, sequence) => 'qdna-memory:' + fingerprint + ':' + sequence;

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
      throw Error('Memory contains unsupported non-JSON data.');
    }
    const result = Object.create(null);
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) result[key] = stable(value[key]);
    }
    return result;
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))) return value;
  throw Error('Memory contains unsupported non-JSON data.');
}

export function memorySnapshot(memory) {
  if (!memory || typeof memory !== 'object' || Array.isArray(memory) ||
      typeof memory.id !== 'string' || !memory.id.trim() || typeof memory.content !== 'string') {
    throw Error('Only saved canonical memory records can be sealed.');
  }
  const snapshot = JSON.stringify([1, memory.id, stable(memory)]);
  if (utf8(snapshot).length > MAX_SNAPSHOT_BYTES) throw Error('Memory exceeds the seal size limit.');
  return snapshot;
}

function payloadOf(value) {
  const { version, kind, fingerprint, mindlingId, memoryId, sequence, classification,
    previous, contentDigest, signedAt } = value ?? {};
  if (version !== 1 || kind !== 'memory-seal' || !HASH.test(fingerprint) ||
      typeof mindlingId !== 'string' || !mindlingId ||
      typeof memoryId !== 'string' || !memoryId ||
      !Number.isSafeInteger(sequence) || sequence < 1 ||
      !['legacy', 'created', 'revised'].includes(classification) ||
      !HASH.test(previous) || !HASH.test(contentDigest) ||
      !Number.isSafeInteger(signedAt) || signedAt < 0) {
    throw Error('Invalid memory seal payload.');
  }
  return { version, kind, fingerprint, mindlingId, memoryId, sequence,
    classification, previous, contentDigest, signedAt };
}

const signingBytes = payload => utf8(DOMAIN + '\n' + JSON.stringify(payloadOf(payload)));
export const memorySealRoot = certificate => sha384(DOMAIN + '-root\n' + certificate);

async function recordHash(record) {
  return sha384(DOMAIN + '-record\n' + JSON.stringify([record.payload, record.snapshot, record.signatures]));
}

export async function verifyMemorySeal(seal, currentMemory = null) {
  const payload = payloadOf(seal?.payload);
  if (seal?.id !== memorySealId(payload.fingerprint, payload.sequence) ||
      seal?.fingerprint !== payload.fingerprint || seal?.kind !== 'memory-seal' ||
      typeof seal.certificate !== 'string' || typeof seal.snapshot !== 'string') {
    throw Error('Invalid memory seal record.');
  }
  const snapshot = JSON.parse(seal.snapshot);
  if (!Array.isArray(snapshot) || snapshot.length !== 3 || snapshot[0] !== 1 ||
      snapshot[1] !== payload.memoryId || memorySnapshot(snapshot[2]) !== seal.snapshot ||
      await sha384(seal.snapshot) !== payload.contentDigest) {
    throw Error('The saved memory snapshot was changed.');
  }
  const certificate = await verifyQdnaCertificate(seal.certificate);
  if (!certificate.valid || certificate.manifest.mindlingId !== payload.mindlingId ||
      certificate.manifest.qdnaFingerprint !== payload.fingerprint) {
    throw Error('The memory seal does not match a valid identity certificate.');
  }
  const { classical, postQuantum } = seal.signatures ?? {};
  const classicalSignature = decodeBytes(classical, 64);
  const postQuantumSignature = decodeBytes(postQuantum, 3309);
  const bytes = signingBytes(payload);
  const key = await crypto.subtle.importKey('jwk', certificate.manifest.keys.classical, P256, false, ['verify']);
  const verifiedClassical = await crypto.subtle.verify(ECDSA_SHA256, key, classicalSignature, bytes);
  const verifiedQuantum = await verifyPostQuantumAsync(postQuantumSignature, bytes,
    decodeBytes(certificate.manifest.keys.postQuantum, 1952));
  if (!verifiedClassical || !verifiedQuantum || await recordHash(seal) !== seal.hash) {
    throw Error('Memory seal signatures or record hash failed verification.');
  }
  return { valid: true, fingerprint: payload.fingerprint, memoryId: payload.memoryId,
    classification: payload.classification, sequence: payload.sequence,
    currentMatches: currentMemory === null ? null : memorySnapshot(currentMemory) === seal.snapshot };
}

export async function verifyMemoryLedger(ledger,certificate){return verifyLedger(ledger,certificate,verifyMemorySeal);}

// A network session may reuse only a byte-for-byte identical, previously
// verified seal. The chain, certificate and current snapshot checks remain.
// This cache is process-local, bounded and never persisted. Failed promises
// are evicted and cannot become trusted results.
export function createMemoryLedgerVerifier(){
 const cache=new Map();let size=0;const maxBytes=12*1024*1024;
 const check=seal=>{const key=JSON.stringify(seal);if(key.length*2>maxBytes)return verifyMemorySeal(seal);const found=cache.get(key);if(found)return found;
  const task=verifyMemorySeal(JSON.parse(key));cache.set(key,task);size+=key.length*2;
  task.catch(()=>{if(cache.get(key)===task){cache.delete(key);size-=key.length*2;}});
  while(cache.size>384||size>maxBytes){const oldest=cache.keys().next().value;cache.delete(oldest);size-=oldest.length*2;}return task;
 };return (ledger,certificate)=>verifyLedger(ledger,certificate,check);
}
async function verifyLedger({ head, seals }, certificate,check) {
  if (!Array.isArray(seals)) throw Error('Invalid memory seal ledger.');
  const root = await memorySealRoot(certificate);
  if (!head && !seals.length) return { count: 0, hash: root, seals: [] };
  const cert = await verifyQdnaCertificate(certificate);
  if (!cert.valid || head?.id !== memoryHeadId(cert.manifest.qdnaFingerprint) ||
      head?.fingerprint !== cert.manifest.qdnaFingerprint ||
      !Number.isSafeInteger(head.count) || head.count !== seals.length) {
    throw Error('Memory seal ledger head is missing or invalid.');
  }
  const ordered = [...seals].sort((a, b) => a.payload?.sequence - b.payload?.sequence);
  let previous = root;
  const origins = new Set();
  for (const [index, seal] of ordered.entries()) {
    if (seal.certificate !== certificate || seal.payload?.sequence !== index + 1 ||
        seal.payload?.previous !== previous) throw Error('Memory seal ledger contains a broken link.');
    await check(seal);
    const id = seal.payload.memoryId;
    if (origins.has(id) !== (seal.payload.classification === 'revised')) throw Error('Invalid memory revision origin.');
    origins.add(id);
    previous = seal.hash;
  }
  if (head.hash !== previous) throw Error('Memory seal ledger head does not match the records.');
  return { count: ordered.length, hash: previous, seals: ordered };
}

export async function createMemorySeal({ identity, record, memory, sequence, previous,
  classification = 'legacy', assertAuthorized }) {
  const verified = await verifyQdnaCertificate(record.certificate);
  if (!verified.valid || verified.manifest.mindlingId !== identity.mindlingId ||
      verified.manifest.qdnaFingerprint !== record.fingerprint || !identity.privateKey) {
    throw Error('The memory sealing identity is unavailable or invalid.');
  }
  const snapshot = memorySnapshot(memory);
  const payload = payloadOf({ version: 1, kind: 'memory-seal', mindlingId: identity.mindlingId,
    fingerprint: record.fingerprint, memoryId: memory.id, sequence, previous, classification,
    contentDigest: await sha384(snapshot), signedAt: Date.now() });
  await assertAuthorized();
  const signingKey = await crypto.subtle.importKey('jwk', identity.privateKey, P256, false, ['sign']);
  const bytes = signingBytes(payload);
  const classical = new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256, signingKey, bytes));
  await assertAuthorized();
  const postQuantum = await signSealedPostQuantum(bytes, record.envelope, verified.manifest, assertAuthorized);
  const seal = { id: memorySealId(record.fingerprint, sequence), fingerprint: record.fingerprint,
    kind: 'memory-seal', payload, snapshot, certificate: record.certificate,
    signatures: { classical: base64url(classical), postQuantum: base64url(postQuantum) } };
  seal.hash = await recordHash(seal);
  await verifyMemorySeal(seal, memory);
  await assertAuthorized();
  return seal;
}

// A deliberate migration entry point. Existing memories are ALWAYS classified as
// legacy, even if they were written moments before this operation.
export async function sealExistingMemory(db, mindlingId, memoryId) {
  return lifecycleLock(async () => {
    const check = () => db.assertQdnaLive(mindlingId, fingerprint);
    const { record, identity, marker } = await db.readQdna(mindlingId);
    if (!record || record.version !== 1 || marker?.fingerprint !== record.fingerprint ||
        identity?.mindlingId !== mindlingId) throw Error('The local hybrid identity is unavailable.');
    const fingerprint = record.fingerprint;
    await check();
    const gameplay = await db.get('gameplay', 'primary');
    const memory = gameplay?.state?.mind?.id === mindlingId ?
      gameplay.state.mind.memories.find(item => item.id === memoryId) : null;
    if (!memory) throw Error('The canonical memory is missing.');
    const snapshot = memorySnapshot(memory);
    const ledger = await verifyMemoryLedger(await db.readMemorySealLedger(fingerprint), record.certificate);
    const previousSeal = [...ledger.seals].reverse().find(item => item.payload.memoryId === memoryId);
    if (previousSeal) {
      if (previousSeal.snapshot !== snapshot) throw Error('A previously sealed memory changed; inspect the integrity failure.');
      return { seal: previousSeal, unchanged: true };
    }
    const seal = await createMemorySeal({ identity, record, memory, sequence: ledger.count + 1,
      previous: ledger.hash, classification: 'legacy', assertAuthorized: check });
    await db.appendMemorySeal(mindlingId, seal, snapshot, ledger.hash);
    return { seal, unchanged: false };
  }, true);
}

export function inspectMemoryIntegrity(db, mindlingId) {
  return lifecycleLock(() => inspectLocked(db, mindlingId));
}

async function inspectLocked(db, mindlingId) {
  const { record, marker } = await db.readQdna(mindlingId);
  if (!record || marker?.fingerprint !== record.fingerprint) throw Error('Q-DNA identity is unavailable.');
  const ledger = await verifyMemoryLedger(await db.readMemorySealLedger(record.fingerprint), record.certificate);
  const gameplay = await db.get('gameplay', 'primary');
  const current = gameplay?.state?.mind?.id === mindlingId ? gameplay.state.mind.memories : [];
  const byId = new Map(current.map(memory => [memory.id, memory]));
  const { histories, events } = projectVerifiedMemoryHistory(ledger.seals);
  const sealed = new Map(), origins = new Map();
  for (const item of ledger.seals) {
    const id = item.payload.memoryId;
    if (!origins.has(id)) origins.set(id, item.payload.classification);
    sealed.set(id, item);
  }
  const findings = [...byId.values()].map(memory => {
    const seal = sealed.get(memory.id);
    let matches = false;
    try { matches = !!seal && memorySnapshot(memory) === seal.snapshot; } catch {}
    return { memoryId: memory.id, status: !seal ? 'unsealed' :
      !matches ? 'integrity-failed' : origins.get(memory.id) === 'legacy' ? 'legacy-sealed' : 'quantum-sealed',
      title: histories.get(memory.id)?.at(-1)?.title || (typeof memory.topic === 'string' && memory.topic.trim() ? memory.topic : typeof memory.category === 'string' && memory.category.trim() ? memory.category : 'Canonical memory'),
      origin: histories.get(memory.id)?.[0]?.origin || 'Not verified',
      revisions: histories.get(memory.id)?.length || 0,
      history: histories.get(memory.id) || [],
      signedAt: seal?.payload.signedAt };
  });
  const missing = [...sealed.keys()].filter(id => !byId.has(id));
  return { count: byId.size, sealed: findings.filter(item => ['legacy-sealed', 'quantum-sealed'].includes(item.status)).length,
    issues: findings.filter(item => item.status === 'integrity-failed').length + missing.length,
    findings, missing, missingFindings: missing.map(memoryId => ({ memoryId, title: histories.get(memoryId)?.at(-1)?.title || 'Missing memory', origin: histories.get(memoryId)?.[0]?.origin || 'Not recorded', status: 'integrity-failed', revisions: histories.get(memoryId)?.length || 0, history: histories.get(memoryId) || [] })), events, ledgerCount: ledger.count };
}

// Derive journey events from the selected identity's own verified certificate and ledger.
export function readMemoryJourney(db, anchor) {
  return lifecycleLock(async () => {
    const ledger = await verifyMemoryLedger(await db.readMemorySealLedger(anchor.fingerprint), anchor.certificate);
    return projectVerifiedMemoryHistory(ledger.seals).events;
  });
}
