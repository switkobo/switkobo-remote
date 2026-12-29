import {MovieCatalog} from './catalog.mjs';
import {watchMedia} from './watch-library.mjs';
import {PlaybackTrace} from './cast-diagnostics.mjs';
import {RemoteError} from './protocol.mjs';
import {playbackBrowser} from './playback-browser.mjs';
import {browserEgress} from './cast-egress.mjs';

async function aether(catalog,m,signal,sharedBrowser){
  if(m.provider==='aether')return m.page;
  if(!(catalog instanceof MovieCatalog)||!sharedBrowser)return resolveAether(catalog,m,signal);
  // A cold season lookup must not start a second Chromium process on Android.
  const lookup=new MovieCatalog({sharedBrowser});
  for(const key of ['items','seasonData','searches'])lookup[key]=new Map(catalog[key]);
  const cancel=()=>{void lookup.close();};
  signal.addEventListener('abort',cancel,{once:true});
  try{return await resolveAether(lookup,m,signal);}
  finally{signal.removeEventListener('abort',cancel);await lookup.close();}
}
async function resolveAether(catalog,m,signal){
  if(m.provider==='aether')return m.page;
  const options={source:'aether',type:m.type};
  const cached=catalog.items?.get('aether-'+m.type+'-'+m.id);
  if(!cached?.page){
    const {results}=await catalog.search(m.title.slice(0,100),options);
    if(!results.some(i=>String(i.id)===m.id&&i.type===m.type))throw Error('No match');
  }
  signal.throwIfAborted();
  const item=await catalog.details(m.id,options);
  if(m.type==='movie')return item.page;
  const season=item.seasons?.find(s=>s.number===m.season);
  if(!season?.id)throw Error('Season unavailable');
  signal.throwIfAborted();
  const {episodes}=await catalog.episodes(m.id,m.season,options);
  const episode=episodes.find(e=>e.number===m.episode);
  if(!episode?.id)throw Error('Episode unavailable');
  return item.page+'/'+season.id+'/'+episode.id;
}

export function routes(m,catalog,sharedBrowser){
  const {type,id,season,episode}=m,tv=type==='tv';
  const path=id+(tv?'/'+season+'/'+episode:'');
  const query=tv?'?s='+season+'&e='+episode:'';
  return {
    ...(type==='movie'?{
      dulo:()=> 'https://dulo.foo/watch/movie/'+id,
      fourmovie:()=> 'https://4movie.in/movie/'+id
    }:{}),
    cinejoy:()=> 'https://cinejoy.pk/'+(tv?'watch/tv/':'movie/')+path,
    movy:()=> 'https://www.movy.sc/'+type+'/'+path,
    shuttletv:()=> 'https://shuttletv.pk/watch/'+id+query,
    cinelite:()=> 'https://cinelite.st/watch/'+path,
    sweetfox:()=> 'https://sweetfox.st/#title/'+type+'/'+id+query,
    aether:signal=>aether(catalog,m,signal,sharedBrowser)
  };
}

// Keep manual starts and in-player switching independent of Auto eligibility.
const automaticProviders=new Set(['shuttletv','movy','cinejoy']);

