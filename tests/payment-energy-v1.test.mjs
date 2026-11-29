import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createCipheriv,createPrivateKey,hkdfSync,randomBytes,sign} from 'node:crypto';
import {createLocalIdentity} from '../src/identity/identity.js';
import {applyPaymentReceipt} from '../src/payment/payment-client.js';
import {migrateLocalEnergy,energyAt,ENERGY_INTERVAL,spendEnergy} from '../src/economy/energy.js';
import storeModule from '../src/server/payment/store.cjs';
import identityModule from '../src/server/payment/identity.cjs';
import paymentModule from '../src/server/payment/payments.cjs';
import runtimeModule from '../src/server/payment/runtime.cjs';
import marketModule from '../src/server/payment/market-price.cjs';
import pumpModule from '../src/server/payment/pump-market.cjs';
import derivationModule from '../src/server/payment/derivation.cjs';
import solanaModule from '../src/server/payment/solana.cjs';
import * as solana from '@solana/kit';
import * as spl from '@solana-program/token';

const {redisStore}=storeModule;
const {authority,publicIdentity,signingMessage,sha256}=identityModule;
const {encryption,payments,depositWallets}=paymentModule;
const {marketPrice,quoteUnits,SOL_USD}=marketModule;
const {derivation,rootCommitment}=derivationModule;
const seed='d1'.repeat(32),commitment=rootCommitment(Buffer.from(seed,'hex'));
const derived=derivation(seed,commitment);
const {paymentHandler,runtimeFor}=runtimeModule;
const nowBase=Date.UTC(2026,10,26,13);
const own={fingerprint:sha256('owner fixture'),displayId:'ML-0000-0000-0000',publicKey:{}};
const id=value=>sha256(String(value));

function memoryRedis() {
  const values=new Map();
  let compareAttempts=0;
  const fetcher=async (_url,{body})=>{
    const [operation,...args]=JSON.parse(body);
    let result;
    switch(operation) {
      case 'GET':result=values.get(args[0])??null; break;
      case 'MGET':result=args.map(key=>values.get(key)??null);break;
      case 'GETDEL':result=values.get(args[0])??null;values.delete(args[0]);break;
      case 'SET':
        if(args[2]==='NX'&&values.has(args[0]))result=null;
        else {values.set(args[0],args[1]);result='OK';}
        break;
      case 'SCAN':result=['0',[...values.keys()].filter(key=>key.startsWith(args[2].slice(0,-1)))];break;
      case 'EVAL': {
        const [script,length,...rest]=args;
        if(script.includes('mindling-replay-rate')){
          const n=Number(values.get(rest[1])||0)+1;
          values.set(rest[1],String(n));
          if(n>Number(rest[3])){result=-1;break;}
          if(values.has(rest[0])){result=0;break;}
          values.set(rest[0],'true');result=1;break;
        }
        if(script.includes("redis.call('DEL',KEYS[1])")){
          result=values.get(rest[0])===rest[1]?Number(values.delete(rest[0])):0;break;
        }
        if(script.includes('INCR')){
          result=Number(values.get(rest[0])||0)+1;
          values.set(rest[0],String(result));break;
        }
        compareAttempts++;
        const keys=rest.slice(0,length), argv=rest.slice(length);
        result=keys.every((key,index)=>(values.get(key)||'')===argv[index*2])?1:0;
        if(result===1&&!script.includes('read-only compare')){
          keys.forEach((key,index)=>{
            const value=argv[index*2+1];
            if(value===(values.get(key)||''))return;
            if(value)values.set(key,value);else values.delete(key);
          });
        }
        break;
      }
      default:throw Error('Unexpected Redis command '+operation);
    }
    return Response.json({result});
  };
  const store=redisStore({url:'https://redis.invalid',token:'mock',fetcher});
  return {store,values,fetcher,get compareAttempts(){return compareAttempts;}};
}
async function setup() {
  const redis=memoryRedis();
  let time=nowBase;
  return {...redis,clock:()=>time,tick:ms=>time+=ms};
}

test('one signed P-256 request binds the body, route, expiry and existing wallet identity',async()=>{
  const {store,clock,tick}=await setup(),auth=authority(store,clock),local=await createLocalIdentity();
  const identity=publicIdentity(local.publicKey),route='/api/mindling/energy',body={action:'payment-open'};
  const key=createPrivateKey({key:local.privateKey,format:'jwk'});
  const headers=(nonce,issuedAt=clock())=>({
    'x-mindling-key':Buffer.from(JSON.stringify(identity.publicKey)).toString('base64url'),
    'x-mindling-time':String(issuedAt),'x-mindling-nonce':nonce,
    'x-mindling-signature':sign('sha256',Buffer.from(signingMessage({...identity,nonce,issuedAt,route,body})),
      {key,dsaEncoding:'ieee-p1363'}).toString('hex')
  });
  const proof=headers('f'.repeat(48));
  await assert.rejects(auth.verify(proof,route,{action:'payment-check'},'ip'),{code:'INVALID_SIGNATURE'});
  await assert.rejects(auth.verify(proof,'/wrong',body,'ip'),{code:'INVALID_SIGNATURE'});
  const results=await Promise.allSettled([auth.verify(proof,route,body,'ip'),auth.verify(proof,route,body,'ip')]);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(results.find(result=>result.status==='fulfilled').value.fingerprint,identity.fingerprint);
  assert.equal(results.find(result=>result.status==='rejected').reason.code,'PAYMENT_SIGNATURE_REPLAYED');
  const expired=headers('e'.repeat(48));
  tick(120001);
  await assert.rejects(auth.verify(expired,route,body,'ip'),{code:'PAYMENT_SIGNATURE_EXPIRED'});
});

const account=(await solana.createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(3))).address;
function mockChain() {
  let paid=false,finalized=false;
  return {allow:()=>{paid=true;},finalize:()=>{finalized=true;},chain:{
    cluster:'mainnet',mintAddress:account,mintInfo:async()=>({mint:account,decimals:6,tokenProgram:spl.TOKEN_PROGRAM_ADDRESS}),
    finalizedSlot:async()=>10,canSubmit:async()=>true,recipientExists:async()=>true,
    depositTarget:async (address,program,reference=account)=>({address,ata:address,reference}),
    check:async()=>paid?{signature:'9'.repeat(88),slot:11,finalizedAt:nowBase}:null,
    sweep:async()=>({transaction:'test-sweep',signature:'8'.repeat(88)}),
    sweepStatus:async()=>finalized?'FINALIZED':'PENDING',
    submit:async()=>{}
  }};
}

