'use strict';
// Separate Redis namespace and credentials; never use the payment store.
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
function discoveryStore({url,token,fetcher=fetch}={}){
  if(typeof url!=='string'||!url.startsWith('https://')||!token)throw Error('Discovery storage unconfigured');
  async function command(parts){
    const response=await fetcher(url,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(parts),signal:AbortSignal.timeout(5000)});
    const data=await response.json();
    if(!response.ok||data.error||!Object.hasOwn(data,'result'))throw Error('Discovery storage unavailable');
    return data.result;
  }
  return {
    async rate(key,now){return await command(['EVAL',RATE,1,PREFIX+'rate:'+key+':'+Math.floor(now/60000)])<=30;},
    async register(presence,wire,now){
      const result=await command(['EVAL',REGISTER,3,PREFIX+'expiry',PREFIX+'records',PREFIX+'created',now,presence.expiresAt,presence.fingerprint,presence.createdAt,JSON.stringify(wire)]);
      if(!Array.isArray(result))throw Error('Invalid discovery store response');
      if(result[0]===-1)return {status:409};
      if(result[0]===-2)return {status:503};
      return {status:200,peers:result.map(value=>JSON.parse(value))};
    }
  };
}
module.exports={discoveryStore};
