import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {browserBytes} from '../cast-source.mjs';

function fixture(tag,changed=false,whole=false){
 const calls=[];
 const frame={evaluate:(fn,input)=>runInNewContext('('+fn.toString()+')(input)',{
  input,AbortController,Blob,clearTimeout,setTimeout:(f,ms)=>setTimeout(f,ms===2200?10:ms),
  FileReader:class{async readAsDataURL(blob){this.result=','+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onload();}},
  fetch:async(url,{signal,headers})=>{
   calls.push(headers.Range);
   if(calls.length===1)return new Response(new ReadableStream({start(c){
     c.enqueue(Buffer.from('abc'));signal.addEventListener('abort',()=>c.error(Error('stalled')));
   }}),{headers:{etag:tag,'content-length':'6'}});
   if(whole)return new Response('123456');
   return new Response('def',{status:206,headers:{etag:changed?'"different"':tag,'content-range':'bytes 3-5/6'}});
  }
 })};
 return {frame,calls};
}
test('stalled segments resume only at a verified byte offset',async()=>{
 const {frame,calls}=fixture('"same"');
 assert.equal((await browserBytes(frame,'https://media.example/a',16000000,12000)).toString(),'abcdef');
 assert.deepEqual(calls,[undefined,'bytes=3-']);
});
test('a different entity never gets appended to the original segment',async()=>{
 const {frame}=fixture('"same"',true);
 await assert.rejects(browserBytes(frame,'https://media.example/a',16000000,12000));
});
test('without a strong validator a whole response replaces the partial segment',async()=>{
 const {frame,calls}=fixture('W/"weak"',false,true);
 const bytes=await browserBytes(frame,'https://media.example/a',16000000,12000);
 assert.equal(bytes.toString(),'123456');
 assert.deepEqual(bytes.transfer,{received:9,retries:1,retryBytes:6});
 assert.deepEqual(calls,[undefined,'bytes=0-']);
});