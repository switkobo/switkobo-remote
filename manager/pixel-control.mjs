import fs from 'node:fs';
import {connect} from 'node:tls';
import {once} from 'node:events';

// The existing Android service accepts one command per authenticated connection.
// The manager never receives the phone's client certificate or dashboard key.
function pixelClient(){
  const read=name=>fs.readFileSync(new URL('../mobile/'+name,import.meta.url));
  const tls={host:'127.0.0.1',port:48769,servername:'localhost',minVersion:'TLSv1.2',
    ca:read('pixel.pem'),pfx:read('dashboard.pfx'),passphrase:read('tls.key').toString().trim()};
  return command=>new Promise((resolve,reject)=>{
    const socket=connect(tls,()=>socket.write(command+'\n'));
    const chunks=[];
    let size=0;
    socket.setTimeout(4500,()=>socket.destroy(Error('timeout')));
    socket.on('error',reject);
    socket.on('data',chunk=>{
      size+=chunk.length;
      if(size>1800000)socket.destroy(Error('oversize'));
      else chunks.push(chunk);
    });
    socket.once('end',()=>resolve(Buffer.concat(chunks)));
    socket.once('close',()=>reject(Error('closed')));
  });
}

export function permitted(line){
  if(['frame','home','back','recents','wake'].includes(line))return true;
  return /^gesture(?: [0-9]{1,5}){5}$/.test(line)&&
    line.split(' ').slice(1).every((v,i)=>Number(v)<=(i===4?1200:10000));
}

export async function servePixel(input,output,call=pixelClient()){
  let line='';
  for await(const chunk of input){
    for(const byte of chunk){
      if(byte!==10){
        if(byte<32||byte>126||line.length>=64)return;
        line+=String.fromCharCode(byte);
        continue;
      }
      if(!permitted(line))return;
      let reply='unavailable';
      try{
        const data=await call(line);
        if(line==='frame'){
          if(data[0]===255&&data[1]===216)reply=data.toString('base64');
        }else if(data.toString().trim()==='ok')reply='ok';
      }catch{/* A locked or protected screen can become available again. */}
      if(!output.write(reply+'\n'))await once(output,'drain');
      line='';
    }
  }
}
