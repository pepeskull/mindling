'use strict';

const PREFIX = 'mindling:{energy-v1-mainnet}:'; // Preserve existing payment keys.
const COMPARE = `
local previous = redis.call('MGET',unpack(KEYS))
for i,key in ipairs(KEYS) do
  if (previous[i] or '') ~= ARGV[i*2-1] then return 0 end
end
`;
const CAS = COMPARE+`
local updated = {}
for i,key in ipairs(KEYS) do
  local prior = ARGV[i*2-1]
  local next = ARGV[i*2]
  if next ~= '' and prior ~= next then
    table.insert(updated,key)
    table.insert(updated,next)
  end
end
if #updated > 0 then redis.call('MSET',unpack(updated)) end
return 1
`;

const VERIFY=COMPARE+'return 1 -- read-only compare';

const REPLAY_RATE = `
-- mindling-replay-rate
local n = redis.call('INCR',KEYS[2])
if n == 1 then redis.call('EXPIRE',KEYS[2],ARGV[3]) end
if n > tonumber(ARGV[2]) then return -1 end
if redis.call('SET',KEYS[1],'true','NX','PX',ARGV[1]) then return 1 end
return 0
`;

function failure(code, status = 409) {
  return Object.assign(new Error(code), {code, status});
}

function redisStore({url, token, fetcher = fetch} = {}) {
  if (!url || !token || !url.startsWith('https://')) throw failure('PAYMENT_UNAVAILABLE', 503);
  let syncToken;
  async function command(parts) {
    try {
      const response = await fetcher(url, {
        method: 'POST',
        redirect: 'error',
        headers: {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json',
          ...(syncToken?{'upstash-sync-token':syncToken}:{})},
        body: JSON.stringify(parts),
        signal: AbortSignal.timeout(5000)
      });
      const data = await response.json();
      if (!response.ok || !Object.hasOwn(data, 'result') || data.error) throw Error('Redis command failed');
      syncToken=response.headers.get('upstash-sync-token')||syncToken;
      return data.result;
    } catch {
      throw failure('LEDGER_UNAVAILABLE', 503);
    }
  }
  const decode = value => value == null ? null : JSON.parse(value);
  return {
    async get(key) {
      return decode(await command(['GET',PREFIX + key]));
    },
    async getMany(keys) {
      return (await command(['MGET',...keys.map(key=>PREFIX+key)])).map(decode);
    },
    async claimProof(key, ttl, rateKey, maximum, seconds) {
      const slot=Math.floor(Date.now()/1000/seconds);
      const result=await command(['EVAL',REPLAY_RATE,2,PREFIX+key,PREFIX+'rate:'+rateKey+':'+slot,ttl,maximum,seconds*2]);
      if(result===-1)throw failure('RATE_LIMITED',429);
      return result===1;
    },
    async rate(key, maximum, seconds) {
      const slot=Math.floor(Date.now()/1000/seconds);
      const source="local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n";
      const count=await command(['EVAL',source,1,PREFIX+'rate:'+key+':'+slot,seconds*2]);
      if(count>maximum)throw failure('RATE_LIMITED',429);
    },
    async forgetRecipient(key,job) {
      if(!/^ata-create:[a-f0-9]{64}$/.test(key))throw Error('Invalid recipient job key');
      const clear="if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0";
      await command(['EVAL',clear,1,PREFIX+key,JSON.stringify(job)]);
    },
    async change(keys, mutate) {
      if (new Set(keys).size !== keys.length) throw Error('Duplicate ledger key');
      const names = keys.map(key => PREFIX + key);
      for (let attempt = 0; attempt < 8; attempt++) {
        const raw = await command(['MGET', ...names]);
        const previous = raw.map(decode);
        const {writes, result} = mutate(previous);
        if(writes&&writes.length!==keys.length)throw Error('Incomplete ledger write');
        const next=writes?.map(value=>value==null?'':JSON.stringify(value));
        const changed=Boolean(next?.some((value,index)=>value!==(raw[index]??'')));
        if(next?.some((value,index)=>!value&&raw[index]!=null))throw Error('Payment records cannot be deleted');
        const args=raw.flatMap((value,index)=>[value??'',next?.[index]??'']);
        if(await command(['EVAL',changed?CAS:VERIFY,names.length,...names,...args])===1)return result;
      }
      throw failure('LEDGER_BUSY', 503);
    }
  };
}

module.exports = {redisStore, failure};
