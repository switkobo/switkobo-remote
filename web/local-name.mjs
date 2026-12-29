import dgram from 'node:dgram';
import os from 'node:os';
import {isIPv4} from 'node:net';

export const localName='switkobo.local';
const group='224.0.0.251',port=5353;
const name=Buffer.from('\x08switkobo\x05local\0','ascii');
const question=Buffer.concat([name,Buffer.from([0,1,0,1])]);
function header(id,flags,questions,answers,authority=0){
  const buf=Buffer.alloc(12);
  [id,flags,questions,answers,authority].forEach((n,i)=>buf.writeUInt16BE(n,i*2));
  return buf;
}
function record(ip,ttl,flush){
  const r=Buffer.alloc(14);
  r.writeUInt16BE(1);r.writeUInt16BE(flush?0x8001:1,2);r.writeUInt32BE(ttl,4);r.writeUInt16BE(4,8);
  Buffer.from(ip.split('.').map(Number)).copy(r,10);
  return Buffer.concat([name,r]);
}
export function answer(ip,ttl=120,legacyId=null){
  return legacyId===null?Buffer.concat([header(0,0x8400,0,1),record(ip,ttl,true)]):
    Buffer.concat([header(legacyId,0x8400,1,1),question,record(ip,10,false)]);
}
function probe(ip){
  return Buffer.concat([header(0,0,1,0,1),name,Buffer.from([0,255,0,1]),record(ip,120,false)]);
}
// Read only bounded DNS names. A packet can use compressed question or record names.
function label(buf,start){
  let pos=start,end=0,parts=[];
  for(let steps=0;steps<64&&pos<buf.length;steps++){
    const n=buf[pos++];
    if(!n)return [parts.join('.').toLowerCase(),end||pos];
    if((n&192)===192){
      const target=buf.readUInt16BE(pos-1)&16383;
      if(target>=pos-1)break;
      if(!end)end=pos+1;
      pos=target;continue;
    }
    if(n>63||pos+n>buf.length)break;
    parts.push(buf.toString('latin1',pos,pos+n));pos+=n;
  }
  throw Error('Bad DNS name');
}
export function inspect(buf,ip){
  if(buf.length<12||buf.length>9000)return;
  try{
    const flags=buf.readUInt16BE(2),response=Boolean(flags&32768);
    if(flags&0x780f)return;
    let p=12,wanted=false,unicast=true;
    for(let i=0;i<buf.readUInt16BE(4);i++){
      const [host,end]=label(buf,p),type=buf.readUInt16BE(end),cls=buf.readUInt16BE(end+2);
      p=end+4;
      if(host===localName&&[1,255].includes(type)&&(cls&32767)===1){
        wanted=true;if(!(cls&32768))unicast=false;
      }
    }
    const count=buf.readUInt16BE(6)+buf.readUInt16BE(8)+buf.readUInt16BE(10);
    for(let i=0;i<count;i++){
      const [host,end]=label(buf,p),size=buf.readUInt16BE(end+8);
      p=end+10+size;if(p>buf.length)return;
      if(host!==localName||buf.readUInt16BE(end)!==1||size!==4)continue;
      const address=buf.subarray(p-4,p).join('.'),ttl=buf.readUInt32BE(end+4);
      if(response&&ttl&&address!==ip)return {conflict:true};
      if(!response&&i<buf.readUInt16BE(6)&&address===ip&&ttl>=60)return;
    }
    if(!response&&wanted)return {id:buf.readUInt16BE(0),unicast};
  }catch{}
}
export function advertise(){
  let active,blockedUntil=0;
  function stop(){
    const old=active;active=null;
    if(!old)return;
    for(const t of old.timers)clearTimeout(t);
    try{
      if(old.ready)old.socket.send(answer(old.ip,0),port,group,()=>old.socket.close());
      else old.socket.close();
    }catch{}
  }
  function refresh(){
    const iface=os.networkInterfaces().wlan0?.find(i=>isIPv4(i.address)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address));
    if(iface?.address===active?.ip||Date.now()<blockedUntil)return;
    stop();if(!iface)return;
    const ip=iface.address,socket=dgram.createSocket({type:'udp4',reuseAddr:true});
    const current=active={socket,ip,timers:[],ready:false};
    function fail(reason){
      if(active!==current)return;
      console.warn('Local name unavailable: '+reason);blockedUntil=Date.now()+60000;stop();
    }
    socket.on('error',e=>fail(e.code));
    let last=0;
    socket.on('message',(packet,peer)=>{
      if(active!==current||peer.address===ip)return;
      const octets=ip.split('.'),source=peer.address.split('.');
      if(iface.netmask.split('.').some((mask,i)=>((octets[i]^source[i])&mask)!==0))return;
      const q=inspect(packet,ip);
      if(q?.conflict)return fail('another device owns '+localName);
      if(!current.ready||!q)return;
      if(peer.port!==port)socket.send(answer(ip,10,q.id),peer.port,peer.address);
      else if(q.unicast)socket.send(answer(ip),port,peer.address);
      else if(Date.now()-last>=1000){last=Date.now();socket.send(answer(ip),port,group);}
    });
    socket.bind(port,'0.0.0.0',()=>{
      if(active!==current)return;
      try{
        socket.setMulticastInterface(ip);socket.setMulticastTTL(255);socket.setTTL(255);
        socket.addMembership(group,ip);socket.unref();
        const jitter=Math.floor(Math.random()*250);
        for(const ms of [0,250,500,750,1750])current.timers.push(setTimeout(()=>{
          if(current!==active)return;
          current.ready=ms>=750;
          socket.send(current.ready?answer(ip):probe(ip),port,group);
          if(ms===750)console.log('Advertising '+localName+' on '+ip);
        },ms+jitter).unref());
        // Refresh caches on networks where the phone filters inbound multicast during sleep.
        current.timers.push(setInterval(()=>socket.send(answer(ip),port,group),90000).unref());
      }catch(e){fail(e.code);}
    });
  }
  return {refresh,stop};
}
