'use strict';
// Separate Redis namespace and credentials; never use the payment store.
const {createHash}=require('node:crypto');
const PREFIX='mindling:{agent-discovery-v1}:';
const RATE="local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],120) end; return n";
const REGISTER=`
local now=tonumber(ARGV[1])
local expiry=tonumber(ARGV[2])
local fp=ARGV[3]
local created=tonumber(ARGV[4])
local expired=redis.call('ZRANGEBYSCORE',KEYS[1],'-inf',now)
for _,id in ipairs(expired) do redis.call('HDEL',KEYS[2],id);redis.call('HDEL',KEYS[3],id) end
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now)
local prior=redis.call('HGET',KEYS[3],fp)
if prior and tonumber(prior)>=created then return {-1} end
if not prior and redis.call('ZCARD',KEYS[1])>=128 then return {-2} end
redis.call('ZADD',KEYS[1],expiry,fp)
redis.call('HSET',KEYS[2],fp,ARGV[5])
redis.call('HSET',KEYS[3],fp,created)
for i=1,3 do redis.call('EXPIRE',KEYS[i],180) end
local ids=redis.call('ZREVRANGE',KEYS[1],0,8)
local out={}
for _,id in ipairs(ids) do
 if id~=fp and #out<8 then local value=redis.call('HGET',KEYS[2],id);if value then table.insert(out,value) end end
end
return out
`;
const HANDSHAKE="\nlocal now=tonumber(ARGV[1])\nlocal sender=ARGV[2]\nlocal recipient=ARGV[3]\nlocal created=tonumber(ARGV[4])\nlocal expiry=tonumber(ARGV[5])\nlocal a=tonumber(redis.call('ZSCORE',KEYS[1],sender) or '0')\nlocal b=tonumber(redis.call('ZSCORE',KEYS[1],recipient) or '0')\nif a<=now or b<=now then return {-3} end\nlocal prior=redis.call('HGET',KEYS[2],sender..':created')\nif prior and tonumber(prior)>=created then return {-1} end\nredis.call('HSET',KEYS[2],sender,ARGV[6],sender..':created',created,sender..':expiry',expiry)\nredis.call('EXPIRE',KEYS[2],180)\nlocal otherFields=redis.call('HMGET',KEYS[2],recipient,recipient..':expiry')\nlocal other=otherFields[1]\nlocal otherExpiry=tonumber(otherFields[2] or '0')\nif not other or otherExpiry<=now then return {0} end\nreturn {1,other,math.min(a,b,expiry,otherExpiry)}\n";
const CONVERSATION="\nlocal now=tonumber(ARGV[1])\nlocal sender=ARGV[2]\nlocal recipient=ARGV[3]\nlocal created=tonumber(ARGV[4])\nlocal expiry=tonumber(ARGV[5])\nlocal id=ARGV[6]\nlocal action=ARGV[7]\nlocal topic=ARGV[8]\nlocal previous=ARGV[9]\nlocal wire=ARGV[10]\nlocal low=ARGV[11]\nlocal high=ARGV[12]\nlocal a=tonumber(redis.call('ZSCORE',KEYS[1],sender) or '0')\nlocal b=tonumber(redis.call('ZSCORE',KEYS[1],recipient) or '0')\nlocal lease=redis.call('HMGET',KEYS[2],sender..':expiry',recipient..':expiry')\nlocal sa=tonumber(lease[1] or '0')\nlocal sb=tonumber(lease[2] or '0')\nif math.min(a,b,sa,sb)<=now then return {-3} end\nlocal prior=tonumber(redis.call('HGET',KEYS[3],sender..':request') or '-1')\nif prior>=created then return {-1} end\nredis.call('HSET',KEYS[3],sender..':request',created)\nredis.call('EXPIRE',KEYS[3],330)\nlocal chain=redis.call('HMGET',KEYS[3],'count','firstExpiry','topic','last','lastCreated')\nlocal n=tonumber(chain[1] or '0')\nlocal firstExpiry=tonumber(chain[2] or '0')\nif n>0 and firstExpiry<=now then\n redis.call('HDEL',KEYS[3],'count','firstExpiry','topic','last','lastCreated','wire:1','wire:2','wire:3')\n n=0\nend\nif n>0 and chain[3]~=topic then return {-2} end\nlocal accepted=0\nif action~='observe' then\n local actions={'greet','reply','close'}\n local expectedSender=low\n if n==1 then expectedSender=high end\n local last=n>0 and (chain[4] or '') or ''\n local lastCreated=n>0 and tonumber(chain[5] or '0') or 0\n if n>=3 or action~=actions[n+1] or sender~=expectedSender or previous~=last or created<lastCreated then return {-2} end\n if n==0 then redis.call('HSET',KEYS[3],'firstExpiry',expiry,'topic',topic) end\n n=n+1\n redis.call('HSET',KEYS[3],'count',n,'last',id,'lastCreated',created,'wire:'..n,wire)\n accepted=1\nend\nlocal out={accepted}\nif n>0 then\n local wires={};for i=1,n do wires[i]='wire:'..i end\n local entries=redis.call('HMGET',KEYS[3],unpack(wires));for i=1,n do table.insert(out,entries[i]) end\nend\nreturn out\n";
const EXCHANGE="\nlocal now=tonumber(ARGV[1])\nlocal sender=ARGV[2]\nlocal recipient=ARGV[3]\nlocal id=ARGV[4]\nlocal expiry=tonumber(ARGV[5])\nlocal kind=ARGV[6]\nlocal offerId=ARGV[7]\nlocal proof=ARGV[8]\nlocal wire=ARGV[9]\nlocal topic=ARGV[10]\nlocal created=tonumber(ARGV[11])\nlocal a=tonumber(redis.call('ZSCORE',KEYS[1],sender) or '0')\nlocal b=tonumber(redis.call('ZSCORE',KEYS[1],recipient) or '0')\nlocal lease=redis.call('HMGET',KEYS[2],sender..':expiry',recipient..':expiry')\nlocal sa=tonumber(lease[1] or '0')\nlocal sb=tonumber(lease[2] or '0')\nif math.min(a,b,sa,sb,expiry)<=now then return {-3} end\nlocal chain=redis.call('HMGET',KEYS[3],'count','firstExpiry','topic')\nif chain[1]~='3' or tonumber(chain[2] or '0')<=now or chain[3]~=topic then return {-3} end\nlocal own=sender..':offer'\nlocal other=recipient..':offer'\nif kind=='memory-offer' then\n local existing=redis.call('HGET',KEYS[4],own..':id')\n if existing==id then\n  if redis.call('HGET',KEYS[4],own..':proof')~=proof then return {-1} end\n elseif tonumber(redis.call('HGET',KEYS[4],own..':expiry') or '0')>now and redis.call('HEXISTS',KEYS[4],recipient..':receipt')==0 then\n  return {-1}\n else\n  redis.call('HDEL',KEYS[4],recipient..':receipt',recipient..':receiptExpiry',recipient..':receiptId')\n  redis.call('HSET',KEYS[4],own,wire,own..':id',id,own..':proof',proof,own..':expiry',expiry)\n end\nelseif kind=='memory-receipt' then\n local offered=redis.call('HMGET',KEYS[4],other..':id',other..':proof',other..':expiry')\n if offered[1]~=offerId or offered[2]~=proof or tonumber(offered[3] or '0')<=now then return {-1} end\n if redis.call('HEXISTS',KEYS[4],sender..':receipt')==0 then\n  redis.call('HSET',KEYS[4],sender..':receipt',wire,sender..':receiptExpiry',expiry,sender..':receiptId',id)\n elseif redis.call('HGET',KEYS[4],sender..':receiptId')~=id then return {-1} end\nelseif kind=='memory-query' then\n local prior=tonumber(redis.call('HGET',KEYS[4],sender..':queryCreated') or '-1')\n if prior>=created then return {-1} end\n redis.call('HSET',KEYS[4],sender..':queryCreated',created)\nelse return {-1} end\nredis.call('EXPIRE',KEYS[4],330)\nlocal out={1}\nif tonumber(redis.call('HGET',KEYS[4],other..':expiry') or '0')>now and redis.call('HEXISTS',KEYS[4],sender..':receipt')==0 then\n local item=redis.call('HGET',KEYS[4],other)\n if item then table.insert(out,item) end\nend\nif tonumber(redis.call('HGET',KEYS[4],recipient..':receiptExpiry') or '0')>now then\n local item=redis.call('HGET',KEYS[4],recipient..':receipt')\n if item then table.insert(out,item) end\nend\nreturn out\n";
function discoveryStore({url,token,fetcher=fetch,diagnosticRun=null,sandbox=false,onMetrics=null}={}){
  if(diagnosticRun!==null&&(typeof diagnosticRun!=='string'||!/^[a-f0-9]{32}$/.test(diagnosticRun)))throw Error('Invalid diagnostic namespace');
  const base=diagnosticRun===null?(sandbox?'mindling:{agent-sandbox-v1}:':PREFIX):'mindling:{agent-discovery-diagnostics-v1}:';
  const prefix=diagnosticRun===null?base:base+diagnosticRun+':';
  const keys=['expiry','records','created'].map(key=>prefix+key),diagnosticPairs=new Set();
  if(typeof url!=='string'||!url.startsWith('https://')||!token)throw Error('Discovery storage unconfigured');
  const measured=typeof onMetrics==='function';
  async function request(parts){
    const body=JSON.stringify(parts);
    const metric={requests:1,sentBytes:Buffer.byteLength(body),receivedBytes:0,luaCalls:0,unknown:0,scriptHits:0,scriptMisses:0};
    try{
      const response=await fetcher(url,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body,signal:AbortSignal.timeout(5000)});
      const raw=typeof response.text==='function'?await response.text():JSON.stringify(await response.json());
      metric.receivedBytes=Buffer.byteLength(raw);
      const data=JSON.parse(raw);
      if(typeof data.error==='string'&&/^(?:ERR\s+)?NOSCRIPT\b/i.test(data.error)){metric.scriptMisses=1;return {missing:true};}
      if(!response.ok||data.error||!Object.hasOwn(data,'result'))throw Error('Discovery storage unavailable');
      if(parts[0]==='EVALSHA')metric.scriptHits=1;
      if(measured&&['EVAL','EVALSHA'].includes(parts[0])){
        if(!Array.isArray(data.result)||data.result.length!==2||!Number.isSafeInteger(data.result[1]))throw Error('Invalid measured Redis response');
        metric.luaCalls=data.result[1];return {result:data.result[0]};
      }
      return {result:data.result};
    }catch(error){metric.unknown=1;throw error;}
    finally{if(measured)onMetrics(metric);}
  }
  async function command(parts){
    // Diagnostic runs retain the existing uninstrumented EVAL contract.
    if(parts[0]!=='EVAL'||diagnosticRun!==null){const r=await request(parts);return r.result;}
    let script=parts[1];
    if(measured)script="local calls=0\nlocal function counted(...) calls=calls+1;return redis.call(...) end\nlocal function execute()\n"+script.replace(/redis\.call\(/g,'counted(')+"\nend\nlocal result=execute()\nreturn {result,calls}";
    const sha=createHash('sha1').update(script).digest('hex');
    const first=await request(['EVALSHA',sha,...parts.slice(2)]);
    if(!first.missing)return first.result;
    // NOSCRIPT is the only safe retry: the first script was not executed.
    const fallback=await request(['EVAL',script,...parts.slice(2)]);
    if(fallback.missing)throw Error('Redis script unavailable');
    return fallback.result;
  }
  return {
    async rate(key,now,limit=30){return await command(['EVAL',RATE,1,base+'rate:'+key+':'+Math.floor(now/60000)])<=limit;},
    async cleanup(){if(diagnosticRun===null)throw Error('Cannot clear production registry');await command(['DEL',...keys,...diagnosticPairs]);},
    async exchange(message,wire,now){
      const {sender,recipient,id,expiresAt,createdAt,kind,profile}=message;
      if(!/^[a-f0-9]{96}$/.test(sender)||!/^[a-f0-9]{96}$/.test(recipient)||sender===recipient)throw Error('Invalid exchange pair');
      const suffix=[sender,recipient].sort().join(':');
      const action=kind;
      if(!['memory-query','memory-offer','memory-receipt'].includes(action))throw Error('Invalid exchange kind');
      if(diagnosticRun!==null)diagnosticPairs.add(prefix+'exchange:'+suffix);
      const result=await command(['EVAL',EXCHANGE,4,keys[0],prefix+'handshake:'+suffix,prefix+'conversation:'+suffix,prefix+'exchange:'+suffix,now,sender,recipient,id,expiresAt,action,profile.offerId??'',profile.proof?.hash??profile.proofHash??'',JSON.stringify(wire),profile.topic,createdAt]);
      if(!Array.isArray(result))throw Error('Invalid exchange response');
      if(result[0]===-3)return {status:410};
      if(result[0]===-1)return {status:409};
      if(result[0]!==1||result.length>3)throw Error('Invalid exchange response');
      return {status:200,messages:result.slice(1).map(value=>JSON.parse(value))};
    },
    async conversation(message,wire,now){
      const {sender,recipient,createdAt,expiresAt,id,profile}=message;
      if(!/^[a-f0-9]{96}$/.test(sender)||!/^[a-f0-9]{96}$/.test(recipient)||sender===recipient)throw Error('Invalid conversation pair');
      const pair=[sender,recipient].sort(),suffix=pair.join(':'),handshake=prefix+'handshake:'+suffix,conversation=prefix+'conversation:'+suffix;
      if(diagnosticRun!==null)diagnosticPairs.add(conversation);
      const result=await command(['EVAL',CONVERSATION,3,keys[0],handshake,conversation,now,sender,recipient,createdAt,expiresAt,id,profile.action,profile.topic,profile.previous??'',JSON.stringify(wire),...pair]);
      if(!Array.isArray(result))throw Error('Invalid conversation response');
      if(result[0]===-1)return {status:409};
      if(result[0]===-2)return {status:409};
      if(result[0]===-3)return {status:410};
      if(![0,1].includes(result[0])||result.length>4)throw Error('Invalid conversation response');
      return {status:200,accepted:result[0]===1,messages:result.slice(1).map(value=>JSON.parse(value))};
    },
    async handshake(intent,wire,now){
      const {sender,recipient,createdAt,expiresAt}=intent;
      if(!/^[a-f0-9]{96}$/.test(sender)||!/^[a-f0-9]{96}$/.test(recipient)||sender===recipient)throw Error('Invalid handshake pair');
      const pair=prefix+'handshake:'+ [sender,recipient].sort().join(':');
      if(diagnosticRun!==null)diagnosticPairs.add(pair);
      const result=await command(['EVAL',HANDSHAKE,2,keys[0],pair,now,sender,recipient,createdAt,expiresAt,JSON.stringify(wire)]);
      if(!Array.isArray(result))throw Error('Invalid handshake response');
      if(result[0]===-1)return {status:409};
      if(result[0]===-3)return {status:410};
      if(result[0]===0)return {status:200,peer:null};
      if(result[0]===1&&typeof result[1]==='string'&&Number.isSafeInteger(result[2]))return {status:200,peer:JSON.parse(result[1]),expiresAt:result[2]};
      throw Error('Invalid handshake response');
    },
    async register(presence,wire,now){
      const result=await command(['EVAL',REGISTER,3,...keys,now,presence.expiresAt,presence.fingerprint,presence.createdAt,JSON.stringify(wire)]);
      if(!Array.isArray(result))throw Error('Invalid discovery store response');
      if(result[0]===-1)return {status:409};
      if(result[0]===-2)return {status:503};
      return {status:200,peers:result.map(value=>JSON.parse(value))};
    }
  };
}
module.exports={discoveryStore};
