'use strict';
const {failure}=require('./store.cjs');

const CONTROL='financial-control';
const SPONSOR='financial-sponsor';
const DAY=86400000;
const MAX_DAILY_LAMPORTS=250000000;
const TREASURY_RESERVE=10000000;
const MAX_SIGNING_EXPOSURE=4000000;

function requireOpen(control) {
  if(control?.state==='PAUSED')throw failure('PAYMENTS_PAUSED',503);
}

function reserveSponsor(tally,signed,now) {
  const {fee, rent, treasuryLamports}=signed;
  if(![fee,rent,treasuryLamports].every(value=>Number.isSafeInteger(value)&&value>=0)||
      fee<5000||fee>15000||fee+rent>MAX_SIGNING_EXPOSURE)throw failure('SPONSOR_FEE_LIMIT',503);
  const day=Math.floor(now/DAY);
  const totals=tally?.day===day?tally:{day,today:0,yesterday:tally?.day===day-1?tally.today:0};
  if(totals.today+fee+rent>MAX_DAILY_LAMPORTS||
     treasuryLamports<TREASURY_RESERVE+totals.today+totals.yesterday+fee+rent) {
    throw failure('SPONSOR_BUDGET_UNAVAILABLE',503);
  }
  return {...totals,today:totals.today+fee+rent};
}

module.exports={CONTROL,SPONSOR,requireOpen,reserveSponsor};
