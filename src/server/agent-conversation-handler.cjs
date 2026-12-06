'use strict';
const {createHash}=require('node:crypto');
const {discoveryStore}=require('./agent-discovery-store.cjs');
function conversationHandler({storeFactory=()=>discoveryStore({url:process.env.MINDLING_NETWORK_REDIS_REST_URL,token:process.env.MINDLING_NETWORK_REDIS_REST_TOKEN}),verify=null,clock=Date.now}={}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const fail=(status,code)=>res.status(status).json({error:{code}});
  if(req.method!=='POST')return fail(405,'METHOD_NOT_ALLOWED');
  try{if(req.headers.origin&&new URL(req.headers.origin).host!==String(req.headers['x-forwarded-host']||req.headers.host))return fail(403,'ORIGIN_INVALID');}catch{return fail(403,'ORIGIN_INVALID');}
  let body;try{const text=typeof req.body==='string'?req.body:JSON.stringify(req.body??null);if(Buffer.byteLength(text)>24576)return fail(413,'REQUEST_TOO_LARGE');body=JSON.parse(text);}catch{return fail(400,'REQUEST_INVALID');}
  try{
   const store=storeFactory(),ip=String(req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim().slice(0,80);
   if(!await store.rate('conversation:'+createHash('sha256').update(ip).digest('hex'),clock(),40))return fail(429,'RATE_LIMITED');
   const verifier=verify||(await import('../network/agent-conversation.js')).verifyMessage;
   let message;try{message=await verifier(body,clock());}catch{return fail(400,'MESSAGE_INVALID');}
   const now=clock();if(message.expiresAt<=now)return fail(400,'MESSAGE_EXPIRED');
   const result=await store.conversation(message,body,now);
   if(result.status!==200)return fail(result.status,result.status===410?'CONNECTION_EXPIRED':'MESSAGE_CONFLICT');
   return res.status(200).json({accepted:result.accepted,messages:result.messages});
  }catch{return fail(503,'CONVERSATION_UNAVAILABLE');}
 };
}
module.exports={conversationHandler};
