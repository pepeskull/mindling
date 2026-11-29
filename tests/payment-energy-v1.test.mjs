import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createPrivateKey, sign} from 'node:crypto';
import {createLocalIdentity} from '../src/identity/identity.js';
import {applyPaymentReceipt} from '../src/payment/payment-client.js';
import {migrateLocalEnergy,energyAt,ENERGY_INTERVAL,spendEnergy} from '../src/economy/energy.js';
import storeModule from '../src/server/payment/store.cjs';
import identityModule from '../src/server/payment/identity.cjs';
import paymentModule from '../src/server/payment/payments.cjs';
import runtimeModule from '../src/server/payment/runtime.cjs';
import marketModule from '../src/server/payment/market-price.cjs';
import pumpModule from '../src/server/payment/pump-market.cjs';
import financialModule from '../src/server/payment/financial-control.cjs';
import solanaModule from '../src/server/payment/solana.cjs';
import * as solana from '@solana/kit';
import * as spl from '@solana-program/token';

const {redisStore}=storeModule;
const {authority,publicIdentity,signingMessage,sha256}=identityModule;
const {encryption,payments,depositWallets}=paymentModule;
const {marketPrice,quoteUnits,SOL_USD}=marketModule;
const {CONTROL}=financialModule;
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
  return {store,values,get compareAttempts(){return compareAttempts;}};
}
async function setup() {
  const redis=memoryRedis();
  let time=nowBase;
  return {...redis,clock:()=>time,tick:ms=>time+=ms};
}

