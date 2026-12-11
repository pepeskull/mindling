// UI-only messages are summaries of actual verified network events.
// Full claims and proofs remain in the existing knowledge/relationship records.
export const BUBBLE_MS=45000;
export const bubbleReadMs=text=>Math.max(8000,Math.min(14000,6500+String(text||'').length*65));
export function memoryLabel(memory){
 const v=memory?.concept||memory?.topic||memory?.category;
 if(typeof v!=='string'||!v.trim()||v.trim()===String(memory?.content||'').trim())return 'a memory';
 return v.replace(/\s+/g,' ').trim().slice(0,72);
}
export function recordBubble(events,event,now=Date.now()){
 const {peer,direction,id,text,kind}=event;
 const current=(events||[]).filter(e=>e.until>now);
 if(typeof text!=='string'||!text.trim()||typeof peer!=='string'||typeof id!=='string'||!['incoming','outgoing'].includes(direction))return current;
 if(current.some(e=>e.id===id&&e.peer===peer&&e.direction===direction))return current;
 return [...current,{peer,direction,id,kind:String(kind||'Conversation').slice(0,40),text:text.trim().slice(0,180),at:now,until:now+BUBBLE_MS}].slice(-48);
}
export function conversationBubble(profile){
 const topic=memoryLabel({topic:profile?.topic});
 const text=({greet:'Interested in '+topic+'?',reply:'Let’s explore '+topic+' together.',close:'Ready to exchange knowledge.'})[profile?.action];
 return text?{text,kind:'Conversation'}:null;
}
export function knowledgeBubble(event){
 if(!event)return null;
 const name=memoryLabel({concept:event.concept,content:event.content});
 if(event.direction==='outgoing'&&event.decision==='offered')return {text:'Sharing: '+name,kind:'Memory offered'};
 if(event.direction==='incoming'&&event.decision==='accepted')return {text:'Learned: '+name,kind:'Memory received'};
 // Duplicates, rejected claims and receipts are not new learned memories.
 return null;
}
export function forwardedBubble(memory,direction,decision){
 if(direction==='incoming'&&decision!=='accepted')return null;
 return {text:(direction==='incoming'?'Learned: ':'Forwarding: ')+memoryLabel(memory),kind:'Forwarded memory'};
}
export function investigationBubble(p){
 const names=(p?.evidence||[p?.left,p?.right]).filter(Boolean).map(memoryLabel).filter(n=>n!=='a memory').slice(0,2);
 const focus=names.length?names.join(' & '):'shared knowledge';
 if(p?.kind==='question')return {text:'Exploring: '+focus,kind:'Investigation'};
 if(['review','reflection'].includes(p?.kind))return {text:'Reviewed: '+focus,kind:'Investigation · unverified'};
 return null;
}
export const bubbleKey=e=>e.peer+'|'+e.direction+'|'+e.id;
export function activeBubbles(events,connections,now=Date.now(),limit=1){
 const live=new Set(connections),seen=new Set(),out=[];
 // Oldest first, at most one visible message across the entire dashboard.
 for(const e of [...events].sort((a,b)=>a.at-b.at)){
  if(e.at>now||e.until<=now||!live.has(e.peer)||seen.has(bubbleKey(e)))continue;
  seen.add(bubbleKey(e));out.push({...e,sender:e.direction==='outgoing'?'self':e.peer});
  if(out.length>=limit)break;
 }
 return out;
}
