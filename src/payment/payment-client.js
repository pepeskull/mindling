import {restoreEnergy} from '../economy/energy.js';

const ENDPOINT='/api/mindling/energy';
const PROTOCOL='mindling-payment-v2';
const encoder=new TextEncoder();
const hex=bytes=>[...new Uint8Array(bytes)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
const digest=async value=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
const WALLET=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SESSION=/^[a-f0-9]{48}$/;
const SIGNATURE=/^[1-9A-HJ-NP-Za-km-z]{86,88}$/;
const messages={
  PAYMENT_STORAGE_UNCONFIGURED:'Payment storage is not configured.',
  ENCRYPTION_UNAVAILABLE:'Deposit wallet encryption is unavailable.',
  LEGACY_RECEIPT_REVIEW:'This older payment needs review because the saved Energy history is unavailable.',
  PAYMENT_SIGNATURE_EXPIRED:'The payment request expired. Check your device clock and try again.',
  PAYMENT_ACTIVITY_REVIEW:'The transfer history could not be matched to this quote safely. Keep your transaction signature for support.',
  PAYMENT_AMOUNT_MISMATCH:'The transfer did not match the quoted MIND amount.',
  PAYMENT_SWEEP_REVIEW:'The payment is credited. Its treasury transfer needs review.',
  PAYMENT_RPC_REJECTED:'Helius refused the Mainnet RPC credentials.',
  PAYMENT_TREASURY_INVALID:'The configured treasury signing key could not be verified.',
  PAYMENT_RPC_UNCONFIGURED:'Mainnet checkout is missing its Helius configuration.',
  PAYMENT_MINT_CHANGED:'This quote requires its original token configuration. Keep your transaction signature for support.',
  PAYMENT_MINT_INVALID:'The configured MIND mint address is invalid.',
  PAYMENT_MINT_UNCONFIGURED:'The Mainnet MIND mint has not been configured.',
  PAYMENT_TREASURY_UNCONFIGURED:'The payment treasury has not been configured.',
  PAYMENT_CONFIGURATION_INVALID:'Mainnet checkout configuration needs review.',
  UNSUPPORTED_MINT:'The configured MIND mint could not be validated on Mainnet.',
  CHAIN_UNAVAILABLE:'Solana Mainnet could not be reached. Try again later.',
  DEPOSIT_KEY_UNAVAILABLE:'The deposit wallet requires recovery before it can accept payments.',
  PAYMENT_NOT_FOUND:'No existing payment session was found.',
  INVALID_PAYMENT_RECEIPT:'Payment confirmation could not be validated.',
  MARKET_PRICE_UNAVAILABLE:'A reliable MIND price is unavailable. No payment quote was created.',
  PAYMENT_LEDGER_REVIEW:'This payment needs ledger review. Keep its session address for support.',
  IDENTITY_UNAVAILABLE:'Your Mindling’s original identity key is needed for payment.',
  PAYMENT_HTTPS_REQUIRED:'Open the wallet from the secure Play Mindling site.',
  LEDGER_UNAVAILABLE:'Payment storage is temporarily unavailable.',
  TREASURY_SOL_INSUFFICIENT:'The platform wallet lacks SOL to create the MIND token account.',
  PAYMENT_ACCOUNT_PENDING:'The MIND token account is being prepared. Try again once it finalizes.',
  PAYMENT_ACCOUNT_REVIEW:'The MIND token account needs review before it can accept payments.',
  PAYMENT_TOKEN_ACCOUNT_INVALID:'The MIND token account could not be validated.',
  PAYMENT_WALLET_ROOT_UNAVAILABLE:'Permanent wallet setup is temporarily unavailable.',
  DEPOSIT_KEY_MISMATCH:'The saved wallet address could not be recovered safely.',
  PAYMENT_QUOTE_INVALID:'The saved payment quote could not be verified.',
  RATE_LIMITED:'Too many payment requests. Try again later.',
  PAYMENT_PENDING:'No matching finalized payment yet. You can check again.',
  PAYMENT_TIMING_REVIEW:'This payment needs review because the transaction time did not match the quote.',
  PAYMENT_SESSION_ACTIVE:'Resume the open payment session or wait for its quote to expire.',
};

export function paymentFailureMessage(code){
  return Object.hasOwn(messages,code)?messages[code]:'Payment is temporarily unavailable.';
}
function failure(code){return Object.assign(Error(paymentFailureMessage(code)),{code});}

export function pendingPayments(mind){
  return [...new Set([mind.paymentPending,...(mind.paymentPendingSessions||[])].filter(id=>SESSION.test(id||'')))];
}
function setPending(mind,ids){
  mind.paymentPending=ids[0]??null;
  mind.paymentPendingSessions=ids.slice(1);
}

function validReceipt(receipt,owner,id){
  return receipt?.version===2&&SESSION.test(id||'')&&receipt.id===id&&receipt.owner===owner&&
    SIGNATURE.test(receipt.paymentSignature||'')&&WALLET.test(receipt.mint||'')&&
    /^[1-9]\d{0,19}$/.test(receipt.units||'')&&Number.isSafeInteger(receipt.slot)&&receipt.slot>=0&&
    Number.isSafeInteger(receipt.finalizedAt)&&receipt.finalizedAt>0&&
    Number.isSafeInteger(receipt.creditedAt)&&receipt.creditedAt>0&&
    (receipt.legacyEnergyRevision===undefined||Number.isSafeInteger(receipt.legacyEnergyRevision)&&receipt.legacyEnergyRevision>0);
}

// Used as a reducer inside the IndexedDB read/write transaction. The receipt
// markers are kept with gameplay so another tab cannot reapply the same credit.
export function applyPaymentReceipt(state,mindlingId,receipt,owner,id,now=Date.now(),retainRecovery=false){
  const mind=state.mind;
  if(mind?.id!==mindlingId)throw failure('IDENTITY_CHANGED');
  if(!validReceipt(receipt,owner,id))throw failure('INVALID_PAYMENT_RECEIPT');
  const saved=mind.appliedPaymentReceipts??{};
  if(!saved[id]){
    if(receipt.legacyEnergyRevision!==undefined&&!Number.isSafeInteger(mind.legacyPaymentEnergyRevision))
      throw failure('LEGACY_RECEIPT_REVIEW');
    const previouslyCredited=receipt.legacyEnergyRevision!==undefined&&
      receipt.legacyEnergyRevision<=mind.legacyPaymentEnergyRevision;
    if(!previouslyCredited)mind.energy=restoreEnergy(mind.energy,mind.stage,Math.max(state.now,now));
    mind.appliedPaymentReceipts={...saved,[id]:receipt.paymentSignature};
  }else if(saved[id]!==receipt.paymentSignature)throw failure('INVALID_PAYMENT_RECEIPT');
  const pending=pendingPayments(mind).filter(item=>item!==id);
  setPending(mind,retainRecovery?[id,...pending]:pending);
  return state;
}

async function read(response){
  let data;
  try {data=await response.json();}
  catch {throw failure('PAYMENT_UNAVAILABLE');}
  if(!response.ok||data?.error)throw failure(data?.error?.code);
  return data;
}

export class PaymentClient {
  constructor(app,{fetcher=(...args)=>fetch(...args)}={}){
    this.app=app;
    this.fetcher=fetcher;
  }

  async identity(mind){
    const existing=await this.app.db.get('identity','mindling:'+mind.id)||
      await this.app.db.get('identity','local-identity');
    if(existing?.mindlingId!==mind.id||!existing.privateKey||!existing.publicKey)throw failure('IDENTITY_UNAVAILABLE');
    const {crv,kty,x,y}=existing.publicKey;
    return {...existing,fingerprint:await digest(JSON.stringify({crv,kty,x,y}))};
  }

  active(mind){
    return !this.app.disposed&&!this.app.external?.locked&&this.app.state?.mind?.id===mind.id;
  }

  async request(body,mind=this.app.state?.mind){
    if(!mind||!this.active(mind))throw failure('IDENTITY_CHANGED');
    const identity=await this.identity(mind);
    const {fingerprint}=identity;
    const key=await crypto.subtle.importKey('jwk',identity.privateKey,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
    const payload=JSON.stringify(body);
    const nonce=hex(crypto.getRandomValues(new Uint8Array(24)));
    const issuedAt=Date.now();
    const proof=JSON.stringify([PROTOCOL,fingerprint,nonce,issuedAt,ENDPOINT,await digest(payload)]);
    const signature=hex(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,encoder.encode(proof)));
    if(!this.active(mind))throw failure('IDENTITY_CHANGED');
    const {crv,kty,x,y}=identity.publicKey;
    const headers={'Content-Type':'application/json','X-Mindling-Key':btoa(JSON.stringify({crv,kty,x,y}))
      .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''),
      'X-Mindling-Nonce':nonce,'X-Mindling-Time':String(issuedAt),'X-Mindling-Signature':signature};
    const data=await read(await this.fetcher(ENDPOINT,{method:'POST',headers,body:payload,signal:AbortSignal.timeout(55000)}));
    if(!this.active(mind))throw failure('IDENTITY_CHANGED');
    if(body.action==='payment-check'){
      const pendingSweep=['PENDING','SUBMITTED','REVIEW'].includes(data.sweep);
      await this.app.change(state=>applyPaymentReceipt(state,mind.id,data.receipt,fingerprint,body.id,Date.now(),pendingSweep),
        {preserveGameplay:true});
    }
    return data;
  }

  async initializeWallet(){
    const mind=this.app.state?.mind;
    if(!mind||!this.active(mind)||this.initializing===mind.id||
       mind.paymentWalletVersion===1&&WALLET.test(mind.paymentWalletAddress||''))return;
    this.initializing=mind.id;
    try{
      const {wallet}=await this.request({action:'payment-wallet'},mind);
      if(!WALLET.test(wallet?.address||'')||!['legacy','derived-v1'].includes(wallet.derivation)||
         wallet.pending&&!SESSION.test(wallet.pending))return;
      await this.app.change(state=>{
        if(state.mind?.id!==mind.id)throw failure('IDENTITY_CHANGED');
        const ids=pendingPayments(state.mind);
        if(wallet.pending&&!ids.includes(wallet.pending))ids.push(wallet.pending);
        setPending(state.mind,ids);
        state.mind.paymentWalletAddress=wallet.address;
        state.mind.paymentWalletVersion=1;
        state.mind.paymentWalletDerivation=wallet.derivation;
        return state;
      },{preserveGameplay:true});
    }catch{
      // Checkout errors do not block startup, AI, regeneration or local state.
    }finally{if(this.initializing===mind.id)this.initializing=null;}
  }
}
