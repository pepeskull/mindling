'use strict';
const {createHash,timingSafeEqual}=require('node:crypto');
const {discoveryStore}=require('./agent-discovery-store.cjs');
const hash=x=>createHash('sha256').update(x).digest();
function exchangeHandler({sandbox=false,storeFactory=()=>discoveryStore({url:process.env.MINDLING_NETWORK_REDIS_REST_URL,token:process.env.MINDLING_NETWORK_REDIS_REST_TOKEN,sandbox}),clock=Date.now,verify=null}={}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const fail=(status,code)=>res.status(status).json({error:{code}});
  if(req.method!=='POST')return fail(405,'METHOD_NOT_ALLOWED');
  try{
   if(req.headers.origin&&new URL(req.headers.origin).host!==String(req.headers['x-forwarded-host']||req.headers.host))return fail(403,'ORIGIN_INVALID');
   const store=storeFactory();
   const ip=String(req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim().slice(0,80);
   if(!await store.rate('exchange:'+hash(ip).toString('hex'),clock(),40))return fail(429,'RATE_LIMITED');
   if(sandbox){
    const secret=process.env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN,auth=req.headers.authorization;
    if(typeof secret!=='string'||secret.length<10||typeof auth!=='string'||auth.length>1024||!auth.startsWith('Bearer ')||!timingSafeEqual(hash(auth.slice(7)),hash(secret)))return fail(401,'SANDBOX_AUTH_REQUIRED');
   }
   const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body??null);
   if(Buffer.byteLength(raw)>65536)return fail(413,'REQUEST_TOO_LARGE');
   let wire,message;
   try{
    wire=JSON.parse(raw);
    const verifier=verify||(await import('../network/agent-knowledge-exchange.js')).verifyExchange;
    message=await verifier(wire,{scope:sandbox?'sandbox':'production',now:clock()});
   }catch{return fail(400,'EXCHANGE_INVALID');}
   const result=await store.exchange(message,wire,clock());
   if(result.status!==200)return fail(result.status,'EXCHANGE_UNAVAILABLE');
   return res.status(200).json({messages:result.messages});
  }catch{return fail(503,'EXCHANGE_UNAVAILABLE');}
 };
}
module.exports={exchangeHandler};
