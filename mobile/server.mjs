import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import {connect} from 'node:tls';
import net from 'node:net';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const secret=Buffer.from(fs.readFileSync('admin.key','utf8').trim());
if(!/^[a-f0-9]{64}$/.test(secret.toString())) throw Error('Invalid admin key');
const files=new Map([['/','text/html'],['/ui.js','text/javascript'],['/style.css','text/css'],['/mark.png','image/png']]);
const actions=new Set(['status','logs','start','stop','restart']);
const run=promisify(execFile);
let pending=null,changing=false;
async function manage(action){
  if(action==='status'&&pending)return pending;
  const change=!['status','logs'].includes(action);
  if(change&&changing)throw Error('Busy');
  if(change)changing=true;
  const task=run(process.execPath,['../manager/control.mjs'],{
    env:{...process.env,SSH_ORIGINAL_COMMAND:action},timeout:34000,maxBuffer:200000
  }).then(({stdout})=>{
    const result=JSON.parse(stdout);
    if(result.error)throw Error('Command failed');
    return result;
  });
  if(action==='status')pending=task;
  try{return await task;}finally{if(change)changing=false;if(task===pending)pending=null;}
}
function video(res){
  const socket=connect({...tls,host:'127.0.0.1',port:48769,servername:'localhost',ca:fs.readFileSync('pixel.pem')});
  let heartbeat;
  res.on('close',()=>socket.destroy());
  socket.setTimeout(52000,()=>socket.destroy());
  socket.on('error',()=>socket.destroy());
  socket.on('close',()=>{
    clearInterval(heartbeat);
    if(!res.headersSent)res.writeHead(503,headers);
    res.end();
  });
  socket.on('secureConnect',()=>{
    if(res.destroyed)return socket.destroy();
    res.writeHead(200,{...headers,'Content-Type':'application/octet-stream'});
    res.flushHeaders();
    res.socket.setNoDelay(true);
    socket.setNoDelay(true);
    socket.write('video\n');
    heartbeat=setInterval(()=>socket.write(Buffer.from([1])),2000);
    socket.pipe(res);
  });
}
function bridge(command){
  return new Promise((resolve,reject)=>{
    const socket=connect({...tls,host:'127.0.0.1',port:48769,servername:'localhost',ca:fs.readFileSync('pixel.pem')});
    let count=0;
    const chunks=[];
    socket.setTimeout(4200,()=>socket.destroy(Error('timeout')));
    socket.on('error',reject);
    socket.on('secureConnect',()=>socket.write(command+'\n'));
    socket.on('data',data=>{
      count+=data.length;
      if(count>1800000)socket.destroy(Error('frame too large'));
      else chunks.push(data);
    });
    socket.on('end',()=>{
      const data=Buffer.concat(chunks);
      if(command==='frame'?data[0]===255&&data[1]===216:data.toString().trim()==='ok')resolve(data);
      else reject(Error('Unavailable'));
    });
  });
}
const headers={
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY'
};
let active=0;
async function handle(req,res){
  const send=(code,data,type='application/json')=>{
    res.writeHead(code,{...headers,'Content-Type':type});
    res.end(Buffer.isBuffer(data)?data:JSON.stringify(data));
  };
  const host=req.headers.host,ip=req.socket.localAddress;
  if(![ip+':48768','switkobo.local:48768'].includes(host) ||
      (req.headers.origin&&req.headers.origin!=='https://'+host))return send(403,{});
  if(req.method==='GET'&&files.has(req.url))
    return send(200,fs.readFileSync(req.url==='/'?'index.html':req.url.slice(1)),files.get(req.url));
  if(req.method!=='POST'||!req.url.startsWith('/api/'))return send(404,{});
  const auth=req.headers.authorization||'';
  const key=Buffer.from(auth.startsWith('Bearer ')?auth.slice(7):'');
  if(key.length!==secret.length||!timingSafeEqual(key,secret))return send(401,{});
  if(active>=4)return send(429,{});
  active++;
  try{
    const action=req.url.slice(5);
    if(action==='video')return video(res);
    if(action==='session')return send(200,{ok:true});
    if(actions.has(action)){
      const data=await manage(action);
      if(action==='stop'||action==='start')void checkName();
      return send(200,data);
    }
    if(action==='frame')return send(200,await bridge('frame'),'image/jpeg');
    if(['home','back','recents','wake','gesture'].includes(action)){
      let command=action;
      if(action==='gesture'){
        let body='';
        for await(const chunk of req){body+=chunk;if(body.length>128)return send(400,{});}
        const a=JSON.parse(body);
        if(!Array.isArray(a)||a.length!==5||!a.every((v,i)=>Number.isInteger(v)&&v>=0&&v<=(i===4?1200:10000)))return send(400,{});
        command+=' '+a.join(' ');
      }
      await bridge(command);
      return send(200,{ok:true});
    }
    return send(404,{});
  }catch(error){console.error(error.code||'unavailable');return send(503,{});}finally{active--;}
}
const tls={pfx:fs.readFileSync('dashboard.pfx'),passphrase:fs.readFileSync('tls.key','utf8').trim(),minVersion:'TLSv1.2'};
const webTls={...tls,pfx:fs.readFileSync('web.pfx')};
const publicCA=fs.readFileSync('pixel-ca.cer');
const setupUntil=fs.statSync('pixel-ca.cer').mtimeMs+86400000;
let current,listener,setup;
function certificateDownload(ip){
  setup?.close();setup?.closeAllConnections();
  if(!ip||Date.now()>=setupUntil)return;
  // This temporary endpoint serves only the public DER certificate.
  const server=setup=http.createServer((req,res)=>{
    if(req.method!=='GET'||req.url!=='/pixel-ca.cer'||req.headers.host!==ip+':48770'){
      res.writeHead(404);return res.end();
    }
    res.writeHead(200,{'Content-Type':'application/x-x509-ca-cert',
      'Content-Disposition':'attachment; filename="Switkobo-Pixel.cer"',
      'Content-Length':publicCA.length,'Cache-Control':'no-store','Connection':'close'});
    res.end(publicCA);
  });
  server.on('error',e=>console.error('Certificate download',e.code));
  const expiry=setTimeout(()=>{server.close();server.closeAllConnections();},setupUntil-Date.now());
  server.on('close',()=>clearTimeout(expiry));
  server.listen(48770,ip);
}
function bind(){
  const ip=os.networkInterfaces().wlan0?.find(i=>net.isIPv4(i.address)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address))?.address;
  if(current===ip)return;
  listener?.close();listener?.closeAllConnections();
  current=ip;
  certificateDownload(ip);
  if(!ip)return;
  const server=listener=https.createServer(webTls,handle);
  server.maxConnections=16;
  server.requestTimeout=10000;
  server.headersTimeout=6000;
  server.on('error',e=>{console.error(e.code);if(server===listener)current=null;});
  server.listen(48768,ip);
}
// The TV remote normally owns the mDNS name. Cover the time it is stopped.
let fallback=null, probing=false;
async function checkName(){
  if(probing)return;
  probing=true;
  try{
    const running=await new Promise(resolve=>{
      const sock=net.connect(48765,'127.0.0.1');
      function done(value){sock.destroy();resolve(value);}
      sock.once('connect',()=>done(true));
      sock.once('error',()=>done(false));
      sock.setTimeout(1600,()=>done(false));
    });
    if(running||!current){fallback?.stop();fallback=null;}
    else if(!fallback){const {advertise}=await import('./local-name.mjs');fallback=advertise();}
    else fallback.refresh();
  }catch{console.error('Local name fallback unavailable');}finally{probing=false;}
}
function poll(){bind();void checkName();}
poll();setInterval(poll,6000);
