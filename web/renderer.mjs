import dgram from 'node:dgram';
import {RemoteError,localAddress} from './protocol.mjs';

export function tvDescriptionURL(value,address){
 localAddress(address);let url;try{url=new URL(value);}catch{return null;}
 return url.protocol==='http:'&&url.hostname===address&&!url.username&&!url.password&&!url.hash&&url.href.length<=2048?url:null;
}
function tag(xml,name){return new RegExp('<(?:[\\w-]+:)?'+name+'(?:\\s[^>]*)?>([^<]*)</(?:[\\w-]+:)?'+name+'>','i').exec(xml)?.[1]?.trim().replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'")||'';}
export function parseLGDescription(text,address,location){
 const url=tvDescriptionURL(location,address);
 if(!url||typeof text!=='string'||text.length>131072||/<!DOCTYPE|<!ENTITY/i.test(text)||!/^LG(?:\b|\s)/i.test(tag(text,'manufacturer'))||!/<(?:[\w-]+:)?deviceType[^>]*>[^<]*MediaRenderer/i.test(text))return null;
 // LG has reused older product names in DLNA metadata. SSAP pairing, rather
 // than a description string, decides whether this is a controllable webOS TV.
 let renderer='';
 for(const match of text.matchAll(/<(?:[\w-]+:)?service(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?service>/gi)){
  if(tag(match[1],'serviceType')!=='urn:schemas-upnp-org:service:AVTransport:1')continue;
  try{renderer=tvDescriptionURL(new URL(tag(match[1],'controlURL'),url).href,address)?.href||'';}catch{}
 }
 return {address,brand:'lg',name:(tag(text,'friendlyName')||'LG webOS TV').slice(0,60),model:(tag(text,'modelName')||'LG webOS TV').slice(0,80),mac:'',renderer};
}
export async function inspectLG(address,location,{fetcher=fetch}={}){
 const url=tvDescriptionURL(location,address);if(!url)return null;
 try{
  const response=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(1800)});if(!response.ok)return null;
  let size=0;const chunks=[];for await(const chunk of response.body){size+=chunk.length;if(size>131072)return null;chunks.push(chunk);}
  return parseLGDescription(Buffer.concat(chunks).toString('utf8'),address,url.href);
 }catch{return null;}
}
export function findLGRenderer(address,{socketFactory=()=>dgram.createSocket('udp4'),probe=inspectLG,timeout=3500}={}){
 localAddress(address);
 return new Promise((resolve,reject)=>{
  const socket=socketFactory(),seen=new Set();let done=false;
  const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);try{socket.close();}catch{}error?reject(error):resolve(value);};
  const timer=setTimeout(()=>finish(new RemoteError('LG did not advertise a video receiver. Enable media sharing and try again with the TV on.',502)),timeout);
  socket.on('error',()=>finish(new RemoteError('Couldn’t discover LG’s video receiver. Check the local network.',502)));
  socket.on('message',(message,remote)=>{
   if(done||remote.address!==address||message.length>8192||!/^HTTP\/1\.[01] 200/i.test(message.toString()))return;
   const location=/^location:\s*(.+)$/im.exec(message.toString())?.[1]?.trim();
   if(!tvDescriptionURL(location,address)||seen.has(location)||seen.size>=4)return;seen.add(location);
   void Promise.resolve(probe(address,location)).then(info=>{if(info?.renderer)finish(null,info.renderer);}).catch(()=>{});
  });
  socket.bind(0,()=>{
   if(done)return;
   const packet=Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n');
   try{socket.setMulticastTTL(1);socket.send(packet,1900,'239.255.255.250',()=>{});socket.send(packet,1900,address,()=>{});}catch{finish(new RemoteError('Couldn’t search for the LG video receiver.',502));}
  });
 });
}
