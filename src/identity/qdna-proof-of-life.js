import { base64url, sha384 } from './qdna-crypto.js';
import { assertChallengeFresh, canonicalChallenge, CHALLENGE_DURATION, CLOCK_SKEW, parseArtifact, verifyArtifact } from './qdna-envelope.js';

export function challengeDigest(challenge) {
  return sha384(`mindling-qdna-challenge-v2\n${JSON.stringify(canonicalChallenge(challenge))}`);
}

export class ProofOfLifeVerifier {
  #pending;

  create(fingerprint, purpose) {
    const issuedAt = Date.now();
    const challenge = canonicalChallenge({
      version: 2, kind: 'life-challenge', nonce: base64url(crypto.getRandomValues(new Uint8Array(32))),
      fingerprint, purpose, issuedAt, expiresAt: issuedAt + CHALLENGE_DURATION
    });
    this.#pending = { challenge, deadline: performance.now() + CHALLENGE_DURATION };
    return JSON.stringify(challenge);
  }

  async verify(text, progress) {
    const pending = this.#pending;
    const assertPending = () => {
      if (!pending || this.#pending !== pending) throw Error('There is no matching pending challenge in this tab.');
      assertChallengeFresh(pending.challenge);
      if (performance.now() >= pending.deadline) throw Error('The challenge expired.');
    };
    assertPending();
    const artifact = parseArtifact(text);
    const { challenge } = pending;
    const { payload } = artifact;
    if (artifact.kind !== 'proof-of-life' || payload.fingerprint !== challenge.fingerprint || payload.purpose !== challenge.purpose ||
        payload.signedAt < challenge.issuedAt - CLOCK_SKEW || payload.signedAt >= challenge.expiresAt ||
        payload.signedAt > Date.now() + CLOCK_SKEW || payload.challengeDigest !== await challengeDigest(challenge)) {
      throw Error('The response does not match the original challenge.');
    }
    const result = await verifyArtifact(artifact, 'proof-of-life', progress);
    assertPending();
    this.#pending = null;
    return result;
  }

  clear() { this.#pending = null; }
}
