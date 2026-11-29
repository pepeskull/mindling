'use strict';
const {createCipheriv,createDecipheriv,randomBytes,hkdfSync} = require('node:crypto');
const {failure} = require('./store.cjs');
const {sha256}=require('./identity.cjs');
const {marketPrice,quoteUnits} = require('./market-price.cjs');
const {CONTROL,SPONSOR,requireOpen,reserveSponsor}=require('./financial-control.cjs');

const SESSION_ID=/^[a-f0-9]{48}$/;
const ACCOUNT=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const QUOTE_MS=10*60000;
const sessionKey=id=>{
  if (typeof id!=='string'||!SESSION_ID.test(id)) throw failure('INVALID_PAYMENT_SESSION',400);
  return 'payment:'+id;
};
const sweepKey=id=>'sweep-work:'+id;
const creditEvent=id=>'financial-event:credit:'+id;
const equalOwner=(session,owner)=>{
  if (!session||session.owner!==owner) throw failure('PAYMENT_NOT_FOUND',404);
};

function encryption(material,purpose='deposit') {
  // One environment variable can hold a versioned keyring for rotation.
  const keys=typeof material==='string'&&material.startsWith('{')?JSON.parse(material):{v1:material};
  const versions=Object.keys(keys);
  if (!versions.length || versions.some(version=>!/^v[1-9]\d{0,4}$/.test(version) ||
    !/^[a-fA-F0-9]{64}$/.test(keys[version]||''))) throw failure('ENCRYPTION_UNAVAILABLE',503);
  const version=versions.sort((a,b)=>Number(b.slice(1))-Number(a.slice(1)))[0];
  const aad=session=>Buffer.from(JSON.stringify(['mindling-mainnet',purpose,session.id,session.owner,session.address,session.mint]));
  const key=id=>Buffer.from(hkdfSync('sha256',Buffer.from(keys[id],'hex'),'mindling-energy-v1',purpose,32));
  return {
    seal(secret,session) {
      const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(version),iv);
      cipher.setAAD(aad(session));
      const ciphertext=Buffer.concat([cipher.update(secret),cipher.final()]);
      return {version,iv:iv.toString('hex'),tag:cipher.getAuthTag().toString('hex'),ciphertext:ciphertext.toString('hex')};
    },
    open(session) {
      const {version,iv,tag,ciphertext}=session.sealed;
      if (!keys[version]) throw failure('DEPOSIT_KEY_UNAVAILABLE',503);
      const decipher=createDecipheriv('aes-256-gcm',key(version),Buffer.from(iv,'hex'));
      decipher.setAAD(aad(session));
      decipher.setAuthTag(Buffer.from(tag,'hex'));
      return Buffer.concat([decipher.update(Buffer.from(ciphertext,'hex')),decipher.final()]);
    }
  };
}

const checkoutKey=owner=>'checkout:'+owner;
const depositKey=owner=>'deposit:'+owner;
const pendingId=active=>SESSION_ID.test(active?.id||'')?active.id:null;

function depositWallets(store,keys,generate=()=>require('./solana.cjs').randomDeposit()) {
  const validate=(row,owner)=>{
    if(!row||row.owner!==owner||row.id!==depositKey(owner)||!ACCOUNT.test(row.address)||!row.sealed)
      throw failure('DEPOSIT_KEY_UNAVAILABLE',503);
    return row;
  };
  async function ensure(owner) {
    const wallet=depositKey(owner),checkout=checkoutKey(owner);
    for(let attempt=0;attempt<3;attempt++){
      const [existing,active]=await store.getMany([wallet,checkout]);
      if(existing)return {address:validate(existing,owner).address,pending:pendingId(active)};
      const legacy=active?.id?await store.get(sessionKey(active.id)):null;
      if(active?.id){equalOwner(legacy,owner);}
      if(legacy&&!legacy.sealed)throw failure('DEPOSIT_KEY_UNAVAILABLE',503);
      const source=legacy?{address:legacy.address,secret:keys.open(legacy)}:await generate();
      const record={id:wallet,owner,address:source.address};
      try {record.sealed=keys.seal(source.secret,record);validate(record,owner);}
      finally {source.secret.fill(0);}
      const result=await store.change([wallet,checkout],([saved,current])=>{
        if(saved)return {result:{address:validate(saved,owner).address,pending:pendingId(current)}};
        if(current?.id!==active?.id)return {result:null};
        return {writes:[record,current],result:{address:record.address,pending:pendingId(current)}};
      });
      if(result)return result;
    }
    throw failure('LEDGER_BUSY',503);
  }
  async function secretFor(session,wallet) {
    const row=session.sealed?session:validate(wallet??await store.get(depositKey(session.owner)),session.owner);
    if(row.address!==session.address)throw failure('DEPOSIT_KEY_UNAVAILABLE',503);
    let secret;
    try{
      secret=keys.open(row);
      const {getBase58Decoder}=require('@solana/kit');
      if(secret.length!==64||getBase58Decoder().decode(secret.subarray(32))!==row.address)
        throw Error('Invalid deposit');
      return secret;
    }catch{
      secret?.fill(0);
      throw failure('DEPOSIT_KEY_UNAVAILABLE',503);
    }
  }
  return {ensure,secretFor,addressFor:(owner,row)=>validate(row,owner).address};
}

