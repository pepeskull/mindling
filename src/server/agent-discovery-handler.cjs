'use strict';
const {createHash}=require('node:crypto');
const {discoveryStore}=require('./agent-discovery-store.cjs');
const MAX=24576;
function handler({storeFactory=()=>discoveryStore({url:process.env.MINDLING_NETWORK_REDIS_REST_URL,token:process.env.MINDLING_NETWORK_REDIS_REST_TOKEN}),verify=null,clock=Date.now}={}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const fail=(status,code)=>res.status(status).json({error:{code}});
    if(req.method!=='POST')return fail(405,'METHOD_NOT_ALLOWED');
    try{
      if(req.headers.origin&&new URL(req.headers.origin).host!==String(req.headers['x-forwarded-host']||req.headers.host))return fail(403,'ORIGIN_INVALID');
    }catch{return fail(403,'ORIGIN_INVALID');}
    let body;
    try{
      const text=typeof req.body==='string'?req.body:JSON.stringify(req.body??null);
      if(Buffer.byteLength(text)>MAX)return fail(413,'REQUEST_TOO_LARGE');
      body=JSON.parse(text);
      if(!body||typeof body!=='object'||Array.isArray(body))return fail(400,'REQUEST_INVALID');
    }catch{return fail(400,'REQUEST_INVALID');}
    try{
      const store=storeFactory(),now=clock();
      const ip=String(req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim().slice(0,80);
      const key=createHash('sha256').update(ip).digest('hex');
      if(!await store.rate(key,now))return fail(429,'RATE_LIMITED');
      const verifier=verify||(await import('../network/agent-presence.js')).verifyPresence;
      let presence;
      try{presence=await verifier(body,clock());}catch{return fail(400,'PRESENCE_INVALID');}
      const at=clock();
      if(presence.expiresAt<=at)return fail(400,'PRESENCE_EXPIRED');
      const result=await store.register(presence,body,at);
      if(result.status!==200)return fail(result.status,result.status===409?'PRESENCE_REPLAY':'DISCOVERY_BUSY');
      return res.status(200).json({peers:result.peers});
    }catch{return fail(503,'DISCOVERY_UNAVAILABLE');}
  };
}
module.exports={handler};
