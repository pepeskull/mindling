import {ml_dsa65} from './vendor/ml-dsa65.js';
self.onmessage=({data})=>{
 const {id,signature,message,publicKey}=data;
 try{const valid=ml_dsa65.verify(signature,message,publicKey);self.postMessage({id,valid});}
 catch{self.postMessage({id,error:true});}
};
