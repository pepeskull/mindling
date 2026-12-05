// Presentation only: invoke after actual successful hybrid verification.
export function verificationFlow(elapsed,still=false){
  if(elapsed<0||elapsed>=5)return {progress:0,strength:0,pulse:0};
  if(still)return {progress:1,strength:.85,pulse:0};
  const progress=Math.min(1,elapsed/2.4);
  return {progress,strength:.85*Math.min(1,Math.max(0,(5-elapsed)/.9)),pulse:Math.max(0,1-Math.abs(elapsed-2.4)/.38)};
}