function serviceFor(store,chain,options={}){
  const deposit=depositWallets(store,encryption(seed),derived);
  return payments(store,chain,derived,{deposit,...options});
}

function sealLegacy(secret,row){
  const iv=Buffer.alloc(12,1);
  const key=hkdfSync('sha256',Buffer.from(seed,'hex'),'mindling-energy-v1','deposit',32);
  const seal=createCipheriv('aes-256-gcm',key,iv);
  seal.setAAD(Buffer.from(JSON.stringify(['mindling-mainnet','deposit',row.id,row.owner,row.address,row.mint])));
  return {version:'v1',iv:iv.toString('hex'),
    ciphertext:Buffer.concat([seal.update(secret),seal.final()]).toString('hex'),
    tag:seal.getAuthTag().toString('hex')};
}

test('wallet bootstrap derives a permanent address without writing Redis and preserves old keys',async()=>{
  const {store,values}=await setup(),cipher=encryption(seed),owner=own.fingerprint;
  const wallets=depositWallets(store,cipher,derived);
  const [first,second]=await Promise.all([wallets.ensure(owner),wallets.ensure(owner)]);
  assert.deepEqual(first,second);
  assert.deepEqual(Object.keys(first),['address','derivation','pending']);
  assert.equal(first.derivation,'derived-v1');
  assert.equal(values.size,0);
  assert.notEqual(first.address,(await wallets.ensure(id('second owner'))).address);
  assert.equal((await depositWallets(store,cipher,derivation(
    JSON.stringify({v1:seed,v2:'33'.repeat(32)}),commitment)).ensure(owner)).address,first.address);
  assert.throws(()=>derivation('33'.repeat(32),commitment).wallet(owner),{code:'PAYMENT_WALLET_ROOT_UNAVAILABLE'});
  assert.throws(()=>derivation(seed).wallet(owner),{code:'PAYMENT_WALLET_ROOT_UNAVAILABLE'});
  await assert.rejects(wallets.ensure(owner,account),{code:'DEPOSIT_KEY_MISMATCH'});
  const secret=await wallets.secretFor({owner,address:first.address,walletKind:first.derivation});
  assert.equal(solana.getBase58Decoder().decode(secret.subarray(32)),first.address);
  secret.fill(0);
  const previousOwner=id('legacy owner'),legacyId=id('legacy payment').slice(0,48);
  const {address,secret:legacySecret}=derived.wallet(id('seed for fixture only'));
  const legacy={id:legacyId,owner:previousOwner,address,mint:account,quote:{asOf:nowBase}};
  legacy.sealed=sealLegacy(legacySecret,legacy);
  legacySecret.fill(0);
  await store.change(['checkout:'+previousOwner,'payment:'+legacyId],()=>({writes:[{id:legacyId},legacy]}));
  assert.deepEqual(await wallets.ensure(previousOwner),{address,derivation:'legacy',pending:legacyId});
  assert.deepEqual(await store.get('payment:'+legacyId),legacy);
  const recovered=await wallets.secretFor(legacy);
  assert.equal(solana.getBase58Decoder().decode(recovered.subarray(32)),address);
  recovered.fill(0);
  const {chain}=mockChain();
  const payment=serviceFor(store,chain,{now:()=>nowBase,price:priceAt(()=>nowBase)});
  assert.equal((await payment.open(previousOwner,{recoverOnly:true,recoveryId:legacyId})).address,address);
  const order=await payment.open(previousOwner);
  assert.equal(order.address,address);
  assert.equal((await wallets.ensure(previousOwner)).address,address);
  assert.equal(await store.get('deposit:'+previousOwner),null);
  assert.deepEqual(await store.get('payment:'+legacyId),legacy);
});

function mockedResponse(){
  return Object.assign(new EventEmitter(),{
    status(code){this.code=code;return this;},
    json(body){this.body=body;return this;},
    setHeader(){}
  });
}

