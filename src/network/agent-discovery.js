import {recordBubble,knowledgeBubble,conversationBubble} from './live-network-events.js';
import {makePresence,verifyPresence,rankDiscovered,MAX_PEERS,MAX_PRESENCE_BYTES} from './agent-presence.js';

import {willingPeers,makeHandshake,mutualConnection} from './agent-handshake.js';

import {runKnowledgeExchange} from './agent-knowledge-runtime.js';
import {sharedTopic,nextMessage,makeMessage,verifyTranscript,messageText} from './agent-conversation.js';

import {RequestBudget,selectNetworkSchedule,RENDEZVOUS_WINDOW_MS} from './agent-network-schedule.js';
export class AgentDiscovery {
  constructor(db,onChange,{fetcher=globalThis.fetch,visible=()=>!document.hidden,make=makePresence,verify=verifyPresence,clock=Date.now,scope='production',onKnowledge=()=>{}}={}){
    this.scope=scope;this.onKnowledge=onKnowledge;this.db=db;this.onChange=onChange;this.visible=visible;
    this.activeMs=scope==='sandbox'?20000:60000;this.localWorkKey=null;this.budget=new RequestBudget();this.mode='disconnected';this.nextWake=0;this.quiet=0;this.cycles=0;this.activeUntil=0;this.skippedConversations=0;this.reusedHandshakes=0;this.skippedOffers=0;
    this.fetcher=(url,options)=>{if(!this.context||!this.visible()||options?.signal?.aborted)throw Error('Network inactive');if(!this.budget.take(this.clock()))throw Error('Local network budget reached');return fetcher(url,options);};
    this.make=make;this.verify=verify;this.clock=clock;
    this.context=null;this.generation=0;this.timer=null;this.expiryTimer=null;this.controller=null;
    this.state='idle';this.peers=[];this.connections=[];this.willing=[];this.conversations=new Map();this.traffic=[];this.bubbleTraffic=[];this.knowledgeStatus='idle';
  }
  sync(context,localWorkKey=null){
    const next=this.visible()&&context?context:null;
    if(next?.id===this.context?.id&&next?.fingerprint===this.context?.fingerprint){
      const changed=next&&localWorkKey!==null&&this.localWorkKey!==localWorkKey;
      this.localWorkKey=localWorkKey;
      if(changed&&['idle','dormant'].includes(this.mode)&&!this.controller&&!this.budget.availableAt(this.clock())){clearTimeout(this.timer);void this.poll();}
      return;
    }
    this.stop();
    if(next){this.context=next;this.localWorkKey=localWorkKey;this.quiet=0;this.cycles=0;this.activeUntil=this.clock()+RENDEZVOUS_WINDOW_MS;this.mode='active';void this.poll();}
  }
  publish(state,peers=[],connections=this.connections){
    this.state=state;this.peers=peers.filter(p=>p.expiresAt>this.clock());
    const active=new Set(this.peers.map(p=>p.fingerprint));
    this.connections=connections.filter(p=>active.has(p.fingerprint)&&p.expiresAt>this.clock());
    const linked=new Set(this.connections.map(p=>p.fingerprint));
    for(const [fp,messages] of this.conversations)if(!linked.has(fp)||messages.some(m=>m.expiresAt<=this.clock()))this.conversations.delete(fp);
    this.traffic=this.traffic.filter(e=>linked.has(e.peer)&&e.until>this.clock());
    clearTimeout(this.expiryTimer);
    if(this.peers.length){
      const expiry=Math.min(...[...this.peers,...this.connections,...[...this.conversations.values()].flat()].map(p=>p.expiresAt));
      this.expiryTimer=setTimeout(()=>this.publish(this.state,this.peers),Math.max(1,expiry-this.clock()+1));
    }
    this.onChange();
  }
  stop(){
    this.mode='disconnected';this.nextWake=0;this.generation++;clearTimeout(this.timer);clearTimeout(this.expiryTimer);this.controller?.abort();this.controller=null;this.context=null;this.willing=[];this.connections=[];this.conversations.clear();this.traffic=[];this.bubbleTraffic=[];this.knowledgeStatus='idle';
    if(this.state!=='idle'||this.peers.length)this.publish('idle');
  }
  async converse(context,connection,peer,ownPathways,controller,current){
    if(!peer)return {work:false,failed:false};
    const topic=sharedTopic(ownPathways,peer.pathways,this.scope);
    if(!topic)return {work:false,failed:false};
    const active=()=>current()&&!controller.signal.aborted&&this.connections.some(p=>p.fingerprint===peer.fingerprint&&p.expiresAt>this.clock());
    const submit=async profile=>{
      if(!active())throw Error('Conversation unavailable');
      const wire=await makeMessage(this.db,context,connection,peer,profile,active,this.scope);
      if(!active())throw Error('Conversation canceled');
      const res=await this.fetcher('/api/mindling/conversation',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',signal:controller.signal,body:JSON.stringify(wire)});
      if(!res.ok)throw Error('Conversation unavailable');
      const raw=await res.text();
      if(raw.length>MAX_PRESENCE_BYTES*3+1024)throw Error('Conversation response too large');
      const data=JSON.parse(raw),messages=await verifyTranscript(data.messages,context.fingerprint,peer.fingerprint,topic,this.clock(),this.scope);
      const id=JSON.parse(wire.header).id;
      if(profile.action==='observe'?data.accepted!==false:data.accepted!==true||!messages.some(m=>m.id===id))throw Error('Conversation acknowledgement invalid');
      if(!active())throw Error('Conversation canceled');
      const prior=new Set((this.conversations.get(peer.fingerprint)||[]).map(m=>m.id));
      for(const m of messages)if(!prior.has(m.id)){const direction=m.sender===context.fingerprint?'outgoing':'incoming';this.traffic.push({peer:peer.fingerprint,direction,id:m.id,at:this.clock(),until:this.clock()+1400});const detail=conversationBubble(m.profile);if(detail)this.bubbleTraffic=recordBubble(this.bubbleTraffic,{peer:peer.fingerprint,direction,id:m.id,...detail},this.clock());}
      this.traffic=this.traffic.slice(-18);
      this.conversations.set(peer.fingerprint,messages);
      return messages;
    };
    try{
      const cached=this.conversations.get(peer.fingerprint);
      const completed=cached?.length===3&&cached.every(m=>m.expiresAt>this.clock()&&m.profile.topic===topic);
      if(completed)this.skippedConversations++;
      const messages=completed?cached:await submit({action:'observe',topic,previous:null});
      const next=nextMessage(messages,context.fingerprint,peer.fingerprint,topic);
      const final=next&&active()?await submit(next):messages;
      if(final.length===3&&active()){
        try{
          this.knowledgeStatus='exchanging';
          const exchange=await runKnowledgeExchange({db:this.db,context,connection,peer,topic,scope:this.scope,fetcher:this.fetcher,signal:controller.signal,active,onEvent:event=>{
            if(!active())return;
            const at=this.clock();this.traffic.push({peer:peer.fingerprint,direction:event.direction,id:event.id,at,until:at+1400});this.traffic=this.traffic.slice(-18);
            const detail=knowledgeBubble(event);if(detail)this.bubbleTraffic=recordBubble(this.bubbleTraffic,{...detail,peer:peer.fingerprint,direction:event.direction,id:event.id},at);this.onKnowledge(event);
          }});
          this.knowledgeStatus='ready';
          this.skippedOffers+=exchange?.skippedOffers||0;
          return {work:Boolean(exchange?.work),failed:Boolean(exchange?.failed)};
        }catch{if(active())this.knowledgeStatus='unavailable';return {work:true,failed:true};}
      }
      return {work:true,failed:false};
    }catch{if(active())this.conversations.delete(peer.fingerprint);return {work:true,failed:true};}
  }
  async poll(){
    if(!this.context||!this.visible()){this.stop();return;}
    const generation=this.generation,context=this.context;
    const current=()=>generation===this.generation&&this.visible();
    const now=this.clock();
    if(['idle','dormant','budget'].includes(this.mode)){this.quiet=0;this.cycles=0;this.activeUntil=now+RENDEZVOUS_WINDOW_MS;}
    this.mode='active';this.nextWake=0;this.cycles++;
    let work=false,failed=false;
    const controller=new AbortController();this.controller=controller;
    const timeout=setTimeout(()=>controller.abort(),40000);
    try{
      this.publish('discovering',this.peers);
      const envelope=await this.make(this.db,context,()=>current()&&!controller.signal.aborted,this.scope);
      if(!current())return;
      const response=await this.fetcher('/api/mindling/discovery',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',signal:controller.signal,body:JSON.stringify(envelope)});
      if(!response.ok)throw Error('Discovery unavailable.');
      const text=await response.text();
      if(text.length>MAX_PEERS*MAX_PRESENCE_BYTES+1024)throw Error('Oversized discovery response.');
      const body=JSON.parse(text);
      if(!Array.isArray(body.peers)||body.peers.length>MAX_PEERS)throw Error('Invalid discovery response.');
      const own={fingerprint:context.fingerprint,pathways:envelope.profile.pathways},verified=[];
      for(const entry of body.peers){if(!current())return;if(controller.signal.aborted)throw Error('Discovery timed out');try{verified.push(await this.verify(entry,this.clock(),this.scope));}catch{/* Untrusted or expired candidates are ignored. */}}
      if(!current())return;
      if(controller.signal.aborted)throw Error('Discovery timed out');
      const peers=rankDiscovered(verified,own,this.clock());
      const selected=willingPeers(peers,own.pathways,this.clock());
      this.willing=selected.map(p=>p.fingerprint);
      this.publish('discovering',peers,this.connections.filter(p=>this.willing.includes(p.fingerprint)));
      const results=await Promise.allSettled(selected.map(async peer=>{
        const prior=this.connections.find(c=>c.fingerprint===peer.fingerprint&&c.expiresAt>this.clock()+this.activeMs+15000);
        if(prior){this.reusedHandshakes++;return prior;}
        const wire=await makeHandshake(this.db,context,peer,()=>current()&&!controller.signal.aborted,this.scope);
        if(!current()||controller.signal.aborted)throw Error('Handshake canceled');
        const res=await this.fetcher('/api/mindling/handshake',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',signal:controller.signal,body:JSON.stringify(wire)});
        if(!res.ok)throw Error('Handshake unavailable');
        const raw=await res.text();if(raw.length>MAX_PRESENCE_BYTES+1024)throw Error('Handshake response too large');
        const data=JSON.parse(raw);
        if(data.peer===null)return null;
        const connection=await mutualConnection(wire,data.peer,peer,this.clock(),this.scope);
        const expiry=Math.min(connection.expiresAt,JSON.parse(envelope.header).expiresAt,data.expiresAt);
        if(!Number.isSafeInteger(expiry)||expiry<=this.clock())throw Error('Handshake expired');
        return {...connection,expiresAt:expiry};
      }));
      if(current()&&!controller.signal.aborted){
        this.publish('ready',peers,results.filter(r=>r.status==='fulfilled'&&r.value).map(r=>r.value));
        const exchanges=await Promise.allSettled(this.connections.map(connection=>this.converse(context,connection,peers.find(p=>p.fingerprint===connection.fingerprint),own.pathways,controller,current)));
        work=selected.length>this.connections.length||exchanges.some(r=>r.status==='rejected'||r.value?.work);
        failed=results.some(r=>r.status==='rejected')||exchanges.some(r=>r.status==='rejected'||r.value?.failed);
        if(current())this.publish('ready',peers);
      }
      else if(current()){failed=true;this.publish('unavailable');}
    }catch{failed=true;if(current())this.publish('unavailable');}
    finally{
      clearTimeout(timeout);
      if(generation===this.generation){this.controller=null;
        if(!current()){this.stop();return;}
        this.quiet=work||failed?0:this.quiet+1;
        const schedule=selectNetworkSchedule({now:this.clock(),quiet:this.quiet,cycles:this.cycles,connected:this.connections.length>0,work,failed,budgetUntil:this.budget.availableAt(this.clock()),activeUntil:this.activeUntil,activeMs:this.activeMs});
        this.mode=schedule.mode;this.nextWake=schedule.at;
        if(schedule.mode==='idle'||schedule.mode==='dormant'||schedule.mode==='budget')this.publish('sleeping',[],[]);
        else this.onChange();
        this.timer=setTimeout(()=>void this.poll(),Math.max(1,schedule.at-this.clock()));
      }
    }
  }
}
