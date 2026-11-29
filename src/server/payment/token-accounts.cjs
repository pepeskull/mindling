'use strict';

const kit=require('@solana/kit');
const spl=require('@solana-program/token');
const TOKEN_2022=kit.address('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
const TOKEN=spl.TOKEN_PROGRAM_ADDRESS;

function data(account,program,min,code) {
  if(account?.owner!==program||account.executable||account.data?.[1]!=='base64'||
     typeof account.data[0]!=='string'||account.data[0].length>32768)throw code();
  const bytes=Buffer.from(account.data[0],'base64');
  if(bytes.length<min)throw code();
  return bytes;
}

function plainExtensions(bytes,coreSize,accountType,permitted,code) {
  if(bytes.length===coreSize)return;
  if(bytes.length<166||bytes[165]!==accountType||bytes.subarray(coreSize,165).some(byte=>byte!==0))throw code();
  const seen=new Set();
  for(let offset=166;offset<bytes.length;){
    if(bytes.subarray(offset).every(byte=>byte===0))break;
    if(bytes.length-offset<4)throw code();
    const type=bytes.readUInt16LE(offset),length=bytes.readUInt16LE(offset+2);
    offset+=4;
    if(!permitted.has(type)||seen.has(type)||offset+length>bytes.length||
      (permitted.get(type)!==null&&permitted.get(type)!==length))throw code();
    seen.add(type);
    offset+=length;
  }
}

function decodeMint(account,code) {
  const tokenProgram=account?.owner;
  if(tokenProgram!==TOKEN&&tokenProgram!==TOKEN_2022)throw code();
  const bytes=data(account,tokenProgram,82,code);
  if(tokenProgram===TOKEN_2022)plainExtensions(bytes,82,1,new Map([[18,64],[19,null]]),code);
  else if(bytes.length!==82)throw code();
  const mint=spl.getMintDecoder().decode(bytes.subarray(0,82));
  if(mint.decimals>9||!mint.isInitialized||kit.isSome(mint.freezeAuthority)||kit.isSome(mint.mintAuthority)||!mint.supply)throw code();
  return {...mint,tokenProgram};
}

function decodeHolding(account,tokenProgram,code) {
  const bytes=data(account,tokenProgram,165,code);
  if(tokenProgram===TOKEN_2022)plainExtensions(bytes,165,2,new Map([[7,0]]),code);
  else if(bytes.length!==165)throw code();
  return spl.getTokenDecoder().decode(bytes.subarray(0,165));
}

module.exports={decodeMint,decodeHolding,TOKEN_2022};