for(const [label,tokenProgram] of [['SPL',spl.TOKEN_PROGRAM_ADDRESS],['Token-2022',pumpModule.TOKEN_2022]]){
  test('platform creates the '+label+' ATA and sweeps with the deposit as authority',async()=>{
    const makeKey=n=>solana.createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(n),true);
    const [treasury,{address:mint},{address:blockhash}]=await Promise.all([1,3,4].map(makeKey));
    const walletSecret=[...new Uint8Array(32).fill(1),...solana.getBase58Encoder().encode(treasury.address)];
    const owned=derived.wallet(id('ATA fixture wallet'));
    const [destination]=await spl.findAssociatedTokenPda({owner:treasury.address,mint,tokenProgram});
    const holding=(owner,amount)=>{
      const bytes=spl.getTokenEncoder().encode({mint,owner,amount,delegate:null,state:1,isNative:null,
        delegatedAmount:0,closeAuthority:null});
      const raw=tokenProgram===pumpModule.TOKEN_2022?Buffer.concat([bytes,Buffer.from([2,7,0,0,0])]):bytes;
      return {owner:tokenProgram,data:[Buffer.from(raw).toString('base64'),'base64']};
    };
    const accounts=new Map();
    const calls=[];
    let balance=0;
    const rpc=async(method,key)=>{
      calls.push(method);
      if(method==='getAccountInfo')return {value:accounts.get(key)??null};
      if(method==='getLatestBlockhash')return {value:{blockhash,lastValidBlockHeight:77}};
      if(method==='getFeeForMessage')return {value:10000};
      if(method==='getMinimumBalanceForRentExemption')return 2000000;
      if(method==='getBalance')return {value:balance};
      throw Error('Unexpected RPC method '+method);
    };
    const chain=solanaModule.solanaAdapter({apiKey:'mock',mintAddress:mint,walletSecret:JSON.stringify(walletSecret),rpc});
    const target=await chain.depositTarget(owned.address,tokenProgram);
    assert.equal(await chain.recipientExists(target,tokenProgram),false);
    await assert.rejects(chain.prepareRecipient(target,tokenProgram),{code:'TREASURY_SOL_INSUFFICIENT'});
    balance=3000000;
    const decode=signed=>{
      const tx=solana.getTransactionDecoder().decode(Buffer.from(signed.transaction,'base64'));
      return {tx,message:solana.getCompiledTransactionMessageDecoder().decode(tx.messageBytes)};
    };
    const prepared=decode(await chain.prepareRecipient(target,tokenProgram));
    assert.equal(prepared.message.staticAccounts[0],treasury.address);
    const create=prepared.message.instructions.at(-1);
    const keys=prepared.message.staticAccounts;
    assert.equal(keys[create.programAddressIndex],spl.ASSOCIATED_TOKEN_PROGRAM_ADDRESS);
    assert.deepEqual(create.accountIndices.slice(0,4).map(index=>keys[index]),[treasury.address,target.ata,owned.address,mint]);
    assert.equal(create.data[0],1); // CreateIdempotent
    assert.deepEqual(Object.keys(prepared.tx.signatures),[treasury.address]);

    accounts.set(target.ata,holding(owned.address,19900001n));
    accounts.set(destination,holding(treasury.address,0n));
    calls.length=0;
    assert.equal(await chain.recipientExists(target,tokenProgram),true);
    assert.deepEqual(calls,['getAccountInfo']);
    const swept=decode(await chain.sweep({...target,mint,tokenProgram,decimals:6,units:'19900000'},owned.secret));
    owned.secret.fill(0);
    assert.equal(swept.message.staticAccounts[0],treasury.address);
    assert(swept.tx.signatures[owned.address]);
    assert(swept.tx.signatures[treasury.address]);
    assert.equal(swept.message.instructions.length,2); // Keep the deposit ATA open.
    assert.equal(spl.getTransferCheckedInstructionDataDecoder().decode(swept.message.instructions.at(-1).data).amount,19900000n);
    assert(!calls.includes('getMinimumBalanceForRentExemption'));
  });
}

async function publicMarket(now) {
  const {pumpSnapshot,addresses,PUMP,SWAP,FEE,SOL,TOKEN_2022}=pumpModule;
  const settings={graduation:'curve',lowLiquidity:false,stale:false,oracleStale:false,mismatch:false,usd:'10000000000',slot:10};
  const mint=account, token=spl.TOKEN_PROGRAM_ADDRESS, keys=await addresses(mint,TOKEN_2022);
  const supply=1_000_000_000_000_000n, reserve=30_000_000_000n;
  const encode=solana.getAddressEncoder();
  const accountFor=(owner,bytes,lamports=1)=>({owner,lamports,data:[Buffer.from(bytes).toString('base64'),'base64']});
  const anchor=(length,discriminator)=>{
    const value=Buffer.alloc(length);
    Buffer.from(discriminator).copy(value);
    return value;
  };
  const mintData=Buffer.alloc(234);
  mintData.set(spl.getMintEncoder().encode({decimals:6,supply,isInitialized:true,freezeAuthority:null,mintAuthority:null}));
  mintData[165]=1;
  mintData.writeUInt16LE(18,166);mintData.writeUInt16LE(64,168);
  const holding=(program,mint,owner,amount,native=null)=>{
    const bytes=Buffer.from(spl.getTokenEncoder().encode({mint,owner,amount,delegate:null,state:1,
      isNative:native,delegatedAmount:0n,closeAuthority:null}));
    return accountFor(program,program===TOKEN_2022?Buffer.concat([bytes,Buffer.from([2,7,0,0,0])]):bytes);
  };
  const fees=anchor(109,[143,52,146,187,219,123,76,155]);
  fees.writeUInt32LE(1,65);fees.writeBigUInt64LE(200n,93);
  let snapshots=0;
  const rpc=async(method,ids,options)=>{
    if(method==='getBlockTime')return Math.floor(now()/1000)-(settings.stale?100:2);
    assert.equal(method,'getMultipleAccounts');
    assert.equal(options.commitment,'finalized');
    assert.deepEqual(ids,[mint,keys.curve,keys.pool,keys.curveVault,keys.baseVault,keys.quoteVault,keys.curveFee,keys.swapFee,keys.swapGlobal]);
    snapshots++;
    const curve=anchor(115,[23,183,248,55,96,216,172,96]);
    curve.writeBigUInt64LE(supply,8);curve.writeBigUInt64LE(reserve,16);
    curve.writeBigUInt64LE(supply/2n,24);curve.writeBigUInt64LE(settings.lowLiquidity?10n:5_000_000_000n,32);
    curve.writeBigUInt64LE(supply,40);
    curve[48]=settings.graduation==='curve'?0:1;
    const pool=anchor(261,[241,154,109,4,17,177,109,188]);
    pool.set(encode.encode(keys.authority),11);pool.set(encode.encode(settings.mismatch?SOL:mint),43);
    pool.set(encode.encode(SOL),75);pool.set(encode.encode(keys.baseVault),139);pool.set(encode.encode(keys.quoteVault),171);
    pool.writeBigUInt64LE(supply/2n,203);
    pool.writeBigUInt64LE(BigInt.asUintN(64,-5_000_000_000n),245);pool.writeBigUInt64LE((1n<<64n)-1n,253);
    const global=anchor(57,[149,8,156,202,160,252,176,217]);
    return {context:{slot:settings.slot},value:[
      accountFor(TOKEN_2022,mintData),
      accountFor(PUMP,curve,5_000_000_000),
      settings.graduation==='pool'?accountFor(SWAP,pool):null,
      holding(TOKEN_2022,mint,keys.curve,supply/2n),holding(TOKEN_2022,mint,keys.pool,supply),
      holding(token,SOL,keys.pool,35_000_000_000n,2039280n),accountFor(FEE,fees),accountFor(FEE,fees),
      accountFor(SWAP,global)
    ]};
  };
  const fetcher=async url=>{
    assert.equal(new URL(url).origin,'https://hermes.pyth.network');
    return Response.json({parsed:[{id:SOL_USD,price:{price:settings.usd,conf:'1000000',expo:-8,
      publish_time:Math.floor(now()/1000)-(settings.oracleStale?110:2)}}]});
  };
  return {settings,mint,tokenProgram:TOKEN_2022,mintAccount:accountFor(TOKEN_2022,mintData),holding,rpc,
    snapshot:pumpSnapshot(rpc,now),fetcher,calls:()=>snapshots};
}

