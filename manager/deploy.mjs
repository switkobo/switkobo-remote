import fs from 'node:fs';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';

const previous='manager/previous';
const read=file=>fs.readFileSync(file,'utf8');
export function release(dir='app'){
  if(!fs.existsSync(dir+'/server.mjs'))return null;
  return fs.existsSync(dir+'/.release')?read(dir+'/.release').slice(0,12):'original';
}
export function unpack(encoded){
  if(!encoded.length||encoded.length>48*1024*1024)throw Error('Invalid upload size.');
  const {digest,files}=JSON.parse(gunzipSync(Buffer.from(encoded,'base64'),{maxOutputLength:34*1024*1024}));
  if(!Array.isArray(files)||files.length>4096||createHash('sha256').update(JSON.stringify(files)).digest('hex')!==digest)
    throw Error('Release integrity check failed.');
  const seen=new Set();
  for(const [name,content] of files){
    if(typeof name!=='string'||typeof content!=='string'||seen.has(name)||
      !/^(?:[a-zA-Z0-9_-]+\.mjs|public\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)$/.test(name))
      throw Error('Unexpected release path.');
    seen.add(name);
  }
  for(const required of ['server.mjs','tv.mjs','public/app.js','public/index.html','public/app-version.json','public/service-worker.js']){
    if(!seen.has(required))throw Error('Missing '+required);
  }
  return {files,digest};
}
export async function receive(){
  let text='';
  process.stdin.setEncoding('ascii');
  for await(const chunk of process.stdin){
    text+=chunk;
    if(text.length>48*1024*1024)throw Error('Upload is too large.');
  }
  return unpack(text.trim());
}
function stage(dir,{digest,files}){
  for(const [name,content] of files){
    const target=path.join(dir,name);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,Buffer.from(content,'base64'),{flag:'wx'});
  }
  // Copy only existing Pixel runtime resources, never Windows node_modules.
  for(const name of ['node_modules','.env','phone-api.cjs']){
    if(fs.existsSync('app/'+name))fs.cpSync('app/'+name,dir+'/'+name,{recursive:true,verbatimSymlinks:true});
  }
  fs.writeFileSync(dir+'/.release',digest);
}
function preflight(dir){
  const version=JSON.parse(read(dir+'/public/app-version.json')).version;
  if(!version||!read(dir+'/public/index.html').includes(version))throw Error('Invalid browser build.');
  try{
    execFileSync(process.execPath,['--input-type=module','-e',"import './server.mjs'"],{
      cwd:dir,stdio:'pipe',timeout:15000});
  }catch(e){throw Error('Pixel import failed before restart. '+String(e.stderr||'').split('\n').find(line=>line.includes('Error'))?.slice(0,180));}
  return version;
}
export async function publish(upload,hooks){
  if(upload&&fs.existsSync('app/.release')&&read('app/.release')===upload.digest)return 'Already up to date. No restart needed.';
  if(!upload&&!release(previous))throw Error('No previous release available.');
  const work=fs.mkdtempSync('manager/swap-'),next=upload?work+'/next':previous,old=work+'/old';
  try{
    if(upload)stage(next,upload);
    const version=preflight(next);
    await hooks.before();
    let swapped=false;
    try{
      await hooks.stop();
      fs.renameSync('app',old);
      fs.renameSync(next,'app');swapped=true;
      await hooks.start();
      await hooks.verify(version);
    }catch(e){
      if(swapped){
        await hooks.stop(true);
        fs.renameSync('app',next);
      }
      if(fs.existsSync(old))fs.renameSync(old,'app');
      try{
        await hooks.start();
        await hooks.verify(JSON.parse(read('app/public/app-version.json')).version);
      }catch{throw Error('Recovery not confirmed. Check the service logs. '+e.message);}
      throw Error('Previous version is running. '+e.message);
    }
    if(upload&&fs.existsSync(previous))fs.renameSync(previous,work+'/discard');
    fs.renameSync(old,previous);
    return (upload?'Deployed ':'Restored ')+release()+'. Health checks passed.';
  }finally{
    // Never discard the old working application if recovery was interrupted.
    if(!fs.existsSync(old)&&fs.existsSync('app/server.mjs'))fs.rmSync(work,{recursive:true,force:true});
  }
}
export async function verifyLive(version,api,server){
  const pid=server()?.pid;
  for(let check=0;check<2;check++){
    await sleep(900);
    const state=await api('state');
    if(!pid||server()?.pid!==pid||typeof state.state!=='string')throw Error('Unstable remote process.');
    const response=await fetch('http://127.0.0.1:48765/app-version.json',{signal:AbortSignal.timeout(3000),redirect:'error'});
    if(!response.ok||(await response.json()).version!==version)throw Error('Browser version mismatch.');
  }
}
