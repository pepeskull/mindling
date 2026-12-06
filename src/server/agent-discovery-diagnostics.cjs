'use strict';
const {randomBytes,createHash,timingSafeEqual}=require('node:crypto');
const {discoveryStore}=require('./agent-discovery-store.cjs');
const {handler}=require('./agent-discovery-handler.cjs');
const {runHandshakeDiagnostics}=require('./agent-handshake-diagnostics.cjs');
const {runConversationDiagnostics}=require('./agent-conversation-diagnostics.cjs');
const {runExchangeDiagnostics}=require('./agent-exchange-diagnostics.cjs');
const CHECKS=['Redis connectivity','Hybrid signature verification','Local eligibility guards','Agent registration','Mutual discovery','Replay and tamper protection','Presence expiration (advanced test clock)','Public data only','Test registry cleanup'];
const ensure=value=>{if(!value)throw Error('Diagnostic assertion failed');};
const hash=value=>createHash('sha256').update(value).digest();
function authorized(header,secret){
 return typeof secret==='string'&&secret.length>=10&&typeof header==='string'&&header.length<=1024&&header.startsWith('Bearer ')&&timingSafeEqual(hash(header.slice(7)),hash(secret));
}
async function runDiagnostics(store,clock=Date.now){
 const checks=CHECKS.map(label=>({label,status:'skipped'}));
 async function step(index,fn){try{const result=await fn();checks[index].status='passed';return result;}catch(error){checks[index].status='failed';throw error;}}
 let now=clock(),canClean=false;
 try{
  await step(0,async()=>{ensure(await store.rate('diagnostics-run',now,2));canClean=true;});
  const [{createLocalIdentity},{prepareLocalQdna},cryptoApi,protocol,presence,runtime,{verifyQdnaCertificate}]=await Promise.all([
   import('../identity/identity.js'),import('../identity/qdna-local.js'),import('../identity/qdna-crypto.js'),import('../network/agent-network-protocol.js'),import('../network/agent-presence.js'),import('../network/agent-network-runtime.js'),import('../identity/qdna-certificate.js')]);
  const {P256,ECDSA_SHA256,utf8,base64url,decodeBytes,sha384,signSealedPostQuantum}=cryptoApi;
  async function fixture(pathways){
   const identity=await createLocalIdentity();
   const record=await prepareLocalQdna(identity,{originPathways:pathways},'genesis');
   const cert=await verifyQdnaCertificate(record.certificate);ensure(cert.valid);
   return {identity,record,cert,pathways};
  }
  async function wire(agent,at){
   const profile={stage:7,lifeState:'ALIVE',pathways:presence.DISCOVERY_PATHWAYS.filter(p=>agent.pathways.includes(p))};
   const header=protocol.canonicalNetworkHeader({version:1,kind:'presence',id:randomBytes(16).toString('hex'),sender:agent.record.fingerprint,recipient:null,createdAt:at,expiresAt:at+presence.PRESENCE_TTL,payloadDigest:await sha384(JSON.stringify(profile))},at);
   const message=utf8(protocol.networkSigningInput(JSON.parse(header),at));
   const key=await crypto.subtle.importKey('jwk',agent.identity.privateKey,P256,false,['sign']);
   const classical=base64url(new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256,key,message)));
   const postQuantum=base64url(await signSealedPostQuantum(message,agent.record.envelope,agent.cert.manifest,async()=>{}));
   return {header,profile,certificate:agent.record.certificate,signatures:{classical,postQuantum}};
  }
  const {a,b,wa,wb,pa,pb}=await step(1,async()=>{
   const a=await fixture(['Developer','Gaming']),b=await fixture(['Gaming','Researcher']);
   ensure(a.record.fingerprint!==b.record.fingerprint);
   now=clock();
   const wa=await wire(a,now),wb=await wire(b,now);
   const pa=await presence.verifyPresence(wa,now),pb=await presence.verifyPresence(wb,now);
   ensure(pa.id===a.identity.mindlingId&&pb.id===b.identity.mindlingId&&pa.fingerprint!==pb.fingerprint);
   return {a,b,wa,wb,pa,pb};
  });
  await step(2,async()=>{
   const mind={id:a.identity.mindlingId,stage:7,life:{lifeState:'ALIVE'}},identity={id:mind.id,state:'verified',result:a.cert};
   ensure(runtime.localNetworkStatus(mind,identity,true).context?.fingerprint===pa.fingerprint);
   ensure(!runtime.localNetworkStatus({...mind,stage:6},identity,true).context);
   ensure(!runtime.localNetworkStatus({...mind,life:{lifeState:'DECEASED'}},identity,true).context);
   ensure(!runtime.localNetworkStatus(mind,identity,false).context);
   ensure(!runtime.localNetworkStatus(mind,{...identity,state:'error'},true).context);
  });
  // Production handler, actual isolated Redis; request/response transport is in-process.
  const handle=handler({storeFactory:()=>store,clock:()=>now});
  async function submit(body){
   let response;
   const res={setHeader(){},status(code){this.code=code;return this;},json(data){response={code:this.code,data};return this;}};
   await handle({method:'POST',headers:{host:'diagnostics.invalid',origin:'https://diagnostics.invalid'},socket:{remoteAddress:'diagnostics'},body},res);
   ensure(response);return response;
  }
  await step(3,async()=>{const result=await submit(wa);ensure(result.code===200&&Array.isArray(result.data.peers)&&result.data.peers.length===0);});
  await step(4,async()=>{
   const resultB=await submit(wb);ensure(resultB.code===200&&resultB.data.peers.length===1);
   const foundA=await presence.verifyPresence(resultB.data.peers[0],now);ensure(foundA.fingerprint===pa.fingerprint);
   now+=1;
   const resultA=await submit(await wire(a,now));ensure(resultA.code===200&&resultA.data.peers.length===1);
   const foundB=await presence.verifyPresence(resultA.data.peers[0],now);
   const ranked=presence.rankDiscovered([foundB,foundA,foundB],{fingerprint:pa.fingerprint,pathways:pa.pathways},now);
   ensure(ranked.length===1&&ranked[0].fingerprint===pb.fingerprint&&ranked[0].shared.join(',')==='Gaming');
  });
  await step(5,async()=>{
   ensure((await submit(wb)).code===409);
   function flip(value,length){const bytes=decodeBytes(value,length);bytes[0]^=1;return base64url(bytes);}
   ensure((await submit({...wb,profile:{...wb.profile,pathways:['Social']}})).code===400);
   ensure((await submit({...wb,signatures:{...wb.signatures,classical:flip(wb.signatures.classical,64)}})).code===400);
   ensure((await submit({...wb,signatures:{...wb.signatures,postQuantum:flip(wb.signatures.postQuantum,3309)}})).code===400);
  });
  await step(6,async()=>{
   now=Math.max(pa.expiresAt,pb.expiresAt)+2;
   ensure((await submit(wb)).code===400);
   const fresh=await submit(await wire(b,now));ensure(fresh.code===200&&fresh.data.peers.length===0);
  });
  await step(7,async()=>{
   for(const value of [wa,wb]){
    ensure(Object.keys(value).sort().join(',')==='certificate,header,profile,signatures');
    ensure(Object.keys(value.profile).sort().join(',')==='lifeState,pathways,stage');
    const text=JSON.stringify(value);
    ensure(!text.includes(a.identity.privateKey.d)&&!text.includes(b.identity.privateKey.d)&&!/"(?:privateKey|secretKey|wallet|memories|name|envelope|originSalt|ciphertext)"\s*:/.test(text));
   }
  });
 }catch{
  const pending=checks.slice(0,8).find(item=>item.status==='skipped');
  if(pending&&!checks.some(item=>item.status==='failed'))pending.status='failed';
 }finally{
  if(canClean)try{await step(8,()=>store.cleanup());}catch{}
 }
 return {passed:checks.every(item=>item.status==='passed'),checks,finishedAt:new Date().toISOString()};
}
function diagnosticsHandler({secret=()=>process.env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN,storeFactory=run=>discoveryStore({url:process.env.MINDLING_NETWORK_REDIS_REST_URL,token:process.env.MINDLING_NETWORK_REDIS_REST_TOKEN,diagnosticRun:run})}={}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='POST')return res.status(405).json({error:'METHOD_NOT_ALLOWED'});
  const configured=secret();
  if(typeof configured!=='string'||configured.length<10)return res.status(401).json({error:'DIAGNOSTICS_AUTH_REQUIRED'});
  try{
   const store=storeFactory(randomBytes(16).toString('hex'));
   // Count every attempt before comparing credentials, including successful ones.
   // Shared Redis counters work across serverless instances. Use the same
   // Vercel client-IP source as production discovery; no arbitrary XFF input.
   const ip=String(req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim().slice(0,80);
   const now=Date.now(),key='diagnostics-auth:'+hash(ip).toString('hex');
   if(!await store.rate(key,now,5)){
    res.setHeader('Retry-After',String(Math.ceil((60000-now%60000)/1000)));
    return res.status(429).json({error:'DIAGNOSTICS_RATE_LIMITED'});
   }
   if(!authorized(req.headers.authorization,configured))return res.status(401).json({error:'DIAGNOSTICS_AUTH_REQUIRED'});
   let body;try{body=typeof req.body==='string'?JSON.parse(req.body):req.body??{};}catch{return res.status(400).json({error:'INVALID_TEST_MODE'});}
   if(!body||typeof body!=='object'||!['discovery','handshake','conversation','exchange'].includes(body.mode??'discovery'))return res.status(400).json({error:'INVALID_TEST_MODE'});
   return res.status(200).json(await (body.mode==='exchange'?runExchangeDiagnostics(store):body.mode==='conversation'?runConversationDiagnostics(store):body.mode==='handshake'?runHandshakeDiagnostics(store):runDiagnostics(store)));
  }
  catch{return res.status(503).json({error:'DIAGNOSTICS_UNAVAILABLE'});}
 };
}
module.exports={diagnosticsHandler,runDiagnostics,authorized};
