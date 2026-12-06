import test from 'node:test';
import assert from 'node:assert/strict';
import {createSandboxAgent} from '../src/network/agent-sandbox-db.js';
import {signExchange,verifyExchange} from '../src/network/agent-knowledge-exchange.js';
import {canonicalMemoryProof} from '../src/identity/qdna-portable-memory.js';
import {verifyMemoryLedger,createMemorySeal,verifyMemorySeal} from '../src/identity/qdna-memory-seal.js';
import {assessKnowledge,receivedMemory,appendReceivedMemory,verifyReceivedOrigin} from '../src/network/agent-knowledge-policy.js';
import {approvedKnowledgeProofs} from '../src/network/agent-knowledge-runtime.js';
const guard=async()=>{};
test('sandbox identity, autonomous exchange, provenance, duplicates and seal',async()=>{
 const [a,b]=await Promise.all([createSandboxAgent(1),createSandboxAgent(2)]);
 assert.notEqual(a.record.fingerprint,b.record.fingerprint);
 const ledger=await verifyMemoryLedger({head:a.head,seals:a.seals},a.record.certificate);
 assert.equal(ledger.count,a.state.mind.memories.length);
 assert.equal(approvedKnowledgeProofs(a.state.mind,ledger,'Gaming','production').length,0);
 const candidates=approvedKnowledgeProofs(a.state.mind,ledger,'Gaming','sandbox');
 assert.ok(candidates.length);
 let offer,wire;
 for(const candidate of candidates){
  const proof=canonicalMemoryProof(candidate.seal,{fingerprint:a.record.fingerprint,mindlingId:a.identity.mindlingId,issuedAt:Date.now()});
  const w=await signExchange({identity:a.identity,record:a.record,recipient:b.record.fingerprint,kind:'memory-offer',profile:{scope:'sandbox',topic:'Gaming',proof},guard});
  const m=await verifyExchange(w,{scope:'sandbox',recipient:b.record.fingerprint});
  if(assessKnowledge(b.state.mind,m)==='accepted'){offer=m;wire=w;break;}
 }
 assert.ok(offer,'seeded peers must have new compatible knowledge');
 await assert.rejects(()=>verifyExchange(wire,{scope:'production'}));
 await assert.rejects(()=>verifyExchange(wire,{scope:'sandbox',recipient:a.record.fingerprint}));
 await assert.rejects(()=>signExchange({identity:a.identity,record:a.record,recipient:b.record.fingerprint,kind:'memory-query',profile:{scope:'production',topic:'Gaming'},guard}));
 const memory=receivedMemory(offer,wire,Date.now());
 assert.equal(memory.intelligence.verification,'unverified-agent-claim');
 appendReceivedMemory(b.state.mind,memory);
 assert.equal(assessKnowledge(b.state.mind,offer),'duplicate');
 const origin=await verifyReceivedOrigin(memory);
 assert.ok(origin.valid&&origin.contentMatches);
 const seal=await createMemorySeal({identity:b.identity,record:b.record,memory,sequence:b.seals.length+1,previous:b.head.hash,classification:'created',assertAuthorized:guard});
 assert.ok((await verifyMemorySeal(seal,memory)).currentMatches);
});
