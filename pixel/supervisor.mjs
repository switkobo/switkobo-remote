import {spawn} from 'node:child_process';
import {appendFileSync, closeSync, existsSync, openSync, renameSync, statSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {uptime} from 'node:os';

export async function supervise({entry='app/server.mjs', port=48765, interval=30000,
  timeout=5000, retry=3000, signal, log=console.log, output='inherit'}={}) {
  let backoff=retry;
  while (!signal?.aborted) {
    const fd=output==='inherit' ? 'inherit' : openSync(output,'w',0o600);
    const child=spawn(process.execPath,[entry],{
      env:{...process.env,PORT:String(port)}, stdio:['ignore',fd,fd]
    });
    if(typeof fd==='number') closeSync(fd);
    const timer=new AbortController();
    let finished=false, unhealthy=false;
    const stop=()=>{if(!finished) child.kill('SIGKILL')};
    signal?.addEventListener('abort',stop,{once:true});
    const exited=new Promise(resolve=>{
      function done(code) {
        finished=true;
        timer.abort();
        signal?.removeEventListener('abort',stop);
        resolve(code);
      }
      child.once('exit',done);
      child.once('error',()=>done(-1));
    });
    log('Started remote '+child.pid);
    let failures=0, successes=0;
    while (!finished) {
      await delay(!successes&&!failures?Math.min(interval,500):interval,null,{signal:timer.signal}).catch(()=>{});
      if(finished) break;
      try {
        const response=await fetch('http://127.0.0.1:'+port+'/',{
          signal:AbortSignal.timeout(timeout),redirect:'error'
        });
        await response.arrayBuffer();
        if(!response.ok) throw Error('HTTP '+response.status);
        if(!successes) log('Local HTTP ready');
        failures=0;
        if(++successes>=3) backoff=retry;
      } catch {
        successes=0;
        if(++failures>=3 && !finished) {
          unhealthy=true;
          log('Three failed local checks, restarting remote');
          stop();
        }
      }
    }
    const code=await exited;
    if(signal?.aborted || (code===0 && !unhealthy)) return;
    log('Retry in '+backoff+' ms');
    await delay(backoff,null,{signal}).catch(()=>{});
    backoff=Math.min(60000,backoff*2);
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const controller=new AbortController();
  for(const name of ['SIGTERM','SIGINT']) process.on(name,()=>controller.abort());
  await supervise({signal:controller.signal,output:'server.log',log(message){
    const file='recovery.log';
    if(existsSync(file) && statSync(file).size>65536) renameSync(file,file+'.old');
    appendFileSync(file,new Date().toISOString()+' uptime='+uptime().toFixed(1)+'s '+(process.env.START_SOURCE||'manual')+' '+message+'\n',{mode:0o600});
  }});
}
