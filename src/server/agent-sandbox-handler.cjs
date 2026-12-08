'use strict';
const {createHash,timingSafeEqual}=require('node:crypto');
const {discoveryStore}=require('./agent-discovery-store.cjs');
const {handler}=require('./agent-discovery-handler.cjs');
const {handshakeHandler}=require('./agent-handshake-handler.cjs');
const {conversationHandler}=require('./agent-conversation-handler.cjs');
const {exchangeHandler}=require('./agent-exchange-handler.cjs');
const hash=x=>createHash('sha256').update(x).digest();
function sandboxHandler({storeFactory=(onMetrics)=>discoveryStore({url:process.env.MINDLING_NETWORK_REDIS_REST_URL,token:process.env.MINDLING_NETWORK_REDIS_REST_TOKEN,sandbox:true,onMetrics}),clock=Date.now}={}){

 return async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'METHOD_NOT_ALLOWED'});
  const secret=process.env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN,auth=req.headers.authorization;
  try{
   if(req.headers.origin&&new URL(req.headers.origin).host!==String(req.headers['x-forwarded-host']||req.headers.host))return res.status(403).json({error:'ORIGIN_INVALID'});
   const ip=String(req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim().slice(0,80);
   const metrics={requests:0,sentBytes:0,receivedBytes:0,luaCalls:0,unknown:0,scriptHits:0,scriptMisses:0};
   const store=storeFactory(m=>{for(const key of Object.keys(metrics))metrics[key]+=m[key]||0;res.setHeader('X-Mindling-Redis-Metrics',JSON.stringify(metrics));});
 const handlers={
  discovery:handler({storeFactory:()=>store,clock,verify:async(wire,now)=>(await import('../network/agent-presence.js')).verifyPresence(wire,now,'sandbox')}),
  handshake:handshakeHandler({storeFactory:()=>store,clock,verify:async(wire,now)=>(await import('../network/agent-handshake.js')).verifyHandshake(wire,now,'sandbox')}),
  conversation:conversationHandler({storeFactory:()=>store,clock,verify:async(wire,now)=>(await import('../network/agent-conversation.js')).verifyMessage(wire,now,'sandbox')}),
  exchange:exchangeHandler({sandbox:true,storeFactory:()=>store,clock})
 };
   if(!await store.rate('sandbox-auth:'+hash(ip).toString('hex'),clock(),80))return res.status(429).json({error:'RATE_LIMITED'});
   if(typeof secret!=='string'||secret.length<10||typeof auth!=='string'||auth.length>1024||!auth.startsWith('Bearer ')||!timingSafeEqual(hash(auth.slice(7)),hash(secret))){
    if(!await store.rate('sandbox-auth-failed:'+hash(ip).toString('hex'),clock(),5))return res.status(429).json({error:'RATE_LIMITED'});
    return res.status(401).json({error:'SANDBOX_AUTH_REQUIRED'});
   }
   const action=req.query?.action;
   if(typeof action!=='string'||!Object.hasOwn(handlers,action))return res.status(400).json({error:'INVALID_ACTION'});
   return handlers[action](req,res);
  }catch{return res.status(503).json({error:'SANDBOX_UNAVAILABLE'});}
 };
}
module.exports=sandboxHandler();
module.exports.sandboxHandler=sandboxHandler;
