import {randomBytes,scrypt,timingSafeEqual,createHash} from 'node:crypto';
import {RemoteError} from './protocol.mjs';

const derive=(pin,salt)=>new Promise((resolve,reject)=>scrypt(pin,salt,32,{N:16384,r:8,p:1},(error,key)=>error?reject(error):resolve(key)));
export const validPin=pin=>typeof pin==='string'&&/^\d{4}$/.test(pin);
export const validPinRecord=r=>Boolean(r)&&typeof r==='object'&&/^[a-f0-9]{32}$/.test(r.salt||'')&&/^[a-f0-9]{64}$/.test(r.hash||'');
// Only the salt and the derived key are kept. The PIN itself is never stored or sent back.
export async function hashPin(pin){
 if(!validPin(pin))throw new RemoteError('Enter a 4 digit PIN.');
 const salt=randomBytes(16);
 return {salt:salt.toString('hex'),hash:(await derive(pin,salt)).toString('hex')};
}
export async function verifyPin(pin,record){
 if(!validPin(pin)||!validPinRecord(record))return false;
 const key=await derive(pin,Buffer.from(record.salt,'hex'));
 return timingSafeEqual(key,Buffer.from(record.hash,'hex'));
}
// The app sends a random device key. Only its digest is kept beside a profile.
export const deviceDigest=key=>createHash('sha256').update(key).digest('hex');
export function waitText(seconds){
 if(seconds<60)return seconds+(seconds===1?' second':' seconds');
 const minutes=Math.ceil(seconds/60);
 return minutes+(minutes===1?' minute':' minutes');
}
// Five wrong PINs are free. After that each further wrong PIN doubles the wait, from 30 seconds up to an hour.
export class PinAttempts{
 constructor({now=Date.now,free=5,base=30,longest=3600}={}){this.now=now;this.free=free;this.base=base;this.longest=longest;this.records=new Map();}
 waiting(key){
  const record=this.records.get(key);
  if(record&&this.now()-record.last>86400000){this.records.delete(key);return 0;}
  return record?Math.max(0,Math.ceil((record.until-this.now())/1000)):0;
 }
 // Counted before the PIN is checked, so guesses sent together cannot outrun the limit.
 begin(key){
  const wait=this.waiting(key);
  if(wait)throw Object.assign(new RemoteError('Too many wrong PINs. Try again in '+waitText(wait)+'.',429),{detail:{wait}});
  const record=this.records.get(key)||{failures:0,until:0,last:0};
  record.failures++;record.last=this.now();
  if(record.failures>=this.free)record.until=this.now()+Math.min(this.longest,this.base*2**(record.failures-this.free))*1000;
  this.records.set(key,record);
 }
 succeed(key){this.records.delete(key);}
 wrong(key){
  const wait=this.waiting(key),left=Math.max(0,this.free-(this.records.get(key)?.failures||0));
  return Object.assign(new RemoteError(wait?'Wrong PIN. Try again in '+waitText(wait)+'.':'Wrong PIN. '+left+(left===1?' try':' tries')+' left before a wait.',403),{detail:wait?{wait}:{left}});
 }
 clear(key){if(key===undefined)this.records.clear();else this.records.delete(key);}
}
