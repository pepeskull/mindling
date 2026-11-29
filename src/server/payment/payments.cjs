'use strict';
const {createDecipheriv,randomBytes,hkdfSync} = require('node:crypto');
const {failure} = require('./store.cjs');
const {sha256}=require('./identity.cjs');
const {marketPrice,quoteUnits} = require('./market-price.cjs');

const SESSION_ID=/^[a-f0-9]{48}$/;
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

function encryption(material) {
  const keys=typeof material==='string'&&material.startsWith('{')?JSON.parse(material):{v1:material};
  const versions=Object.keys(keys);
  if(!versions.length||versions.some(version=>!/^v[1-9]\d{0,4}$/.test(version)||
    !/^[a-fA-F0-9]{64}$/.test(keys[version]||'')))throw failure('ENCRYPTION_UNAVAILABLE',503);
  return {open(session){
    const {version,iv,tag,ciphertext}=session.sealed;
    if(!keys[version])throw failure('DEPOSIT_KEY_UNAVAILABLE',503);
    const aad=Buffer.from(JSON.stringify(['mindling-mainnet','deposit',session.id,session.owner,session.address,session.mint]));
    const key=hkdfSync('sha256',Buffer.from(keys[version],'hex'),'mindling-energy-v1','deposit',32);
    const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'hex'));
    decipher.setAAD(aad);
    decipher.setAuthTag(Buffer.from(tag,'hex'));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext,'hex')),decipher.final()]);
  }};
}

const checkoutKey=owner=>'checkout:'+owner;
const depositKey=owner=>'deposit:'+owner;
const pendingId=active=>SESSION_ID.test(active?.id||'')?active.id:null;

