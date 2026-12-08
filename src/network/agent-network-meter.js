// Browser-side instrumentation only. No extra network requests; the
// sandbox API reports the Redis REST traffic it observed in a response header.
const bytes=value=>new TextEncoder().encode(value).length;
const keys=['requests','sentBytes','receivedBytes','luaCalls','unknown','scriptHits','scriptMisses'];
const zero=()=>({apiCalls:0,apiSent:0,apiReceived:0,redisRequests:0,redisSent:0,redisReceived:0,luaCalls:0,unknown:0,scriptHits:0,scriptMisses:0,errors:0});
function readMetrics(response){
 try{
  const value=JSON.parse(response.headers.get('X-Mindling-Redis-Metrics')||'null');
  if(value&&keys.every(k=>Number.isSafeInteger(value[k])&&value[k]>=0))return value;
 }catch{}
 return null;
}
function add(a,b){for(const k of Object.keys(a))a[k]+=b[k]||0;return a;}
export class NetworkMeter{
 constructor(clock=Date.now){this.clock=clock;this.reset();}
 reset(){this.generation=(this.generation||0)+1;this.startedAt=this.clock();this.total=zero();this.recent=[];this.endpoints=new Map();}
 prune(){this.recent=this.recent.filter(e=>e.at>this.clock()-300000);}
 snapshot(){
  this.prune();
  return {startedAt:this.startedAt,elapsedMs:Math.max(0,this.clock()-this.startedAt),total:{...this.total},recent:this.recent.reduce((sum,e)=>add(sum,e.stats),zero()),endpoints:[...this.endpoints.entries()].map(([name,value])=>[name,{...value}])};
 }
 async measure(endpoint,body,fetcher){
  const generation=this.generation,stats=zero();
  stats.apiCalls=1;stats.apiSent=typeof body==='string'?bytes(body):0;
  let response;
  try{
   response=await fetcher();
   if(!response.ok)stats.errors++;
   try{stats.apiReceived=bytes(await response.clone().text());}catch{stats.unknown++;}
   const m=readMetrics(response);
   if(m){
    stats.redisRequests=m.requests;stats.redisSent=m.sentBytes;stats.redisReceived=m.receivedBytes;
    stats.luaCalls=m.luaCalls;stats.unknown+=m.unknown;stats.scriptHits=m.scriptHits;stats.scriptMisses=m.scriptMisses;
   }else stats.unknown++;
   return response;
  }catch(error){stats.errors++;stats.unknown++;throw error;}
  finally{
   if(this.generation===generation){
    this.prune();this.recent.push({at:this.clock(),stats});
    add(this.total,stats);
    if(!this.endpoints.has(endpoint))this.endpoints.set(endpoint,zero());
    add(this.endpoints.get(endpoint),stats);
   }
  }
 }
}
export function formatNetworkBytes(n){
 if(n<1000)return n+' B';
 if(n<1000000)return (n/1000).toFixed(2)+' KB';
 return (n/1000000).toFixed(2)+' MB';
}
