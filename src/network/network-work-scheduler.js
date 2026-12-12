// Shared per-Mindling scheduler for periodic application work. Auth renewal,
// inbound ordered messages and signaling never wait behind this queue.
// Bounded waits defer a periodic job rather than accumulating stale work.
export class NetworkWorkScheduler{
 constructor({limit=2,maxWait=4000}={}){this.limit=limit;this.maxWait=maxWait;this.active=0;this.queue=[];this.metrics={started:0,completed:0,deferred:0,peakActive:0,peakQueued:0,totalWaitMs:0,totalWorkMs:0,maxWorkMs:0};}
 snapshot(){return {...this.metrics,active:this.active,queued:this.queue.length,limit:this.limit};}
 run(work,signal){
  if(signal?.aborted)return Promise.resolve(false);
  return new Promise((resolve,reject)=>{
   const job={work,signal,resolve,reject,at:performance.now()};
   const defer=()=>{const index=this.queue.indexOf(job);if(index<0)return;this.queue.splice(index,1);this.cleanup(job);this.metrics.deferred++;resolve(false);};
   job.cancel=defer;job.timer=setTimeout(defer,this.maxWait);signal?.addEventListener('abort',defer,{once:true});this.queue.push(job);this.metrics.peakQueued=Math.max(this.metrics.peakQueued,this.queue.length);this.drain();
  });
 }
 cleanup(job){clearTimeout(job.timer);job.signal?.removeEventListener('abort',job.cancel);}
 drain(){
  while(this.active<this.limit&&this.queue.length){
   const job=this.queue.shift();this.cleanup(job);if(job.signal?.aborted){this.metrics.deferred++;job.resolve(false);continue;}
   this.active++;this.metrics.started++;this.metrics.peakActive=Math.max(this.metrics.peakActive,this.active);this.metrics.totalWaitMs+=performance.now()-job.at;
   const start=performance.now();
   // Yield a task boundary before initiating another expensive cycle.
   setTimeout(async()=>{
    try{if(job.signal?.aborted){this.metrics.deferred++;job.resolve(false);}else{await job.work();this.metrics.completed++;job.resolve(true);}}
    catch(e){job.reject(e);}
    finally{const ms=performance.now()-start;this.metrics.totalWorkMs+=ms;this.metrics.maxWorkMs=Math.max(this.metrics.maxWorkMs,ms);this.active--;this.drain();}
   },0);
  }
 }
}
const schedulers=new WeakMap();
export function networkScheduler(db){let s=schedulers.get(db);if(!s){s=new NetworkWorkScheduler();schedulers.set(db,s);}return s;}