test('payment HTTP fails closed with the default pin and restores new and legacy checkout with the correct v1 pin',async t=>{
  const {store,values,fetcher}=memoryRedis();
  const market=await publicMarket(Date.now);
  const {mint,tokenProgram}=market;
  let priceRequests=0;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if(url==='https://redis.invalid')return fetcher(url,options);
    assert.equal(new URL(url).origin,'https://hermes.pyth.network');
    priceRequests++;
    return market.fetcher(url);
  });

  const owners=await Promise.all([createLocalIdentity(),createLocalIdentity()]);
  const [newOwner,legacyOwner]=owners.map(owner=>publicIdentity(owner.publicKey));
  const oldWallet=derived.wallet(id('separate legacy deposit fixture'));
  const legacyKey='deposit:'+legacyOwner.fingerprint;
  const legacy={id:legacyKey,owner:legacyOwner.fingerprint,address:oldWallet.address};
  legacy.sealed=sealLegacy(oldWallet.secret,legacy);
  oldWallet.secret.fill(0);
  await store.change([legacyKey],()=>({writes:[legacy]}));
  const expected=derived.wallet(newOwner.fingerprint);
  expected.secret.fill(0);
  const deposits=new Map();
  for(const address of [expected.address,legacy.address]){
    const [ata]=await spl.findAssociatedTokenPda({owner:address,mint,tokenProgram});
    deposits.set(ata,market.holding(tokenProgram,mint,address,0n));
  }
  const rpc=async (method,key,options)=>{
    if(method==='getAccountInfo')return {value:key===mint?market.mintAccount:deposits.get(key)??null};
    if(method==='getSlot')return 10;
    assert(['getMultipleAccounts','getBlockTime'].includes(method),`Unexpected RPC method ${method}`);
    return market.rpc(method,key,options);
  };
  const treasurySeed=new Uint8Array(32).fill(11);
  const treasury=await solana.createKeyPairSignerFromPrivateKeyBytes(treasurySeed);
  const env={UPSTASH_REDIS_REST_URL:'https://redis.invalid',UPSTASH_REDIS_REST_TOKEN:'mock',
    ENCRYPTION_KEY:seed,HELIUS_API_KEY:'mock',MIND_TOKEN_MINT:mint,
    WALLET_PRIVATE_KEY:JSON.stringify([...treasurySeed,...solana.getBase58Encoder().encode(treasury.address)])};
  const route='/api/mindling/energy';
  const endpoint=(config,options)=>paymentHandler({runtime:()=>runtimeFor(config,{rpc,...options})});
  async function call(handler,index,body){
    const identity=publicIdentity(owners[index].publicKey);
    const key=createPrivateKey({key:owners[index].privateKey,format:'jwk'});
    const nonce=randomBytes(24).toString('hex'),issuedAt=Date.now();
    const headers={host:'fixture.invalid',origin:'https://fixture.invalid',
      'x-mindling-key':Buffer.from(JSON.stringify(identity.publicKey)).toString('base64url'),
      'x-mindling-time':String(issuedAt),'x-mindling-nonce':nonce,
      'x-mindling-signature':sign('sha256',Buffer.from(signingMessage({...identity,nonce,issuedAt,route,body})),
        {key,dsaEncoding:'ieee-p1363'}).toString('hex')};
    const res=mockedResponse();
    await handler({method:'POST',headers,body},res);
    return {status:res.code,body:res.body};
  }
  const initialize={action:'payment-wallet'};
  const missing={status:503,body:{error:{code:'PAYMENT_WALLET_ROOT_UNAVAILABLE'}}};
  const unconfigured=endpoint(env);
  assert.deepEqual(await call(unconfigured,0,initialize),missing);
  assert.equal(values.size,1);
  assert.deepEqual(await call(unconfigured,1,initialize),{status:200,
    body:{wallet:{address:legacy.address,derivation:'legacy',pending:null}}});
  assert.deepEqual(await call(unconfigured,1,{action:'payment-open',address:legacy.address}),missing);
  assert.deepEqual(await call(endpoint(env,{commitment:'0'.repeat(64)}),0,initialize),missing);
  assert.equal(priceRequests,0);

  const configured=endpoint(env,{commitment});
  const keyring=endpoint({...env,ENCRYPTION_KEY:JSON.stringify({v1:seed,v2:'33'.repeat(32)})},{commitment});
  for(const handler of [configured,keyring]){
    assert.deepEqual(await call(handler,0,initialize),{status:200,
      body:{wallet:{address:expected.address,derivation:'derived-v1',pending:null}}});
  }
  for(const [index,address] of [[0,expected.address],[1,legacy.address]]){
    const reply=await call(keyring,index,{action:'payment-open',address});
    assert.equal(reply.status,200,JSON.stringify(reply.body));
    const {session}=reply.body;
    assert.equal(session.address,address);
    assert.equal(session.payable,true);
    assert.equal(session.units,'663333333334');
    assert.match(session.reference,/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  }
  assert.equal(priceRequests,2);
  assert.deepEqual(await store.get(legacyKey),legacy);
  assert.equal(await store.get('deposit:'+newOwner.fingerprint),null);
});

test('Pump.fun pre-graduation and canonical PumpSwap use exact integer units including the signed pool reserve adjustment',async()=>{
  const {store,clock,tick}=await setup(),market=await publicMarket(clock);
  const price=marketPrice({...market,now:clock});
  const quote=()=>price(market.mint,6,market.tokenProgram);
  const curve=await quote();
  assert.equal(curve.freshUntil,nowBase+88000);
  assert.equal(quoteUnits(curve,6),'663333333334');
  assert.equal(quoteUnits({numerator:'300000000000',denominator:'1000000',decimals:6},6),'6633334');
  tick(5000);market.settings.slot++;
  market.settings.graduation='migrating';
  await assert.rejects(quote(),{code:'MARKET_PRICE_UNAVAILABLE'});
  market.settings.graduation='pool';
  const pool=await quote();
  assert.equal(quoteUnits(pool,6),'663333333334');
  assert.equal(market.calls(),3);
  market.settings.usd='12000000000';
  assert.equal(quoteUnits(await quote(),6),'552777777778');
  assert.equal(await store.get('market:pump:'+market.mint),null);
});

