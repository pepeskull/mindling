'use strict';

const {createHash,createHmac,createPrivateKey,createPublicKey,hkdfSync,timingSafeEqual}=require('node:crypto');
const {failure}=require('./store.cjs');

// Public commitment to the permanent production ENCRYPTION_KEY.v1 root.
const ROOT_COMMITMENT='96a88a9a59d1b6cde9fd47c1b745d307f6b9e88e89a5fe34be30fb683a11e13b';
const DOMAIN='play-mindling/mainnet/payment/v1';
const ED25519_PKCS8=Buffer.from('302e020100300506032b657004220420','hex');
const rootCommitment=key=>createHash('sha256').update(DOMAIN+'/root\0').update(key).digest('hex');

function derivation(material,commitment=ROOT_COMMITMENT){
  function derive(label,context){
    const version=material.startsWith('{')?JSON.parse(material).v1:material;
    if(!/^[a-f0-9]{64}$/i.test(version||''))throw failure('PAYMENT_WALLET_ROOT_UNAVAILABLE',503);
    const root=Buffer.from(version,'hex');
    try{
      const actual=rootCommitment(root);
      if(typeof commitment!=='string'||!timingSafeEqual(Buffer.from(actual,'hex'),Buffer.from(
        /^[a-f0-9]{64}$/.test(commitment)?commitment:'0'.repeat(64),'hex')))
        throw failure('PAYMENT_WALLET_ROOT_UNAVAILABLE',503);
      return Buffer.from(hkdfSync('sha256',root,DOMAIN,JSON.stringify([label,context]),32));
    }finally{root.fill(0);}
  }
  return {
    requireRoot(){derive('verify-root','').fill(0);},
    wallet(owner){
      if(!/^[a-f0-9]{64}$/.test(owner))throw failure('INVALID_IDENTITY',401);
      const seed=derive('deposit-ed25519',owner);
      const encoded=Buffer.concat([ED25519_PKCS8,seed]);
      try{
        const key=createPrivateKey({key:encoded,format:'der',type:'pkcs8'});
        const bytes=Buffer.from(createPublicKey(key).export({format:'jwk'}).x,'base64url');
        const address=require('@solana/kit').getBase58Decoder().decode(bytes);
        return {address,secret:Buffer.concat([seed,bytes])};
      }finally{seed.fill(0);encoded.fill(0);}
    },
    signQuote(quote,address){
      const key=derive('quote-hmac','');
      try{return createHmac('sha256',key).update(JSON.stringify([quote,address])).digest('hex');}
      finally{key.fill(0);}
    }
  };
}

module.exports={derivation,rootCommitment};
