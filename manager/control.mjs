import fs from 'node:fs';
import os from 'node:os';
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {publish,receive,release,verifyLive} from './deploy.mjs';
import {readings} from './health.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {isIPv4} from 'node:net';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const read=file=>fs.readFileSync(file,'utf8');
const action=process.env.SSH_ORIGINAL_COMMAND;
if(action==='pixel-control'){
  try{
    const {servePixel}=await import('./pixel-control.mjs');
    await servePixel(process.stdin,process.stdout);
  }catch{process.exit(1);}
  process.exit(0);
}
const allowed=['wireless','status','logs','start','stop','restart','backup','qr','deploy','rollback'];
if(!allowed.includes(action))process.exit(64);
if(['start','stop','restart','deploy','rollback'].includes(action)&&process.argv[2]!=='locked'){
  // Close the lock descriptor before spawning the persistent server.
  const result=spawnSync('flock',['-n','-o','manager/action.lock',process.execPath,fileURLToPath(import.meta.url),'locked'],{stdio:'inherit'});
  if(result.status===1)console.log(JSON.stringify({error:'Another service change is in progress.'}));
  process.exit(result.status===1?0:result.status??1);
}
process.on('SIGHUP',()=>{});
process.stdout.on('error',()=>{});
const root='http://127.0.0.1:48765';
const settings=read('data/settings.json');
const key=JSON.parse(settings).accessKey;
async function api(path){
  const post=path==='shutdown';
  const response=await fetch(root+'/api/'+path,{method:post?'POST':'GET',redirect:'error',
    headers:{Authorization:'Bearer '+key,Origin:root,'Content-Type':'application/json',Connection:'close'},
    body:post?'{}':undefined,signal:AbortSignal.timeout(2500)});
  if(!response.ok)throw Error('Remote HTTP '+response.status);
  return response.json();
}
function server(script='app/server.mjs'){
  for(const pid of fs.readdirSync('/proc').filter(p=>/^\d+$/.test(p))){
    try{
      const dir='/proc/'+pid;
      if(fs.readlinkSync(dir+'/cwd')!==process.cwd())continue;
      if(!read(dir+'/cmdline').split('\0').includes(script))continue;
      const rss=Number(read(dir+'/status').match(/VmRSS:\s+(\d+)/)?.[1]);
      return {pid,rss:Math.round(rss/1024)};
    }catch{}
  }
  return null;
}
function logs(){
  let result=[];
  for(const file of ['recovery.log','server.log','start.log']){
    try{
      const size=fs.statSync(file).size,buf=Buffer.alloc(Math.min(size,12288));
      const fd=fs.openSync(file,'r');
      try{fs.readSync(fd,buf,0,buf.length,size-buf.length);}finally{fs.closeSync(fd);}
      result.push(file+'\n'+buf.toString().trim().split('\n').slice(-35).join('\n'));
    }catch{}
  }
  return result.join('\n\n').replaceAll(key,'[private]').replace(/(access=|Bearer )\S+/gi,'$1[private]');
}
async function status(){
  const remote=await api('state').catch(()=>null);
  const proc=server();
  let battery=null;
  try{battery=JSON.parse(execFileSync('termux-battery-status',[],{timeout:3500,stdio:['ignore','pipe','ignore']}));}catch{}
  const sysfs=name=>read('/sys/class/power_supply/battery/'+name);
  let age=null;
  try{
    const last=read('recovery.log').trim().split('\n').reverse().find(l=>l.endsWith('Started remote '+proc.pid));
    if(last)age=Math.max(0,Math.floor((Date.now()-Date.parse(last.split(' ')[0]))/1000));
  }catch{}
  return {service:remote?'Running':proc?'Unresponsive':'Stopped',version:JSON.parse(read('app/public/app-version.json')).version,
    release:release(),previous:release('manager/previous'),
    tv:remote?.profile?.name,connection:remote?.state,uptime:Math.floor(os.uptime()),age,rss:proc?.rss,pid:proc?.pid,
    ...readings(battery,sysfs),
    free:Math.round(os.freemem()/1048576),total:Math.round(os.totalmem()/1048576)};
}
async function stop(recovery=false){
  if(recovery){
    const supervisor=server('./supervisor.mjs');
    if(supervisor)process.kill(Number(supervisor.pid),'SIGTERM');
    else if(server())await api('shutdown');
  }else await api('shutdown');
  for(let i=0;i<32&&server();i++)await sleep(250);
  if(server())throw Error('Still shutting down. Refresh before retrying.');
  execFileSync('flock',['-w','10','server.lock','true'],{timeout:11500,stdio:'ignore'});
}
async function start(){
  if(!server()){
    const log=fs.openSync('start.log','a',0o600);
    const child=spawn('bash',['start.sh','dashboard'],{detached:true,stdio:['ignore',log,log]});
    child.unref();fs.closeSync(log);
  }
  for(let i=0;i<24;i++){await sleep(350);if(await api('state').catch(()=>null))return;}
  throw Error('The remote did not become ready.');
}
async function run(){
  if(action==='wireless'){
    const {wirelessPort}=await import('./wireless.mjs');
    return {port:await wirelessPort(process.env.SSH_CONNECTION?.trim().split(/\s+/)[2])};
  }
  if(action==='deploy'||action==='rollback'){
    const upload=action==='deploy'?await receive():null;
    const result=await publish(upload,{start,stop,verify:v=>verifyLive(v,api,server),before:async()=>{
      const state=await api('state');
      if(state.playbackActive||['loading','buffering','playing','paused'].includes(state.cast?.state)||state.cast?.busy)throw Error('Stop video playback before deploying.');
    }});
    return {...await status(),result};
  }
  if(action==='qr'){
    const host=process.env.SSH_CONNECTION?.trim().split(/\s+/)[2];
    if(!isIPv4(host)||! /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host))
      throw Error('Connect to the Pixel over your home Wi-Fi.');
    await api('state');
    const qr=createRequire(new URL('../app/server.mjs',import.meta.url))('qrcode');
    const png=await qr.toBuffer('http://'+host+':48765/#access='+key,{scale:10,margin:4});
    return {host,qr:png.toString('base64')};
  }
  if(action==='logs')return {logs:logs()};
  if(action==='backup')return {backup:Buffer.from(settings).toString('base64')};
  if(action==='restart'||action==='stop')await stop();
  if(action==='restart'||action==='start')await start();
  const data=await status();
  if(action!=='status'&&data.service!==(action==='stop'?'Stopped':'Running'))throw Error('Service transition not confirmed. Refresh status.');
  return data;
}
try{console.log(JSON.stringify(await run()));}catch(e){console.log(JSON.stringify({error:e.message}));}
