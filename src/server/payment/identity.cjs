'use strict';
const {createHash,createPublicKey,verify}=require('node:crypto');
const {failure}=require('./store.cjs');
const sha256=value=>createHash('sha256').update(value).digest('hex');

function publicIdentity(jwk){
  const coordinate=/^[A-Za-z0-9_-]{43}$/;
  if(!jwk||jwk.kty!=='EC'||jwk.crv!=='P-256'||typeof jwk.x!=='string'||typeof jwk.y!=='string'||
    !coordinate.test(jwk.x)||!coordinate.test(jwk.y)||'d' in jwk)throw failure('INVALID_IDENTITY',401);
  const publicKey={crv:'P-256',kty:'EC',x:jwk.x,y:jwk.y};
  return {publicKey,fingerprint:sha256(JSON.stringify(publicKey))};
}

const signingMessage=({fingerprint,nonce,issuedAt,route,body})=>
  JSON.stringify(['mindling-payment-v2',fingerprint,nonce,issuedAt,route,sha256(JSON.stringify(body))]);

function authority(store,now=Date.now){
  return {async verify(headers,route,body,rateKey){
    const nonce=headers['x-mindling-nonce'],timestamp=headers['x-mindling-time'];
    const proof=headers['x-mindling-signature'],encoded=headers['x-mindling-key'];
    if(typeof nonce!=='string'||!/^[a-f0-9]{48}$/.test(nonce)||typeof timestamp!=='string'||!/^\d{13}$/.test(timestamp)||
       typeof proof!=='string'||!/^[a-f0-9]{128}$/.test(proof)||typeof encoded!=='string'||!/^[A-Za-z0-9_-]{140,240}$/.test(encoded))
      throw failure('AUTHENTICATION_REQUIRED',401);
    const issuedAt=Number(timestamp),time=now(),ttl=issuedAt+120000-time;
    if(ttl<=0||issuedAt>time+30000)throw failure('PAYMENT_SIGNATURE_EXPIRED',401);
    let identity,key;
    try {
      identity=publicIdentity(JSON.parse(Buffer.from(encoded,'base64url')));
      key=createPublicKey({key:identity.publicKey,format:'jwk'});
    }catch{throw failure('INVALID_IDENTITY',401);}
    const {fingerprint}=identity;
    if(!verify('sha256',Buffer.from(signingMessage({fingerprint,nonce,issuedAt,route,body})),
       {key,dsaEncoding:'ieee-p1363'},Buffer.from(proof,'hex')))throw failure('INVALID_SIGNATURE',401);
    if(body.action!=='payment-wallet'&&!await store.claimProof('proof:'+fingerprint+':'+nonce,ttl,rateKey,90,60))
      throw failure('PAYMENT_SIGNATURE_REPLAYED',401);
    return identity;
  }};
}

module.exports={authority,publicIdentity,signingMessage,sha256};
