import { artifactMessage, assertChallengeFresh, canonicalArtifact, describeContent, parseChallenge, reportPhase, signingPurpose,
  verifyArtifactSignatures } from './qdna-envelope.js';
import { base64url, ECDSA_SHA256, P256, signSealedPostQuantum } from './qdna-crypto.js';
import { challengeDigest } from './qdna-proof-of-life.js';
import { lifecycleLock, timelineEventId } from './qdna-lifecycle.js';
import { signedTimelineEvent, verifyTimeline } from './qdna-timeline.js';

const APPROVAL_MS = 90_000;

export class LivingIdentitySigner {
  #db;
  #active;
  #generation = 0;
  #pending;
  #busy = false;

  constructor(db, active) {
    this.#db = db;
    this.#active = active;
  }

  get available() { return typeof globalThis.navigator?.locks?.request === 'function' && !!this.#active(); }

  invalidate() {
    this.#pending = null;
    this.#generation++;
  }

  #begin() {
    this.invalidate();
    const identity = this.#active();
    if (!this.available || !identity) throw Error('A living, verified local identity and cross-tab locks are required.');
    return { generation: this.#generation, ...identity };
  }

  #remember(context, payload, challenge) {
    this.#assertCurrent(context);
    if (challenge) assertChallengeFresh(challenge);
    const review = Object.freeze({ ...payload, fingerprint: context.fingerprint, expiresAt: Math.min(
      Date.now() + APPROVAL_MS, challenge?.expiresAt ?? Infinity) });
    const deadline = performance.now() + Math.max(0, review.expiresAt - Date.now());
    this.#pending = { context, review, challenge, deadline };
    return review;
  }

  #assertCurrent(context) {
    const active = this.#active();
    if (context.generation !== this.#generation || active?.id !== context.id || active.fingerprint !== context.fingerprint) {
      throw Error('The review or active identity changed. Review it again.');
    }
  }

  async prepareContent(bytes, contentType, purpose) {
    const context = this.#begin();
    const cleanPurpose = signingPurpose(purpose);
    const content = await describeContent(contentType, bytes);
    const operationId = base64url(crypto.getRandomValues(new Uint8Array(16)));
    return this.#remember(context, { kind: 'quantum-signature', operationId, purpose: cleanPurpose, ...content });
  }

  async prepareProof(text) {
    const context = this.#begin();
    const challenge = parseChallenge(text);
    assertChallengeFresh(challenge);
    if (challenge.fingerprint !== context.fingerprint) throw Error('This challenge is for another identity.');
    const digest = await challengeDigest(challenge);
    return this.#remember(context, { kind: 'proof-of-life', operationId: digest, purpose: challenge.purpose,
      challengeDigest: digest, challengeExpiresAt: challenge.expiresAt }, challenge);
  }

  async approve(review, event, progress) {
    if (this.#busy || !this.#pending || review !== this.#pending.review ||
        !(event instanceof Event) || event.type !== 'click' || !event.isTrusted) {
      throw Error('A fresh inline approval is required.');
    }
    const { context, challenge, deadline } = this.#pending;
    this.#pending = null;
    this.#busy = true;
    const checkApproval = () => {
      this.#assertCurrent(context);
      if (Date.now() >= review.expiresAt || performance.now() >= deadline) throw Error('This approval expired. Review it again.');
      if (challenge) assertChallengeFresh(challenge);
    };
    const assertAuthorized = async () => {
      checkApproval();
      await this.#db.assertQdnaLive(context.id, context.fingerprint);
      checkApproval();
    };
    try {
      return await lifecycleLock(async () => {
        await assertAuthorized();
        const snapshot = await this.#db.readQdnaTimeline(context.fingerprint);
        if (snapshot.events.some(record => record.id === timelineEventId(context.fingerprint, review.operationId))) {
          throw Error('This challenge or operation has already been signed.');
        }
        const timeline = await verifyTimeline(snapshot);
        if (!timeline || timeline.anchor.mindlingId !== context.id) throw Error('The local timeline is unavailable.');
        await assertAuthorized();
        const { record, identity, marker } = await this.#db.readQdna(context.id);
        if (record?.version !== 1 || record.fingerprint !== context.fingerprint || marker?.fingerprint !== context.fingerprint ||
            identity?.mindlingId !== context.id || !identity.privateKey || record.certificate !== timeline.anchor.certificate) {
          throw Error('The saved signing identity is unavailable or damaged.');
        }
        const { manifest } = JSON.parse(timeline.anchor.certificate);
        const payload = {
          fingerprint: context.fingerprint, operationId: review.operationId, previous: timeline.head.hash,
          purpose: review.purpose, signedAt: Date.now(),
          ...(challenge ? { challengeDigest: review.challengeDigest } : {
            contentType: review.contentType, byteLength: review.byteLength, contentDigest: review.contentDigest
          })
        };
        const message = artifactMessage(review.kind, payload);
        reportPhase(progress, 'classical');
        const key = await crypto.subtle.importKey('jwk', identity.privateKey, P256, false, ['sign']);
        await assertAuthorized();
        const classical = new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256, key, message));
        reportPhase(progress, 'postQuantum');
        const postQuantum = await signSealedPostQuantum(message, record.envelope, manifest, assertAuthorized);
        const artifact = canonicalArtifact({ version: 2, kind: review.kind, payload, certificate: record.certificate,
          signatures: { classical: base64url(classical), postQuantum: base64url(postQuantum) } });
        await verifyArtifactSignatures(artifact, manifest, progress);
        const entry = await signedTimelineEvent(artifact, timeline.head.count + 1);
        await assertAuthorized();
        await this.#db.appendQdnaEvent(context.id, entry, checkApproval);
        await assertAuthorized();
        return JSON.stringify(artifact);
      }, true);
    } finally { this.#busy = false; }
  }
}
