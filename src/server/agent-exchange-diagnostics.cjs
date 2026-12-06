'use strict';
const {randomBytes}=require('node:crypto');
const {handler}=require('./agent-discovery-handler.cjs');
const {handshakeHandler}=require('./agent-handshake-handler.cjs');
const {conversationHandler}=require('./agent-conversation-handler.cjs');
const {exchangeHandler}=require('./agent-exchange-handler.cjs');
const CHECKS=["Redis connectivity","Hybrid memory offer and proof","Exchange requires completed conversation","Recipient-bound knowledge transport","Autonomous decision and duplicate policy","Local memory seal and origin proof","Signed receipt and replay protection","Scope, tamper and expiry protection","Isolated cleanup"];
const ensure=value=>{if(!value)throw Error('Diagnostic assertion failed');};
const rejects=async fn=>{try{await fn();return false;}catch{return true;}};
async function runExchangeDiagnostics(store,clock=Date.now){
 const checks=CHECKS.map(label=>({label,status:'skipped'}));
 const step=async(i,fn)=>{try{const result=await fn();checks[i].status='passed';return result;}catch(e){checks[i].status='failed';throw e;}};
 let now=clock(),canClean=false;
 try{
  await step(0,async()=>{ensure(await store.rate('diagnostics-run',now,2));canClean=true;});
  const [{createSandboxAgent},cryptoApi,protocol,presence,handshake,conversation,exchange,policy,portable,seals,{verifyQdnaCertificate}]=await Promise.all([
   import('../network/agent-sandbox-db.js'),import('../identity/qdna-crypto.js'),import('../network/agent-network-protocol.js'),
   import('../network/agent-presence.js'),import('../network/agent-handshake.js'),import('../network/agent-conversation.js'),
   import('../network/agent-knowledge-exchange.js'),import('../network/agent-knowledge-policy.js'),import('../identity/qdna-portable-memory.js'),
   import('../identity/qdna-memory-seal.js'),import('../identity/qdna-certificate.js')]);
  const {P256,ECDSA_SHA256,utf8,base64url,sha384,signSealedPostQuantum,decodeBytes}=cryptoApi;
  const [a,b]=await Promise.all([createSandboxAgent(1,{activation:'genesis'}),createSandboxAgent(2,{activation:'genesis'})]);
  const topic='Gaming',scope='production',guard=async()=>{};
  now=clock();
  const sign=(from,to,kind,profile)=>exchange.signExchange({identity:from.identity,record:from.record,recipient:to.record.fingerprint,kind,profile,guard,now:++now});
  const opts={storeFactory:()=>store,clock:()=>now},register=handler(opts),connect=handshakeHandler(opts),talk=conversationHandler(opts),transfer=exchangeHandler(opts);
  async function submit(handle,body){let result;const res={setHeader(){},status(code){this.code=code;return this;},json(data){result={code:this.code,data};return this;}};await handle({method:'POST',headers:{host:'diagnostics.invalid',origin:'https://diagnostics.invalid'},socket:{remoteAddress:'diagnostics'},body},res);ensure(result);return result;}
  async function presenceWire(agent){
   const cert=await verifyQdnaCertificate(agent.record.certificate),profile={stage:7,lifeState:'ALIVE',pathways:presence.DISCOVERY_PATHWAYS.filter(p=>agent.state.mind.pathways.includes(p))};
   const header=protocol.canonicalNetworkHeader({version:1,kind:'presence',id:randomBytes(16).toString('hex'),sender:agent.record.fingerprint,recipient:null,createdAt:now,expiresAt:now+presence.PRESENCE_TTL,payloadDigest:await sha384(JSON.stringify(profile))},now);
   const bytes=utf8(protocol.networkSigningInput(JSON.parse(header),now)),key=await crypto.subtle.importKey('jwk',agent.identity.privateKey,P256,false,['sign']);
   return {header,profile,certificate:agent.record.certificate,signatures:{classical:base64url(new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256,key,bytes))),postQuantum:base64url(await signSealedPostQuantum(bytes,agent.record.envelope,cert.manifest,guard))}};
  }
  const {wire,offer}=await step(1,async()=>{
   let chosen;
   for(const seal of a.seals){
    const proof=portable.canonicalMemoryProof(seal,{fingerprint:a.record.fingerprint,mindlingId:a.identity.mindlingId,issuedAt:now});
    const w=await sign(a,b,'memory-offer',{scope,topic,proof}),m=await exchange.verifyExchange(w,{scope,recipient:b.record.fingerprint,now});
    if(policy.assessKnowledge(b.state.mind,m)==='accepted'){chosen={wire:w,offer:m};break;}
   }
   ensure(chosen);return chosen;
  });
  const query=(from,to)=>sign(from,to,'memory-query',{scope,topic});
  await step(2,async()=>{
   ensure((await submit(register,await presenceWire(a))).code===200);
   ensure((await submit(register,await presenceWire(b))).code===200);
   ensure((await submit(transfer,await query(a,b))).code===410);
   ensure((await submit(connect,await handshake.signHandshake(a.identity,a.record,b.record.fingerprint,guard,++now))).code===200);
   const mutual=await submit(connect,await handshake.signHandshake(b.identity,b.record,a.record.fingerprint,guard,++now));ensure(mutual.code===200&&mutual.data.peer);
   ensure((await submit(transfer,await query(a,b))).code===410);
   const pair=[a,b].sort((x,y)=>x.record.fingerprint<y.record.fingerprint?-1:1);let messages=[];
   for(let i=0;i<3;i++){const from=pair[i%2],to=pair[1-i%2],profile=conversation.nextMessage(messages,from.record.fingerprint,to.record.fingerprint,topic);
    const m=await conversation.signMessage(from.identity,from.record,to.record.fingerprint,profile,guard,++now),r=await submit(talk,m);ensure(r.code===200&&r.data.accepted);
    messages=await conversation.verifyTranscript(r.data.messages,a.record.fingerprint,b.record.fingerprint,topic,now);
   }
   ensure(messages.length===3);
  });
  await step(3,async()=>{
   ensure((await submit(transfer,wire)).code===200);
   const r=await submit(transfer,await query(b,a));ensure(r.code===200&&r.data.messages.length===1);
   const m=await exchange.verifyExchange(r.data.messages[0],{scope,recipient:b.record.fingerprint,now});ensure(m.id===offer.id);
   ensure(await rejects(()=>exchange.verifyExchange(wire,{scope,recipient:a.record.fingerprint,now})));
  });
  let memory;
  await step(4,async()=>{
   ensure(policy.assessKnowledge(b.state.mind,offer)==='accepted');
   memory=policy.receivedMemory(offer,wire,now);
   ensure(memory.id!==offer.profile.proof.payload.memoryId&&memory.intelligence.verification==='unverified-agent-claim');
   const conflict={...b.state.mind,memories:[...b.state.mind.memories,{id:'conflict',concept:memory.concept,content:'A distinct claim about this concept.'}]};
   ensure(policy.assessKnowledge(conflict,offer)==='deferred');
   policy.appendReceivedMemory(b.state.mind,memory);
   ensure(policy.assessKnowledge(b.state.mind,offer)==='duplicate');
  });
  await step(5,async()=>{
   const ledger=await seals.verifyMemoryLedger({head:b.head,seals:b.seals},b.record.certificate);
   const seal=await seals.createMemorySeal({identity:b.identity,record:b.record,memory,sequence:ledger.count+1,previous:ledger.hash,classification:'created',assertAuthorized:guard});
   ensure((await seals.verifyMemorySeal(seal,memory)).currentMatches);
   const origin=await policy.verifyReceivedOrigin(memory);ensure(origin.valid&&origin.contentMatches);
  });
  await step(6,async()=>{
   const p={scope,topic,offerId:offer.id,proofHash:offer.profile.proof.hash,decision:'accepted'};
   const bad=await sign(b,a,'memory-receipt',{...p,offerId:'0'.repeat(32)});
   ensure((await submit(transfer,bad)).code===409);
   const receipt=await sign(b,a,'memory-receipt',p);
   ensure((await submit(transfer,receipt)).code===200);
   const q=await query(a,b),r=await submit(transfer,q);ensure(r.code===200&&r.data.messages.length===1);
   const received=await exchange.verifyExchange(r.data.messages[0],{scope,recipient:a.record.fingerprint,now});ensure(received.profile.offerId===offer.id&&received.profile.decision==='accepted');
   ensure((await submit(transfer,q)).code===409);
  });
  await step(7,async()=>{
   ensure(await rejects(()=>exchange.verifyExchange(wire,{scope:'sandbox',now})));
   const bytes=decodeBytes(wire.signatures.postQuantum,3309);bytes[0]^=1;
   ensure((await submit(transfer,{...wire,signatures:{...wire.signatures,postQuantum:base64url(bytes)}})).code===400);
   const isolated=await createSandboxAgent(3);
   const sandbox=await exchange.signExchange({identity:isolated.identity,record:isolated.record,recipient:b.record.fingerprint,kind:'memory-query',profile:{scope:'sandbox',topic},guard,now:++now});
   ensure((await submit(transfer,sandbox)).code===400);
   now+=300001;ensure((await submit(transfer,wire)).code===400);ensure((await submit(transfer,await query(a,b))).code===410);
  });
 }catch{const pending=checks.slice(0,8).find(c=>c.status==='skipped');if(pending&&!checks.some(c=>c.status==='failed'))pending.status='failed';}
 finally{if(canClean)try{await step(8,()=>store.cleanup());}catch{}}
 return {passed:checks.every(c=>c.status==='passed'),checks,finishedAt:new Date().toISOString()};
}
module.exports={runExchangeDiagnostics};
