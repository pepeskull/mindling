'use strict';
const {generateKeyPairSync,sign,randomBytes}=require('node:crypto');

const load=name=>require('../src/server/payment/'+name+'.cjs');
const {redisStore}=load('store'), {authority,publicIdentity,signingMessage}=load('identity');
const {paymentHandler}=load('runtime');
const {payments,encryption,depositWallets}=load('payments');
const {derivation,rootCommitment}=load('derivation');
const ENERGY='/api/mindling/energy';
const address='So11111111111111111111111111111111111111112';
const seed='a5'.repeat(32);
const start=Date.UTC(2026,10,27,12);
let time=start,http=0,reads=0,writes=0,rest=0,scripts=0,bytes=0;
Date.now=()=>time;
const values=new Map(), statistics=[];
const count=(command,...args)=>{
  if(['GET','MGET'].includes(command))reads++;
  else if(command!=='EVAL')writes++;
  if(command==='GET')return values.get(args[0])??null;
  if(command==='MGET')return args.map(key=>values.get(key)??null);
  if(command==='SET'){
    if(args.includes('NX')&&values.has(args[0]))return null;
    values.set(args[0],args[1]);return 'OK';
  }
  if(command==='DEL'){for(const key of args)values.delete(key);return 1;}
  if(command==='INCR'){const next=Number(values.get(args[0])||0)+1;values.set(args[0],String(next));return next;}
  if(command==='EXPIRE')return 1;
  if(command==='MSET'){for(let i=0;i<args.length;i+=2)values.set(args[i],args[i+1]);return 'OK';}
  if(command==='EVAL'){
    scripts++;
    const [script,length,...parts]=args, keys=parts.slice(0,length), argv=parts.slice(length);
    if(script.includes("redis.call('DEL',KEYS[1])"))
      return count('GET',keys[0])===argv[0]?count('DEL',keys[0]):0;
    if(script.includes('mindling-replay-rate')){
      const n=count('INCR',keys[1]);if(n===1)count('EXPIRE',keys[1],argv[2]);
      return n>Number(argv[1])?-1:count('SET',keys[0],'true','NX','PX',argv[0])?1:0;
    }
    if(script.includes("redis.call('INCR'")){
      const n=count('INCR',keys[0]);if(n===1)count('EXPIRE',keys[0],argv[0]);return n;
    }
    const batched=script.includes("redis.call('MGET'");
    const previous=batched?count('MGET',...keys):keys.map(key=>count('GET',key));
    if(!previous.every((value,index)=>(value||'')===argv[index*2]))return 0;
    if(script.includes('read-only compare'))return 1;
    if(!batched){
      keys.forEach((key,index)=>argv[index*2+1]?count('SET',key,argv[index*2+1]):count('DEL',key));
      return 1;
    }
    const changed=[], deleted=[];
    keys.forEach((key,index)=>{
      const next=argv[index*2+1];if(next===(previous[index]||''))return;
      if(next)changed.push(key,next);else deleted.push(key);
    });
    if(changed.length)count('MSET',...changed);
    if(deleted.length)count('DEL',...deleted);
    return 1;
  }
  throw Error('Unexpected command '+command);
};
const store=redisStore({url:'https://fixture.invalid',token:'test',fetcher:async(_,{body})=>{
  rest++;
  const result={result:count(...JSON.parse(body))};
  bytes+=Buffer.byteLength(body)+Buffer.byteLength(JSON.stringify(result));
  return Response.json(result);
}});
let paymentId, availableFinance=false, finalized=false, lostBroadcast=true, recipientReady=true;
const chain={cluster:'mainnet',mintAddress:address,mintInfo:async()=>({mint:address,decimals:6}),
  finalizedSlot:async()=>0,
  depositTarget:async wallet=>({address:wallet,ata:wallet,reference:address}),
  recipientExists:async()=>recipientReady,
  prepareRecipient:async()=>({transaction:'create-ata',signature:'fixture-ata'}),
  check:async row=>availableFinance?{signature:row.id,slot:1,finalizedAt:time}:null,
  canSubmit:async()=>true,sweep:async row=>({transaction:'fixture-sweep',signature:'sweep-'+row.id}),
  sweepStatus:async()=>finalized?'FINALIZED':'PENDING',
  submit:async signed=>{
    if(signed.transaction==='create-ata'){recipientReady=true;return;}
    if(lostBroadcast){lostBroadcast=false;throw Error('fixture lost response');}
  }
};

async function run(){
  const keys=encryption(seed),derived=derivation(seed,rootCommitment(Buffer.from(seed,'hex')));
  const deposit=depositWallets(store,keys,derived),auth=authority(store,()=>time);
  const payment=payments(store,chain,derived,{now:()=>time,deposit,price:async mint=>({
    mint,asOf:time,freshUntil:time+60000,numerator:'100000000000',denominator:'1000000',decimals:6
  })});
  const runtime=async()=>({store,auth,payment:()=>payment,deposit});
  const local=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const identity=publicIdentity(local.publicKey.export({format:'jwk'}));
  const endpoint=paymentHandler({runtime});
  async function call(body,status=200){
    http++;
    const nonce=randomBytes(24).toString('hex'),issuedAt=time;
    const headers={host:'fixture.invalid',origin:'https://fixture.invalid',
      'x-mindling-key':Buffer.from(JSON.stringify(identity.publicKey)).toString('base64url'),
      'x-mindling-time':String(issuedAt),'x-mindling-nonce':nonce,
      'x-mindling-signature':sign('sha256',Buffer.from(signingMessage({...identity,nonce,issuedAt,route:ENERGY,body})),
        {key:local.privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')};
    const res={status(code){this.code=code;return this;},setHeader(){},json(data){this.body=data;}};
    await endpoint({method:'POST',headers,body},res);
    if(res.code!==status)throw Error(JSON.stringify({action:body.action,expected:status,actual:res.code,error:res.body?.error?.code}));
    return res.body;
  }
  async function measure(label,fn){
    const before=[http,rest,reads,writes,scripts,bytes];
    await fn();
    statistics.push([label,...[http,rest,reads,writes,scripts,bytes].map((value,index)=>value-before[index])]);
  }
  await measure('Deposit wallet initialization',()=>call({action:'payment-wallet'}));
  await measure('Opening checkout',async()=>{
    paymentId=(await call({action:'payment-open'})).session.id;
  });
  await measure('Checking unpaid payment',()=>call({action:'payment-check',id:paymentId},409));
  availableFinance=true;
  await measure('Check successful + automatic sweep',()=>call({action:'payment-check',id:paymentId}));
  finalized=true;
  await measure('Failed sweep recovery',()=>call({action:'payment-check',id:paymentId}));
  await measure('Payment receipt recovery',()=>call({action:'payment-check',id:paymentId}));
  recipientReady=false;
  time+=600000;
  await measure('Opening checkout with missing recipient ATA',()=>call({action:'payment-open'}));
  console.table(statistics.map(([operation,http,rest,reads,writes,scripts,bytes])=>({operation,http,rest,reads,writes,scripts,bytes})));
  return {statistics,total:statistics.reduce((sum,row)=>sum.map((value,index)=>value+row[index+1]),[0,0,0,0,0,0])};
}
if(require.main===module)run().then(result=>process.stdout.write(JSON.stringify(result)+'\n')).catch(error=>{console.error(error.message);process.exitCode=1;});