test('stale snapshots, stale SOL feed, wrong pool mint and insufficient real depth cannot make a quote',async()=>{
  for(const settings of [{stale:true},{oracleStale:true},{lowLiquidity:true},{graduation:'pool',mismatch:true}]){
    const {store,clock}=await setup(),market=await publicMarket(clock);
    Object.assign(market.settings,settings);
    await assert.rejects(marketPrice({...market,now:clock})(market.mint,6,market.tokenProgram),{code:'MARKET_PRICE_UNAVAILABLE'});
    assert.equal(await store.get('market:pump:'+market.mint),null);
  }
});

const priceAt=clock=>async mint=>({mint,asOf:clock(),freshUntil:clock()+60000,numerator:'100000000000',denominator:'1000000',decimals:6});
const browserSignature='4'.repeat(88);
function receiptFor(owner,id,extra={}){
  return {version:2,id,owner,paymentSignature:browserSignature,slot:12,
    mint:account,units:'19900000',finalizedAt:nowBase,creditedAt:nowBase,...extra};
}

test('one active quote is signed, immutable, and works without sponsorship or a checkout fee guard',async()=>{
  const {store,clock,tick,values}=await setup(),owner=own.fingerprint;
  const {chain,allow}=mockChain();
  const payment=serviceFor(store,chain,{now:clock,price:priceAt(clock)});
  // Old finance records must have no effect.
  await store.change(['financial-sponsor','financial-control'],()=>({writes:[{today:999999999},{state:'PAUSED'}]}));
  const session=await payment.open(owner);
  assert(session.payable);
  assert.equal(session.expiresAt-clock(),600000);
  assert.deepEqual(await payment.open(owner),session);
  const key='payment:'+session.id;
  assert(!JSON.stringify(await store.get(key)).includes(session.address));
  await store.change([key],([row])=>({writes:[{...row,units:'1'}]}));
  await assert.rejects(payment.check(owner,session.id),{code:'PAYMENT_QUOTE_INVALID'});
  await store.change([key],([row])=>({writes:[{...row,units:session.units}]}));
  allow();
  const verified=await payment.check(owner,session.id);
  assert.equal(verified.receipt.owner,owner);
  assert.equal(verified.sweep,'SUBMITTED');
  await assert.rejects(payment.open(owner),{code:'PAYMENT_SESSION_ACTIVE'});
  tick(600000);
  const next=await payment.open(owner);
  assert.equal(next.address,session.address);
  assert.notEqual(next.id,session.id);
  const prior=await payment.open(owner,{recoverOnly:true,recoveryId:session.id});
  assert.equal(prior.payable,false);
  assert.deepEqual((await payment.check(owner,session.id)).receipt,verified.receipt);
  assert.equal([...values.keys()].filter(key=>key.includes(':deposit:')).length,0);
});

test('an unavailable price issues no quote and a missing ATA gates the deposit until finalized',async()=>{
  const {store,clock,values}=await setup(),owner=own.fingerprint,{chain}=mockChain();
  const deposit=depositWallets(store,encryption(seed),derived);
  const address=(await deposit.ensure(owner)).address;
  let priceAvailable=false,ready=false,builds=0;
  const price=async mint=>{
    if(!priceAvailable)throw storeModule.failure('MARKET_PRICE_UNAVAILABLE',503);
    return priceAt(clock)(mint);
  };
  chain.recipientExists=async()=>ready;
  chain.prepareRecipient=async()=>{
    builds++;
    return {signature:'ata-signature',transaction:'signed-ata'};
  };
  const sent=[];
  chain.submit=async signed=>{sent.push(signed.transaction);};
  const payment=payments(store,chain,derived,{now:clock,deposit,price});
  const handler=paymentHandler({runtime:async()=>({store,deposit,auth:{verify:async()=>own},payment:()=>payment})});
  async function open(){
    const response=mockedResponse();
    await handler({method:'POST',headers:{host:'mindling.test',origin:'https://mindling.test'},
      body:{action:'payment-open',address}},response);
    return response;
  }
  assert.equal((await open()).body.error.code,'MARKET_PRICE_UNAVAILABLE');
  assert.equal(builds,0);
  priceAvailable=true;
  assert.equal((await open()).body.error.code,'PAYMENT_ACCOUNT_PENDING');
  assert.equal(await store.get('checkout:'+owner),null);
  assert.equal((await open()).body.error.code,'PAYMENT_ACCOUNT_PENDING');
  assert.equal(builds,1);
  assert.deepEqual(sent,['signed-ata','signed-ata']);
  assert([...values.keys()].some(key=>key.includes(':ata-create:')));
  ready=true;
  const a=(await open()).body.session,b=(await open()).body.session;
  assert.deepEqual(a,b);
  assert(a.payable);
  assert.equal(a.units,'19900000');
  assert.equal(a.address,address);
  assert.equal(a.expiresAt-clock(),600000);
  assert.equal(a.qrPayload,undefined);
  assert.equal(sent.length,2);
  assert(![...values.keys()].some(key=>key.includes(':ata-create:')));
  await assert.rejects(payment.open(id('wrong owner'),{recoverOnly:true,recoveryId:a.id}),{code:'PAYMENT_NOT_FOUND'});
});

test('array actions, client-supplied amounts and another quote’s transaction cannot change a credit',async()=>{
  const {store,clock,tick}=await setup(),owner=own.fingerprint,{chain,allow}=mockChain();
  const payment=serviceFor(store,chain,{now:clock,price:priceAt(clock)});
  const handler=paymentHandler({runtime:async()=>({auth:{verify:async()=>own},payment:()=>payment})});
  const session=await payment.open(owner);
  for(const body of [{action:['payment-check'],id:session.id},
    {action:'payment-check',id:session.id,units:'1'}]){
    const response=mockedResponse();
    await handler({method:'POST',headers:{host:'mindling.test'},body},response);
    assert.equal(response.code,400);
  }
  allow();
  await payment.check(owner,session.id);
  tick(600000);
  const later=await payment.open(owner);
  await assert.rejects(payment.check(owner,later.id),{code:'PAYMENT_ALREADY_CREDITED'});
});

