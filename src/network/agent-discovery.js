import {makePresence,verifyPresence,rankDiscovered,MAX_PEERS,MAX_PRESENCE_BYTES} from './agent-presence.js';

import {willingPeers,makeHandshake,mutualConnection} from './agent-handshake.js';

const INTERVAL=60000, RETRY=90000;
export class AgentDiscovery {
  constructor(db,onChange,{fetcher=globalThis.fetch,visible=()=>!document.hidden,make=makePresence,verify=verifyPresence,clock=Date.now}={}){
    this.db=db;this.onChange=onChange;this.fetcher=fetcher;this.visible=visible;
    this.make=make;this.verify=verify;this.clock=clock;
    this.context=null;this.generation=0;this.timer=null;this.expiryTimer=null;this.controller=null;
    this.state='idle';this.peers=[];this.connections=[];this.willing=[];
  }
  sync(context){
    const next=this.visible()&&context?context:null;
    if(next?.id===this.context?.id&&next?.fingerprint===this.context?.fingerprint)return;
    this.stop();
    if(next){this.context=next;void this.poll();}
  }
  publish(state,peers=[],connections=this.connections){
    this.state=state;this.peers=peers.filter(p=>p.expiresAt>this.clock());
    const active=new Set(this.peers.map(p=>p.fingerprint));
    this.connections=connections.filter(p=>active.has(p.fingerprint)&&p.expiresAt>this.clock());
    clearTimeout(this.expiryTimer);
    if(this.peers.length){
      const expiry=Math.min(...[...this.peers,...this.connections].map(p=>p.expiresAt));
      this.expiryTimer=setTimeout(()=>this.publish(this.state,this.peers),Math.max(1,expiry-this.clock()+1));
    }
    this.onChange();
  }
  stop(){
    this.generation++;clearTimeout(this.timer);clearTimeout(this.expiryTimer);this.controller?.abort();this.controller=null;this.context=null;this.willing=[];this.connections=[];
    if(this.state!=='idle'||this.peers.length)this.publish('idle');
  }
  async poll(){
    if(!this.context||!this.visible()){this.stop();return;}
    const generation=this.generation,context=this.context;
    const current=()=>generation===this.generation&&this.visible();
    let next=INTERVAL;
    const controller=new AbortController();this.controller=controller;
    const timeout=setTimeout(()=>controller.abort(),20000);
    try{
      this.publish('discovering',this.peers);
      const envelope=await this.make(this.db,context,()=>current()&&!controller.signal.aborted);
      if(!current())return;
      const response=await this.fetcher('/api/mindling/discovery',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',signal:controller.signal,body:JSON.stringify(envelope)});
      if(!response.ok)throw Error('Discovery unavailable.');
      const text=await response.text();
      if(text.length>MAX_PEERS*MAX_PRESENCE_BYTES+1024)throw Error('Oversized discovery response.');
      const body=JSON.parse(text);
      if(!Array.isArray(body.peers)||body.peers.length>MAX_PEERS)throw Error('Invalid discovery response.');
      const own={fingerprint:context.fingerprint,pathways:envelope.profile.pathways},verified=[];
      for(const entry of body.peers){if(!current())return;if(controller.signal.aborted)throw Error('Discovery timed out');try{verified.push(await this.verify(entry,this.clock()));}catch{/* Untrusted or expired candidates are ignored. */}}
      if(!current())return;
      if(controller.signal.aborted)throw Error('Discovery timed out');
      const peers=rankDiscovered(verified,own,this.clock());
      const selected=willingPeers(peers,own.pathways,this.clock());
      this.willing=selected.map(p=>p.fingerprint);
      this.publish('discovering',peers,this.connections.filter(p=>this.willing.includes(p.fingerprint)));
      const results=await Promise.allSettled(selected.map(async peer=>{
        const wire=await makeHandshake(this.db,context,peer,()=>current()&&!controller.signal.aborted);
        if(!current()||controller.signal.aborted)throw Error('Handshake canceled');
        const res=await this.fetcher('/api/mindling/handshake',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',signal:controller.signal,body:JSON.stringify(wire)});
        if(!res.ok)throw Error('Handshake unavailable');
        const raw=await res.text();if(raw.length>MAX_PRESENCE_BYTES+1024)throw Error('Handshake response too large');
        const data=JSON.parse(raw);
        if(data.peer===null)return null;
        const connection=await mutualConnection(wire,data.peer,peer,this.clock());
        const expiry=Math.min(connection.expiresAt,JSON.parse(envelope.header).expiresAt,data.expiresAt);
        if(!Number.isSafeInteger(expiry)||expiry<=this.clock())throw Error('Handshake expired');
        return {...connection,expiresAt:expiry};
      }));
      if(current()&&!controller.signal.aborted)this.publish('ready',peers,results.filter(r=>r.status==='fulfilled'&&r.value).map(r=>r.value));
      else if(current()){next=RETRY;this.publish('unavailable');}
    }catch{next=RETRY;if(current())this.publish('unavailable');}
    finally{clearTimeout(timeout);if(generation===this.generation){this.controller=null;if(current())this.timer=setTimeout(()=>void this.poll(),next);else this.stop();}}
  }
}
