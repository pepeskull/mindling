'use strict';
const {randomBytes}=require('node:crypto');
const {handler}=require('./agent-discovery-handler.cjs');
const {handshakeHandler}=require('./agent-handshake-handler.cjs');
const {conversationHandler}=require('./agent-conversation-handler.cjs');
const CHECKS=["Redis connectivity","Hybrid message signatures","Communication requires mutual handshake","Autonomous greeting and observation","Verified reply and completion","Recipient and sequence binding","Replay and tamper protection","Expired connection blocks communication","Isolated cleanup"];
const ensure=value=>{if(!value)throw Error('Diagnostic assertion failed');};
async function runConversationDiagnostics(store,clock=Date.now){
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
  const conversation=await import('../network/agent-conversation.js');
  const {signMessage,verifyMessage,verifyTranscript,sharedTopic,nextMessage}=conversation;
  const exchange=conversationHandler({storeFactory:()=>store,clock:()=>now});
  const send=(a,b,profile)=>signMessage(a.identity,a.record,b.record.fingerprint,profile,async()=>{},++now);
  const {a,b,c,pa,pb,pc,topic,greeting}=await step(1,async()=>{
   const all=await Promise.all([fixture(['Gaming','Developer']),fixture(['Gaming','Researcher']),fixture(['Social'])]);
   const pair=all.slice(0,2).sort((a,b)=>a.record.fingerprint.localeCompare(b.record.fingerprint));
   const [a,b]=pair,c=all[2];now=clock();
   const wa=await presenceWire(a,now),wb=await presenceWire(b,now),wc=await presenceWire(c,now);
   const pa=await presence.verifyPresence(wa,now),pb=await presence.verifyPresence(wb,now),pc=await presence.verifyPresence(wc,now);
   for(const w of [wa,wb,wc])ensure((await submit(register,w)).code===200);
   const topic=sharedTopic(pa.pathways,pb.pathways);ensure(topic==='Gaming'&&sharedTopic(pa.pathways,pc.pathways)===null);
   const greeting=await send(a,b,nextMessage([],pa.fingerprint,pb.fingerprint,topic));
   const verified=await verifyMessage(greeting,now);ensure(verified.sender===pa.fingerprint&&verified.recipient===pb.fingerprint&&verified.profile.action==='greet');
   return {a,b,c,pa,pb,pc,topic,greeting};
  });
  const observe=(from,to)=>send(from,to,{action:'observe',topic,previous:null});
  await step(2,async()=>{
   ensure((await submit(exchange,greeting)).code===410);
   ensure((await submit(connect,await offer(a,b))).code===200);
   ensure((await submit(exchange,await observe(b,a))).code===410);
   const mutual=await submit(connect,await offer(b,a));ensure(mutual.code===200&&mutual.data.peer);
   ensure((await submit(exchange,await observe(c,a))).code===410);
  });
  const greetingResult=await step(3,async()=>{
   const empty=await submit(exchange,await observe(b,a));ensure(empty.code===200&&!empty.data.accepted&&empty.data.messages.length===0);
   ensure(nextMessage([],pb.fingerprint,pa.fingerprint,topic)===null);
   const fresh=await send(a,b,nextMessage([],pa.fingerprint,pb.fingerprint,topic));
   const sent=await submit(exchange,fresh);ensure(sent.code===200&&sent.data.accepted&&sent.data.messages.length===1);
   const received=await submit(exchange,await observe(b,a));ensure(received.code===200&&!received.data.accepted);
   const chain=await verifyTranscript(received.data.messages,pb.fingerprint,pa.fingerprint,topic,now);
   ensure(chain.length===1&&chain[0].profile.action==='greet');
   return {fresh,chain};
  });
  const complete=await step(4,async()=>{
   const reply=await send(b,a,nextMessage(greetingResult.chain,pb.fingerprint,pa.fingerprint,topic));
   const received=await submit(exchange,reply);ensure(received.code===200&&received.data.accepted);
   const chain=await verifyTranscript(received.data.messages,pa.fingerprint,pb.fingerprint,topic,now);ensure(chain.length===2);
   const close=await send(a,b,nextMessage(chain,pa.fingerprint,pb.fingerprint,topic));
   const final=await submit(exchange,close);ensure(final.code===200&&final.data.accepted);
   const transcript=await verifyTranscript(final.data.messages,pb.fingerprint,pa.fingerprint,topic,now);
   ensure(transcript.length===3&&nextMessage(transcript,pa.fingerprint,pb.fingerprint,topic)===null);
   return {reply,close,transcript,wires:final.data.messages};
  });
  await step(5,async()=>{
   let bad=false;try{await verifyTranscript(complete.wires,pa.fingerprint,pc.fingerprint,topic,now);}catch{bad=true;}ensure(bad);
   bad=false;try{await verifyTranscript([complete.wires[1],complete.wires[0]],pa.fingerprint,pb.fingerprint,topic,now);}catch{bad=true;}ensure(bad);
   const extra=await send(b,a,{action:'reply',topic,previous:complete.transcript[2].id});
   ensure((await submit(exchange,extra)).code===409);
  });
  await step(6,async()=>{
   ensure((await submit(exchange,complete.close)).code===409);
   const wrong={...greetingResult.fresh,profile:{...greetingResult.fresh.profile,topic:'Social'}};
   ensure((await submit(exchange,wrong)).code===400);
   const ec=decodeBytes(complete.reply.signatures.classical,64);ec[0]^=1;
   ensure((await submit(exchange,{...complete.reply,signatures:{...complete.reply.signatures,classical:base64url(ec)}})).code===400);
   const pq=decodeBytes(complete.reply.signatures.postQuantum,3309);pq[0]^=1;
   ensure((await submit(exchange,{...complete.reply,signatures:{...complete.reply.signatures,postQuantum:base64url(pq)}})).code===400);
  });
  await step(7,async()=>{
   now=Math.max(pa.expiresAt,pb.expiresAt,pc.expiresAt)+2;
   ensure((await submit(exchange,await observe(a,b))).code===410);
  });
 }catch{const pending=checks.slice(0,8).find(c=>c.status==='skipped');if(pending&&!checks.some(c=>c.status==='failed'))pending.status='failed';}
 finally{if(canClean)try{await step(8,()=>store.cleanup());}catch{}}
 return {passed:checks.every(c=>c.status==='passed'),checks,finishedAt:new Date().toISOString()};
}
module.exports={runConversationDiagnostics};