test('unknown recipient creation cannot sign another transaction or display a payable quote',async()=>{
  const {store,clock}=await setup(),{chain}=mockChain(),owner=own.fingerprint;
  const service=serviceFor(store,chain,{now:clock,price:priceAt(clock)});
  let builds=0;
  chain.recipientExists=async()=>false;
  chain.prepareRecipient=async()=>{builds++;return {signature:'first-ata',transaction:'wire'};};
  chain.submit=async()=>{throw storeModule.failure('CHAIN_UNAVAILABLE',503);};
  await assert.rejects(service.open(owner),{code:'CHAIN_UNAVAILABLE'});
  chain.sweepStatus=async()=>'UNKNOWN';
  await assert.rejects(service.open(owner),{code:'PAYMENT_ACCOUNT_REVIEW'});
  assert.equal(builds,1);
  assert.equal(await store.get('checkout:'+owner),null);
});

test('a real fee shortage after verification leaves the receipt and a specific sweep notice',async()=>{
  const {store,clock}=await setup(),{chain,allow}=mockChain(),owner=own.fingerprint;
  const payment=serviceFor(store,chain,{now:clock,price:priceAt(clock)});
  const order=await payment.open(owner);
  allow();
  const build=chain.sweep;
  chain.sweep=async()=>{throw storeModule.failure('TREASURY_SOL_INSUFFICIENT',503);};
  const first=await payment.check(owner,order.id);
  assert.equal(first.sweep,'PENDING');
  assert.equal(first.sweepDetail,'TREASURY_SOL_INSUFFICIENT');
  chain.sweep=build;
  const recovered=await payment.check(owner,order.id);
  assert.equal(recovered.sweep,'SUBMITTED');
  assert.deepEqual(recovered.receipt,first.receipt);
});

test('parallel checks issue one receipt and await an interrupted sweep recoverable on the next request',async()=>{
  const {store,clock,values}=await setup(),owner=own.fingerprint;
  const {chain,allow,finalize}=mockChain();
  const sent=[];
  let released;
  const sentGate=new Promise(resolve=>released=resolve);
  let reached;
  const broadcasting=new Promise(resolve=>reached=resolve);
  chain.submit=async signed=>{sent.push(signed);reached();await sentGate;throw Error('Lost outcome');};
  const payment=serviceFor(store,chain,{now:clock,price:priceAt(clock)});
  const session=await payment.open(owner);
  await assert.rejects(payment.check(owner,session.id),{code:'PAYMENT_PENDING'});
  allow();
  let returned=false;
  const result=payment.check(owner,session.id).then(value=>{returned=true;return value;});
  await broadcasting;
  assert.equal(returned,false);
  assert.equal((await store.get('payment:'+session.id)).sweep.state,'SUBMITTED');
  released();
  const [a,b]=await Promise.all([result,payment.check(owner,session.id)]);
  assert.deepEqual(a.receipt,b.receipt);
  assert.equal(a.receipt.version,2);
  assert.equal(a.receipt.owner,owner);
  assert(![...values.keys()].some(key=>key.includes(':energy:')));
  assert.equal(sent.length,2);
  assert.deepEqual(sent[0],sent[1]);
  await assert.rejects(payment.check(id('wrong owner'),session.id),{code:'PAYMENT_NOT_FOUND'});
  const restarted=serviceFor(store,chain,{now:clock,price:priceAt(clock)});
  finalize();
  const recovered=await restarted.check(owner,session.id);
  assert.equal(recovered.sweep,'FINALIZED');
  assert.deepEqual(recovered.receipt,a.receipt);
  assert.equal((await store.get('payment:'+session.id)).sweep.signed,undefined);
  assert.equal(sent.length,2);
});

test('an ambiguous signed sweep never creates replacement bytes before finalized failure',async()=>{
  const {store,clock}=await setup(),{chain,allow}=mockChain(),owner=own.fingerprint;
  let builds=0;
  const original=chain.sweep;
  chain.sweep=async row=>{builds++;return original(row);};
  const service=serviceFor(store,chain,{now:clock,price:priceAt(clock)});
  const order=await service.open(owner);
  allow();
  await service.check(owner,order.id);
  chain.sweepStatus=async()=> 'UNKNOWN';
  assert.equal((await service.check(owner,order.id)).sweep,'REVIEW');
  assert.equal(builds,1);
  chain.sweepStatus=async()=> 'FAILED';
  assert.equal((await service.check(owner,order.id)).sweep,'PENDING');
  await service.check(owner,order.id);
  assert.equal(builds,2);
});

test('historic receipt is revalidated from its payment journal without reading historic Energy',async()=>{
  const {store,clock}=await setup(),owner=own.fingerprint,{chain}=mockChain();
  const payment=serviceFor(store,chain,{now:clock,price:priceAt(clock)});
  const session=await payment.open(owner),eventKey='financial-event:credit:'+session.id;
  const energyRevision=17,old=receiptFor(owner,session.id);
  delete old.version;
  delete old.owner;
  old.energyRevision=energyRevision;
  const entry={key:eventKey,type:'CREDITED',id:session.id,signature:old.paymentSignature,
    units:old.units,mint:old.mint,revision:energyRevision,at:clock(),sequence:1,previous:null};
  entry.hash=sha256(JSON.stringify(entry));
  await store.change(['payment:'+session.id,'signature:'+old.paymentSignature,eventKey],([row])=>({
    writes:[{...row,receipt:old},{id:session.id,owner,revision:energyRevision,eventHash:entry.hash},entry]
  }));
  const result=await payment.check(owner,session.id);
  assert.equal(result.receipt.legacyEnergyRevision,energyRevision);
  assert.equal(result.receipt.owner,owner);
  assert.equal(result.energy,undefined);
});

