import dgram from 'node:dgram';
import http from 'node:http';
import {localAddress,macAddress} from './protocol.mjs';
import {inspectLG,tvDescriptionURL} from './renderer.mjs';

// Samsung uses a fixed endpoint. LG descriptors are accepted only on the
// private literal responder address, without redirects or external entities.
export function parseTVInfo(data,address) {
  localAddress(address);
  const d=data?.device;
  if(!d || d.type!=='Samsung SmartTV' || (d.manufacturer && !/samsung/i.test(String(d.manufacturer)))) return null;
  let mac='';try{mac=macAddress(d.wifiMac||'');}catch{}
  return {address,name:String(d.name||data.name||'Samsung TV').slice(0,60),
    model:String(d.modelName||'Samsung TV').slice(0,80),mac};
}
export function inspectTV(address,location) {
  localAddress(address);
  return new Promise(resolve=>{
    let done=false;
    const finish=value=>{if(done)return;done=true;clearTimeout(deadline);resolve(value);};
    const req=http.get({hostname:address,port:8001,path:'/api/v2/',agent:false},res=>{
      if(res.statusCode!==200){res.resume();finish(null);return;}
      let size=0,raw='';
      res.on('data',chunk=>{size+=chunk.length;if(size>65536){req.destroy();finish(null);}else raw+=chunk;});
      res.on('end',()=>{try{finish(parseTVInfo(JSON.parse(raw),address));}catch{finish(null);}});
      res.on('error',()=>finish(null));
    });
    const deadline=setTimeout(()=>{req.destroy();finish(null);},1400);
    req.on('error',()=>finish(null));
  }).then(info=>info||inspectLG(address,location));
}
export function discoverTVs({addresses=[],savedAddress='',duration=2600,probe=inspectTV,socketFactory=()=>dgram.createSocket('udp4')}={}) {
  return new Promise(resolve=>{
    const sockets=[],seen=new Set(),locations=new Set(),tasks=[],found=[];
    let closed=false;
    const inspect=(address,location)=>{
      try{localAddress(address);}catch{return;}
      if(closed||seen.size>=24)return;
      if(seen.has(address)){
        // A saved LG address may have been probed before its SSDP descriptor arrived.
        if(location&&!locations.has(address)&&tvDescriptionURL(location,address)){
          locations.add(address);tasks.push(inspectLG(address,location).then(tv=>{if(tv&&!found.some(item=>item.address===address))found.push(tv);}).catch(()=>{}));
        }
        return;
      }
      seen.add(address);
      if(location)locations.add(address);
      tasks.push(Promise.resolve().then(()=>probe(address,location)).then(tv=>{if(tv)found.push(tv);}).catch(()=>{}));
    };
    if(savedAddress)inspect(savedAddress);
    const packet=Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n');
    for(const address of addresses.slice(0,8)){
      try{
        localAddress(address);
        const socket=socketFactory();sockets.push(socket);
        socket.on('error',()=>{});
        socket.on('message',(message,remote)=>{
          if(message.length<=8192 && /^HTTP\/1\.[01] 200/i.test(message.toString()))inspect(remote.address,/^location:\s*(.+)$/im.exec(message.toString())?.[1]?.trim());
        });
        socket.bind(0,address,()=>{
          if(closed)return;
          try{socket.setMulticastTTL(1);socket.setMulticastInterface(address);socket.send(packet,1900,'239.255.255.250',()=>{});}catch{}
        });
      }catch{}
    }
    setTimeout(async()=>{
      closed=true;
      for(const socket of sockets)try{socket.close();}catch{}
      await Promise.allSettled(tasks);
      resolve(found.sort((a,b)=>a.name.localeCompare(b.name)));
    },duration);
  });
}
