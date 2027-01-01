import {parseMaster} from './cast-playlist.mjs';

// Stop discovery as soon as a validated master is available. Unrelated slow
// playlists must not hold the selected stream behind a Promise.all barrier.
// At most three reads are in flight; no new reads start after selection.
export function inspectManifests(candidates,inspect,{quality=480,isClosed=()=>false}={}){
 const queue=candidates.slice(-10),results=[];let cursor=0,workers=Math.min(3,queue.length),finished=false,lastError;
 return new Promise(resolve=>{
  const finish=master=>{if(finished)return;finished=true;resolve({master,inspected:results.slice().sort((a,b)=>a.index-b.index).map(r=>r.value),error:lastError});};
  if(!workers){finish(null);return;}
  const work=async()=>{
   try{
    while(!finished&&!isClosed()&&cursor<queue.length){
     const index=cursor++;let value;
     try{value=await inspect(queue[index]);}catch{continue;}
     if(finished||isClosed())break;if(!value||typeof value.text!=='string')continue;
     results.push({index,value});
     if(value.text.includes('#EXT-X-STREAM-INF:')){
      try{parseMaster(value.text,value.url,quality);finish(value);return;}catch(error){lastError=error;}
     }
    }
   }finally{if(isClosed()||--workers===0)finish(null);}
  };
  for(let i=0,n=workers;i<n;i++)void work();
 });
}

// Only retain small public playlists within the same frame and playback.
// Keep the normal bounded in-page request for unknown lengths or failed reads.
export class ManifestReads {
  constructor(fetchBytes,onHit=()=>{}){
    this.fetchBytes=fetchBytes;
    this.onHit=onHit;
    this.entries=new Map();
  }
  observe(response){
    const url=response.url(),frame=response.frame(),headers=response.headers();
    const size=Number(headers['content-length']);
    if(this.entries.has(url)||this.entries.size>=16||response.status()!==200||
       !Number.isInteger(size)||size<=0||size>1000000||headers['content-encoding'])return;
    const origin=new URL(frame.url()).origin,allow=headers['access-control-allow-origin'];
    if(!url.startsWith('https://')||origin==='null'||(new URL(url).origin!==origin&&allow!=='*'&&allow!==origin))return;
    const body=response.body().then(b=>b.length===size&&b.toString('utf8',0,16).replace(/^\uFEFF/,'').startsWith('#EXTM3U')?b:null).catch(()=>null);
    this.entries.set(url,{frame,body});
  }
  async read(frame,url){
    const entry=this.entries.get(url);
    if(entry?.frame===frame){
      if(entry.job)return entry.job;
      let timer;
      const bytes=await Promise.race([entry.body,new Promise(r=>{timer=setTimeout(()=>r(null),1200);})]);
      clearTimeout(timer);
      if(bytes){this.onHit();return bytes;}
      if(entry.job)return entry.job;
    }
    if(this.entries.size>=16)this.entries.delete(this.entries.keys().next().value);
    const next={frame};
    next.job=this.fetchBytes(frame,url,1000000,10000).catch(error=>{
      if(this.entries.get(url)===next)this.entries.delete(url);
      throw error;
    });
    this.entries.set(url,next);
    return next.job;
  }
}

// A player can change servers without navigating. A cached master whose
// children failed must not win every pass while the player tries alternatives.
export class PlaylistBackoff {
  constructor(){this.failures=new Map();}
  fail(url,now=Date.now()){
    const attempts=(this.failures.get(url)?.attempts||0)+1;
    this.failures.set(url,{attempts,until:now+Math.min(30000,1500*2**(attempts-1))});
    if(this.failures.size>64)this.failures.delete(this.failures.keys().next().value);
  }
  available(candidates,now=Date.now()){
    const fresh=[],retry=[];
    for(const item of candidates){
      const record=this.failures.get(item.url);
      if(!record)fresh.push(item);
      else if(record.until<=now)retry.push(item);
    }
    return fresh.length?fresh:retry;
  }
}