test('local receipt application preserves bonus, respects stage capacity and refuses duplicate or cross-owner credit',()=>{
  const id='b'.repeat(48),owner=own.fingerprint;
  const state={now:nowBase,mind:{id:'brain',stage:3,energy:{version:2,remaining:4,bonus:3,capacity:15,updatedAt:nowBase},
    paymentPending:id}};
  const receipt=receiptFor(owner,id);
  assert.throws(()=>applyPaymentReceipt(state,'other',receipt,owner,id,nowBase),{code:'IDENTITY_CHANGED'});
  assert.throws(()=>applyPaymentReceipt(state,'brain',receipt,'other owner',id,nowBase),{code:'INVALID_PAYMENT_RECEIPT'});
  applyPaymentReceipt(state,'brain',receipt,owner,id,nowBase);
  assert.equal(state.mind.energy.remaining,18);
  assert.equal(state.mind.energy.bonus,3);
  assert.equal(state.mind.paymentPending,null);
  state.mind.energy=spendEnergy(state.mind.energy,2,nowBase);
  applyPaymentReceipt(state,'brain',receipt,owner,id,nowBase);
  assert.equal(state.mind.energy.remaining,16);
  assert.throws(()=>applyPaymentReceipt(state,'brain',{...receipt,paymentSignature:'5'.repeat(88)},owner,id,nowBase),{code:'INVALID_PAYMENT_RECEIPT'});
});

test('local Energy migration keeps elapsed regeneration and protects previously credited legacy receipts',()=>{
  const id='b'.repeat(48),owner=own.fingerprint;
  const state={now:nowBase,mind:{id:'brain',stage:2,energy:{version:2,remaining:3,bonus:1,capacity:10,updatedAt:nowBase},
    energyAuthority:{revision:20,reserved:5,legacyBalance:{remaining:10}},paymentPending:id,memories:[{id:'keep'}]}};
  migrateLocalEnergy(state,nowBase+ENERGY_INTERVAL);
  assert.equal(state.mind.energyAuthority,undefined);
  assert.equal(state.mind.energy.capacity,12);
  assert.equal(state.mind.energy.remaining,4);
  assert.equal(state.mind.legacyPaymentEnergyRevision,20);
  assert.deepEqual(state.mind.memories,[{id:'keep'}]);
  assert.equal(energyAt(state.mind.energy,nowBase+2*ENERGY_INTERVAL).remaining,5);
  applyPaymentReceipt(state,'brain',receiptFor(owner,id,{legacyEnergyRevision:18}),owner,id,nowBase+ENERGY_INTERVAL);
  assert.equal(state.mind.energy.remaining,4);
  const other='c'.repeat(48);
  applyPaymentReceipt(state,'brain',receiptFor(owner,other,{legacyEnergyRevision:21}),owner,other,nowBase+ENERGY_INTERVAL);
  assert.equal(state.mind.energy.remaining,13);
});

test('missing payment configuration retains actionable payment-only errors',async()=>{
  assert.throws(()=>runtimeFor({}),{code:'PAYMENT_STORAGE_UNCONFIGURED',status:503});
  const fixture={UPSTASH_REDIS_REST_URL:'https://fixture.invalid',UPSTASH_REDIS_REST_TOKEN:'fixture-only'};
  assert.throws(()=>runtimeFor(fixture),{code:'ENCRYPTION_UNAVAILABLE',status:503});
  const runtime=runtimeFor({...fixture,ENCRYPTION_KEY:'f0'.repeat(32)});
  assert.throws(()=>runtime.payment(),{code:'PAYMENT_RPC_UNCONFIGURED',status:503});
});


test('ordinary transfers require an exact, finalized SPL transfer within the exclusive quote window',async()=>{
  const makeKey=n=>solana.createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(n),true);
  const [treasury,payer,{address:mint},{address:wrongMint}]=await Promise.all([1,2,3,4].map(makeKey));
  const secret=[...new Uint8Array(32).fill(1),...solana.getBase58Encoder().encode(treasury.address)];
  const tokenProgram=spl.TOKEN_PROGRAM_ADDRESS,encode=solana.getBase58Decoder();
  const signature='6'.repeat(88),other='7'.repeat(88);
  let entries=[],tx=null,simulateOutage=false;
  const chain=solanaModule.solanaAdapter({apiKey:'mock',mintAddress:mint,walletSecret:JSON.stringify(secret),rpc:async(method,arg,options)=>{
    assert.equal((options||arg).commitment,'finalized');
    if(simulateOutage)throw storeModule.failure('CHAIN_UNAVAILABLE',503);
    if(method==='getSlot')return 100;
    if(method==='getSignaturesForAddress')return entries;
    if(method==='getTransaction')return {...tx,transaction:{...tx.transaction,signatures:[arg]}};
    throw Error('Unexpected method '+method);
  }});
  const {address}=derived.wallet(id('direct fixture wallet')),deposit=await chain.depositTarget(address,tokenProgram);
  const issuedSlot=await chain.finalizedSlot();
  const order={...deposit,issuedSlot,mint,tokenProgram,decimals:6,units:'19900000',createdAt:nowBase,expiresAt:nowBase+600000};
  const record={slot:101,signature,blockTime:nowBase/1000+1,err:null};
  entries=[record];
  const data=Buffer.alloc(10);
  data[0]=12;data.writeBigUInt64LE(19900000n,1);data[9]=6;
  const accountKeys=[payer.address,mint,deposit.ata,treasury.address,tokenProgram,deposit.reference];
  const instruction={programIdIndex:4,accounts:[0,1,2,3],data:encode.decode(data)};
  const post={accountIndex:2,mint,owner:address,programId:tokenProgram,uiTokenAmount:{amount:'19900000',decimals:6}};
  const valid={slot:101,blockTime:record.blockTime,transaction:{message:{accountKeys,instructions:[instruction]}},
    meta:{err:null,preTokenBalances:[],postTokenBalances:[post]}};
  tx=valid;
  assert.deepEqual(await chain.check(order),{signature,slot:101,finalizedAt:record.blockTime*1000});
  assert.equal(await chain.check({...order,issuedSlot:undefined}),null);
  const transfer={...valid,transaction:{message:{accountKeys,instructions:[{...instruction,accounts:[0,1,2,3,5]}]}}};
  tx=transfer;
  assert.deepEqual(await chain.check({...order,transferRequest:true}),{signature,slot:101,finalizedAt:record.blockTime*1000});
  assert.equal(await chain.check({...order,transferRequest:true,reference:wrongMint}),null);
  for(const malformed of [
    {...valid,transaction:{message:{accountKeys,instructions:[{...instruction,accounts:[0,1,2,3,5]}]}}},
    {...valid,meta:{...valid.meta,err:{InstructionError:[0,'failed']}}},
    {...valid,meta:{...valid.meta,postTokenBalances:[{...post,mint:wrongMint}]}},
    {...valid,meta:{...valid.meta,postTokenBalances:[{...post,owner:payer.address}]}},
    {...valid,meta:{...valid.meta,postTokenBalances:[{...post,uiTokenAmount:{amount:'19899999',decimals:6}}]}},
    {...valid,meta:{...valid.meta,postTokenBalances:[{...post,uiTokenAmount:{amount:'19900001',decimals:6}}]}},
    {...valid,blockTime:nowBase/1000-1},{...valid,blockTime:(nowBase+600000)/1000}
  ]){
    tx=malformed;
    assert.equal(await chain.check(order),null);
  }
  entries=[{...record,slot:100}];tx=valid;
  assert.equal(await chain.check(order),null);
  entries=[];assert.equal(await chain.check(order),null);
  entries=[record,{...record,signature:other}];
  await assert.rejects(chain.check(order),{code:'PAYMENT_ACTIVITY_REVIEW'});
  simulateOutage=true;
  await assert.rejects(chain.check(order),{code:'CHAIN_UNAVAILABLE'});
});