test('one signed P-256 request binds the body, route, expiry and existing wallet identity',async()=>{
  const {store,clock,tick}=await setup(),auth=authority(store,clock),local=await createLocalIdentity();
  const identity=publicIdentity(local.publicKey),route='/api/mindling/energy',body={action:'payment-wallet'};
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
  const sponsor={fee:10000,rent:2000000,treasuryLamports:1000000000};
  return {allow:()=>{paid=true;},finalize:()=>{finalized=true;},chain:{
    cluster:'mainnet',mintAddress:account,mintInfo:async()=>({mint:account,decimals:6}),
    finalizedSlot:async()=>10,sponsorEstimate:async()=>sponsor,canSubmit:async()=>true,
    depositTarget:async address=>({address,ata:address,reference:address}),
    checkout:async row=>({...sponsor,transaction:'test-checkout',signature:'9'.repeat(88)}),
    check:async()=>paid?{signature:'9'.repeat(88),slot:11,finalizedAt:nowBase}:null,
    sweep:async()=>({...sponsor,transaction:'test-sweep',signature:'8'.repeat(88)}),
    sweepStatus:async()=>finalized?'FINALIZED':'PENDING',
    submit:async()=>{}
  }};
}

test('wallet bootstrap needs no pricing, preserves its identity and reuses an issued legacy wallet',async()=>{
  const {store}=await setup(),cipher=encryption('d1'.repeat(32));
  const owner=own.fingerprint;
  const {randomDeposit}=solanaModule;
  const wallets=depositWallets(store,cipher,randomDeposit);
  const [first,second]=await Promise.all([wallets.ensure(owner),wallets.ensure(owner)]);
  assert.deepEqual(first,second);
  assert.equal(solana.address(first.address),first.address);
  const disk=await store.get('deposit:'+owner);
  const secret=await wallets.secretFor({owner,address:first.address});
  assert.equal(solana.getBase58Decoder().decode(secret.subarray(32)),first.address);
  secret.fill(0);
  assert(!JSON.stringify(disk).includes('secretKey'));
  await assert.rejects(wallets.secretFor({owner,address:account}),{code:'DEPOSIT_KEY_UNAVAILABLE'});
  const previousOwner=id('legacy owner'),legacyId=id('legacy payment').slice(0,48);
  const {address,secret:legacySecret}=randomDeposit();
  const legacy={id:legacyId,owner:previousOwner,address,mint:account};
  legacy.sealed=cipher.seal(legacySecret,legacy);
  legacySecret.fill(0);
  await store.change(['checkout:'+previousOwner,'payment:'+legacyId],()=>({writes:[{id:legacyId},legacy]}));
  assert.deepEqual(await wallets.ensure(previousOwner),{address,pending:legacyId});
  assert.deepEqual(await store.get('payment:'+legacyId),legacy);
  const recovered=await wallets.secretFor(legacy);
  assert.equal(solana.getBase58Decoder().decode(recovered.subarray(32)),address);
  recovered.fill(0);
});

function mockedResponse(){
  return Object.assign(new EventEmitter(),{
    status(code){this.code=code;return this;},
    json(body){this.body=body;return this;},
    setHeader(){}
  });
}

for(const [label,tokenProgram] of [['SPL',spl.TOKEN_PROGRAM_ADDRESS],['Token-2022',pumpModule.TOKEN_2022]]){
  test('Solana Pay co-signs a checked '+label+' transfer and rejects mismatched net amount',async()=>{
    const makeKey=n=>solana.createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(n),true);
    const [treasury,payer,{address:mint},{address:blockhash}]=await Promise.all([1,2,3,4].map(makeKey));
    const [source]=await spl.findAssociatedTokenPda({owner:payer.address,mint,tokenProgram:tokenProgram});
    const ordinaryAccount=spl.getTokenEncoder().encode({mint,owner:payer.address,amount:200000000n,
      delegate:null,state:spl.AccountState.Initialized,isNative:null,delegatedAmount:0,closeAuthority:null});
    const ordinaryMint=spl.getMintEncoder().encode({mintAuthority:null,supply:200000000n,decimals:6,
      isInitialized:true,freezeAuthority:null});
    const token22=tokenProgram===pumpModule.TOKEN_2022;
    const accountData=token22?Buffer.concat([ordinaryAccount,Buffer.from([2,7,0,0,0])]):ordinaryAccount;
    const mintData=token22?Buffer.concat([ordinaryMint,Buffer.alloc(83),Buffer.from([1,18,0,64,0]),Buffer.alloc(64)]):ordinaryMint;
    let transaction,sweepHolding;
    const rpc=async(method,key)=>{
      if(method==='getAccountInfo')return {value:{owner:tokenProgram,
        data:[Buffer.from(key===source?accountData:sweepHolding?.address===key?sweepHolding.bytes:mintData).toString('base64'),'base64']}};
      if(method==='getLatestBlockhash')return {value:{blockhash,lastValidBlockHeight:77}};
      if(method==='getFeeForMessage')return {value:10000};
      if(method==='getMinimumBalanceForRentExemption')return 2000000;
      if(method==='getBalance')return {value:1000000000};
      if(method==='getBlockHeight')return 76;
      if(method==='getTransaction')return transaction;
      throw Error('Unexpected RPC method '+method);
    };
    const walletSecret=[...new Uint8Array(32).fill(1),...solana.getBase58Encoder().encode(treasury.address)];
    const chain=solanaModule.solanaAdapter({apiKey:'mock',mintAddress:mint,walletSecret:JSON.stringify(walletSecret),rpc});
    const owned=solanaModule.randomDeposit();
    const deposit=await chain.depositTarget(owned.address,tokenProgram);
    const session={...deposit,...await chain.mintInfo(),units:'19900000',createdAt:nowBase-1000,expiresAt:nowBase+60000};
    session.signed=await chain.checkout(session,payer.address);
    const tx=solana.getTransactionDecoder().decode(Buffer.from(session.signed.transaction,'base64'));
    const message=solana.getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
    assert.equal(message.staticAccounts[0],treasury.address);
    assert.equal(await solana.verifySignature(treasury.keyPair.publicKey,tx.signatures[treasury.address],tx.messageBytes),true);
    assert.equal(tx.signatures[payer.address],null);
    const [payerSignatures]=await payer.signTransactions([tx]);
    const signed=solana.getBase64EncodedWireTransaction({...tx,signatures:{...tx.signatures,...payerSignatures}});
    const transfer=message.instructions.at(-1);
    assert.equal(message.staticAccounts[transfer.programAddressIndex],tokenProgram);
    assert.equal(spl.getTransferCheckedInstructionDataDecoder().decode(transfer.data).amount,19900000n);
    assert.equal(message.staticAccounts[transfer.accountIndices[2]],deposit.ata);
    const index=message.staticAccounts.indexOf(deposit.ata);
    const post={accountIndex:index,mint,owner:deposit.address,programId:tokenProgram,
      uiTokenAmount:{amount:'19900000',decimals:6}};
    transaction={version:'legacy',slot:7,blockTime:nowBase/1000,transaction:[signed,'base64'],
      meta:{err:null,preTokenBalances:[],postTokenBalances:[post]}};
    assert.equal((await chain.check(session)).slot,7);
    for(const invalid of [{mint:payer.address},{owner:treasury.address},{uiTokenAmount:{amount:'19899999',decimals:6}},
      {uiTokenAmount:{amount:'19900001',decimals:6}}]){
      const original=transaction.meta.postTokenBalances;
      transaction.meta.postTokenBalances=[{...post,...invalid}];
      await assert.rejects(chain.check(session),{code:'PAYMENT_AMOUNT_MISMATCH'});
      transaction.meta.postTokenBalances=original;
    }
    transaction.blockTime=Math.floor(session.expiresAt/1000)+1;
    await assert.rejects(chain.check(session),{code:'PAYMENT_TIMING_REVIEW'});
    transaction.meta.err={rejected:true};
    await assert.rejects(chain.check(session),{code:'PAYMENT_TRANSACTION_REJECTED'});
    const ordinaryHolding=spl.getTokenEncoder().encode({mint,owner:deposit.address,amount:19900001n,
      delegate:null,state:spl.AccountState.Initialized,isNative:null,delegatedAmount:0,closeAuthority:null});
    sweepHolding={address:deposit.ata,bytes:token22?
      Buffer.concat([ordinaryHolding,Buffer.from([2,7,0,0,0])]):ordinaryHolding};
    const sweep=await chain.sweep(session,owned.secret);
    owned.secret.fill(0);
    const sweepTx=solana.getTransactionDecoder().decode(Buffer.from(sweep.transaction,'base64'));
    const sweepMessage=solana.getCompiledTransactionMessageDecoder().decode(sweepTx.messageBytes);
    assert.equal(sweepMessage.staticAccounts[0],treasury.address);
    assert(sweepTx.signatures[deposit.address]);
    assert(sweepTx.signatures[treasury.address]);
    const sweepTransfer=sweepMessage.instructions.at(-1);
    assert.equal(spl.getTransferCheckedInstructionDataDecoder().decode(sweepTransfer.data).amount,19900000n);
    assert.equal(sweepMessage.instructions.length,3); // Leave the extra base unit at the deposit.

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
  return {settings,mint,tokenProgram:TOKEN_2022,snapshot:pumpSnapshot(rpc,now),fetcher,calls:()=>snapshots};
}

test('Pump.fun pre-graduation and canonical PumpSwap use exact integer units including the signed pool reserve adjustment',async()=>{
  const {store,clock,tick}=await setup(),market=await publicMarket(clock);
  const price=marketPrice(store,{...market,now:clock});
  const quote=()=>price(market.mint,6,market.tokenProgram);
  const curve=await quote();
  assert.equal(curve.source,'pump.fun');
  assert.equal(curve.asOf,nowBase-2000);
  assert.equal(quoteUnits(curve,6),'663333333334');
  assert.equal(quoteUnits({usdScaled:'300000000000'},6),'6633334');
  tick(5000);market.settings.slot++;
  market.settings.graduation='migrating';
  await assert.rejects(quote(),{code:'MARKET_PRICE_UNAVAILABLE'});
  market.settings.graduation='pool';
  const pool=await quote();
  assert.equal(pool.source,'pumpswap');
  assert.equal(quoteUnits(pool,6),'663333333334');
  assert.equal(market.calls(),3);
  market.settings.graduation='curve';
  await assert.rejects(quote(),{code:'MARKET_PRICE_UNAVAILABLE'});
  market.settings.graduation='pool';market.settings.usd='12000000000';
  await assert.rejects(quote(),{code:'MARKET_PRICE_UNAVAILABLE'});
});

test('stale snapshots, stale SOL feed, wrong pool mint and insufficient real depth cannot make a quote',async()=>{
  for(const settings of [{stale:true},{oracleStale:true},{lowLiquidity:true},{graduation:'pool',mismatch:true}]){
    const {store,clock}=await setup(),market=await publicMarket(clock);
    Object.assign(market.settings,settings);
    await assert.rejects(marketPrice(store,{...market,now:clock})(market.mint,6,market.tokenProgram),{code:'MARKET_PRICE_UNAVAILABLE'});
    assert.equal(await store.get('market:pump:'+market.mint),null);
  }
});

const priceAt=clock=>async mint=>({mint,asOf:clock(),freshUntil:clock()+60000,usdScaled:'100000000000'});
const browserSignature='4'.repeat(88);
function receiptFor(owner,id,extra={}){
  return {version:2,id,owner,paymentSignature:browserSignature,slot:12,
    mint:account,units:'19900000',finalizedAt:nowBase,creditedAt:nowBase,...extra};
}

test('checkout opens without an activation record, heartbeat or process and preserves expiry',async()=>{
  const {store,clock,tick}=await setup(),owner=own.fingerprint;
  const {chain,allow}=mockChain(),keys=encryption('f0'.repeat(32));
  const payment=payments(store,chain,keys,{now:clock,price:priceAt(clock)});
  assert.equal(await store.get(CONTROL),null);
  const session=await payment.open(owner);
  assert(session.payable);
  assert.deepEqual(await payment.open(owner,{fresh:true}),session);
  await payment.wallet(session.id,account);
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
  await store.change([CONTROL],()=>({writes:[{state:'PAUSED'}]}));
  await assert.rejects(payment.open(owner),{code:'PAYMENTS_PAUSED'});
  assert.deepEqual((await payment.check(owner,session.id)).receipt,verified.receipt);
});

test('price failure preserves deposit, and a usable quote includes one owner-bound QR',async()=>{
  const {store,clock}=await setup(),owner=own.fingerprint,{chain}=mockChain();
  const keys=encryption('cc'.repeat(32)),deposit=depositWallets(store,keys);
  const address=(await deposit.ensure(owner)).address;
  let priceAvailable=false;
  const price=async mint=>{
    if(!priceAvailable)throw storeModule.failure('MARKET_PRICE_UNAVAILABLE',503);
    return priceAt(clock)(mint);
  };
  chain.sponsorEstimate=async()=>({fee:15000,rent:2000000,treasuryLamports:1000000000});
  const payment=payments(store,chain,keys,{now:clock,deposit,price});
  const handler=paymentHandler({runtime:async()=>({store,deposit,auth:{verify:async()=>({...own,operation:null})},payment:()=>payment})});
  async function open(){
    const response=mockedResponse();
    await handler({method:'POST',headers:{host:'mindling.test',origin:'https://mindling.test'},body:{action:'payment-open'}},response);
    return response;
  }
  assert.equal((await open()).body.error.code,'MARKET_PRICE_UNAVAILABLE');
  assert.equal((await deposit.ensure(owner)).address,address);
  priceAvailable=true;
  const a=(await open()).body.session,b=(await open()).body.session;
  assert.deepEqual(a,b);
  assert.equal(a.units,'19900000');
  assert.equal(a.address,address);
  assert.equal(a.expiresAt-a.createdAt,600000);
  assert.equal(decodeURIComponent(a.qrPayload.slice(7)),'https://mindling.test/api/mindling/pay?session='+a.id);
  await assert.rejects(payment.open(id('wrong owner'),{recoverOnly:true,recoveryId:a.id}),{code:'PAYMENT_NOT_FOUND'});
});

test('parallel checks issue one receipt and await an interrupted sweep recoverable on the next request',async()=>{
  const {store,clock,values}=await setup(),owner=own.fingerprint;
  const {chain,allow,finalize}=mockChain(),keys=encryption('fe'.repeat(32));
  const sent=[];
  let released;
  const sentGate=new Promise(resolve=>released=resolve);
  let reached;
  const broadcasting=new Promise(resolve=>reached=resolve);
  chain.submit=async signed=>{sent.push(signed);reached();await sentGate;throw Error('Lost outcome');};
  const payment=payments(store,chain,keys,{now:clock,price:priceAt(clock)});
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
  const restarted=payments(store,chain,keys,{now:clock,price:priceAt(clock)});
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
  const service=payments(store,chain,encryption('af'.repeat(32)),{now:clock,price:priceAt(clock)});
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
  const {store,clock}=await setup(),owner=own.fingerprint,{chain}=mockChain(),keys=encryption('f1'.repeat(32));
  const payment=payments(store,chain,keys,{now:clock,price:priceAt(clock)});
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
  const {address}=solanaModule.randomDeposit(),deposit=await chain.depositTarget(address,tokenProgram);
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

test('a prior completed legacy payment with no work record never creates another sweep',async()=>{
  const {store,clock}=await setup(),owner=own.fingerprint,{chain}=mockChain();
  const service=payments(store,chain,encryption('b0'.repeat(32)),{now:clock,price:priceAt(clock)});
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
