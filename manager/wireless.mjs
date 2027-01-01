import {execFileSync} from 'node:child_process';
import dgram from 'node:dgram';
import {isIPv4} from 'node:net';

export function portNumber(value){
  const text=String(value).trim();
  return /^\d{4,5}$/.test(text)&&+text>1024&&+text<=65535?+text:0;
}

const service='_adb-tls-connect._tcp.local';
const question=Buffer.from('\0\0\0\0\0\x01\0\0\0\0\0\0\x10_adb-tls-connect\x04_tcp\x05local\0\0\x0c\0\x01','ascii');

// Only accept live SRV records from the phone's own interface, never pairing records.
export function localPort(packet,peer,ip){
  if(peer.address!==ip||peer.port!==5353||packet.length<12||packet.length>9000)return 0;
  let offset=12;
  function name(){
    let p=offset,end=0;
    const parts=[];
    for(let i=0;i<64;i++){
      const n=packet.readUInt8(p++);
      if(!n){offset=end||p;return parts.join('.').toLowerCase();}
      if((n&192)===192){
        const next=packet.readUInt16BE(p-1)&16383;
        if(next>=p-1)break;
        end||=p+1;p=next;
      }else{
        if(n>63)break;
        parts.push(packet.toString('latin1',p,p+n));p+=n;
      }
    }
    throw Error('Invalid DNS label');
  }
  try{
    if((packet.readUInt16BE(2)&0xf80f)!==0x8000)return 0;
    for(let i=0;i<packet.readUInt16BE(4);i++){name();offset+=4;}
    const count=packet.readUInt16BE(6)+packet.readUInt16BE(8)+packet.readUInt16BE(10);
    for(let i=0;i<count;i++){
      const owner=name(),type=packet.readUInt16BE(offset),cls=packet.readUInt16BE(offset+2);
      const ttl=packet.readUInt32BE(offset+4),size=packet.readUInt16BE(offset+8);
      offset+=10;
      if(offset+size>packet.length)return 0;
      if(type===33&&(cls&32767)===1&&ttl&&size>=7&&owner.startsWith('adb-')&&owner.endsWith('.'+service))
        return portNumber(packet.readUInt16BE(offset+4));
      offset+=size;
    }
  }catch{}
  return 0;
}

function discover(ip){
  return new Promise(resolve=>{
    const socket=dgram.createSocket('udp4');
    const timeout=setTimeout(()=>finish(0),1100);
    let done=false;
    function finish(port){
      if(done)return;
      done=true;clearTimeout(timeout);
      try{socket.close();}catch{}
      resolve(port);
    }
    socket.on('error',()=>finish(0));
    socket.on('message',(packet,peer)=>{
      const port=localPort(packet,peer,ip);
      if(port)finish(port);
    });
    socket.bind(0,ip,()=>{
      try{
        socket.setMulticastInterface(ip);
        socket.setMulticastTTL(255);
        socket.send(question,5353,ip);
        socket.send(question,5353,'224.0.0.251');
      }catch{finish(0);}
    });
  });
}

export async function wirelessPort(ip){
  try{
    const port=portNumber(execFileSync('/system/bin/getprop',['service.adb.tls.port'],
      {encoding:'utf8',timeout:800,stdio:['ignore','pipe','ignore']}));
    if(port)return port;
  }catch{}
  // Some Android versions hide the system property from Termux.
  if(!isIPv4(ip))return 0;
  return discover(ip);
}