test('an already issued legacy Solana Pay transaction still verifies without the old wallet endpoint',async()=>{
  const signer=n=>solana.createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(n),true);
  const [payer,sender,{address:mint},{address:blockhash}]=await Promise.all([1,2,3,4].map(signer));
  const keys=[...new Uint8Array(32).fill(1),...solana.getBase58Encoder().encode(payer.address)];
  const tokenProgram=spl.TOKEN_PROGRAM_ADDRESS;
  let finalized;
  const rpc=async(method,signature,options)=>{
    assert.equal(method,'getTransaction');
    assert.equal(options.commitment,'finalized');
    assert.equal(signature,finalized.signature);
    return finalized.transaction;
  };
  const chain=solanaModule.solanaAdapter({apiKey:'mock',mintAddress:mint,walletSecret:JSON.stringify(keys),rpc});
  const target=await chain.depositTarget(account,tokenProgram);
  const [source]=await spl.findAssociatedTokenPda({owner:sender.address,mint,tokenProgram});
  const transfer=spl.getTransferCheckedInstruction({source,mint,destination:target.ata,
    authority:sender,amount:19900000n,decimals:6});
  const withPayer=solana.setTransactionMessageFeePayerSigner(payer,solana.createTransactionMessage({version:'legacy'}));
  const withLifetime=solana.setTransactionMessageLifetimeUsingBlockhash({blockhash,lastValidBlockHeight:99n},withPayer);
  const message=solana.appendTransactionMessageInstruction({...transfer,
    accounts:[...transfer.accounts,{address:target.reference,role:solana.AccountRole.READONLY}]},withLifetime);
  const tx=await solana.partiallySignTransactionMessageWithSigners(message);
  const {staticAccounts}=solana.getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  const signature=solana.getBase58Decoder().decode(tx.signatures[payer.address]);
  const session={...target,mint,tokenProgram,decimals:6,units:'19900000',
    createdAt:nowBase,expiresAt:nowBase+600000,signed:{signature,messageHash:sha256(tx.messageBytes)}};
  finalized={signature,transaction:{slot:7,blockTime:nowBase/1000+1,
    transaction:[solana.getBase64EncodedWireTransaction(tx),'base64'],meta:{err:null,preTokenBalances:[],
      postTokenBalances:[{accountIndex:staticAccounts.indexOf(target.ata),mint,owner:target.address,
        programId:tokenProgram,uiTokenAmount:{amount:'19900000',decimals:6}}]}}};
  assert.equal((await chain.check(session)).signature,signature);
  finalized.transaction.meta.postTokenBalances[0].uiTokenAmount.amount='20000000';
  await assert.rejects(chain.check(session),{code:'PAYMENT_AMOUNT_MISMATCH'});
});

test('a prior completed legacy payment with no work record never creates another sweep',async()=>{
  const {store,clock}=await setup(),owner=own.fingerprint,{chain}=mockChain();
  const service=serviceFor(store,chain,{now:clock,price:priceAt(clock)});
  const order=await service.open(owner),eventKey='financial-event:credit:'+order.id;
  const receipt=receiptFor(owner,order.id);
  const event={key:eventKey,type:'CREDITED',id:order.id,owner,mint:receipt.mint,units:receipt.units,
    signature:receipt.paymentSignature,at:clock(),sequence:1,previous:null};
  event.hash=sha256(JSON.stringify(event));
  const claim={version:2,id:order.id,owner,eventHash:event.hash};
  await store.change(['payment:'+order.id,'signature:'+receipt.paymentSignature,eventKey],([row])=>({
    writes:[{...row,receipt},claim,event]
  }));
  let built=0;chain.sweep=async()=>{built++;throw Error('Unsafe rebuild');};
  assert.deepEqual((await service.check(owner,order.id)).receipt,receipt);
  assert.equal(built,0);
  const signed={transaction:'legacy-wire',signature:'8'.repeat(88)};
  await store.change(['sweep-work:'+order.id],()=>({writes:[{id:order.id,owner,state:'DISPATCHED',attempts:1,broadcasts:1,signed}]}));
  chain.submit=async value=>assert.deepEqual(value,signed);
  assert.equal((await service.check(owner,order.id)).sweep,'SUBMITTED');
  assert.equal((await store.get('payment:'+order.id)).sweep.signed.signature,signed.signature);
  assert.deepEqual((await store.get('sweep-work:'+order.id)).signed,signed);
  assert.equal(built,0);
});
