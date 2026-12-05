import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalIdentity } from '../src/identity/identity.js';
import { prepareLocalQdna } from '../src/identity/qdna-local.js';
import { createMemorySeal, memorySealRoot, memorySnapshot, verifyMemoryLedger,
  verifyMemorySeal, inspectMemoryIntegrity, sealExistingMemory } from '../src/identity/qdna-memory-seal.js';
import { databaseConfig } from '../src/storage/database.js';

const identity = await createLocalIdentity();
const record = await prepareLocalQdna(identity, {}, 'genesis');
const memory = { id: 'memory-1', content: 'Knowledge belongs to its creator.', category: 'Gaming',
  relatedMemoryIds: ['memory-2'], createdAt: 123 };
const root = await memorySealRoot(record.certificate);
const context = { identity, record, memory, sequence: 1, previous: root, assertAuthorized: async () => {} };

test('V2 adds an additive memory-seal store without changing existing Q-DNA stores', () => {
  assert.equal(databaseConfig.version, 6);
  assert(databaseConfig.stores.includes('qdnaIdentity'));
  assert(databaseConfig.stores.includes('qdnaEvents'));
  assert(databaseConfig.stores.includes('qdnaMemorySeals'));
});

test('memory snapshots are order-independent but detect byte and association changes', () => {
  assert.equal(memorySnapshot(memory), memorySnapshot({
    createdAt: 123, relatedMemoryIds: ['memory-2'], category: 'Gaming',
    content: 'Knowledge belongs to its creator.', id: 'memory-1'
  }));
  assert.notEqual(memorySnapshot(memory), memorySnapshot({ ...memory, content: memory.content + ' ' }));
  assert.notEqual(memorySnapshot(memory), memorySnapshot({ ...memory, relatedMemoryIds: [] }));
  assert.throws(() => memorySnapshot({ content: 'Missing ID' }), /canonical memory/);
});

test('hybrid memory seal verifies both signatures and identifies subsequent tampering', async () => {
  const seal = await createMemorySeal(context);
  const valid = await verifyMemorySeal(seal, memory);
  assert.equal(valid.valid, true);
  assert.equal(valid.classification, 'legacy');
  assert.equal(valid.currentMatches, true);
  assert.equal((await verifyMemorySeal(seal, { ...memory, content: 'Changed' })).currentMatches, false);
  for (const algorithm of ['classical', 'postQuantum']) {
    const modified = structuredClone(seal);
    const signature = Buffer.from(modified.signatures[algorithm], 'base64url');
    signature[0] ^= 1;
    modified.signatures[algorithm] = signature.toString('base64url');
    await assert.rejects(() => verifyMemorySeal(modified), /signatures|verification/);
  }
  const modified = structuredClone(seal);
  modified.snapshot = modified.snapshot.replace('Gaming', 'Sports');
  await assert.rejects(() => verifyMemorySeal(modified), /snapshot was changed/);
});

test('ledger detects missing and reordered seals and binds individual memories', async () => {
  const first = await createMemorySeal(context);
  const second = await createMemorySeal({ ...context, memory: { id: 'memory-2', content: 'Another memory' },
    sequence: 2, previous: first.hash });
  const head = { id: 'qdna-memory-head:' + record.fingerprint, fingerprint: record.fingerprint,
    hash: second.hash, count: 2 };
  assert.equal((await verifyMemoryLedger({ head, seals: [second, first] }, record.certificate)).count, 2);
  await assert.rejects(() => verifyMemoryLedger({ head, seals: [first] }, record.certificate), /head/);
  const missing = structuredClone(second);
  missing.payload.previous = root;
  await assert.rejects(() => verifyMemoryLedger({ head, seals: [first, missing] }, record.certificate), /broken link/);
});

test('sealing an existing canonical memory records legacy provenance and is idempotent', async () => {
  const saved = [];
  let head = null;
  const db = {
    readQdna: async () => ({ record, identity, marker: { fingerprint: record.fingerprint } }),
    assertQdnaLive: async () => {},
    get: async () => ({ state: { mind: { id: identity.mindlingId, memories: [memory] } } }),
    readMemorySealLedger: async () => ({ head, seals: saved }),
    appendMemorySeal: async (_id, seal, snapshot, previous) => {
      assert.equal(snapshot, memorySnapshot(memory));
      assert.equal(previous, root);
      saved.push(seal);
      head = { id: 'qdna-memory-head:' + record.fingerprint, fingerprint: record.fingerprint, count: 1, hash: seal.hash };
    }
  };
  // Node's test environment may not implement navigator.locks: simulate the
  // same exclusive callback contract, not a bypass in production code.
  const prior = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    ...prior, locks: { request: async (_name, action) => action() } } });
  try {
    assert.equal((await sealExistingMemory(db, identity.mindlingId, memory.id)).unchanged, false);
    assert.equal((await sealExistingMemory(db, identity.mindlingId, memory.id)).unchanged, true);
    assert.equal(saved.length, 1);
    const integrity = await inspectMemoryIntegrity(db, identity.mindlingId);
    assert.equal(integrity.sealed, 1);
    assert.equal(integrity.issues, 0);
    db.get = async () => ({ state: { mind: { id: identity.mindlingId, memories: [{ ...memory, content: 'Tampered' }] } } });
    assert.equal((await inspectMemoryIntegrity(db, identity.mindlingId)).issues, 1);
    await assert.rejects(() => sealExistingMemory(db, identity.mindlingId, memory.id), /previously sealed memory changed/);
  } finally { Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prior }); }
});
