import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalIdentity } from '../src/identity/identity.js';
import { prepareLocalQdna } from '../src/identity/qdna-local.js';
import { base64url, ECDSA_SHA256, P256, signSealedPostQuantum, utf8 } from '../src/identity/qdna-crypto.js';
import { artifactMessage, assertChallengeFresh, describeContent, parseArtifact, parseChallenge, verifyArtifact, verifyContent } from '../src/identity/qdna-envelope.js';
import { challengeDigest, ProofOfLifeVerifier } from '../src/identity/qdna-proof-of-life.js';
import { makeAnchor, signedTimelineEvent, verifyTimeline } from '../src/identity/qdna-timeline.js';
import { LivingIdentitySigner } from '../src/identity/qdna-signing.js';

const identity = await createLocalIdentity();
const record = await prepareLocalQdna(identity, {}, 'genesis');
const { manifest } = JSON.parse(record.certificate);
const anchor = await makeAnchor(record.certificate, manifest);
const signingKey = await crypto.subtle.importKey('jwk', identity.privateKey, P256, false, ['sign']);
const fingerprint = record.fingerprint;
const previous = anchor.hash;

async function sign(kind, payload) {
  const message = artifactMessage(kind, payload);
  const classical = new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256, signingKey, message));
  const postQuantum = await signSealedPostQuantum(message, record.envelope, manifest, async () => {});
  return parseArtifact(JSON.stringify({
    version: 2, kind, payload, certificate: record.certificate,
    signatures: { classical: base64url(classical), postQuantum: base64url(postQuantum) }
  }));
}

test('Proof of Life needs a fresh original challenge and consumes it exactly once', async () => {
  const verifier = new ProofOfLifeVerifier();
  const text = verifier.create(fingerprint, 'Verify my keys');
  const challenge = parseChallenge(text);
  const digest = await challengeDigest(challenge);
  const proof = await sign('proof-of-life', { fingerprint, operationId: digest, previous,
    purpose: challenge.purpose, signedAt: Date.now(), challengeDigest: digest });
  const wire = JSON.stringify(proof);
  await assert.rejects(() => new ProofOfLifeVerifier().verify(wire), /pending challenge/);
  const other = new ProofOfLifeVerifier();
  other.create(fingerprint, 'Verify my keys');
  await assert.rejects(() => other.verify(wire), /original challenge/);
  const outcomes = await Promise.allSettled([verifier.verify(wire), verifier.verify(wire)]);
  assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1);
  await assert.rejects(() => verifier.verify(wire), /pending challenge/);
  assert.throws(() => assertChallengeFresh(challenge, challenge.expiresAt), /expired/);
  assert.throws(() => parseChallenge(text.replace('"version":2', '"version":1,"version":2')), /canonical/);
  await assert.rejects(() => verifyArtifact(proof, 'quantum-signature'), /different signing protocol/);
});

test('Quantum Signature binds exact bytes, purpose, signing domain and both keys', async () => {
  const bytes = utf8('Content with trailing whitespace ');
  const base = { fingerprint, operationId: base64url(crypto.getRandomValues(new Uint8Array(16))), previous,
    purpose: 'Review text', signedAt: Date.now() };
  const artifact = await sign('quantum-signature', { ...base, ...await describeContent('mindling-text', bytes) });
  assert((await verifyContent(artifact, bytes)).valid);
  await assert.rejects(() => verifyContent(artifact, utf8('Content with trailing whitespace')), /differs/);
  for (const algorithm of ['classical', 'postQuantum']) {
    const changed = structuredClone(artifact);
    const signature = Buffer.from(changed.signatures[algorithm], 'base64url');
    signature[0] ^= 1;
    changed.signatures[algorithm] = signature.toString('base64url');
    await assert.rejects(() => verifyContent(changed, bytes), /Both signatures/);
  }
  const substituted = { ...artifact, kind: 'proof-of-life', payload: {
    ...base, operationId: '1'.repeat(96), challengeDigest: '1'.repeat(96)
  } };
  await assert.rejects(() => verifyArtifact(substituted, 'proof-of-life'), /Both signatures/);
  assert(!JSON.stringify(artifact).includes('Content with trailing whitespace'));
});

test('signed timeline entries detect broken links, changed purposes and missing suffix against its head', async () => {
  const artifact = await sign('quantum-signature', {
    fingerprint, operationId: base64url(crypto.getRandomValues(new Uint8Array(16))), previous,
    purpose: 'Timeline test', signedAt: Date.now(), ...await describeContent('message', utf8('Data'))
  });
  const signed = await signedTimelineEvent(artifact, 1);
  const snapshot = { events: [anchor, signed], head: { fingerprint, hash: signed.hash, count: 1 } };
  assert.equal((await verifyTimeline(snapshot)).signed.length, 1);
  await assert.rejects(() => verifyTimeline({ ...snapshot, events: [anchor] }), /head does not match/);
  const changed = structuredClone(snapshot);
  changed.events[1].payload.purpose = 'New purpose';
  await assert.rejects(() => verifyTimeline(changed), /Both signatures/);
});

test('programmatic click events never authorize use of the signing service', async () => {
  const signer = new LivingIdentitySigner({}, () => ({ id: identity.mindlingId, fingerprint }));
  const review = await signer.prepareContent(utf8('text'), 'message', 'Unit test');
  await assert.rejects(() => signer.approve(review, new Event('click')), /inline approval/);
  signer.invalidate();
  await assert.rejects(() => signer.approve(review, new Event('click')), /inline approval/);
});
