'use strict';
// A separate, short-lived rendezvous keyspace; no Redis access after channel
// establishment. All SDP is hybrid-signed and authenticated before storage.
const {createHash,timingSafeEqual}=require('node:crypto');
const hash=x=>createHash('sha256').update(x).digest('hex');
const descriptor=m=>m&&Object.keys(m).sort().join(',')==='fingerprint,id,session'&&typeof m.fingerprint==='string'&&/^[a-f0-9]{96}$/.test(m.fingerprint)&&typeof m.id==='string'&&/^ML-(?:[A-F0-9]{4}-){2}[A-F0-9]{4}$/.test(m.id)&&typeof m.session==='string'&&/^[a-f0-9]{32}$/.test(m.session);
const pairRoom=(room,a,b)=>'mp-'+createHash('sha384').update(JSON.stringify([room,...[a,b].sort((x,y)=>x.fingerprint.localeCompare(y.fingerprint)).map(m=>[m.fingerprint,m.session])])).digest('hex').slice(0,44);
const SCRIPT=`
local n=0
local function call(...) n=n+1;return redis.call(...) end
local function run()
 local rate=call('INCR',KEYS[2])
 if rate==1 then call('EXPIRE',KEYS[2],120) end
 if rate>tonumber(ARGV[6]) then return {429} end
 local op=ARGV[1]
 local session=ARGV[2]
 local sender=ARGV[3]
 local recipient=ARGV[4]
 local wire=ARGV[5]
 if op=='join' then
  local now=tonumber(ARGV[7])
  local entries=call('HGETALL',KEYS[1])
  local members={}
  local size=0
  local previous=nil
  for i=1,#entries,2 do
   local ok,item=pcall(cjson.decode,entries[i+1])
   if not ok or type(item)~='table' or type(item.expiresAt)~='number' or type(item.createdAt)~='number' or item.fingerprint~=entries[i] or item.expiresAt<=now then
    call('HDEL',KEYS[1],entries[i])
   elseif entries[i]~=sender then
    -- Preserve exact JSON values across Redis-compatible Lua runtimes.
    members[#members+1]=entries[i+1];size=size+1
   else previous=item end
  end
  if size>=64 then return {409} end
  local member=cjson.decode(wire)
  if previous and previous.createdAt>=member.createdAt then return {409} end
  call('HSET',KEYS[1],sender,wire)
  call('EXPIRE',KEYS[1],300)
  members[#members+1]=wire
  if ARGV[8]=='1' then
   -- One mailbox drain per discovery cycle, never one read per pair.
   local packets=call('HVALS',KEYS[3])
   if #packets>0 then call('DEL',KEYS[3]) end
   return {200,cjson.encode(members),cjson.encode(packets)}
  end
  return {200,cjson.encode(members)}
 elseif op=='mail-send' then
  local field=ARGV[9]
  local prior=call('HGET',KEYS[3],field)
  local packet=cjson.decode(wire)
  if prior then
   local old=cjson.decode(prior)
   if old.proof.payload.createdAt>=packet.proof.payload.createdAt then return {409} end
  elseif call('HLEN',KEYS[3])>=32 then return {409} end
  call('HSET',KEYS[3],field,wire)
  call('EXPIRE',KEYS[3],120)
  return {200}
 elseif op=='offer' then
  local current=call('HGET',KEYS[1],'session')
  if current then return {409} end
  call('HSET',KEYS[1],'session',session,'sender',sender,'recipient',recipient,'offer',wire)
  call('EXPIRE',KEYS[1],120)
  return {200}
 elseif op=='answer' then
  local fields=call('HMGET',KEYS[1],'session','sender','answer','recipient')
  if fields[1]~=session or fields[2]~=recipient or sender==recipient or fields[3] or (fields[4] and fields[4]~='' and fields[4]~=sender) then return {409} end
  call('HSET',KEYS[1],'answer',wire)
  return {200}
 elseif op=='read-offer' then
  local offer=call('HGET',KEYS[1],'offer')
  if offer then return {200,offer} end
  return {200}
 elseif op=='read-answer' then
  local fields=call('HMGET',KEYS[1],'session','answer')
  if fields[1]==session and fields[2] then return {200,fields[2]} end
  return {200}
 end
 return {400}
end
local result=run()
return {result,n}
`;
function signalHandler({fetcher=fetch,clock=Date.now,verify=null}={}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const fail=(status,error,reason)=>res.status(status).json(reason?{error,reason}:{error});
  // Distinguish a broken deployment import from an invalid signed envelope.
  const verifier=async()=>verify||(await import('../network/agent-p2p-proof.js')).verifyP2P;
  const rejection=e=>({'Invalid P2P proof':'PROOF_FORMAT_OR_TIME','Invalid P2P envelope':'ENVELOPE_FORMAT','Invalid P2P identity':'IDENTITY_MISMATCH','Invalid P2P signatures':'SIGNATURE_MISMATCH','P2P session mismatch':'SESSION_MISMATCH','Noncanonical P2P proof':'NONCANONICAL_PROOF','Invalid expansion hint':'EXPANSION_HINT'})[e?.message]||'VERIFICATION_REJECTED';
  const metrics={requests:0,sentBytes:0,receivedBytes:0,luaCalls:0,unknown:0,scriptHits:0,scriptMisses:0};
  const report=()=>res.setHeader('X-Mindling-Redis-Metrics',JSON.stringify(metrics));
  report();
  if(req.method!=='POST')return fail(405,'METHOD_NOT_ALLOWED');
  try{
   if(req.headers.origin&&new URL(req.headers.origin).host!==String(req.headers['x-forwarded-host']||req.headers.host))return fail(403,'ORIGIN_INVALID');
   const pilot=req.headers['x-mindling-network']==='production-pilot';
   const token=pilot?(process.env.MINDLING_PRODUCTION_PILOT_TOKEN||process.env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN):process.env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN,auth=req.headers.authorization;
   if(typeof token!=='string'||token.length<10||typeof auth!=='string'||auth.length>1024||!auth.startsWith('Bearer ')||!timingSafeEqual(Buffer.from(hash(auth.slice(7)),'hex'),Buffer.from(hash(token),'hex')))return fail(401,'SANDBOX_AUTH_REQUIRED');
   const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body??null);
   if(Buffer.byteLength(raw)>70000)return fail(413,'SIGNAL_TOO_LARGE');
   let body;
   try{body=JSON.parse(raw);}catch{return fail(400,'INVALID_SIGNAL');}
   const {room,op,session,wire,source,target,mailbox}=body||{};
   const scope=pilot?'pilot':'sandbox';
   if(pilot&&op==='pilot-check')return res.status(200).json({authorized:true});
   if(pilot&&(room!=='production-pilot-v449'||!['join','mail-send'].includes(op)||op==='join'&&mailbox!==true))return fail(400,'INVALID_PILOT_COMMUNITY');
   if(!pilot&&room==='production-pilot-v449')return fail(403,'PILOT_SCOPE_REQUIRED');
   if(typeof room!=='string'||!/^[a-zA-Z0-9_-]{1,48}$/.test(room)||!['offer','answer','read-offer','read-answer','join','mail-send'].includes(op)||op!=='read-offer'&&(typeof session!=='string'||!/^[a-f0-9]{32}$/.test(session)))return fail(400,'INVALID_SIGNAL');
   let p={sender:'',recipient:''};
   if(op==='offer'||op==='answer'||op==='join'){
    let check;try{check=await verifier();}catch{return fail(503,'VERIFIER_UNAVAILABLE');}
    if(typeof check!=='function')return fail(503,'VERIFIER_UNAVAILABLE');
    const now=clock(),createdAt=wire?.payload?.createdAt,expiresAt=wire?.payload?.expiresAt;
    if(Number.isSafeInteger(createdAt)&&Number.isSafeInteger(expiresAt)&&(createdAt>now+30000||expiresAt<=now))return fail(400,'INVALID_SIGNATURE','PROOF_EXPIRED_OR_CLOCK_SKEW');
    try{p=await check(wire,{scope,room,session,kind:op==='join'?'presence':op,now});}catch(e){return fail(400,'INVALID_SIGNATURE',rejection(e));}
   }
   if(op==='mail-send'){
    if(room.startsWith('mp-')||!descriptor(source)||!descriptor(target)||source.fingerprint===target.fingerprint||source.session!==session)return fail(400,'INVALID_MAIL_ROUTE');
    const kind=wire?.payload?.kind;
    if(!['offer','answer'].includes(kind)||(source.fingerprint<target.fingerprint)!==(kind==='offer'))return fail(400,'INVALID_MAIL_ROLE');
    let check;try{check=await verifier();}catch{return fail(503,'VERIFIER_UNAVAILABLE');}
    if(typeof check!=='function')return fail(503,'VERIFIER_UNAVAILABLE');
    try{p=await check(wire,{scope,room:pairRoom(room,source,target),kind,sender:source.fingerprint,recipient:target.fingerprint,now:clock()});if(p.mindlingId!==source.id)throw Error('Identity mismatch');}catch(e){return fail(400,'INVALID_SIGNATURE',rejection(e));}
   }
   const url=process.env.MINDLING_NETWORK_REDIS_REST_URL,redisToken=process.env.MINDLING_NETWORK_REDIS_REST_TOKEN;
   if(typeof url!=='string'||!url.startsWith('https://')||!redisToken)return fail(503,'SIGNAL_UNAVAILABLE');
   const prefix=pilot?'mindling:{agent-production-pilot-v449}:':'mindling:{agent-sandbox-p2p-v1}:';
   const ip=String(req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim().slice(0,80);
   const multi=op==='join'||op==='mail-send'||room.startsWith('mp-');
   if(op==='join'&&room.startsWith('mp-'))return fail(400,'INVALID_COMMUNITY');
   let expansion=null;
   if(op==='join'&&p.sdp){try{expansion=(await import('../network/agent-expansion-policy.js')).parseExpansion(p.sdp);}catch{return fail(400,'INVALID_EXPANSION_HINT');}}
   const member=op==='join'?{fingerprint:p.sender,id:p.mindlingId,session:p.session,createdAt:p.createdAt,expiresAt:p.expiresAt,...(expansion?{expansion}:{})}:null;
   const mailKey=(fingerprint,nonce)=>prefix+hash(token+':mailbox:'+room+':'+fingerprint+':'+nonce);
   const mailEnabled=op==='join'&&mailbox===true;
   const keys=[prefix+hash(token+':'+(op==='join'?'directory:':'pair:')+room),prefix+'rate:'+(multi?'multi:':'legacy:')+hash(ip)+':'+Math.floor(clock()/60000)];
   if(mailEnabled||op==='mail-send')keys.push(op==='mail-send'?mailKey(target.fingerprint,target.session):mailKey(p.sender,session));
   const packet=op==='mail-send'?{source,target,proof:wire}:null;
   const args=[keys.length,...keys,op,session||'',p.sender,p.recipient||'',member?JSON.stringify(member):packet?JSON.stringify(packet):wire?JSON.stringify(wire):'',multi?600:60,clock(),mailEnabled?'1':'0',packet?wire.payload.kind+':'+source.fingerprint:''];
   async function command(parts){
    const text=JSON.stringify(parts);metrics.requests++;metrics.sentBytes+=Buffer.byteLength(text);
    try{
     const response=await fetcher(url,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+redisToken,'Content-Type':'application/json'},body:text,signal:AbortSignal.timeout(5000)});
     const dataText=await response.text();metrics.receivedBytes+=Buffer.byteLength(dataText);
     const data=JSON.parse(dataText);
     if(typeof data.error==='string'&&/^(?:ERR\s+)?NOSCRIPT\b/i.test(data.error)){metrics.scriptMisses++;return null;}
     if(!response.ok||data.error||!Array.isArray(data.result)||!Number.isSafeInteger(data.result[1]))throw Error('Redis unavailable');
     if(parts[0]==='EVALSHA')metrics.scriptHits++;
     metrics.luaCalls+=data.result[1];return data.result[0];
    }catch(error){metrics.unknown++;throw error;}finally{report();}
   }
   let result=await command(['EVALSHA',createHash('sha1').update(SCRIPT).digest('hex'),...args]);
   if(result===null)result=await command(['EVAL',SCRIPT,...args]);
   if(!Array.isArray(result))return fail(503,'SIGNAL_UNAVAILABLE');
   if(result[0]!==200)return fail(result[0]===429?429:result[0]===409?409:400,'SIGNAL_CONFLICT');
   if(op==='join'){
    const rawMembers=result[1]?JSON.parse(result[1]):[];
    if(!Array.isArray(rawMembers)||rawMembers.length>64)return fail(503,'INVALID_DIRECTORY_RESPONSE');
    const members=rawMembers.map(x=>typeof x==='string'?JSON.parse(x):x);
    const rawPackets=mailEnabled&&result[2]?JSON.parse(result[2]):[];
    const packets=Array.isArray(rawPackets)?rawPackets.map(x=>JSON.parse(x)):[];
    return res.status(200).json(mailEnabled?{members,packets}:{members});
   }
   return res.status(200).json({wire:result[1]?JSON.parse(result[1]):null});
  }catch{return fail(503,'SIGNAL_UNAVAILABLE');}
 };
}
module.exports={signalHandler};
