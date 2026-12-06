// V4.0: local eligibility only. No transport, remote authority or public disclosure.
const ID = /^ML-(?:[A-F0-9]{4}-){2}[A-F0-9]{4}$/;
const FINGERPRINT = /^[a-f0-9]{96}$/;
export const NETWORK_STATUS = Object.freeze({
  INACTIVE:'INACTIVE', LOCKED:'LOCKED', VERIFYING:'VERIFYING',
  IDENTITY_UNAVAILABLE:'IDENTITY_UNAVAILABLE', OFFLINE:'OFFLINE',
  AWAITING_TRANSPORT:'AWAITING_TRANSPORT'
});
const labels = Object.freeze({
  INACTIVE:'Not Connected', LOCKED:'Unlocks at Agent Mind',
  VERIFYING:'Verifying identity', IDENTITY_UNAVAILABLE:'Identity unavailable',
  OFFLINE:'Offline', AWAITING_TRANSPORT:'Awaiting network'
});
export function localNetworkStatus(mind, identity, online = true) {
  let state;
  if (!mind || mind.life?.lifeState !== 'ALIVE') state = NETWORK_STATUS.INACTIVE;
  else if (mind.stage !== 7) state = NETWORK_STATUS.LOCKED;
  else if (!ID.test(mind.id) || identity?.id !== mind.id) state = NETWORK_STATUS.IDENTITY_UNAVAILABLE;
  else if (identity.state === 'loading') state = NETWORK_STATUS.VERIFYING;
  else if (identity.state !== 'verified' || identity.result?.valid !== true ||
           identity.result.manifest?.mindlingId !== mind.id ||
           !FINGERPRINT.test(identity.result.manifest?.qdnaFingerprint ?? '')) state = NETWORK_STATUS.IDENTITY_UNAVAILABLE;
  else if (!online) state = NETWORK_STATUS.OFFLINE;
  else state = NETWORK_STATUS.AWAITING_TRANSPORT;
  const context = state === NETWORK_STATUS.AWAITING_TRANSPORT ?
    Object.freeze({id:mind.id,fingerprint:identity.result.manifest.qdnaFingerprint}) : null;
  return Object.freeze({state,label:labels[state],context,connected:0});
}
// A context is only local readiness. Future transport must recheck saved life,
// stage and marker under the lifecycle lock before any network operation.
export async function assertNetworkContext(db, context) {
  if (!context || !ID.test(context.id) || !FINGERPRINT.test(context.fingerprint))
    throw Error('Agent network identity unavailable.');
  await db.assertAgentNetworkEligible(context.id, context.fingerprint);
}
