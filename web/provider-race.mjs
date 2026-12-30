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
// A preview owns one browser until Play hands it to the normal three-way race.
// The key includes season and episode. Quality, resume position and subtitles
// are supplied only at handoff, never guessed from a stale preview.
export class PlayerPreview{
 constructor(owner,media){
  this.key=media.key;
  this.source=owner.sourceFactory();
  this.controller=new AbortController();
  this.gate=new Promise(resolve=>{this.release=resolve;});
  this.timer=setTimeout(()=>{this.close();if(owner.preview===this)owner.preview=null;},30000);
  this.timer.unref?.();
  this.launch=(async()=>{
   const warm=owner.catalog?.takePlaybackBrowser?.();
   if(warm){this.egress=warm.egress;return warm.browser;}
   this.egress=await browserEgress();
   if(this.closed){this.egress.close();throw Error('Preview cancelled');}
   return playbackBrowser(this.egress.proxy);
  })();
  this.launch.catch(()=>this.close());
  this.job=this.source.open(routes(media).shuttletv(),{
   signal:this.controller.signal,sharedBrowser:()=>this.launch,preview:this
  });
  this.job.catch(()=>this.close());
 }
 claim(){
  clearTimeout(this.timer);
  this.claimed=true;
  return this;
 }
 play(options){
  options.signal.addEventListener('abort',()=>this.controller.abort(),{once:true});
  this.playing=true;
  this.release(options);
  return this.job;
 }
 close(){
  if(this.closed||this.claimed)return;
  this.closed=true;
  clearTimeout(this.timer);
  this.controller.abort();
  this.release(null);
  void this.source.close();
  this.egress?.close();
  void this.launch.then(browser=>browser.close()).catch(()=>{});
 }
}
export class ProviderRace {
  constructor(owner,media,quality,preview){
    this.preview=preview;
    this.owner=owner;
    this.media=media;
    this.quality=quality;
    this.started=Date.now();
    this.pending=new Set();
    this.active=null;
    this.results={};
    owner.abort.signal.addEventListener('abort',()=>this.close(),{once:true});
  }
  browser(){
    if(this.preview)return this.preview.launch;
    return this.launch??=(async()=>{
      const warm=!this.closed&&this.owner.catalog?.takePlaybackBrowser?.();
      if(warm){this.egress=warm.egress;return warm.browser;}
      this.egress=await browserEgress();
      if(this.closed){this.egress.close();throw Error('Closed');}
      return playbackBrowser(this.egress.proxy);
    })();
  }
  // Discovery can overlap. Only the chosen candidate may start media reads.
  // Keep ownership until validation finishes, even after the startup prime.
  schedule(){
    clearTimeout(this.grace);
    if(this.closed||this.active||this.winner)return;
    const candidates=[...this.pending];
    const ready=candidates.find(c=>c.grant);
    if(!ready)return;
    const first=candidates[0];
    const wait=(first.previous?6500:1200)-(Date.now()-this.started);
    if(first!==ready&&wait>0){
      this.grace=setTimeout(()=>this.schedule(),wait);
      return;
    }
    this.active=ready;
    ready.grant();
  }
  acquire(c,arm){
    const signal=c.controller.signal;
    return new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      const cancel=()=>reject(signal.reason);
      signal.addEventListener('abort',cancel,{once:true});
      this.results[c.name].state='standby';
      c.grant=()=>{
        signal.removeEventListener('abort',cancel);
        this.results[c.name].state='buffering';
        arm(65000);
        this.owner.data.message='Buffering video…';
        resolve();
      };
      if(this.replacing===c){this.active=c;c.grant();}else this.schedule();
    });
  }
  async givePreviewHeadStart(signal){
    if(!this.preview)return;
    // Let the prepared player use the connection before loading two more
    // sites. A failed or stalled preview must not block the other contenders.
    if(!this.headStart){
      this.headStart=new Promise(resolve=>{
        const timer=setTimeout(()=>{
          // Give a healthy stream priority, never a stalled player.
          if(this.results.shuttletv?.state==='buffering')setTimeout(resolve,1700);
          else resolve();
        },1500);
        this.preview.job.then(()=>{clearTimeout(timer);resolve();},()=>{clearTimeout(timer);resolve();});
      });
    }
    await this.headStart;
    signal.throwIfAborted();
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
      if(this.preview&&!c.preview)await this.givePreviewHeadStart(signal);
      const url=await c.route(signal);
      signal.throwIfAborted();
      c.media=watchMedia(this.media,url);
      if(c.media?.key!==this.media.key||c.media.provider!==name)throw Error('Wrong title');
      const startSource=options=>c.preview?c.preview.play(options):source.open(url,options);
      await startSource({
        quality:this.quality,position:owner.resume?.position||0,signal,
        allowFallback:this.quality===720&&owner.data.qualityMode==='auto',
        onFallback:height=>{
          if(signal.aborted)return;
          stats.state='trying '+height+'p';arm(36000);
          if(!this.winner)owner.data.message='Trying '+height+'p…';
        },
        sharedBrowser:()=>this.browser(),acquireBuffer:()=>{clearTimeout(timer);return this.acquire(c,arm);},
        onTiming:e=>{
          if(signal.aborted)return;
          trace.sourcePhase(e);
          if(e.phase==='first-playlist')stats.firstPlaylistMs=Date.now()-this.started;
          if(e.phase==='source-discovery'){
            stats.qualities=source.qualities;stats.state='discovered';stats.discoveryMs=Date.now()-this.started;arm(40000);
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
      if(['timeout','unavailable'].includes(stats.state))owner.speeds.set(name,90000);
      this.drop(c);
      throw error;
    }finally{clearTimeout(timer);}
  }
  drop(c){
    if(!this.pending.delete(c))return;
    if(this.results[c.name]?.state==='ready')this.results[c.name].state='released';
    c.controller.abort();
    if(this.active===c)this.active=null;
    this.schedule();
    void Promise.resolve(c.source.close()).catch(()=>{});
  }
  async run(){
    const owner=this.owner;
    const previous=[...(owner.library?.entries?.values()||[])].filter(e=>e.media?.id===this.media.id&&e.media.type===this.media.type&&automaticProviders.has(e.media.provider)).sort((a,b)=>b.updatedAt-a.updatedAt)[0]?.media.provider;
    const ordered=Object.entries(routes(this.media,owner.catalog,()=>this.browser()))
      .filter(([name])=>automaticProviders.has(name))
      .sort(([a],[b])=>Number(b===previous)-Number(a===previous)||(owner.speeds.get(a)??30000)-(owner.speeds.get(b)??30000));
    for(const [name,route] of ordered){
      const preview=name==='shuttletv'?this.preview:null;
      const c={name,route,preview,previous:name===previous,controller:new AbortController(),trace:new PlaybackTrace(),source:preview?.source||owner.sourceFactory()};
      owner.meter?.attach(c.source,name);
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
      const progress={ready:5,standby:4,discovered:3,buffering:3,'trying 480p':2,'trying 360p':2,opening:1};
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
    owner.data.fellBack=Boolean(c.source.fellBack);owner.source=c.source;owner.meter?.select(c.source);owner.watch=c.media;owner.trace=c.trace;
    owner.data.message='Preparing video…';
  }
  confirm(){
    if(this.confirmed)return;
    this.confirmed=true;
    const w=this.winner,s=this.owner.speeds,stats=this.results[w.name];
    const sample=this.owner.meter?.sample(w.source);
    const ms=stats.readyMs+Math.min(45000,(stats.retries||0)*5000)+
      (sample?.stalled?30000:sample?.measured?Math.round(12000/Math.max(.5,sample.mbps)):0);
    s.set(w.name,Math.round((s.get(w.name)??ms)*.6+ms*.4));
    if(this.backup)this.drop(this.backup);
    this.backup=null;
  }
  async replace(duration){
    const next=this.backup;
    this.backup=null;
    if(!next||!this.pending.has(next))return false;
    // Only start the standby download after a rejected handoff.
    if(next.grant&&this.active!==next){this.active=next;next.grant();}
    else if(!next.grant)this.replacing=next;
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
    this.closed=true;clearTimeout(this.grace);
    for(const c of this.pending)this.drop(c);
    this.egress?.close();
    if(this.preview){this.preview.claimed=false;this.preview.close();}
    void this.launch?.then(browser=>browser.close()).catch(()=>{});
  }
}