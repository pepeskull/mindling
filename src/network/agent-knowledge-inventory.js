// Sandbox-only signed content inventory. A compact 128-bit content ID is a
// deduplication hint, NOT a proof of identity, validity or factual truth.
// All actual memory offers still require the complete hybrid memory seal.
import {sha384} from '../identity/qdna-crypto.js';
import {normalize} from '../learning/text.js';
import {verifyP2P} from './agent-p2p-proof.js';
import {verifiedReviewEvidence} from './agent-review-evidence.js';
const HEX32=/^[a-f0-9]{32}$/;
const MAX_IDS=1000;
export const contentId=async content=>(await sha384('mindling-inventory-v1\n'+normalize(content))).slice(0,32);
export async function inventoryIds(memories){
 const ids=await Promise.all(memories.filter(m=>typeof m.content==='string'&&!m.supersededBy&&m.intelligence?.current!==false).map(m=>contentId(m.content)));
 return [...new Set(ids)].sort().slice(0,MAX_IDS);
}
export function validateInventory(value){
 if(!value||Object.keys(value).join(',')!=='ids'||!Array.isArray(value.ids)||value.ids.length>MAX_IDS||value.ids.some((id,i)=>typeof id!=='string'||!HEX32.test(id)||i>0&&value.ids[i-1]>=id))throw Error('Invalid inventory');
 return value.ids;
}
export class KnowledgeInventory{
 constructor(link){this.link=link;this.generation=link.generation;this.remote=null;this.remoteAt=0;this.sent=null;this.lastCheck=0;this.avoided=new Set();this.cache=new Map();this.reviewKey=null;this.review=[];}
 active(){return this.link.current(this.generation)&&this.link.active();}
 async id(memory){
  if(!memory||typeof memory.content!=='string')return null;
  if(!this.cache.has(memory.content)){if(this.cache.size>=1200)this.cache.clear();this.cache.set(memory.content,await contentId(memory.content));}
  return this.cache.get(memory.content);
 }
 async canOffer(memory){
  if(!this.remote)return false; // wait for inventory before sending proof
  const id=await this.id(memory);if(!id)return false;
  if(!this.remote.has(id))return true;
  if(!this.avoided.has(id)){this.avoided.add(id);this.link.stats.avoided++;}
  return false;
 }
 async tick(){
  const l=this.link,now=Date.now();if(!this.active()||now-this.lastCheck<3000)return;this.lastCheck=now;
  const {state:{mind}}=await l.db.get('gameplay','primary');
  const reviewKey=JSON.stringify((mind.networkReviewEvidence||[]).filter(r=>r.sender===l.peer.fingerprint));
  if(reviewKey!==this.reviewKey){this.review=await verifiedReviewEvidence(mind,l.peer.fingerprint,l.context.fingerprint);this.reviewKey=reviewKey;}
  // Review-only content IDs go only to the original sender; the record
  // never becomes a canonical memory or a propagation candidate.
  const ids=[...new Set((await Promise.all([...mind.memories.filter(m=>!m.supersededBy&&m.intelligence?.current!==false&&(l.scope!=='pilot'||m.source==='PILOT_FIXTURE'&&m.networkShareable===true||m.exchangeOrigin?.scope==='pilot')),...this.review].map(m=>this.id(m)))).filter(Boolean))].sort().slice(0,MAX_IDS);
  const payload=JSON.stringify({ids});if(payload===this.sent)return;
  const wire=await l.proof('inventory',l.peer.fingerprint,payload,this.generation);
  if(!this.active())return;l.send('inventory',wire);this.sent=payload;l.stats.inventories++;
 }
 async receive(wire){
  const l=this.link,p=await verifyP2P(wire,{scope:l.scope||'sandbox',room:l.room,session:l.session,kind:'inventory',sender:l.peer.fingerprint,recipient:l.context.fingerprint});
  if(!this.active()||p.createdAt<=this.remoteAt)return;
  const ids=validateInventory(JSON.parse(p.sdp));this.remote=new Set(ids);this.remoteAt=p.createdAt;l.stats.verified++;l.stats.inventories++;l.onChange();
 }
}
