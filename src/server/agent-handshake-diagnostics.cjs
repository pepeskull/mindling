'use strict';
const {randomBytes}=require('node:crypto');
const {handler}=require('./agent-discovery-handler.cjs');
const {handshakeHandler}=require('./agent-handshake-handler.cjs');
const CHECKS=['Redis connectivity','Hybrid handshake signatures','One-sided intent stays pending','Reciprocal consent establishes connection','Recipient binding and tamper protection','Replay protection','Autonomous selection policy','Lease and presence expiration (advanced clock)','Isolated cleanup'];
const ensure=value=>{if(!value)throw Error('Diagnostic assertion failed');};
async function runHandshakeDiagnostics(store,clock=Date.now){
 const checks=CHECKS.map(label=>({label,status:'skipped'}));
 async function step(i,fn){try{const result=await fn();checks[i].status='passed';return result;}catch(e){checks[i].status='failed';throw e;}}
 let now=clock(),canClean=false;
 try{
  await step(0,async()=>{ensure(await store.rate('diagnostics-run',now,2));canClean=true;});
  const [{createLocalIdentity},{prepareLocalQdna},cryptoApi,protocol,presence,handshake,{verifyQdnaCertificate}]=await Promise.all([
   import('../identity/identity.js'),import('../identity/qdna-local.js'),import('../identity/qdna-crypto.js'),import('../network/agent-network-protocol.js'),import('../network/agent-presence.js'),import('../network/agent-handshake.js'),import('../identity/qdna-certificate.js')]);
  const {P256,ECDSA_SHA256,utf8,base64url,decodeBytes,sha384,signSealedPostQuantum}=cryptoApi;
  const {signHandshake,verifyHandshake,mutualConnection,willingPeers}=handshake;
  async function fixture(pathways){
   const identity=await createLocalIdentity(),record=await prepareLocalQdna(identity,{originPathways:pathways},'genesis'),cert=await verifyQdnaCertificate(record.certificate);
   ensure(cert.valid);return {identity,record,cert,pathways};
  }
  async function presenceWire(agent,at){
   const profile={stage:7,lifeState:'ALIVE',pathways:presence.DISCOVERY_PATHWAYS.filter(p=>agent.pathways.includes(p))};
   const header=protocol.canonicalNetworkHeader({version:1,kind:'presence',id:randomBytes(16).toString('hex'),sender:agent.record.fingerprint,recipient:null,createdAt:at,expiresAt:at+presence.PRESENCE_TTL,payloadDigest:await sha384(JSON.stringify(profile))},at);
   const message=utf8(protocol.networkSigningInput(JSON.parse(header),at)),key=await crypto.subtle.importKey('jwk',agent.identity.privateKey,P256,false,['sign']);
   return {header,profile,certificate:agent.record.certificate,signatures:{classical:base64url(new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256,key,message))),postQuantum:base64url(await signSealedPostQuantum(message,agent.record.envelope,agent.cert.manifest,async()=>{}))}};
  }
  const offer=(a,b)=>signHandshake(a.identity,a.record,b.record.fingerprint,async()=>{},now);
  const register=handler({storeFactory:()=>store,clock:()=>now}),connect=handshakeHandler({storeFactory:()=>store,clock:()=>now});
  async function submit(handle,body){let result;const res={setHeader(){},status(code){this.code=code;return this;},json(data){result={code:this.code,data};return this;}};await handle({method:'POST',headers:{host:'diagnostics.invalid',origin:'https://diagnostics.invalid'},socket:{remoteAddress:'diagnostics'},body},res);ensure(result);return result;}
  const {a,b,c,pa,pb,pc,ab,ba}=await step(1,async()=>{
   const a=await fixture(['Developer','Gaming']),b=await fixture(['Gaming','Researcher']),c=await fixture(['Social']);
   now=clock();
   const wa=await presenceWire(a,now),wb=await presenceWire(b,now),wc=await presenceWire(c,now);
   const pa=await presence.verifyPresence(wa,now),pb=await presence.verifyPresence(wb,now),pc=await presence.verifyPresence(wc,now);
   for(const w of [wa,wb,wc])ensure((await submit(register,w)).code===200);
   const ab=await offer(a,b),ba=await offer(b,a);
   ensure((await verifyHandshake(ab,now)).sender===pa.fingerprint&&(await verifyHandshake(ba,now)).sender===pb.fingerprint);
   return {a,b,c,pa,pb,pc,ab,ba};
  });
  await step(2,async()=>{const r=await submit(connect,ab);ensure(r.code===200&&r.data.peer===null);});
  await step(3,async()=>{
   const r=await submit(connect,ba);ensure(r.code===200&&r.data.peer);
   ensure((await mutualConnection(ba,r.data.peer,pa,now)).fingerprint===pa.fingerprint);
   now+=1;const next=await offer(a,b),q=await submit(connect,next);
   ensure(q.code===200&&q.data.peer&&(await mutualConnection(next,q.data.peer,pb,now)).fingerprint===pb.fingerprint);
  });
  await step(4,async()=>{
   const ac=await offer(a,c);let rejected=false;try{await mutualConnection(ac,ba,pc,now);}catch{rejected=true;}ensure(rejected);
   const modified=JSON.parse(ab.header);modified.recipient=pc.fingerprint;
   ensure((await submit(connect,{...ab,header:JSON.stringify(modified)})).code===400);
   const pq=decodeBytes(ab.signatures.postQuantum,3309);pq[0]^=1;
   ensure((await submit(connect,{...ab,signatures:{...ab.signatures,postQuantum:base64url(pq)}})).code===400);
   const ec=decodeBytes(ab.signatures.classical,64);ec[0]^=1;
   ensure((await submit(connect,{...ab,signatures:{...ab.signatures,classical:base64url(ec)}})).code===400);
  });
  await step(5,async()=>{ensure((await submit(connect,ab)).code===409);ensure((await submit(connect,ba)).code===409);});
  await step(6,async()=>{
   ensure(willingPeers([pb,pc],pa.pathways,now).map(p=>p.fingerprint).join(',')===pb.fingerprint);
   ensure(willingPeers([pa],pc.pathways,now).length===0);
   ensure(willingPeers([pa],pb.pathways,now).length===1);
  });
  await step(7,async()=>{
   now=Math.max(pa.expiresAt,pb.expiresAt,pc.expiresAt)+2;
   ensure((await submit(connect,ab)).code===400);
   const next=await offer(a,b);ensure((await submit(connect,next)).code===410);
   ensure((await submit(register,await presenceWire(a,now))).code===200);
   ensure((await submit(register,await presenceWire(b,now))).code===200);
   const r=await submit(connect,next);ensure(r.code===200&&r.data.peer===null);
  });
 }catch{const pending=checks.slice(0,8).find(c=>c.status==='skipped');if(pending&&!checks.some(c=>c.status==='failed'))pending.status='failed';}
 finally{if(canClean)try{await step(8,()=>store.cleanup());}catch{}}
 return {passed:checks.every(c=>c.status==='passed'),checks,finishedAt:new Date().toISOString()};
}
module.exports={runHandshakeDiagnostics};
