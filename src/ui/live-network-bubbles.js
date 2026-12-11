import {activeBubbles,bubbleReadMs,bubbleKey} from '../network/live-network-events.js';
export class LiveNetworkBubbles{
 constructor(app){this.app=app;this.host=app.view.host;this.layer=document.createElement('div');this.layer.className='live-neural-messages';this.layer.setAttribute('aria-hidden','true');this.host.append(this.layer);this.items=new Map();this.seen=new Map();}
 clear(){if(this.items.size)this.layer.replaceChildren();this.items.clear();this.skipBefore=Date.now();}
 update(now=Date.now()){
  const a=this.app,v=a.view,d=a.agentDiscovery,n=a.timeline.network;
  if(!d||!a.agentNetworkStatus?.context||a.external?.locked||a.scenePaused||document.hidden||!v.width||!v.height){this.clear();return;}
  const peers=n.peers,links=peers.filter(p=>p.id&&p.link===1).map(p=>p.id),live=new Set(links);
  for(const [key,until] of this.seen)if(until<=now)this.seen.delete(key);
  for(const [sender,item] of this.items)if(item.readUntil<=now||!live.has(item.event.peer)){item.root.remove();this.items.delete(sender);this.nextMessageAt=now+650;}
  // Do not create simultaneous bubbles. A short gap separates messages.
  const events=this.items.size||now<(this.nextMessageAt||0)?[]:activeBubbles((d.bubbleTraffic||[]).filter(e=>e.at>=(this.skipBefore||0)&&!this.seen.has(bubbleKey(e))),links,now,1);
  for(const e of events){
   const root=document.createElement('div');root.className='live-neural-bubble';root.dataset.direction=e.direction;
   const text=document.createElement('p');text.textContent=e.text;root.append(text);root.title=e.kind;this.layer.append(root);
   this.items.set(e.sender,{event:e,root,readUntil:now+bubbleReadMs(e.text),width:0,height:0});this.seen.set(bubbleKey(e),e.until);
  }
  while(this.seen.size>256)this.seen.delete(this.seen.keys().next().value);
  if(!this.items.size)return;
  const used=[],width=this.host.clientWidth,height=this.host.clientHeight;
  if(width<220||height<160){this.clear();return;}
  const clamp=(x,l,r)=>Math.max(l,Math.min(Math.max(l,r),x));
  for(const [sender,item] of this.items){
   const e=item.event,index=peers.findIndex(p=>p.id===e.peer),point=sender==='self'?v.projectCenter():index>=0?v.projectRemote(index):null,anchor=point?v.projectToHost(point):null;
   if(!anchor||!anchor.visible||anchor.x<0||anchor.x>width||anchor.y<0||anchor.y>height){item.root.hidden=true;continue;}
   item.root.hidden=false;
   if(item.layoutWidth!==width||!item.width){item.width=item.root.offsetWidth;item.height=item.root.offsetHeight;item.layoutWidth=width;}
   const w=item.width,h=item.height,label=v.labelBounds?.get(e.peer),tipY=sender==='self'?anchor.y:Math.min(anchor.y,label?.top??anchor.y);
   const x=clamp(anchor.x-w/2,8,width-w-8);let y=tipY-h-12;
   const collides=(x,y)=>used.some(b=>x<b.x+b.w+8&&x+w>b.x-8&&y<b.y+b.h+8&&y+h>b.y-8);
   while(y>=8&&collides(x,y))y-=h+10;
   let px=x,below=false;
   if(y<8){y=clamp(anchor.y+20,8,height-h-12);px=clamp(anchor.x+(anchor.x<width/2?20:-w-20),8,width-w-8);below=true;}
   if(collides(px,y)){item.root.hidden=true;continue;}
   used.push({x:px,y,w,h});item.root.dataset.below=String(below);
   const left=Math.round(px)+'px',top=Math.round(y)+'px',tip=Math.round(clamp(anchor.x-px,10,w-10))+'px';
   if(item.root.style.left!==left)item.root.style.left=left;if(item.root.style.top!==top)item.root.style.top=top;if(item.root.style.getPropertyValue('--bubble-tip')!==tip)item.root.style.setProperty('--bubble-tip',tip);
   item.root.style.opacity=String(Math.min(1,(item.readUntil-now)/1000));
  }
 }
 destroy(){this.clear();this.layer.remove();}
}
