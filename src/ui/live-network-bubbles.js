import {activeBubbles} from '../network/live-network-events.js';
// The projected positions are the same as the actual rendered brain labels.
// An overlay never intercepts rotation, zoom or peer selection.
export class LiveNetworkBubbles{
 constructor(app){this.app=app;this.host=app.view.host;this.layer=document.createElement('div');this.layer.className='live-neural-messages';this.layer.setAttribute('aria-hidden','true');this.host.append(this.layer);this.items=new Map();}
 clear(){this.layer.replaceChildren();this.items.clear();}
 update(now=Date.now()){
  const a=this.app,v=a.view,d=a.agentDiscovery,n=a.timeline.network;
  if(!d||!a.agentNetworkStatus?.context||a.external?.locked||a.scenePaused||document.hidden||!v.width||!v.height){if(this.items.size)this.clear();return;}
  const peers=n.peers,events=activeBubbles(d.bubbleTraffic||[],peers.filter(p=>p.id&&p.link===1).map(p=>p.id),now);
  const desired=new Set(events.map(e=>e.sender));for(const [sender,item] of this.items)if(!desired.has(sender)){item.root.remove();this.items.delete(sender);}
  const used=[];const width=this.host.clientWidth,height=this.host.clientHeight;
  if(width<220||height<160){this.clear();return;}
  for(const e of events){
   let item=this.items.get(e.sender);
   if(!item||item.id!==e.id){item?.root.remove();const root=document.createElement('div');root.className='live-neural-bubble';const kind=document.createElement('small'),text=document.createElement('p');kind.textContent=e.kind;text.textContent=e.text;root.append(kind,text);root.title=e.text;this.layer.append(root);item={id:e.id,root};this.items.set(e.sender,item);}
   const index=peers.findIndex(p=>p.id===e.peer),point=e.sender==='self'?v.projectCenter():index>=0?v.projectRemote(index):null,anchor=point?v.projectToHost(point):null;
   if(!anchor||!anchor.visible||anchor.x<0||anchor.x>width||anchor.y<0||anchor.y>height){item.root.hidden=true;continue;}
   item.root.hidden=false;const w=item.root.offsetWidth,h=item.root.offsetHeight;const clamp=(x,l,r)=>Math.max(l,Math.min(Math.max(l,r),x));
   const x=clamp(anchor.x-w/2,8,width-w-8);let y=clamp(anchor.y-h-24,8,height-h-12);
   for(const box of used)if(x<box.x+box.w+8&&x+w>box.x-8&&y<box.y+box.h+8&&y+h>box.y-8)y=box.y-h-10;
   if(y<8){item.root.hidden=true;continue;}
   used.push({x,y,w,h});item.root.style.left=x+'px';item.root.style.top=y+'px';item.root.style.setProperty('--bubble-tip',clamp(anchor.x-x,10,w-10)+'px');item.root.style.opacity=String(Math.min(1,(e.until-now)/650));
  }
 }
 destroy(){this.clear();this.layer.remove();}
}
