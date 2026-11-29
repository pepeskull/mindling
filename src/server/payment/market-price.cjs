'use strict';

const {failure}=require('./store.cjs');
const PRICE_URL='https://api.geckoterminal.com/api/v2/simple/networks/solana/token_price/';
const USD_CENTS=199n;
const U64_MAX=(1n<<64n)-1n;
const unavailable=()=>failure('MARKET_PRICE_UNAVAILABLE',503);

function quoteUnits(price,decimals) {
  if(!Number.isInteger(decimals)||decimals<0||decimals>9||typeof price!=='string'||price.length>256)
    throw unavailable();
  const match=/^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,3}))?$/.exec(price);
  if(!match)throw unavailable();
  const [,whole,fraction='',exponent='0']=match;
  let divisor=BigInt(whole+fraction);
  if(!divisor)throw unavailable();
  // Divide the $1.99 price in cents by the decimal USD price, in token base units.
  const scale=BigInt(decimals+fraction.length-2)-BigInt(exponent);
  const numerator=scale>=0n?USD_CENTS*10n**scale:USD_CENTS;
  if(scale<0n)divisor*=10n**(-scale);
  const units=(numerator+divisor-1n)/divisor;
  if(units>U64_MAX)throw unavailable();
  return String(units);
}

async function marketPrice(mint,decimals,{fetcher=fetch}={}) {
  if(typeof mint!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint))throw unavailable();
  try{
    const response=await fetcher(PRICE_URL+mint,{
      headers:{Accept:'application/json;version=20230203'},
      redirect:'error',signal:AbortSignal.timeout(4500)
    });
    if(!response.ok)throw unavailable();
    // This endpoint supplies prices as decimal strings without per-price timestamps.
    const prices=(await response.json())?.data?.attributes?.token_prices;
    if(!prices||!Object.hasOwn(prices,mint))throw unavailable();
    return quoteUnits(prices[mint],decimals);
  }catch{throw unavailable();}
}

module.exports={marketPrice,quoteUnits};
