// V4.4.2: bounded active bursts and synchronized dormant rendezvous.
// No network traffic is generated during sleep. Existing signed leases retain
// their original TTL, and a sleeping peer is not presented as connected.
export const ACTIVE_MS=20000;
export const RENDEZVOUS_MS=30*60*1000;
export const RENDEZVOUS_WINDOW_MS=120000;
export const MAX_ACTIVE_CYCLES=24;
export const QUIET_CYCLES=3;
export const MAX_REQUESTS_PER_WINDOW=64;
export const REQUEST_WINDOW_MS=5*60*1000;
export function nextRendezvous(now){return (Math.floor(now/RENDEZVOUS_MS)+1)*RENDEZVOUS_MS;}
export function selectNetworkSchedule({now,quiet,cycles,connected,work,failed=false,budgetUntil=0,activeUntil=0,activeMs=ACTIVE_MS}){
 if(budgetUntil>now)return {mode:'budget',at:nextRendezvous(Math.max(now,budgetUntil-1))};
 if(cycles>=MAX_ACTIVE_CYCLES)return {mode:'dormant',at:nextRendezvous(now)};
 if(failed)return {mode:'retry',at:now+60000};
 if(!work&&quiet>=QUIET_CYCLES&&now>=activeUntil)return {mode:connected?'idle':'dormant',at:nextRendezvous(now)};
 return {mode:'active',at:now+activeMs};
}
export class RequestBudget{
 constructor({limit=MAX_REQUESTS_PER_WINDOW,windowMs=REQUEST_WINDOW_MS}={}){this.limit=limit;this.windowMs=windowMs;this.calls=[];}
 prune(now){this.calls=this.calls.filter(at=>at>now-this.windowMs);}
 availableAt(now){this.prune(now);return this.calls.length>=this.limit?this.calls[0]+this.windowMs:0;}
 take(now){if(this.availableAt(now))return false;this.calls.push(now);return true;}
}