function depositWallets(store,keys,derived) {
  async function legacyFor(owner,legacyId,existing){
    let row=existing===undefined?await store.get(depositKey(owner)):existing;
    if(!row&&legacyId)row=await store.get(sessionKey(legacyId));
    if(!row)return null;
    equalOwner(row,owner);
    if(!row.sealed)throw failure('DEPOSIT_KEY_UNAVAILABLE',503);
    return row;
  }
  async function resolve(owner,active,existing,expected){
    const legacyId=active?.legacyWalletId??(!active?.quoteVersion?active?.id:null);
    // Older wallet-by-quote storage predates the reusable deposit row.
    const legacy=await legacyFor(owner,legacyId,existing);
    let address,kind,source;
    if(legacy){
      address=legacy.address;
      kind='legacy';
      source=legacy.id===depositKey(owner)?null:legacy.id;
    }else{
      const wallet=derived.wallet(owner);
      wallet.secret.fill(0);
      address=wallet.address;
      kind='derived-v1';
      source=null;
    }
    if(expected!==undefined&&expected!==address)throw failure('DEPOSIT_KEY_MISMATCH',503);
    return {address,kind,source};
  }
  async function ensure(owner,expected) {
    const [existing,active]=await store.getMany([depositKey(owner),checkoutKey(owner)]);
    const {address,kind}=await resolve(owner,active,existing,expected);
    return {address,derivation:kind,pending:pendingId(active)};
  }
  async function secretFor(session) {
    if(session.walletKind==='derived-v1'){
      const wallet=derived.wallet(session.owner);
      if(wallet.address===session.address)return wallet.secret;
      wallet.secret.fill(0);
      throw failure('DEPOSIT_KEY_MISMATCH',503);
    }
    const row=session.sealed?session:await legacyFor(session.owner,session.legacyWalletId);
    if(!row||row.address!==session.address)throw failure('DEPOSIT_KEY_UNAVAILABLE',503);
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
  return {ensure,resolve,secretFor};
}

function payments(store,chain,derived,{now=Date.now,price=marketPrice({now,snapshot:chain.marketSnapshot}),deposit}={}) {
  if(chain.cluster!=='mainnet')throw failure('PAYMENT_UNAVAILABLE',503);
  const visible=(row,payable=false)=>({id:row.id,cluster:chain.cluster,address:row.address,mint:row.mint,
    decimals:row.decimals,units:row.units,expiresAt:row.expiresAt,receipt:row.receipt??null,
    reference:payable?row.reference:null,payable});

  async function hydrate(row){
    if(row.quoteVersion!==1)return row;
    const {quoteSeal,receipt,sweep,...quote}=row;
    let address;
    if(quote.walletKind==='derived-v1'){
      const wallet=derived.wallet(quote.owner);
      address=wallet.address;
      wallet.secret.fill(0);
    }else{
      const active={quoteVersion:1,legacyWalletId:quote.legacyWalletId};
      const wallet=await deposit.resolve(quote.owner,active);
      if(wallet.kind!=='legacy')throw failure('DEPOSIT_KEY_UNAVAILABLE',503);
      address=wallet.address;
    }
    if(derived.signQuote(quote,address)!==quoteSeal)throw failure('PAYMENT_QUOTE_INVALID',409);
    const {ata}=await chain.depositTarget(address,quote.tokenProgram,quote.reference);
    return {...quote,address,ata,transferRequest:true,receipt,sweep};
  }

  async function recipient(target,tokenProgram){
    const key='ata-create:'+sha256(target.ata);
    const [existing,ready]=await Promise.all([store.get(key),chain.recipientExists(target,tokenProgram)]);
    async function forget(job){
      if(job)await store.forgetRecipient(key,job);
    }
    if(ready){await forget(existing);return;}
    let job=existing;
    if(job){
      const status=await chain.sweepStatus(job.signed);
      if(status==='FINALIZED'){
        if(!await chain.recipientExists(target,tokenProgram))throw failure('PAYMENT_ACCOUNT_REVIEW',503);
        await forget(job);
        return;
      }
      if(status==='UNKNOWN'||status==='FAILED'&&job.attempts>=3)throw failure('PAYMENT_ACCOUNT_REVIEW',503);
      if(status==='FAILED')job={...job,replace:true};
    }
    if(!job||job.replace){
      const signed=await chain.prepareRecipient(target,tokenProgram);
      // Bound actual new rent-bearing submissions across authenticated identities.
      await store.rate('payment-ata-create',100,86400);
      job=await store.change([key],([current])=>{
        if(current?.signed.signature!==job?.signed.signature)return {result:current};
        const next={signed,attempts:(current?.attempts??0)+1,broadcasts:0};
        return {writes:[next],result:next};
      });
    }
    if(job&&await chain.canSubmit(job.signed)){
      const reserved=await store.change([key],([current])=>{
        if(current?.signed.signature!==job.signed.signature||current.broadcasts>=3)return {result:null};
        const next={...current,broadcasts:current.broadcasts+1};
        return {writes:[next],result:next};
      });
      if(reserved){
        await chain.submit(reserved.signed);
        job=reserved;
      }
    }
    if(!await chain.recipientExists(target,tokenProgram))throw failure('PAYMENT_ACCOUNT_PENDING',409);
    await forget(job);
  }

  async function open(owner,{recoverOnly=false,recoveryId,expectedAddress}={}){
    const activeKey=checkoutKey(owner);
    const [active,existing]=await store.getMany([activeKey,depositKey(owner)]);
    const id=recoverOnly&&recoveryId?recoveryId:active?.id;
    const stored=id?await store.get(sessionKey(id)):null;
    if(id)equalOwner(stored,owner);
    if(recoverOnly){
      equalOwner(stored,owner);
      return visible(await hydrate(stored));
    }
    const wallet=await deposit.resolve(owner,active,existing,expectedAddress);
    if(wallet.kind==='legacy'){
      (await deposit.secretFor({owner,address:wallet.address,legacyWalletId:wallet.source})).fill(0);
    }
    if(stored&&stored.expiresAt>now()){
      if(stored.receipt)throw failure('PAYMENT_SESSION_ACTIVE');
      const row=await hydrate(stored);
      if(row.address!==wallet.address)throw failure('DEPOSIT_KEY_MISMATCH',503);
      if(row.mint!==chain.mintAddress)throw failure('PAYMENT_MINT_CHANGED',503);
      // Older quotes remain checkable with their original attribution rules.
      if(stored.quoteVersion!==1)return visible(row);
      await recipient(row,row.tokenProgram);
      return visible(row,row.expiresAt>now());
    }

    const {mint,decimals,tokenProgram}=await chain.mintInfo();
    const target=await chain.depositTarget(wallet.address,tokenProgram);
    // A missing release pin must not trigger a treasury transaction.
    derived.requireRoot();
    const valuation=await price(mint,decimals,tokenProgram);
    await recipient(target,tokenProgram);
    const issuedSlot=await chain.finalizedSlot();
    const createdAt=now(),expiresAt=createdAt+QUOTE_MS;
    if(valuation.mint!==mint||valuation.freshUntil<=createdAt)throw failure('MARKET_PRICE_UNAVAILABLE',503);
    const quote={quoteVersion:1,id:randomBytes(24).toString('hex'),owner,mint,decimals,tokenProgram,units:quoteUnits(valuation,decimals),
      issuedSlot,reference:target.reference,createdAt,expiresAt,walletKind:wallet.kind,legacyWalletId:wallet.source};
    const row={...quote,quoteSeal:derived.signQuote(quote,wallet.address)};
    return store.change([activeKey,sessionKey(quote.id)],([current,taken])=>{
      if(taken||current?.id!==active?.id||current?.expiresAt>createdAt)throw failure('PAYMENT_SESSION_ACTIVE');
      return {writes:[{id:quote.id,expiresAt,quoteVersion:1,legacyWalletId:wallet.source},row],
        result:visible({...quote,address:wallet.address},true)};
    });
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
    const staged=await store.change([key],([payment])=>{
      const current=payment.sweep;
      if(current.state!=='PENDING'||current.signed||current.attempts!==attempt.attempts)
        return {result:false};
      payment.sweep={state:'SUBMITTED',attempts:current.attempts+1,broadcasts:1,signed};
      return {writes:[payment],result:true};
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
    const stored=await store.get(key);
    equalOwner(stored,owner);
    let row=await hydrate(stored);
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
        if(payment.quoteSeal!==stored.quoteSeal)throw failure('PAYMENT_QUOTE_INVALID',409);
        if(claim)throw failure('PAYMENT_ALREADY_CREDITED');
        payment.receipt=next;
        payment.sweep={state:'PENDING',attempts:0};
        return {writes:[payment,{version:3,id,owner,hash:sha256(JSON.stringify(next))}],
          result:{payment,created:true}};
      });
      row={...row,receipt:result.payment.receipt,sweep:result.payment.sweep};
      receipt=result.created?next:await receiptFor(row);
    }
    let status,detail;
    // Keep the verified receipt even when treasury RPC or custody is temporarily
    // unavailable. This request awaits the attempt and leaves a replayable row.
    try{status=await sweep(row);}
    catch(error){
      status=['DEPOSIT_KEY_UNAVAILABLE','DEPOSIT_KEY_MISMATCH','SWEEP_REVIEW','PAYMENT_LEDGER_REVIEW'].includes(error.code)?'REVIEW':'PENDING';
      if(error.code==='TREASURY_SOL_INSUFFICIENT')detail=error.code;
    }
    return {receipt,sweep:status,...(detail?{sweepDetail:detail}:{})};
  }

  return {open,check};
}

module.exports={encryption,payments,depositWallets,sessionKey};