function payments(store,chain,keys,{now=Date.now,price=marketPrice(store,{now,snapshot:chain.marketSnapshot}),deposit=depositWallets(store,keys)}={}) {
  if(chain.cluster!=='mainnet')throw failure('PAYMENT_UNAVAILABLE',503);
  const visible=row=>({id:row.id,cluster:chain.cluster,address:row.address,mint:row.mint,decimals:row.decimals,
    units:row.units,createdAt:row.createdAt,expiresAt:row.expiresAt,receipt:row.receipt??null,
    direct:Number.isSafeInteger(row.issuedSlot)});
  async function open(owner,{recoverOnly=false,recoveryId}={}){
    const activeKey=checkoutKey(owner),global='checkout-global';
    const [active,wallet,control,tally]=await store.getMany([activeKey,depositKey(owner),CONTROL,SPONSOR]);
    const id=recoverOnly&&recoveryId?recoveryId:active?.id;
    const row=id?await store.get(sessionKey(id)):null;
    if(id)equalOwner(row,owner);
    if(recoverOnly){
      equalOwner(row,owner);
      return {...visible(row),payable:false,sponsored:false};
    }
    const session=row&&row.expiresAt>now()?row:null;
    if(session?.receipt)throw failure('PAYMENT_SESSION_ACTIVE');
    requireOpen(control);
    if(session&&chain.mintAddress&&session.mint!==chain.mintAddress)throw failure('PAYMENT_MINT_CHANGED',503);
    const walletAddress=wallet?deposit.addressFor(owner,wallet):(await deposit.ensure(owner)).address;
    const scope=session??{owner,address:walletAddress};
    (await deposit.secretFor(scope,wallet)).fill(0);
    reserveSponsor(tally,await chain.sponsorEstimate(),now());
    if(session)return {...visible(session),payable:session.expiresAt>now(),sponsored:true};

    await store.rate('payment-session-attempt:'+owner,6,60);
    await store.rate('payment-session-attempt-global',30,60);
    const {mint,decimals,tokenProgram}=await chain.mintInfo();
    const [quote,issuedSlot]=await Promise.all([price(mint,decimals,tokenProgram),chain.finalizedSlot()]);
    const createdAt=now(),expiresAt=createdAt+QUOTE_MS;
    if(quote.mint!==mint||quote.freshUntil<=createdAt)throw failure('MARKET_PRICE_UNAVAILABLE',503);
    const next={id:randomBytes(24).toString('hex'),owner,...await chain.depositTarget(walletAddress,tokenProgram),
      mint,decimals,tokenProgram,units:quoteUnits(quote,decimals),issuedSlot,createdAt,expiresAt};
    return store.change([activeKey,global,sessionKey(next.id),CONTROL],([current,total,taken,approval])=>{
      requireOpen(approval);
      if(taken||current?.id!==active?.id||current?.expiresAt>createdAt)throw failure('PAYMENT_SESSION_ACTIVE');
      const day=Math.floor(createdAt/86400000);
      const count=current?.day===day?current.count:0,all=total?.day===day?total.count:0;
      if(count>=3||all>=100)throw failure('PAYMENT_RATE_LIMIT',429);
      return {writes:[{id:next.id,day,count:count+1,expiresAt},{day,count:all+1},next,approval],
        result:{...visible(next),payable:true,sponsored:true}};
    });
  }
  async function wallet(id,account){
    if(typeof account!=='string'||!ACCOUNT.test(account))throw failure('INVALID_WALLET',400);
    const key=sessionKey(id),[row,control]=await store.getMany([key,CONTROL]);
    const checked=payment=>{
      if(!payment||payment.receipt||payment.expiresAt<=now())throw failure('PAYMENT_SESSION_EXPIRED',410);
      if(payment.signed&&payment.account!==account)throw failure('PAYMENT_ACCOUNT_LOCKED');
    };
    requireOpen(control);checked(row);
    (await deposit.secretFor(row)).fill(0);
    const reply=signed=>({transaction:signed.transaction,message:'Play Mindling · $1.99 Energy top-up'});
    if(row.signed){
      if(!await chain.canSubmit(row.signed))throw failure('PAYMENT_BLOCKHASH_EXPIRED',410);
      return reply(row.signed);
    }
    await store.rate('sponsor-wallet:'+account,4,86400);
    const signed=await chain.checkout(row,account);
    if(!await chain.canSubmit(signed))throw failure('PAYMENT_BLOCKHASH_EXPIRED',410);
    const saved=await store.change([key,CONTROL,SPONSOR],([payment,approval,tally])=>{
      requireOpen(approval);checked(payment);
      if(payment.signed)return {result:payment.signed};
      const reserved=reserveSponsor(tally,signed,now());
      payment.account=account;
      payment.signed=signed;
      return {writes:[payment,approval,reserved],result:signed};
    });
    if(saved!==signed&&!await chain.canSubmit(saved))throw failure('PAYMENT_BLOCKHASH_EXPIRED',410);
    return reply(saved);
  }

  // Existing signature claims remain the authority for both generations.
  // Legacy events are read only to recover receipts issued before this change.
  async function receiptFor(row){
    const receipt=row.receipt,claimKey='signature:'+receipt.paymentSignature;
    const legacy=claim=>claim?.eventHash;
    const claim=await store.get(claimKey);
    if(claim?.id!==row.id||claim.owner!==row.owner||receipt.id!==row.id||
       receipt.mint!==row.mint||receipt.units!==row.units)throw failure('PAYMENT_LEDGER_REVIEW',503);
    if(!legacy(claim)){
      if(!row.sweep||claim.version!==3||receipt.version!==2||receipt.owner!==row.owner||claim.hash!==sha256(JSON.stringify(receipt)))
        throw failure('PAYMENT_LEDGER_REVIEW',503);
      return receipt;
    }
    const event=await store.get(creditEvent(row.id));
    const {hash,...details}=event||{};
    if(hash!==claim.eventHash||hash!==sha256(JSON.stringify(details))||event.type!=='CREDITED'||
       event.id!==row.id||event.signature!==receipt.paymentSignature||event.mint!==row.mint||event.units!==row.units)
      throw failure('PAYMENT_LEDGER_REVIEW',503);
    if(receipt.version===2){
      if(receipt.owner!==row.owner||event.owner!==row.owner||claim.version!==2)throw failure('PAYMENT_LEDGER_REVIEW',503);
      return receipt;
    }
    const {energyRevision,...rest}=receipt;
    if(!Number.isSafeInteger(energyRevision)||energyRevision<1||claim.revision!==energyRevision||event.revision!==energyRevision)
      throw failure('PAYMENT_LEDGER_REVIEW',503);
    return {...rest,version:2,owner:row.owner,legacyEnergyRevision:energyRevision};
  }

  async function sweep(row){
    const key=sessionKey(row.id);
    let attempt=row.sweep;
    if(!attempt){
      // An absent legacy job can mean the previous worker already swept it.
      // Only resume when its durable job provides positive evidence.
      const old=await store.get(sweepKey(row.id));
      if(!old)return 'LEGACY';
      if(old.id!==row.id||old.owner!==row.owner)throw failure('PAYMENT_LEDGER_REVIEW',503);
      attempt=await store.change([key],([payment])=>{
        if(payment.sweep)return {result:payment.sweep};
        payment.sweep={...old};
        return {writes:[payment],result:payment.sweep};
      });
    }
    if(attempt.state==='FINALIZED')return 'FINALIZED';
    if(attempt.signed){
      const status=await chain.sweepStatus(attempt.signed);
      if(status==='PENDING'&&attempt.state!=='REVIEW')return send(row,attempt.signed);
      return store.change([key],([payment])=>{
        const current=payment.sweep;
        if(current.signed?.signature!==attempt.signed.signature)return {result:current.state};
        if(status==='PENDING')return {result:current.state};
        if(status==='FINALIZED')payment.sweep={state:'FINALIZED',signature:attempt.signed.signature};
        else if(status==='FAILED'&&current.attempts<3)payment.sweep={state:'PENDING',attempts:current.attempts};
        else current.state='REVIEW';
        return {writes:[payment],result:payment.sweep.state};
      });
    }
    if(attempt.state==='REVIEW')return 'REVIEW';
    const secret=await deposit.secretFor(row);
    let signed;
    try{signed=await chain.sweep(row,secret);}
    finally{secret.fill(0);}
    if(!await chain.canSubmit(signed))return 'PENDING';
    const staged=await store.change([key,SPONSOR],([payment,tally])=>{
      const current=payment.sweep;
      if(current.state!=='PENDING'||current.signed||current.attempts!==attempt.attempts)
        return {result:false};
      const reserved=reserveSponsor(tally,signed,now());
      payment.sweep={state:'SUBMITTED',attempts:current.attempts+1,broadcasts:1,signed};
      return {writes:[payment,reserved],result:true};
    });
    if(!staged)return 'PENDING';
    await chain.submit(signed);
    return 'SUBMITTED';
  }

  async function send(row,signed){
    if(!await chain.canSubmit(signed))return 'PENDING';
    const reserved=await store.change([sessionKey(row.id)],([payment])=>{
      const current=payment.sweep;
      if(current.signed?.signature!==signed.signature||current.state==='REVIEW'||current.broadcasts>=3)
        return {result:false};
      current.broadcasts++;
      current.state='SUBMITTED';
      return {writes:[payment],result:true};
    });
    // All retries broadcast identical signed bytes, even if requests race.
    if(reserved)await chain.submit(signed);
    return 'SUBMITTED';
  }

  async function check(owner,id){
    const key=sessionKey(id);
    let row=await store.get(key);
    equalOwner(row,owner);
    let receipt;
    if(row.receipt)receipt=await receiptFor(row);
    else{
      const evidence=await chain.check(row);
      if(!evidence)throw failure('PAYMENT_PENDING');
      const claimKey='signature:'+evidence.signature;
      const next={version:2,id,owner,paymentSignature:evidence.signature,slot:evidence.slot,mint:row.mint,
        units:row.units,finalizedAt:evidence.finalizedAt,creditedAt:now()};
      const result=await store.change([key,claimKey],([payment,claim])=>{
        equalOwner(payment,owner);
        if(payment.receipt)return {result:{payment,created:false}};
        if(claim)throw failure('PAYMENT_ALREADY_CREDITED');
        payment.receipt=next;
        payment.sweep={state:'PENDING',attempts:0};
        return {writes:[payment,{version:3,id,owner,hash:sha256(JSON.stringify(next))}],
          result:{payment,created:true}};
      });
      row=result.payment;
      receipt=result.created?next:await receiptFor(row);
    }
    let status;
    // Keep the verified receipt even when treasury RPC or custody is temporarily
    // unavailable. This request awaits the attempt and leaves a replayable row.
    try{status=await sweep(row);}
    catch(error){status=['DEPOSIT_KEY_UNAVAILABLE','DEPOSIT_KEY_MISMATCH','SWEEP_REVIEW','PAYMENT_LEDGER_REVIEW'].includes(error.code)?'REVIEW':'PENDING';}
    return {receipt,sweep:status};
  }

  return {open,wallet,check};
}

module.exports={encryption,payments,depositWallets,sessionKey};