// One guarded Chromium process per cast, with separate cookies and pages.
// No candidate can control the receiver until CastManager adopts it.
export class ProviderRace {
  constructor(owner,media,quality){
    this.owner=owner;
    this.media=media;
    this.quality=quality;
    this.started=Date.now();
    this.pending=new Set();
    this.queue=[];
    this.slots=2;
    this.results={};
    owner.abort.signal.addEventListener('abort',()=>this.close(),{once:true});
  }
  browser(){
    return this.launch??=(async()=>{
      const warm=!this.closed&&this.owner.catalog?.takePlaybackBrowser?.();
      if(warm){this.egress=warm.egress;return warm.browser;}
      this.egress=await browserEgress();
      if(this.closed){this.egress.close();throw Error('Closed');}
      return playbackBrowser(this.egress.proxy);
    })();
  }
  acquire(signal){
    return new Promise((resolve,reject)=>{
      const enter=()=>{
        if(signal.aborted)return reject(signal.reason);
        if(this.slots===0){this.queue.push(enter);return;}
        this.slots--;
        let held=true;
        const release=()=>{
          if(!held)return;
          held=false;
          this.slots++;
          while(this.slots&&this.queue.length)this.queue.shift()();
        };
        signal.addEventListener('abort',release,{once:true});
        resolve(release);
      };
      enter();
    });
  }
  async attempt(c){
    const {source,controller,trace,name}=c,signal=controller.signal;
    const owner=this.owner,stats=this.results[name]={state:'opening'};
    let timer;
    const arm=ms=>{clearTimeout(timer);timer=setTimeout(()=>controller.abort(),ms);};
    // Keep the last successful provider available for its normal page timeout.
    // Other candidates can still win immediately.
    const discoveryBudget=c.previous?85000:45000;
    arm(discoveryBudget);
    c.extend=()=>{
      if(stats.state==='opening'&&!signal.aborted)arm(Math.max(1000,Math.max(discoveryBudget,62000)-(Date.now()-this.started)));
    };
    const open=async()=>{
      const url=await c.route(signal);
      signal.throwIfAborted();
      c.media=watchMedia(this.media,url);
      if(c.media?.key!==this.media.key||c.media.provider!==name)throw Error('Wrong title');
      await source.open(url,{
        quality:this.quality,position:owner.resume?.position||0,signal,
        allowFallback:this.quality===720,
        onFallback:height=>{
          if(signal.aborted)return;
          stats.state='trying '+height+'p';arm(36000);
          if(!this.winner)owner.data.message='Trying '+height+'p…';
        },
        sharedBrowser:()=>this.browser(),acquireBuffer:()=>this.acquire(signal),
        onTiming:e=>{
          if(signal.aborted)return;
          trace.sourcePhase(e);
          if(e.phase==='first-playlist')stats.firstPlaylistMs=Date.now()-this.started;
          if(e.phase==='source-discovery'){
            stats.qualities=source.qualities;stats.state='buffering';stats.discoveryMs=Date.now()-this.started;arm(40000);
          }
        },
        onFetch:e=>{trace.fetched(e);if(!this.winner){if(e.retry){stats.retries=(stats.retries||0)+1;for(const other of this.pending)other.extend?.();}if(e.bytes)stats.bytes=(stats.bytes||0)+e.bytes;}},onDiagnostic:e=>{if(e.event==='playlist-reused')stats.reused=(stats.reused||0)+1;if(e.event==='source-read-failed'){stats.failedRead=e.kind;stats.partial=e.bytesRead;stats.status=e.responseStatus;}trace.event(e);},
        onSubtitles:()=>{if(this.winner===c&&!signal.aborted){owner.syncSubtitles();owner.data.subtitleStatus=source.subtitleStatus;}}
      });
      signal.throwIfAborted();
      if(!source.playlist?.duration)throw Error('No media');
      if(owner.resume&&Math.abs(source.playlist.duration-owner.resume.duration)>Math.max(90,owner.resume.duration*.08))throw Error('Different cut');
    };
    try{
      await Promise.race([open(),new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))]);
      stats.readyMs=Date.now()-this.started;stats.state='ready';
      return c;
    }catch(error){
      stats.state=this.closed||this.winner?'cancelled':signal.aborted?'timeout':'unavailable';
      this.drop(c);
      throw error;
    }finally{clearTimeout(timer);}
  }
  drop(c){
    if(!this.pending.delete(c))return;
    if(this.results[c.name]?.state==='ready')this.results[c.name].state='released';
    c.controller.abort();
    void Promise.resolve(c.source.close()).catch(()=>{});
  }
  async run(){
    const owner=this.owner;
    const previous=[...(owner.library?.entries?.values()||[])].filter(e=>e.media?.id===this.media.id&&e.media.type===this.media.type).sort((a,b)=>b.updatedAt-a.updatedAt)[0]?.media.provider;
    const ordered=Object.entries(routes(this.media,owner.catalog,()=>this.browser()))
      .filter(([name])=>automaticProviders.has(name))
      .sort(([a],[b])=>Number(b===previous)-Number(a===previous)||(owner.speeds.get(a)??30000)-(owner.speeds.get(b)??30000));
    for(const [name,route] of ordered){
      const c={name,route,previous:name===previous,controller:new AbortController(),trace:new PlaybackTrace(),source:owner.sourceFactory()};
      this.pending.add(c);
      c.job=this.attempt(c);
    }
    let best;
    try{best=await Promise.any([...this.pending].map(c=>c.job));}
    catch{throw new RemoteError('None of the three automatic servers could play this title. Try another quality or choose a server manually.');}
    if(this.closed)return;
    this.winner=best;
    // At equal readiness prefer a backup with an actual lower rendition.
    // An opening provider is still a better bet than one with a failed read.
    const score=c=>{
      const r=this.results[c.name];
      const progress={ready:4,buffering:3,'trying 480p':2,'trying 360p':2,opening:1};
      return (progress[r.state]||0)*10+(r.qualities?.some(q=>q<this.quality)?2:0)-Math.min(5,r.retries||0);
    };
    const candidates=[...this.pending].filter(c=>c!==best).sort((a,b)=>score(b)-score(a));
    this.backup=candidates[0];
    for(const c of candidates)if(c!==this.backup)this.drop(c);
    this.adopt(best);
  }
  adopt(c){
    const owner=this.owner;
    this.winner=c;
    this.results[c.name].state='selected';
    owner.data.fellBack=Boolean(c.source.fellBack);owner.source=c.source;owner.watch=c.media;owner.trace=c.trace;
    owner.data.message='Preparing video…';
  }
  confirm(){
    if(this.confirmed)return;
    this.confirmed=true;
    const w=this.winner,s=this.owner.speeds,ms=this.results[w.name].readyMs;
    s.set(w.name,Math.round((s.get(w.name)??ms)*.6+ms*.4));
    if(this.backup)this.drop(this.backup);
    this.backup=null;
  }
  async replace(duration){
    const next=this.backup;
    this.backup=null;
    if(!next||!this.pending.has(next))return false;
    try{await next.job;}catch{return false;}
    if(this.closed||this.confirmed)return false;
    if(duration&&Math.abs(next.source.playlist.duration-duration)>Math.max(12,duration*.01)){
      this.drop(next);return false;
    }
    this.results[this.winner.name].state='replaced';
    this.drop(this.winner);
    this.adopt(next);
    return true;
  }
  close(){
    this.closed=true;
    for(const c of this.pending)this.drop(c);
    this.egress?.close();
    void this.launch?.then(browser=>browser.close()).catch(()=>{});
  }
}