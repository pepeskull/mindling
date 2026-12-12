import {signSealedPostQuantumLocal} from './qdna-crypto.js';
// Authorization is held by the caller's lifecycle lock, before and after the
// job. Local signing still authenticates the AES envelope and derives/checks
// its exact public key, and zeroes the decrypted secret in a finally block.
self.onmessage=async({data})=>{
 const {id,message,envelope,manifest}=data;
 try{const signature=await signSealedPostQuantumLocal(message,envelope,manifest,async()=>{});self.postMessage({id,signature},[signature.buffer]);}
 catch{self.postMessage({id,error:true});}
};
