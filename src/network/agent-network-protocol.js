// V4.0 wire contract, not an authenticated message or a transport implementation.
// Future hybrid signing covers these exact bytes, including payload digest.
// An accepted shape never proves identity, remote stage, liveness or consent.
export const NETWORK_VERSION = 1;
export const NETWORK_DOMAIN = 'mindling-agent-network-v1';
export const NETWORK_MAX_TTL_MS = 300_000;
export const NETWORK_CLOCK_SKEW_MS = 30_000;
export const NETWORK_KINDS = Object.freeze(['presence','handshake','message','memory-offer','memory-receipt','memory-query']);
const HEX96 = /^[a-f0-9]{96}$/;
const HEX32 = /^[a-f0-9]{32}$/;
const fields = ['version','kind','id','sender','recipient','createdAt','expiresAt','payloadDigest'];
export function canonicalNetworkHeader(header, now = Date.now()) {
  if (!header || typeof header !== 'object' || Array.isArray(header) ||
      Object.keys(header).length !== fields.length || !fields.every(key=>Object.hasOwn(header,key)))
    throw Error('Invalid network header fields.');
  const {version,kind,id,sender,recipient,createdAt,expiresAt,payloadDigest}=header;
  if (version !== NETWORK_VERSION || !NETWORK_KINDS.includes(kind) ||
      typeof id !== 'string' || !HEX32.test(id) ||
      typeof sender !== 'string' || !HEX96.test(sender) ||
      (kind==='presence' ? recipient!==null : typeof recipient!=='string'||!HEX96.test(recipient)||recipient===sender) ||
      typeof payloadDigest !== 'string' || !HEX96.test(payloadDigest) ||
      !Number.isSafeInteger(now) || !Number.isSafeInteger(createdAt) || !Number.isSafeInteger(expiresAt) ||
      createdAt < 0 || createdAt > now+NETWORK_CLOCK_SKEW_MS || expiresAt <= now ||
      expiresAt <= createdAt || expiresAt-createdAt > NETWORK_MAX_TTL_MS)
    throw Error('Invalid or expired network header.');
  return JSON.stringify({version,kind,id,sender,recipient,createdAt,expiresAt,payloadDigest});
}
export function networkSigningInput(header, now, scope='production') {
  if(!['production','sandbox','pilot'].includes(scope))throw Error('Invalid network scope');
  return NETWORK_DOMAIN+(scope==='production'?'':'-'+scope)+'\n'+canonicalNetworkHeader(header,now);
}
export function parseNetworkHeader(text, now) {
  if (typeof text!=='string'||text.length>1024) throw Error('Invalid network header size.');
  const header=JSON.parse(text);
  if (canonicalNetworkHeader(header,now)!==text) throw Error('Noncanonical network header.');
  return Object.freeze(header);
}

// A sandbox certificate is never a production network identity. Existing
// genesis and migration fingerprints/signatures retain their original format.
export function assertNetworkCertificateScope(manifest,scope='production'){
  if(scope==='sandbox'||scope==='pilot'?manifest?.activation!==scope:scope!=='production'||!['genesis','migration'].includes(manifest?.activation))throw Error('Network certificate scope mismatch');
}
