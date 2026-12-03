const ALGORITHM = Object.freeze({ name: "ECDSA", namedCurve: "P-256" });

export function classicalPublicKey({ crv, kty, x, y }) { return { crv, kty, x, y }; }

export async function classicalFingerprint(publicKey) {
  const canonical = JSON.stringify(classicalPublicKey(publicKey));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)));
  return [...digest].map(value => value.toString(16).padStart(2, "0")).join("");
}

export function classicalMindlingId(fingerprint) {
  const hex = fingerprint.slice(0, 12).toUpperCase();
  return `ML-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

export async function createLocalIdentity() {
  if (!globalThis.crypto?.subtle) throw new Error("Web Crypto is unavailable");
  const keyPair = await crypto.subtle.generateKey(ALGORITHM, true, ["sign", "verify"]);
  const [publicKey, privateKey] = await Promise.all([
    crypto.subtle.exportKey("jwk", keyPair.publicKey),
    crypto.subtle.exportKey("jwk", keyPair.privateKey)
  ]);
  const fingerprint = await classicalFingerprint(publicKey);
  return {
    id: "local-identity",
    mindlingId: classicalMindlingId(fingerprint),
    publicKey,
    privateKey,
    algorithm: { ...ALGORITHM, hash: "SHA-256", format: "JWK" },
    createdAt: new Date().toISOString()
  };
}
