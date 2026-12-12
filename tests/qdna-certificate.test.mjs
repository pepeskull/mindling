import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createLocalIdentity } from '../src/identity/identity.js';
import { ml_dsa65 } from '../src/identity/vendor/ml-dsa65.js';
import { matchesPostQuantumKey, signPostQuantum, verifyPostQuantum } from '../src/identity/qdna-crypto.js';
import { verifyQdnaCertificate } from '../src/identity/qdna-certificate.js';
import { prepareLocalQdna } from '../src/identity/qdna-local.js';

const hash = data => createHash('sha256').update(data).digest('hex');
const identity = await createLocalIdentity();
const record = await prepareLocalQdna(identity, { originPathways: ['Researcher', 'Developer', 'Social'] }, 'genesis');

test('pinned ML-DSA-65 matches NIST FIPS 204 ACVP keyGen tcId 26 and signs with fresh randomness', () => {
  // usnistgov/ACVP-Server c719d09ba78c, ML-DSA-keyGen-FIPS204. Compare SHA-256 of both KAT outputs.
  const seed = Buffer.from('89FA68C4FB91EF4B99881FEEC9C101B9B58387D20AC49067FCD0948EE63ABDF7', 'hex');
  const { publicKey, secretKey } = ml_dsa65.keygen(seed);
  assert.equal(hash(publicKey), '2e1ce7bf4fa9e8fe95222ee73e72656b3fda0c15b5f0fc0f5906f4a20254c9e7');
  assert.equal(hash(secretKey), '62d32c82bfb6a82dd8f657c3436b52cdc3101fc93df813d15c3ae6fd35508ad8');
  const message = new TextEncoder().encode('Mindling test');
  const first = signPostQuantum(message, secretKey), second = signPostQuantum(message, secretKey);
  assert.notDeepEqual(first, second);
  assert(verifyPostQuantum(first, message, publicKey) && verifyPostQuantum(second, message, publicKey));
  secretKey.fill(0);
});

test('hybrid certificate preserves the classical fingerprint and exports only public identity fields', async () => {
  const result = await verifyQdnaCertificate(record.certificate + '\n');
  assert(result.valid && result.classical && result.postQuantum && result.binding);
  const { crv, kty, x, y } = identity.publicKey;
  assert.equal(result.manifest.classicalFingerprint, hash(JSON.stringify({ crv, kty, x, y })));
  assert.equal(result.manifest.mindlingId, identity.mindlingId);
  assert.match(result.manifest.qdnaFingerprint, /^[a-f0-9]{96}$/);
  assert.deepEqual(Object.keys(result.manifest.keys.classical), ['crv', 'kty', 'x', 'y']);
  assert(!record.certificate.includes(identity.privateKey.d));
  assert(!/privateKey|ciphertext|wrappingKey|originSalt|Developer|Researcher|Social/.test(record.certificate));
  assert.equal(record.envelope.wrappingKey.extractable, false);
  assert(await matchesPostQuantumKey(record.envelope, result.manifest));
  await assert.rejects(() => matchesPostQuantumKey(record.envelope, { ...result.manifest, mindlingId: 'ML-0000-0000-0000' }));
});

test('hybrid verification rejects alteration of either signature or the signed manifest', async () => {
  for (const algorithm of ['classical', 'postQuantum']) {
    const changed = JSON.parse(record.certificate);
    const wrong = Buffer.from(changed.signatures[algorithm], 'base64url');
    wrong[0] ^= 1;
    changed.signatures[algorithm] = wrong.toString('base64url');
    const progress = [];
    const result = await verifyQdnaCertificate(JSON.stringify(changed), step => progress.push(step));
    assert(!result.valid);
    assert.equal(result[algorithm], false);
    assert.equal(result[algorithm === 'classical' ? 'postQuantum' : 'classical'], true);
    assert.deepEqual(progress, [
      { phase: 'classical', valid: undefined }, { phase: 'classical', valid: result.classical },
      { phase: 'postQuantum', valid: undefined }, { phase: 'postQuantum', valid: result.postQuantum },
      { phase: 'binding', valid: undefined }, { phase: 'binding', valid: true }
    ]);
  }
  const changed = JSON.parse(record.certificate);
  changed.manifest.activatedAt = '2026-01-01T00:00:00.000Z';
  const modified = await verifyQdnaCertificate(JSON.stringify(changed));
  assert(!modified.valid && !modified.classical && !modified.postQuantum);
  const other = await prepareLocalQdna(await createLocalIdentity(), {}, 'migration');
  changed.manifest.keys.postQuantum = JSON.parse(other.certificate).manifest.keys.postQuantum;
  assert.equal((await verifyQdnaCertificate(JSON.stringify(changed))).binding, false);
  assert.notEqual(record.fingerprint, other.fingerprint);
});

test('malformed, oversized, duplicate-key and downgraded certificates fail closed', async () => {
  const downgrade = JSON.parse(record.certificate);
  delete downgrade.signatures.postQuantum;
  const unknown = JSON.parse(record.certificate);
  unknown.manifest.version = 2;
  for (const text of [
    '{', ' '.repeat(16_385), JSON.stringify(downgrade), JSON.stringify(unknown),
    record.certificate.replace('"version":1', '"version":0,"version":1'),
    record.certificate.replace('"ML-DSA-65"', '"none"')
  ]) await assert.rejects(() => verifyQdnaCertificate(text));
});

test('cached browser certificate verdicts isolate caller mutations and still reject changed signatures',async()=>{
 const old=globalThis.window;globalThis.window={};
 try{const first=await verifyQdnaCertificate(record.certificate);first.manifest.keys.postQuantum='changed';const again=await verifyQdnaCertificate(record.certificate);assert(again.valid);assert.notEqual(again.manifest.keys.postQuantum,'changed');
 const changed=JSON.parse(record.certificate),sig=Buffer.from(changed.signatures.postQuantum,'base64url');sig[0]^=1;changed.signatures.postQuantum=sig.toString('base64url');assert.equal((await verifyQdnaCertificate(JSON.stringify(changed))).valid,false);
 }finally{if(old===undefined)delete globalThis.window;else globalThis.window=old;}
});
