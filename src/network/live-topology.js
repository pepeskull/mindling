import {PublicNetwork} from './public-network.js';
// Reports are accepted only from the authenticated direct link's verified
// mesh-intro handler. Other nodes are reported, not independently authenticated.
export function liveTopology(context,connections,reports,now=Date.now()){
 const nodes=new Map(),direct=connections.filter(p=>p.expiresAt>now);
 const add=(id,name,extra={})=>{if(typeof id!=='string'||typeof name!=='string')return;nodes.set(id,{...nodes.get(id),id,name,stage:7,lifeState:'ALIVE',demo:false,connections:[],...extra});};
 if(!context)return new PublicNetwork([]);
 add(context.fingerprint,context.id,{connections:direct.map(p=>p.fingerprint),topologyKnown:true,expiresAt:Number.MAX_SAFE_INTEGER});
 for(const p of direct)add(p.fingerprint,p.id,{expiresAt:p.expiresAt,direct:true,connections:[context.fingerprint]});
 for(const p of direct){
  const report=reports.find(r=>r.sender===p.fingerprint&&r.expiresAt>now);
  if(!report)continue;
  const ids=[context.fingerprint];
  for(const m of report.neighbors){if(m.fingerprint===p.fingerprint||m.fingerprint===context.fingerprint)continue;
   if(!nodes.has(m.fingerprint))add(m.fingerprint,m.id,{expiresAt:report.expiresAt});
   else if(!nodes.get(m.fingerprint).direct)nodes.get(m.fingerprint).expiresAt=Math.max(nodes.get(m.fingerprint).expiresAt,report.expiresAt);
   ids.push(m.fingerprint);
  }
  Object.assign(nodes.get(p.fingerprint),{connections:[...new Set(ids)],topologyKnown:true,reportedAt:report.createdAt});
 }
 return new PublicNetwork([...nodes.values()]);
}
export function liveVisitPeers(graph,id,now=Date.now()){
 return graph.connections(id).filter(n=>n.expiresAt>now).map(n=>({...n,expiresAt:n.expiresAt,reported:true}));
}
