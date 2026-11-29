'use strict';

const {redisStore,failure}=require('./store.cjs');
const {authority,sha256}=require('./identity.cjs');
const {payments,encryption,depositWallets}=require('./payments.cjs');
const {derivation}=require('./derivation.cjs');

const PAYMENT='/api/mindling/energy';
const clientKey=(req,prefix)=>{
  const ip=String(req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim().slice(0,80);
  return prefix+':'+sha256(ip);
};

function parse(req) {
  if(req.method!=='POST')throw failure('METHOD_NOT_ALLOWED',405);
  const text=typeof req.body==='string'?req.body:JSON.stringify(req.body??null);
  if(Buffer.byteLength(text)>8192)throw failure('REQUEST_TOO_LARGE',413);
  try {
    const body=JSON.parse(text);
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.hasOwn(body,'cluster')||Object.hasOwn(body,'network'))throw Error();
    return body;
  }catch{throw failure('REQUEST_INVALID',400);}
}

function checkOrigin(req) {
  if(!req.headers.origin)return;
  try {
    if(new URL(req.headers.origin).host===String(req.headers['x-forwarded-host']||req.headers.host))return;
  }catch{}
  throw failure('ORIGIN_INVALID',403);
}

function safeCode(error) {
  return Number.isInteger(error?.status)&&error.status>=400&&error.status<=599&&
    /^[A-Z_]{1,60}$/.test(error.code||'')?error.code:null;
}

function runtimeFor(env=process.env,{commitment,rpc}={}) {
  if(!env.UPSTASH_REDIS_REST_URL?.startsWith('https://')||!env.UPSTASH_REDIS_REST_TOKEN)
    throw failure('PAYMENT_STORAGE_UNCONFIGURED',503);
  let keys;
  try{
    keys=encryption(env.ENCRYPTION_KEY);
  }catch{throw failure('ENCRYPTION_UNAVAILABLE',503);}
  const store=redisStore({url:env.UPSTASH_REDIS_REST_URL,token:env.UPSTASH_REDIS_REST_TOKEN});
  const auth=authority(store);
  const derived=derivation(env.ENCRYPTION_KEY,commitment);
  const deposit=depositWallets(store,keys,derived);
  let payment;
  return {store,auth,deposit,payment(){
    if(payment)return payment;
    if(!env.HELIUS_API_KEY)throw failure('PAYMENT_RPC_UNCONFIGURED',503);
    if(!env.MIND_TOKEN_MINT)throw failure('PAYMENT_MINT_UNCONFIGURED',503);
    if(!env.WALLET_PRIVATE_KEY)throw failure('PAYMENT_TREASURY_UNCONFIGURED',503);
    const {solanaAdapter}=require('./solana.cjs');
    try {
      const chain=solanaAdapter({apiKey:env.HELIUS_API_KEY,mintAddress:env.MIND_TOKEN_MINT,walletSecret:env.WALLET_PRIVATE_KEY,rpc});
      payment=payments(store,chain,derived,{deposit});
      return payment;
    }catch(error){throw safeCode(error)?error:failure('PAYMENT_CONFIGURATION_INVALID',503);}
  }};
}

function paymentHandler(options={}) {
  return async(req,res)=>{
    try{
      const body=parse(req);
      checkOrigin(req);
      res.setHeader('Cache-Control','no-store');
      const allowed={ 'payment-wallet':['action','address'],
        'payment-open':['action','address','id','recoverOnly'],'payment-check':['action','id'] };
      if(typeof body.action!=='string'||!Object.hasOwn(allowed,body.action)||Object.keys(body).some(key=>!allowed[body.action].includes(key)))
        throw failure('REQUEST_INVALID',400);
      const runtime=await (options.runtime||runtimeFor)();
      const {auth,deposit}=runtime;
      const {fingerprint}=await auth.verify(req.headers,PAYMENT,body,clientKey(req,'authenticated'));
      if(body.action==='payment-wallet')return res.status(200).json({wallet:await deposit.ensure(fingerprint,body.address)});
      if(body.action==='payment-check'){
        return res.status(200).json(await runtime.payment().check(fingerprint,body.id));
      }
      const localOrigin=req.headers.origin;
      if(typeof localOrigin!=='string'||!localOrigin.startsWith('https://'))throw failure('PAYMENT_HTTPS_REQUIRED',400);
      const session=await runtime.payment().open(fingerprint,{recoverOnly:body.recoverOnly===true,
        recoveryId:body.id,expectedAddress:body.address});
      return res.status(200).json({session});
    }catch(error){
      const code=safeCode(error);
      if(!res.writableEnded&&!res.destroyed)return res.status(code?error.status:503).json({error:{code:code||'PAYMENT_UNAVAILABLE'}});
    }
  };
}

module.exports={paymentHandler,runtimeFor};
