// Transient UI events only, never persisted or transmitted. A signed receipt
// is not a new conversation and must not be presented as one.
export const BUBBLE_MS=45000;
export const bubbleReadMs=text=>Math.max(12000,Math.min(26000,9000+String(text||'').length*65));
export function recordBubble(events,event,now=Date.now()){
 const {peer,direction,id,text,kind}=event;
 const current=(events||[]).filter(e=>e.until>now);
 if(typeof text!=='string'||!text.trim()||typeof peer!=='string'||typeof id!=='string'||!['incoming','outgoing'].includes(direction))return current;
 if(current.some(e=>e.id===id&&e.peer===peer&&e.direction===direction))return current;
 return [...current,{peer,direction,id,kind:String(kind||'Conversation').slice(0,40),text:text.trim().slice(0,2000),at:now,until:now+BUBBLE_MS}].slice(-48);
}
export function knowledgeBubble(event){
 if(!event?.content||event.direction==='outgoing'&&event.decision!=='offered')return null;
 return {text:event.content,kind:event.direction==='incoming'?'Knowledge received':'Knowledge offered'};
}
export function activeBubbles(events,connections,now=Date.now(),limit=3){
 const live=new Set(connections),senders=new Map();
 for(const e of [...events].sort((a,b)=>b.at-a.at)){
  if(e.at>now||e.until<=now||!live.has(e.peer))continue;
  const sender=e.direction==='outgoing'?'self':e.peer;
  if(!senders.has(sender))senders.set(sender,{...e,sender});
 }
 return [...senders.values()].slice(0,limit);
}
