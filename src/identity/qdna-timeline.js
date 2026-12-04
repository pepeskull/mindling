import { verifyQdnaCertificate } from './qdna-certificate.js';
import { canonicalArtifact, verifyArtifactSignatures } from './qdna-envelope.js';
import { sha384 } from './qdna-crypto.js';
import { timelineEventId } from './qdna-lifecycle.js';

export async function makeAnchor(certificate, manifest) {
  const { qdnaFingerprint: fingerprint, mindlingId, activation, activatedAt } = manifest;
  const hash = await sha384(`mindling-qdna-anchor-v2\n${certificate}`);
  return { id: timelineEventId(fingerprint, 'anchor'), fingerprint, kind: 'anchor', hash,
    mindlingId, certificate, activation, activatedAt, at: Date.now() };
}

export async function signedTimelineEvent(artifact, position) {
  const { kind, payload, signatures } = artifact;
  const { fingerprint, operationId, signedAt } = payload;
  const hash = await sha384(`mindling-qdna-timeline-v2\n${JSON.stringify([kind, payload, signatures])}`);
  return { id: timelineEventId(fingerprint, operationId), fingerprint, kind, position, hash, at: signedAt, payload, signatures };
}

export async function adoptTimeline(db, identity, status) {
  const verified = status.result;
  if (status.state !== 'verified' || !verified?.valid || !status.certificate || verified.manifest.mindlingId !== identity) return;
  const anchor = await makeAnchor(status.certificate, verified.manifest);
  return db.adoptQdnaTimeline(anchor);
}

export async function verifyTimeline({ head, events }) {
  if (!head && !events.length) return null;
  const anchors = events.filter(event => event.kind === 'anchor');
  if (!head || anchors.length !== 1 || events.some(event => event.fingerprint !== head.fingerprint)) {
    throw Error('Local timeline records are incomplete.');
  }
  const [anchor] = anchors;
  const certificate = await verifyQdnaCertificate(anchor.certificate);
  if (!certificate.valid || certificate.manifest.qdnaFingerprint !== head.fingerprint) throw Error('The timeline anchor is invalid.');
  const expected = await makeAnchor(anchor.certificate, certificate.manifest);
  if (expected.hash !== anchor.hash || anchor.id !== expected.id || anchor.activation !== expected.activation ||
      anchor.activatedAt !== expected.activatedAt || anchor.mindlingId !== expected.mindlingId) throw Error('The timeline anchor changed.');
  const signed = events.filter(event => ['proof-of-life', 'quantum-signature'].includes(event.kind)).sort((a, b) => a.position - b.position);
  const observations = events.filter(event => ['first-verification', 'neural-legacy'].includes(event.kind));
  if (events.length !== 1 + signed.length + observations.length ||
      observations.some(event => event.id !== timelineEventId(head.fingerprint, event.kind) || !Number.isFinite(event.at))) {
    throw Error('The timeline contains an invalid entry.');
  }
  let previous = anchor.hash;
  for (const [index, event] of signed.entries()) {
    if (event.position !== index + 1 || event.payload?.previous !== previous) throw Error('The timeline contains a broken link.');
    const artifact = canonicalArtifact({ ...event, version: 2, certificate: anchor.certificate });
    if (JSON.stringify(event.payload) !== JSON.stringify(artifact.payload) ||
        JSON.stringify(event.signatures) !== JSON.stringify(artifact.signatures)) throw Error('A signed timeline entry changed.');
    await verifyArtifactSignatures(artifact, certificate.manifest);
    const expectedEvent = await signedTimelineEvent(event, event.position);
    if (expectedEvent.hash !== event.hash || expectedEvent.id !== event.id || expectedEvent.at !== event.at) throw Error('A signed timeline entry changed.');
    previous = event.hash;
  }
  if (head.hash !== previous || head.count !== signed.length) throw Error('The saved timeline head does not match.');
  return { head, anchor, signed, observations };
}
