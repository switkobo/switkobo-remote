import {canHandoff} from './browser-direct.mjs';
import {playbackBrowser} from './playback-browser.mjs';
import {gunzipSync} from 'node:zlib';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {RemoteError} from './protocol.mjs';
import {audioSegmentAt} from './cast-playlist.mjs';

export function providerRoute(u){
 let source,id,s,e;
 if(u.hostname==='dulo.foo'||u.hostname==='4movie.in'){
  source=u.hostname==='dulo.foo'?'dulo':'fourmovie';
  const path=source==='dulo'?/^\/watch\/movie\/([1-9]\d{0,9})$/:/^\/movie\/([1-9]\d{0,9})$/;
  if(!u.search&&!u.hash)id=u.pathname.match(path)?.[1];
 }else if(u.hostname==='bikiniflix.xyz'&&u.pathname.startsWith('/watch/')){
  source='bikiniflix';
  if(!u.search&&!u.hash)id=u.pathname.match(/^\/watch\/movie\/([1-9]\d{0,9})\/?$/)?.[1];
  const episode=(u.pathname+u.search).match(/^\/watch\/tv\/([1-9]\d{0,9})\?season=(\d{1,3})&episode=([1-9]\d{0,3})$/);
  if(episode&&!u.hash)[,id,s,e]=episode;
 }else if(u.hostname==='shuttletv.pk'){
  source='shuttletv';
  const m=(u.pathname+u.search).match(/^\/watch\/([1-9]\d{0,9})(?:\?s=(\d{1,3})&e=([1-9]\d{0,3}))?$/);
  if(m&&!u.hash)[,id,s,e]=m;
 }else if(u.hostname==='cinelite.st'){
  source='cinelite';
  const m=u.pathname.match(/^\/watch\/([1-9]\d{0,9})(?:\/(\d{1,3})\/([1-9]\d{0,3}))?$/);
  if(m&&!u.hash&&!u.search)[,id,s,e]=m;
 }else if(u.hostname==='sweetfox.st'){
  source='sweetfox';
  const m=u.hash.match(/^#title\/(?:movie\/([1-9]\d{0,9})|tv\/([1-9]\d{0,9})\?s=(\d{1,3})&e=([1-9]\d{0,3}))$/);
  if(m&&u.pathname==='/'&&!u.search){id=m[1]||m[2];s=m[3];e=m[4];}
 }else return null;
 if(!id)throw new RemoteError('Choose a movie or a specific episode on this server.');
 return {source,match:[null,s?'tv':'movie',id,s,e]};
}
// SweetFox uses custom season names. Open the same numbered watch route
// as its episode cards while keeping saved catalog links unchanged.
export function playbackPage(url){
 const route=providerRoute(new URL(url));
 if(route?.source==='shuttletv'){
  // Same public player as ShuttleTV, without the surrounding catalog page.
  // Keep the original URL for watch history and the normal-page fallback.
  const [,type,id,season,episode]=route.match;
  return 'https://cinesrc.st/embed/'+type+'/'+id+(type==='tv'?'?s='+season+'&e='+episode:'');
 }
 if(route?.source!=='sweetfox')return url;
 const [,type,id,season,episode]=route.match;
 return 'https://sweetfox.st/#watch/'+type+'/'+id+'?s='+(season??1)+'&e='+(episode??1);
}
async function openMoviePlayer(page,source,candidates){
 try{
  if(source==='fourmovie'){
   const play=page.getByRole('button',{name:'Play',exact:true}).first();
   const menu=page.locator('button.theaterTwinSeg').first();
   await play.waitFor({timeout:15000});
   // Server-rendered Play may appear just before the app is interactive.
   for(let attempt=0;attempt<3;attempt++){
    if(await menu.isVisible())return;
    if(await play.isVisible())await play.press('Enter',{timeout:2000}).catch(()=>{});
    if(await menu.waitFor({timeout:attempt===2?12000:1800}).then(()=>true,()=>false))return;
   }
   throw Error('Player unavailable');
  }
  const trigger=page.getByRole('button',{name:/Change server/i}).first();
  await trigger.waitFor({timeout:20000});
  if(await page.getByRole('button',{name:/Playing from (Prime|Ember)/i}).first().isVisible())return;
  const choice=name=>page.locator('button:visible').filter({hasText:name}).first();
  const prime=choice(/\bPrime\b/i),ember=choice(/\bEmber\b/i);
  for(let i=0;i<5;i++){
   if(await prime.isVisible()||await ember.isVisible())break;
   await trigger.press('Enter',{timeout:2100});
   await choice(/\b(Prime|Ember)\b/i).waitFor({timeout:1400}).catch(()=>{});
  }
  const pick=await prime.isVisible()?prime:ember;
  await pick.waitFor({timeout:4000});
  // Discard playlists from the initial player before switching.
  candidates.length=0;
  await pick.press('Enter',{timeout:4000});
  await page.waitForFunction(()=>document.querySelector('button[aria-label*="Change server"]')?.getAttribute('aria-label')?.match(/Playing from (Prime|Ember)/i),null,{timeout:6000});
 }catch{
  throw new RemoteError((source==='dulo'?'Dulo':'4movie')+' could not open a compatible movie player. Try another server.');
 }
}
export function movieURL(value){
 let url;try{url=new URL(typeof value==='string'?value.trim():'');}catch{throw new RemoteError('Paste a complete HTTPS video page or video link.');}
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.href.length>4096||url.hostname.startsWith('[')||!url.hostname.includes('.')||/\.(local|localhost|lan|internal)$/i.test(url.hostname)||(isIP(url.hostname)&&!publicIP(url.hostname)))throw new RemoteError('Use a public HTTPS video link. Local addresses and sign-in credentials are not accepted.');
 if(providerRoute(url))return url.href;
 if(['movy.sx','www.movy.sx','movy.sc','www.movy.sc'].includes(url.hostname)){
  if(!/^\/(?:movie\/[1-9]\d{0,9}|tv\/[1-9]\d{0,9}\/\d{1,3}\/[1-9]\d{0,3})\/?$/.test(url.pathname))throw new RemoteError('Open a movie or choose an episode on Movy and copy its page link.');
  return 'https://www.movy.sc'+url.pathname.replace(/\/$/,'')+'?play=true';
 }
 if(['cinejoy.pk','www.cinejoy.pk'].includes(url.hostname)&&!/^\/(?:movie\/[1-9]\d*(?:-[^/]*)?|watch\/(?:movie\/[1-9]\d*|tv\/[1-9]\d*\/\d{1,3}\/[1-9]\d*))\/?$/.test(url.pathname))throw new RemoteError('Open a movie or episode on Cinejoy and copy that page link, rather than its home page.');
 if(['cinejoy.pk','www.cinejoy.pk'].includes(url.hostname)){const movie=url.pathname.match(/^\/movie\/([1-9]\d*)/);if(movie)return 'https://cinejoy.pk/watch/movie/'+movie[1];}
 if(url.hostname==='aether.st'&&!/^\/media\/tmdb-(?:movie-[1-9]\d{0,9}(?:-[^/]+)?|tv-[1-9]\d{0,9}(?:-[^/]+)?\/[1-9]\d{0,9}\/[1-9]\d{0,9})\/?$/.test(url.pathname))throw new RemoteError('Open a movie or choose an episode on Aether and copy its page link.');
 url.hash='';return url.href;
}
export function publicIP(ip){
  if(isIP(ip)===6)return /^[23][a-f0-9]{3}:/i.test(ip)&&!/^2001:(0{1,4}:|0?db8:)/i.test(ip)&&!/^2002:/i.test(ip);
  if(isIP(ip)!==4)return false;
  const [a,b]=ip.split('.').map(Number);
  return a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&[0,168].includes(b))&&!(a===198&&[18,19,51].includes(b))&&!(a===203&&b===0);
}
export function publicGuard(resolve=lookup){
  const cache=new Map();
  return async value=>{
    if(typeof value!=='string'||value.length>8192)return false;
    let u;try{u=new URL(value);}catch{return false;}
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.hostname.length>253)return false;
    if(isIP(u.hostname))return publicIP(u.hostname);
    if(!u.hostname.includes('.')||/\.(localhost|local|internal|lan)$/i.test(u.hostname))return false;
    let job=cache.get(u.hostname);
    if(!job){if(cache.size>=128)return false;job=resolve(u.hostname,{all:true}).then(rs=>rs.length>0&&rs.every(r=>publicIP(r.address))).catch(()=>false);cache.set(u.hostname,job);}
    return job;
  };
}
export {parsePlaylist} from './cast-playlist.mjs';
import {parsePlaylist,parseMaster,mediaAddress} from './cast-playlist.mjs';
import {inspectManifests,ManifestReads,PlaylistBackoff} from './cast-discovery.mjs';
export function vttToSrt(text,offset=0,delay=0){
  if(typeof text!=='string'||text.length>2000000)throw new RemoteError('The subtitle file is too large.');
  const stamp=s=>s.split(':').reduce((n,v)=>n*60+Number(v.replace(',','.')),0);
  const format=t=>{const ms=Math.round(Math.max(0,t)*1000),h=Math.floor(ms/3600000),m=Math.floor(ms/60000)%60,s=Math.floor(ms/1000)%60;return [h,m,s].map(x=>String(x).padStart(2,'0')).join(':')+','+String(ms%1000).padStart(3,'0');};
  const cues=[];
  for(const block of text.replaceAll('\r','').split(/\n\s*\n/)){
    const lines=block.split('\n'),i=lines.findIndex(x=>x.includes('-->'));if(i<0)continue;
    const match=lines[i].match(/^((?:\d{1,3}:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+((?:\d{1,3}:)?\d{2}:\d{2}[.,]\d{3})/);if(!match)continue;
    const start=stamp(match[1])+delay,end=stamp(match[2])+delay;if(!Number.isFinite(start)||!Number.isFinite(end)||end<=offset||end<=start)continue;
    const body=lines.slice(i+1).join('\n').replace(/<[^>]*>/g,'').replace(/&(?:amp|lt|gt);/g,x=>({'&amp;':'&','&lt;':'<','&gt;':'>'}[x]));if(!body.trim()||/#xywh=\d+,\d+,\d+,\d+/.test(body))continue;
    cues.push((cues.length+1)+'\n'+format(start-offset)+' --> '+format(end-offset)+'\n'+body.trim());if(cues.length>30000)throw new RemoteError('The subtitle file has too many cues.');
  }
  return cues.join('\n\n')+'\n';
}

// Requests stay in the isolated, normal player session. No copied credentials or security overrides.
export async function browserBytes(frame,url,limit=16000000,timeout=30000,idleMs=timeout){
  let value;
  try{value=await frame.evaluate(async({url,limit,timeout,idleMs})=>{
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
    const media=limit===16000000||limit===32000000;
    let received=0,retries=0,retryBytes=0;
    let stalled,part,size=0,status=null,expected=null,etag,canResume=false;
    const chunks=[];
    const progress=()=>{
      clearTimeout(stalled);
      if(media||idleMs<timeout)stalled=setTimeout(()=>part.abort(),Math.min(idleMs,media?(size?2200:5000):timeout));
    };
    try{
      for(let n=0;n<6;n++){
        controller.signal.throwIfAborted();
        part=new AbortController();
        const stop=()=>part.abort();
        controller.signal.addEventListener('abort',stop,{once:true});
        progress();
        const offset=canResume?size:0;
        try{
          if(n)retries++;
          const headers=n?{Range:'bytes='+offset+'-'}:{};
          const r=await fetch(url,{signal:part.signal,headers});
          status=r.status;
          if(!r.ok)throw Error('http');
          const length=Number(r.headers.get('content-length'))||null;
          const tag=r.headers.get('etag');
          if(status===206){
            const range=r.headers.get('content-range');
            const match=range?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
            if(!n||!match||+match[1]!==offset||+match[2]+1!==+match[3]||
               (expected&&+match[3]!==expected)||(offset&&tag!==etag))throw Error('mismatched range');
            expected=+match[3];
          }else{
            chunks.length=0;size=0;
            expected=r.headers.get('content-encoding')?null:length;
            etag=tag;
          }
          if(expected>limit||length>limit){await r.body?.cancel();throw Error('too-large');}
          const reader=r.body.getReader();
          while(true){
            const {done,value}=await reader.read();if(done)break;
            progress();size+=value.length;received+=value.length;if(n)retryBytes+=value.length;
            if(size>limit){await reader.cancel();throw Error('too-large');}
            chunks.push(value);
          }
          if(status===206&&expected!==size)throw Error('incomplete range');
          break;
        }catch(error){
          if(!media||n===5||controller.signal.aborted||!part.signal.aborted||size<=offset||
             (status!==200&&status!==206))throw error;
          // Append only with a strong entity tag and exact range validation.
          // Otherwise request the entire segment again, never splicing versions.
          canResume=Boolean(expected&&size<expected&&etag?.startsWith('"'));
          if(!canResume){
            if(n)throw error;
            size=0;chunks.length=0;expected=null;
          }
        }finally{
          clearTimeout(stalled);controller.signal.removeEventListener('abort',stop);
        }
      }
      return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve({payload:reader.result.split(',')[1],received,retries,retryBytes});reader.onerror=reject;reader.readAsDataURL(new Blob(chunks));});
    }catch(error){const kind=controller.signal.aborted||part?.signal.aborted?'timeout':error.message==='too-large'?'too-large':error.message==='http'?'http':'network';throw Error('Source read details '+JSON.stringify({kind,status,bytesRead:size,expectedBytes:expected,received,retries,retryBytes}));}
    finally{clearTimeout(timer);clearTimeout(stalled);}
  },{url,limit,timeout,idleMs});}
  catch(error){let details;try{details=JSON.parse(error.message.match(/Source read details (\{[^\n]+\})/)[1]);}catch{details={kind:/closed|detached|context.*destroyed/i.test(error.message)?'frame-closed':'network'};}
    const failure=Error(details.kind==='http'?'Source HTTP '+details.status:'Source read '+details.kind);failure.sourceKind=details.kind;failure.sourceStatus=details.kind==='http'?details.status:null;failure.sourceResponseStatus=details.status;failure.sourceBytesRead=details.bytesRead;failure.transfer=details;failure.sourceExpectedBytes=details.expectedBytes;throw failure;
  }
  const bytes=Buffer.from(value.payload??value,'base64');
  if(value.payload!=null)Object.defineProperty(bytes,'transfer',{value:{received:value.received,retries:value.retries,retryBytes:value.retryBytes}});
  return bytes;
}
export async function chooseMovieQuality(page,height){
  if(![360,480,720,1080,2160].includes(height))throw new RemoteError('Choose a supported video quality.');
  const options=page.getByRole('button',{name:/^(?:\d{3,4}p|4k\b)/i});
  const wanted=page.getByRole('button',{name:height===2160?/^(?:2160p|4k\b)/i:new RegExp('^'+height+'p')});
  if(!await options.first().isVisible())await page.getByRole('button',{name:/^Quality/}).click({timeout:1500});
  try{
    await wanted.click({timeout:1500});
    return true;
  }catch(error){
    // Only skip retries for a populated menu without this resolution.
    // A slow menu or a failed click still deserves the normal retry.
    if(error.name==='TimeoutError'&&await options.count()>=2&&!await wanted.count())return false;
    throw error;
  }
}
export const renditionMatches=(url,height)=>[360,480,720,1080,2160].includes(height)&&manifestHeight(url)===height;
export function subtitleEntries(data){
 const rows=Array.isArray(data)?data:data?.subtitles||data?.data||[];
 if(!Array.isArray(rows))return [];
 return rows.slice(0,300).flatMap(row=>{
  try{const raw=row.url||row.file||row.src||row.SubDownloadLink,u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>8192)return [];
   const code=String(row.lang||row.srclang||row.ISO639||'').toLowerCase(),label=String(row.label||row.language||row.LanguageName||code||'Subtitles').slice(0,40);
   return [{url:u.href,lang:/^[a-z]{2,3}(?:-[a-z]{2})?$/.test(code)?code:'',label}];
  }catch{return [];}
 }).sort((a,b)=>(/^en(g)?$/.test(a.lang)||/^English/i.test(a.label)?-1:/^en(g)?$/.test(b.lang)||/^English/i.test(b.label)?1:0)).slice(0,20);
}
export function manifestHeight(url){
  const path=new URL(url).pathname;
  if(/(?:^|\/)s?4k(?:[\/._-]|$)/i.test(path))return 2160;
  const height=Number(path.match(/(?:^|\/|s)(\d{3,4})p(?:[\/._-]|$)/i)?.[1]);
  return height>0&&height<=2160?height:null;
}
// While a preview is open, allow the player shell and title metadata only.
// In particular, do not infer that a fetch is safe from its file extension.
export function previewRequest(request){
 const url=new URL(request.url()),kind=request.resourceType();
 if(url.protocol!=='https:'||url.port||url.username||url.password)return false;
 if(url.hostname==='bikiniflix.xyz'||url.hostname==='www.movy.sc'){
  if(kind==='document')return url.hostname==='bikiniflix.xyz'?/^\/watch\/(?:movie|tv)\/[1-9]\d*$/.test(url.pathname):/^\/(movie\/[1-9]\d*|tv\/[1-9]\d*\/\d+\/[1-9]\d*)$/.test(url.pathname);
  return (kind==='script'||kind==='stylesheet')&&/\.(?:m?js|css)$/i.test(url.pathname);
 }
 if(kind==='document')return url.hostname==='cinesrc.st'&&/^\/embed\/(movie|tv)\/\d+$/.test(url.pathname);
 if(kind==='script'||kind==='stylesheet')return url.hostname==='cinesrc.st';
 if(kind==='other'&&url.hostname==='cinesrc.st'&&url.pathname.endsWith('.wasm'))return true;
 if(!['xhr','fetch'].includes(kind))return false;
 if(url.hostname==='api.themoviedb.org')return url.pathname.startsWith('/3/');
 if(url.hostname!=='cinesrc.st')return false;
 return /^\/api\/(?:[\w-]+|c\/[\w/-]+|subtitles\/search)$/.test(url.pathname)||url.pathname.endsWith('.wasm');
}
// Check media filenames and explicit labels only. A .ts segment, the film
// title "Cam", resolution and the release window say nothing about the copy.
export function sourcePrint(title,...urls){
 const tokens=[...String(title).matchAll(/[\[(]([^\])]{1,48})[\])]/g)].map(match=>match[1]);
 for(const value of urls){
  try{
   const path=decodeURIComponent(new URL(value).pathname);
   tokens.push(...path.split('/').filter(s=>s&&!/^cam(?:\.\w+)?$/i.test(s)));
  }catch{}
 }
 const labels=tokens.join(' ').replace(/[._-]/g,' ');
 if(/\b(?:HD\s*CAM(?:RIP)?|CAM\s*RIP|HDTS|TSYNC|TELE\s*SYNC|CAM(?:\s*\d{3,4}p)?)\b/i.test(labels))return 'camera';
 if(/\b(?:WEB\s*(?:DL|RIP)|BLU\s*RAY|BDRIP|BRRIP)\b/i.test(labels))return 'digital';
 return 'unknown';
}
// TungTube keeps the home carousel mounted behind the title sheet.
// Never send a generic Play click or accept a background trailer.
// With no server guidance, avoid restarting the title page's request burst on each tap.
const tungDefaultCooldown=120_000;
let tungRetryAt=0;
export class TungTitle {
  constructor(site){
    this.site=site;
    this.clicked=false;
  }
  limited(response){
    if(response.status()!==429)return false;
    const url=new URL(response.url());
    if(url.origin!==this.site.origin||!(url.pathname===this.site.pathname||/^\/api\/(?:pass|streams)(?:\/|$)/.test(url.pathname)))return false;
    const header=response.headers()['retry-after']?.trim();
    const now=Date.now();
    const until=header&&/^\d+$/.test(header)?now+Number(header)*1000:Date.parse(header);
    this.blocked=true;
    tungRetryAt=Math.max(tungRetryAt,Number.isFinite(until)?until:now+tungDefaultCooldown);
    return true;
  }
  check(){
    const seconds=Math.ceil((tungRetryAt-Date.now())/1000);
    if(this.blocked||seconds>0){
      const retry=seconds>0?'Wait '+seconds+' seconds before retrying or choose another server.':'Try again later or choose another server.';
      throw new RemoteError('TungTube is limiting playback requests (429). '+retry,429);
    }
  }
  async play(page){
    this.check();
    if(this.clicked)return;
    const button=page.locator('button#m-play:visible');
    if(!await button.isVisible())return;
    const current=new URL(page.url());
    if(current.origin!==this.site.origin||current.pathname!==this.site.pathname)
      throw new RemoteError('TungTube changed the selected title. Open the movie link again.');
    this.check();
    this.clicked=true;
    try{await button.click({timeout:3000});}
    catch{this.check();throw new RemoteError('TungTube could not open this movie. Try another server.');}
  }
}

export class MovieSource{
  // Shared by rendition views, keyed by segment rather than by session so a
  // slow HD request doesn't make the newly selected lower stream look slow.
  transfers=new Map();
  pressure(position){
    const now=performance.now();
    let ahead=Infinity,slow=false;
    for(const track of [this.playlist,this.audioPlaylist].filter(Boolean)){
      const index=track===this.audioPlaylist?audioSegmentAt(track,position):Math.max(0,track.segments.findLastIndex(s=>s.start<=position));
      let end=position;
      for(const s of track.segments.slice(index,index+64)){
        const transfer=this.transfers.get(s.url);
        if(!this.cache.has(s.url)){
          if(transfer&&(transfer.failed||(!transfer.done&&now-transfer.start>=Math.max(3000,s.duration*900))))slow=true;
          break;
        }
        end=s.start+s.duration;
      }
      ahead=Math.min(ahead,end-position);
    }
    return {ahead,slow:slow&&ahead<=20};
  }
  // Limit both the time and estimated byte footprint of each lookahead.
  windowSize(track,index,seconds){
    let bytes=0,count=0,time=0;
    const estimate=this.cache.get(track.segments[index]?.url)?.length||0;
    for(const s of track.segments.slice(index,index+64)){
      const size=this.cache.get(s.url)?.length??estimate;
      if(count>=2&&(time>=seconds||bytes+size>36000000))break;
      bytes+=size;time+=s.duration;count++;
    }
    return count;
  }
  async reserve(index,seconds){
    const pos=this.playlist.segments[index].start;
    await Promise.all([this.playlist,this.audioPlaylist].filter(Boolean).map(track=>{
      const start=track===this.audioPlaylist?audioSegmentAt(track,pos):index;
      return this.bufferTrack(track,start,this.windowSize(track,start,seconds));
    }));
  }
  constructor({fetchBytes=browserBytes,onSubtitleEvent=()=>{}}={}){this.fetchBytes=fetchBytes;this.onSubtitleEvent=onSubtitleEvent;this.closed=false;this.cache=new Map();this.jobs=new Map();this.size=0;this.subtitles=[];}
  rememberMaster(master){
    this.renditions=new Map();
    for(const height of parseMaster(master.text,master.url).qualities){const choice=parseMaster(master.text,master.url,height);this.renditions.set(height,{video:choice.video.url,audio:choice.audio?.url||null});}
    this.qualities=[...this.renditions.keys()];
  }
  async prepareQuality(height,position){
    const choice=this.renditions?.get(height);
    if(!Number.isInteger(height)||!choice)throw new RemoteError('Choose a quality available for this video.');
    if(this.closed)throw new RemoteError('The video session has ended.',409);
    // A separate timeline keeps the active relay unchanged until handoff. Reads,
    // browser lifetime and bounded caches remain owned by the original source.
    const view=Object.create(this);view.read=this.read.bind(this);view.quality=height;
    const [video,audio]=await Promise.all([this.fetchSegment(choice.video,1000000),choice.audio?this.fetchSegment(choice.audio,1000000):null]);
    view.playlist=parsePlaylist(video.toString('utf8'),choice.video);
    view.audioPlaylist=audio?parsePlaylist(audio.toString('utf8'),choice.audio):null;
    if(Math.abs(view.playlist.duration-this.playlist.duration)>5||(view.audioPlaylist&&Math.abs(view.audioPlaylist.duration-view.playlist.duration)>5))throw new RemoteError('The video and audio timelines do not match.');
    await view.prepareMedia(position);
    if(this.closed)throw new RemoteError('The video session has ended.',409);
    return view;
  }
  async open(value,{preview,captionLabel,signal,catalog,sharedBrowser,acquireBuffer,allowFallback=false,onFallback=()=>{},onStage=()=>{},onPlayerReady=()=>{},onSubtitles=()=>{},onTiming=()=>{},onDiagnostic=()=>{},onFetch=()=>{},position=0,quality=480,autoCeiling=720,dataSaver=false,inspectOnly=false,tryDirect=false,keepTracks=false}={}){
    this.onDiagnostic=onDiagnostic;this.onFetch=onFetch;let started=performance.now();let phaseStarted=started;
    const timing=phase=>{const now=performance.now();onTiming({phase,ms:Math.round(now-phaseStarted)});phaseStarted=now;};
    const url=movieURL(value),site=new URL(url);
    const tung=site.hostname==='media.tung.download'&&/^\/title\/movie\/[1-9]\d{0,9}\/?$/.test(site.pathname)?new TungTitle(site):null;
    tung?.check();
    const allowed=publicGuard();if(!await allowed(url))throw new RemoteError('This address is not a reachable public HTTPS video page.');
    if(signal?.aborted)throw new RemoteError('Playback cancelled.');
    this.shared=Boolean(sharedBrowser);
    const warm=!sharedBrowser&&catalog?.takePlaybackBrowser?.();
    if(warm){this.browser=warm.browser;this.egress=warm.egress;}
    else if(sharedBrowser)this.browser=await sharedBrowser();
    else{
    const {browserEgress}=await import('./cast-egress.mjs');this.egress=await browserEgress();
    try{this.browser=await playbackBrowser(this.egress.proxy);}catch(error){this.egress.close();throw error;}
    }
    if(signal?.aborted||this.closed){if(!this.shared)await this.browser.close();throw new RemoteError('Playback cancelled.');}
    this.context=await this.browser.newContext({acceptDownloads:false,serviceWorkers:'block',viewport:{width:1280,height:720}});
    if(this.closed){await this.context.close();throw new RemoteError('Playback cancelled.');}
    const route=providerRoute(site);
    this.directCandidate=tryDirect&&route?.source==='fourmovie';
    const lightweight=this.shared||route||['www.movy.sc','cinejoy.pk','www.cinejoy.pk','aether.st'].includes(site.hostname);
    await this.context.route('**/*',async route=>{
     try{
      const request=route.request(),kind=request.resourceType();
      if(tung?.blocked)return await route.abort();
      if(lightweight&&['image','font'].includes(kind))return await route.abort();
      // Give an in-flight relay read priority over the embedded player's duplicate.
      if(kind==='xhr'&&this.jobs.has(request.url()))await this.jobs.get(request.url()).catch(()=>{});
      if(preview&&!preview.playing&&!previewRequest(request)){
        if(!await preview.gate)return await route.abort();
      }
      await (await allowed(request.url())?route.continue():route.abort());
     }catch{await route.abort().catch(()=>{});}
    });
    await this.context.routeWebSocket('**/*',ws=>ws.close());
    this.page=await this.context.newPage();
    this.context.on('page',p=>{if(p!==this.page)p.close().catch(()=>{});});
    const candidates=[];const captions=new Map(),captionJobs=new Set(),playlistReads=new ManifestReads(browserBytes,()=>onDiagnostic({event:'playlist-reused'}));
    const inspect=async candidate=>({...candidate,text:(await playlistReads.read(candidate.frame,candidate.url)).toString('utf8')});
    let wake,observing=true;
    const waitForCandidate=()=>new Promise(resolve=>{
      const timer=setTimeout(()=>{wake=null;resolve();},500);
      wake=()=>{clearTimeout(timer);wake=null;resolve();};
    });
    await this.context.addInitScript(()=>{window.__tvRemoteProtected=false;document.addEventListener('encrypted',()=>{window.__tvRemoteProtected=true;},true);});
    this.page.on('requestfailed',r=>{
      if(observing&&/\.m3u8(?:\?|$)/i.test(r.url()))onDiagnostic({event:'playlist-request-failed'});
    });
    this.page.on('response',r=>{
      try{if(!r.ok()){
        if(observing&&tung?.limited(r))wake?.();
        if(observing&&r.status()>=400){
          if(/\.m3u8(?:\?|$)/i.test(r.url()))onDiagnostic({event:'playlist-http-error',status:r.status()});
          else if(['xhr','fetch','document'].includes(r.request().resourceType()))onDiagnostic({event:'page-http-error',status:r.status()});
        }
        return;
      }const type=r.headers()['content-type']||'',address=r.url();
        if(type.includes('mpegurl')||/\.m3u8(?:\?|$)/i.test(address)){if(!observing||(tung&&!tung.clicked))return;if(!candidates.length)onTiming({phase:'first-playlist',ms:Math.round(performance.now()-started)});if(candidates.length>=64)candidates.shift();candidates.push({url:address,frame:r.frame()});wake?.();playlistReads.observe(r);}
        if(type.includes('json')&&/subtitle|caption|sub\.|opensubtitles/i.test(new URL(address).hostname+new URL(address).pathname)&&Number(r.headers()['content-length']||0)<2000000){
          const job=r.json().then(data=>{for(const item of subtitleEntries(data))if(captions.size<30)captions.set(item.url,{...item,frame:r.frame()});}).catch(()=>{}).finally(()=>captionJobs.delete(job));captionJobs.add(job);
        }
        if((type.includes('text/vtt')||/\.(vtt|srt)(?:\?|$)/i.test(address))&&!/thumb|sprite/i.test(address)&&captions.size<20)captions.set(address,{url:address,frame:r.frame()});
      }catch{}
    });
    signal?.addEventListener('abort',()=>{void this.close();},{once:true});
    timing('browser');onStage('Opening video…');
    const sweetEpisode=route?.source==='sweetfox'&&route.match[1]==='tv';
    let direct=route?.source==='shuttletv';
    const navigate=(target,timeout)=>this.page.goto(target,{waitUntil:'commit',timeout}).catch(()=>null);
    let response=await navigate(playbackPage(url),direct?8000:30000);
    const normalPage=async()=>{
      direct=false;
      onDiagnostic({event:'player-page-fallback'});
      const result=await navigate(url,15000);
      candidates.length=0;playlistReads.entries.clear();captions.clear();
      if(!result||result.status()>=400)throw new RemoteError('ShuttleTV could not open this title. Try another server.');
      return result;
    };
    if(direct&&(!response||response.status()===404||response.status()>=500)&&!this.closed)response=await normalPage();
    if(preview){
      const opts=await preview.gate;
      if(!opts||this.closed)throw new RemoteError('Preview cancelled.');
      ({quality,captionLabel,autoCeiling=720,dataSaver=false,position,acquireBuffer,allowFallback,onFallback,onTiming,onDiagnostic,onFetch,onSubtitles}=opts);
      this.onDiagnostic=onDiagnostic;this.onFetch=onFetch;
      started=phaseStarted=performance.now();
    }
    const directDeadline=Date.now()+16000;
    tung?.check();
    if(response&&response.status()>=400)throw new RemoteError('The provider page is unavailable. Try another provider.');
    timing('navigation');
    const dedicatedPlayer=['dulo','fourmovie'].includes(route?.source);
    if(dedicatedPlayer)await openMoviePlayer(this.page,route.source,candidates);
    const backoff=site.hostname==='cno.to'?new PlaylistBackoff():null;
    const isMovy=['movy.sc','www.movy.sc'].includes(new URL(url).hostname);
    let playerReady=false;
    const titleDeadline=Date.now()+20000;
    const end=Date.now()+75000;let extraAttempts=0,extraUntil=0,qualityChosen=false,qualityAttempts=0,qualityWaitUntil=0,playClicks=0,lastPlay=0,selected,lastError;
    while(Date.now()<end&&!this.closed){
      if(direct&&!candidates.length&&Date.now()>=directDeadline){
        await normalPage();
        playClicks=0;lastPlay=0;
      }
      if(tung){
        await tung.play(this.page);
        if(!tung.clicked){
          if(Date.now()>titleDeadline)throw new RemoteError('TungTube did not show the movie’s Play button. Check the title link.');
          await waitForCandidate();continue;
        }
        tung.check();
      }
      const previousCandidate=candidates.at(-1);
      if(!playerReady&&(candidates.length||await this.page.evaluate(()=>Boolean(
        document.querySelector('video')||/Conjuring Server|S\d+\s*:\s*E\d+/i.test(document.title+' '+document.body?.innerText.slice(0,160))
      )).catch(()=>false))){
        playerReady=true;
        onPlayerReady();
      }
      const protectedFrames=await Promise.all(this.page.frames().map(frame=>frame.evaluate(()=>{
        const videos=[...document.querySelectorAll('video')];
        if(window.__tvRemoteProtected||videos.some(v=>v.mediaKeys))return true;
        for(const video of videos)if(video.paused){video.muted=true;void video.play().catch(()=>{});}
        return false;
      }).catch(()=>false)));
      if(protectedFrames.some(Boolean))throw new RemoteError('This website uses protected video playback, which is not supported.');
      if(!tung&&!dedicatedPlayer&&!sweetEpisode&&playClicks<3&&!candidates.length&&Date.now()-lastPlay>8000){
        const play=this.page.getByRole('button',{name:/^(play|play video|watch now|watch movie)$/i}).first();
        if(await play.isVisible().catch(()=>false)){await play.click({timeout:1500}).catch(()=>{});playClicks++;lastPlay=Date.now();}
      }
      const preferred=isMovy&&candidates.some(x=>renditionMatches(x.url,quality));
      const ordered=isMovy?[...candidates.filter(x=>renditionMatches(x.url,quality)),...candidates]:candidates;
      if(ordered.length){
        // Prefer a master playlist so separate audio and requested quality stay together.
        const eligible=backoff?backoff.available(ordered):ordered;
        const unique=[...new Map(eligible.map(c=>[c.url,c])).values()].slice(-10);
        if(!unique.length){await waitForCandidate();continue;}
        const {master,inspected,error}=await inspectManifests(unique,inspect,{quality,isClosed:()=>this.closed});if(error)lastError=error;
        // A master already lists the requested rendition. Waiting for a site
        // quality-menu request adds eight seconds without improving selection.
        // Movy sometimes exposes individual playlists only after selection.
        // Capture the high option separately and still start Auto on the lower stream.
        const extra=inspectOnly?2160:autoCeiling;
        if(isMovy&&!master&&extra>quality&&!dataSaver&&!inspected.some(x=>renditionMatches(x.url,extra))){
          if(!extraUntil&&extraAttempts<2){
            extraAttempts++;
            try{
              if(await chooseMovieQuality(this.page,extra))extraUntil=Date.now()+8000;
              else extraAttempts=2;
            }catch{if(extraAttempts<2){await waitForCandidate();continue;}}
          }
          if(Date.now()<extraUntil){if(previousCandidate===candidates.at(-1))await waitForCandidate();continue;}
        }
        if(!master&&isMovy&&!preferred&&!qualityChosen&&qualityAttempts<3){
          qualityAttempts++;
          try{
            qualityChosen=await chooseMovieQuality(this.page,quality);
            if(qualityChosen)qualityWaitUntil=Date.now()+8000;
            else qualityAttempts=3;
          }catch{}
        }
        if(!master&&isMovy&&!preferred&&((!qualityChosen&&qualityAttempts<3)||Date.now()<qualityWaitUntil)){if(previousCandidate===candidates.at(-1))await waitForCandidate();continue;}
        try{
          if(master){
            const chosen=parseMaster(master.text,master.url,dataSaver?'saver':quality);this.frame=master.frame;
            const [videoBytes,audioBytes]=await Promise.all([playlistReads.read(this.frame,chosen.video.url),chosen.audio?playlistReads.read(this.frame,chosen.audio.url):null]);
            const video=parsePlaylist(videoBytes.toString('utf8'),chosen.video.url);
            if(chosen.audio){this.audioPlaylist=parsePlaylist(audioBytes.toString('utf8'),chosen.audio.url);if(Math.abs(this.audioPlaylist.duration-video.duration)>5)throw new RemoteError('The video and audio timelines do not match.');}
            this.playlist=video;this.quality=chosen.video.height||null;
            selected=master;
            this.rememberMaster(master);
          }else{
            const lowest=dataSaver&&inspected.filter(x=>x.text.includes('#EXTINF:')&&manifestHeight(x.url)).sort((a,b)=>manifestHeight(a.url)-manifestHeight(b.url))[0];
            const fallback=isMovy&&extra>quality&&inspected.filter(x=>x.text.includes('#EXTINF:')&&manifestHeight(x.url)).sort((a,b)=>manifestHeight(a.url)-manifestHeight(b.url))[0];
            const wanted=lowest||inspected.findLast(x=>isMovy&&renditionMatches(x.url,quality)&&x.text.includes('#EXTINF:'))||fallback||inspected.findLast(x=>x.text.includes('#EXTINF:'));
            if(wanted){this.playlist=parsePlaylist(wanted.text,wanted.url);this.frame=wanted.frame;this.quality=manifestHeight(wanted.url);selected=wanted;this.renditions=new Map(inspected.filter(x=>x.frame===this.frame&&x.text.includes('#EXTINF:')).flatMap(x=>{const h=manifestHeight(x.url);return h?[[h,{video:x.url,audio:null}]]:[];}));this.qualities=[...this.renditions.keys()].sort((a,b)=>a-b);}
          }
          if(this.playlist)break;
        }catch(error){
          lastError=error;
          if(error instanceof RemoteError&&/Protected|codec|timelines/.test(error.message))throw error;
          if(master&&backoff){
            backoff.fail(master.url);
            onDiagnostic({event:'playlist-backoff',status:error.sourceStatus});
          }
        }
      }
      if(previousCandidate===candidates.at(-1))await waitForCandidate();
    }
    tung?.check();
    observing=false;playlistReads.entries.clear();
    if(this.closed||signal?.aborted)throw new RemoteError('Playback cancelled.');
    if(!this.playlist)throw lastError instanceof RemoteError?lastError:new RemoteError('No supported video was found on this page. Choose another server. Sites requiring login or protected playback are not supported.');
    this.allowLargeSegments=this.renditions?.has(2160)||this.quality===2160;
    timing('source-discovery');if(inspectOnly)return this;
    const [,rawTitle]=await Promise.all([
      Promise.all(this.page.frames().map(frame=>frame.locator('video').evaluateAll(videos=>videos.forEach(v=>{v.pause();for(const t of v.textTracks)t.mode='disabled';})).catch(()=>{}))),
      this.page.title()
    ]);this.title=rawTitle.replace(/\s*[-|–]\s*(Movy|Cinejoy|Aether|Watch).*$/i,'').replace(/^Watch\s+/i,'').slice(0,120)||'Video';
    const episode=url.match(/\/(?:watch\/)?tv\/\d+\/(\d+)\/(\d+)/);if(episode&&!/\bS\d+\s*[:-]?\s*E\d+/i.test(this.title))this.title+=' S'+episode[1]+' E'+episode[2];
    this.sourcePrint=sourcePrint(rawTitle,selected?.url,this.playlist.segments[0]?.url);
    onStage('Buffering video…');
    const release=await acquireBuffer?.();
    try{
      signal?.throwIfAborted();
      if(captionLabel&&!keepTracks)void this.warmCaption(captionLabel,captions).catch(()=>{});
      await this.prepareStartup(position,allowFallback,onFallback,Boolean(acquireBuffer)||!keepTracks);
    }finally{release?.();}
    timing('initial-buffer');
    // A server handoff reuses the active episode's tracks and timing.
    if(keepTracks)return this;
    // Optional subtitle servers must not delay a movie with subtitles off.
    // A saved source-subtitle selection is awaited explicitly by CastManager.
    this.captionScanStarted=true;
    this.subtitleStatus='loading';
    const captionStarted=performance.now();
    // Resume as soon as the saved caption is ready, independent of other languages.
    this.subtitlesReady=this.discoverSubtitles(captions,captionJobs,()=>{
      onSubtitles();
      this.captionUpdated?.();
    }).catch(()=>{if(!this.closed)this.subtitleStatus=this.subtitles.length?'ready':'failed';}).then(()=>{
      this.warmedCaption=null;
      if(this.closed)return;onTiming({phase:'source-subtitles',ms:Math.round(performance.now()-captionStarted)});onSubtitles();
    });
    onTiming({phase:'source-open',ms:Math.round(performance.now()-started)});
    return this;
  }
  async prepareStartup(position,allowFallback,onFallback,starting=false){
    // Only automatic 720p starts may step down. Never reinterpret a protected
    // stream, a cancelled start or a failed manual quality selection.
    const fallback=allowFallback&&this.quality===720
      ?[480,360].filter(height=>this.renditions?.has(height)):[];
    const index=()=>Math.max(0,this.playlist.segments.findLastIndex(s=>s.start<=position));
    this.fastRetry=fallback.length>0;
    try{
      const began=performance.now();
      const primeNow=allowFallback||starting;
      await this.prepareMedia(position,primeNow);
      // Manual and automatic starts share the same continuous-buffer checks.
      if(primeNow&&!canHandoff(this))await this.prime(index(),22,began);
    }catch(error){
      if(!fallback.length||!error.retryable||this.closed)throw error;
      this.fastRetry=false;
      for(const height of fallback){
        onFallback(height);
        try{
          const next=await this.prepareQuality(height,position);
          if(this.closed)throw new RemoteError('Playback cancelled.');
          const start=Math.max(0,next.playlist.segments.findLastIndex(s=>s.start<=position));
          await next.prime(start);
          this.playlist=next.playlist;this.audioPlaylist=next.audioPlaylist;
          this.quality=height;this.fellBack=true;
          return;
        }catch(failure){
          if(this.closed||!failure.retryable||height===fallback.at(-1))throw failure;
        }
      }
    }finally{this.fastRetry=false;}
  }
  async prepareMedia(position=0,priming=false){
    const measured=performance.now();
    const target=Number.isFinite(position)?Math.max(0,Math.min(position,this.playlist.duration-1)):0;
    const index=Math.max(0,this.playlist.segments.findLastIndex(s=>s.start<=target));
    // For transport streams the first segment is the format probe. Start its
    // neighbour concurrently, still validating the probe before accepting it.
    const neighbour=!this.playlist.init&&this.playlist.segments[index+1];
    const first=this.read(this.playlist.init||this.playlist.segments[index].url);
    const ahead=neighbour?this.read(neighbour.url):null;
    // Fill the third existing video slot during the TS probe. For fMP4,
    // validate both init records before scheduling any media downloads.
    const third=priming&&neighbour&&this.playlist.segments[index+2];
    const extra=third&&third.start<this.playlist.segments[index].start+22?this.read(third.url):null;
    // A slow third chunk must not block a validated fast start. prime()
    // joins the in-flight read and keeps filling the normal 22s runway.
    extra?.catch(()=>{});
    const [video,audio]=await Promise.all([first,this.audioPlaylist?.init?this.read(this.audioPlaylist.init):null,ahead]);
    if(extra&&!this.fastStartReady(index,performance.now()-measured))await extra;
    if(this.playlist.init){
      const has=tag=>video.includes(Buffer.from(tag));
      const compatible=has('avc1')||(this.quality===2160&&(has('hvc1')||has('hev1')));
      if(!compatible||(!this.audioPlaylist&&!has('mp4a'))||['encv','enca','pssh'].some(has))
        throw new RemoteError('This video uses an unsupported codec or protected format.');
    }
    else if(video[0]!==0x47||video[188]!==0x47)throw new RemoteError('This video segment format is not supported.');
    if(audio&&(!audio.includes(Buffer.from('mp4a'))||['enca','pssh'].some(t=>audio.includes(Buffer.from(t)))))throw new RemoteError('This audio format is not supported.');
    this.lookahead=120;
    if(!priming&&!canHandoff(this))await this.buffer(index,2);
    const seconds=this.playlist.segments.slice(index,index+2).reduce((n,s)=>n+s.duration,0);
    if(seconds)this.initialRatio=(performance.now()-measured)/(1000*seconds);
  }
  async captionTracks(){
    const groups=await Promise.all(this.page.frames().map(async frame=>{
      const tracks=await frame.locator('video track').evaluateAll(ts=>ts.filter(t=>['captions','subtitles'].includes(t.kind)).slice(0,500).map(t=>({url:t.src,label:t.label,lang:t.srclang}))).catch(()=>[]);
      return tracks.filter(track=>track.url.startsWith('https:')).map(track=>({...track,frame}));
    }));
    return groups.flat();
  }
  async warmCaption(label,captions){
    // Keep the regular scan after buffering for late tracks. A speculative
    // read is reusable only for this frame and the exact selected URL.
    const tracks=await this.captionTracks();
    if(this.closed||this.captionScanStarted)return;
    const match=[...tracks,...captions.values()].find(t=>{
      const name=t.label||t.lang||'';
      return name.toLowerCase()===label.toLowerCase()||(/^eng?$/i.test(name)&&/^English$/i.test(label));
    });
    if(!match)return;
    const bytes=this.fetchBytes(match.frame,match.url,2000000,5000).catch(()=>null);
    this.warmedCaption={frame:match.frame,url:match.url,bytes};
  }
  async waitForCaption(label){
    if(!label)return this.subtitlesReady;
    const ready=this.subtitlesReady;
    const available=()=>this.subtitles.some(t=>t.label.toLowerCase()===label.toLowerCase());
    if(available())return;
    const found=new Promise(resolve=>{this.captionUpdated=()=>{if(available()||this.closed)resolve();};});
    try{await Promise.race([found,ready]);}finally{this.captionUpdated=null;}
  }
  async discoverSubtitles(captions,captionJobs,onUpdate=()=>{}){
    if(captionJobs.size)await Promise.race([Promise.allSettled([...captionJobs]),new Promise(resolve=>setTimeout(resolve,2000))]);
    if(this.closed)return;
    const trackChoices=await this.captionTracks();
    if(this.closed)return;
    const names=new Intl.DisplayNames(['en'],{type:'language'}),languages=new Set(),loaded=[];
    const englishTrack=t=>/^en(?:g)?(?:-|$)/i.test(t.lang||'')||/^English(?:\b|$)/i.test(t.label||'');
    trackChoices.sort((a,b)=>Number(englishTrack(b))-Number(englishTrack(a))+(Number(englishTrack(a))===Number(englishTrack(b))?((b.label?.length<30?1:0)-(a.label?.length<30?1:0)):0));
    const captionChoices=[];
    for(const track of trackChoices){const lang=track.lang||'und';if(languages.has(lang)||captionChoices.length>=10)continue;languages.add(lang);captionChoices.push(track);}
    for(const item of captions.values())if(!captionChoices.some(t=>t.url===item.url)&&captionChoices.length<12)captionChoices.push(item);
    this.onSubtitleEvent({stage:'choices',domTracks:trackChoices.length,networkTracks:captions.size,choices:captionChoices.length});
    // Publish early without renumbering a track that is already selectable.
    const preferred=[...trackChoices,...captions.values()].filter(englishTrack)
      .sort((a,b)=>Number(/^English/i.test(b.label))-Number(/^English/i.test(a.label)));
    const primary=preferred[0],alternate=preferred.find(t=>t.url!==primary?.url&&/^English/i.test(t.label));
    const others=captionChoices.filter(t=>!englishTrack(t));
    const load=async (item,timeout)=>{
      if(this.closed)return false;
      let stage='fetch';
      try{
        this.onSubtitleEvent({stage:'attempt',label:item.label||'',lang:item.lang||''});
        const warm=this.warmedCaption;
        const reuse=warm?.frame===item.frame&&warm?.url===item.url;
        if(reuse)this.warmedCaption=null;
        let bytes=(reuse&&await warm.bytes)||await this.fetchBytes(item.frame,item.url,2000000,timeout);
        if(this.closed)return false;
        stage='decode';
        if(bytes[0]===31&&bytes[1]===139)bytes=gunzipSync(bytes,{maxOutputLength:2000000});
        const body=bytes.toString('utf8');
        stage='parse';
        if(!vttToSrt(body).trim()){this.onSubtitleEvent({stage:'empty'});return false;}
        let label=item.label||(item.lang?names.of(item.lang):'Subtitles');
        if(/^eng?$/i.test(label))label='English';
        label=String(label).slice(0,40);
        if(loaded.some(t=>t.label.toLowerCase()===label.toLowerCase()))return true;
        loaded.push({id:String(loaded.length),label,text:body});
        const sorted=[...loaded].sort((a,b)=>Number(englishTrack(b))-Number(englishTrack(a))||a.label.localeCompare(b.label));
        this.subtitles=[...sorted,...this.subtitles.filter(t=>t.id.startsWith('ext-'))];
        this.subtitleStatus='ready';
        onUpdate();
        this.onSubtitleEvent({stage:'loaded',label,bytes:bytes.length});
        return true;
      }catch(error){
        this.onSubtitleEvent({stage:'failed',at:stage,error:error.name,status:error.sourceStatus||null,timeout:error.sourceKind==='timeout'});
        if(error.sourceStatus>=400&&error.sourceStatus<500&&![408,429].includes(error.sourceStatus))return true;
        return false;
      }
    };
    // One background worker for English and one for other languages.
    await Promise.all([
      (async()=>{
        if(primary&&!await load(primary,20000)&&!this.closed)await load(alternate||primary,15000);
      })(),
      (async()=>{for(const item of others){if(this.closed)return;await load(item,5000);}})()
    ]);
    if(this.closed)return;
    this.subtitleStatus=this.subtitles.length?'ready':captionChoices.length?'failed':'unavailable';
  }
  async read(url){
    if(this.closed)throw new RemoteError('The video session has ended.');
    if(this.cache.has(url)){const b=this.cache.get(url);this.cache.delete(url);this.cache.set(url,b);return b;}
    if(this.jobs.has(url))return this.jobs.get(url);
    const started=performance.now();
    const transfer={start:started};
    this.transfers.delete(url);this.transfers.set(url,transfer);
    if(this.transfers.size>128)this.transfers.delete(this.transfers.keys().next().value);
    const job=this.fetchSegment(url).then(bytes=>{
      transfer.done=true;
      if(this.closed)throw new RemoteError('The video session has ended.');
      this.onFetch?.({ms:performance.now()-started,bytes:bytes.length});
      this.cache.set(url,bytes);this.size+=bytes.length;
      for(const [key,b] of this.cache){if(this.size<=96000000)break;this.cache.delete(key);this.size-=b.length;}
      return bytes;
    }).catch(error=>{if(this.closed)throw new RemoteError('The video session has ended.');const failure=new RemoteError('The video stream stopped responding. Stop playback and try again.');failure.retryable=['timeout','network','http'].includes(error.sourceKind);failure.sourceStatus=error.sourceStatus||Number(error.message?.match(/Source HTTP (\d+)/)?.[1])||null;if(error.sourceKind)this.onDiagnostic?.({event:'source-read-failed',kind:error.sourceKind,status:failure.sourceStatus,responseStatus:error.sourceResponseStatus,bytesRead:error.sourceBytesRead,expectedBytes:error.sourceExpectedBytes});this.onFetch?.({ms:performance.now()-started,status:failure.sourceStatus,failed:true});this.onDiagnostic?.({event:'source-http-failed',status:failure.sourceStatus});throw failure;}).finally(()=>this.jobs.delete(url));
    job.catch(()=>{transfer.failed=true;});this.jobs.set(url,job);return job;
  }
  async fetchSegment(url,limit=16000000){
    for(let attempt=0;attempt<3;attempt++){
      const media=limit===16000000;
      const finish=media&&this.beginMediaRead?.();
      const account=(stats,used)=>{
        if(finish)finish({received:stats?.received??used,used,retries:(stats?.retries||0)+(attempt?1:0),
          retryBytes:attempt?(stats?.received??used):stats?.retryBytes||0});
      };
      try{
        const bytes=await this.fetchBytes(this.frame,url,media&&this.allowLargeSegments?32000000:limit,attempt===0?12000:attempt===1?8500:18000);
        account(bytes.transfer,bytes.length);
        return bytes;
      }catch(error){
        account(error.transfer??{received:error.sourceBytesRead},0);
        const status=Number(error.message?.match(/Source HTTP (\d+)/)?.[1]);
        if(this.closed||(this.fastRetry&&attempt===1&&error.sourceKind==='timeout')||['too-large','frame-closed'].includes(error.sourceKind)||attempt===2||(status&&status<500&&![408,429].includes(status)))throw error;
        this.hadStartupRetry=true;
        this.onDiagnostic?.({event:/timeout|abort/i.test(error.message)?'source-timeout':'source-retry',status});
        this.onFetch?.({retry:true});
        await new Promise(resolve=>setTimeout(resolve,300*(attempt+1)));
        if(this.closed)throw error;
      }
    }
  }
  async bufferTrack(playlist,index,count){
    const items=playlist.segments.slice(index,index+count);
    for(let n=0;n<items.length;n+=2)await Promise.all(items.slice(n,n+2).map(s=>this.read(s.url)));
  }
  async buffer(index,count=4){
    const jobs=[this.bufferTrack(this.playlist,index,count)];
    if(this.audioPlaylist){const start=this.playlist.segments[Math.min(index,this.playlist.segments.length-1)]?.start||0;const audioIndex=audioSegmentAt(this.audioPlaylist,start);jobs.push(this.bufferTrack(this.audioPlaylist,audioIndex,count));}
    await Promise.all(jobs);
  }
  // Start early only after two complete video chunks and 12 to 16 continuous
  // seconds on every track. A retry always restores the full startup target.
  fastStartReady(index,elapsed){
    if(this.closed||this.hadStartupRetry||elapsed>9500)return false;
    const minimum=elapsed<=5500?12:16;
    const start=this.playlist.segments[index].start;
    const covers=(list,first,min)=>{
      for(let i=first;i<list.segments.length&&i<first+12;i++){
        const segment=list.segments[i];
        if(!this.cache.has(segment.url))return false;
        if(i-first+1>=min&&segment.start+segment.duration>=start+minimum)return true;
      }
      return false;
    };
    if(!covers(this.playlist,index,2))return false;
    const audio=this.audioPlaylist;
    return !audio||covers(audio,audioSegmentAt(audio,start),1);
  }
  async prime(index,seconds=22,began=null){
    let release;
    const early=began===null?null:new Promise(resolve=>{release=resolve;});
    const start=this.playlist.segments[index].start;
    const fill=async(playlist,first,workers)=>{
      let cursor=first;
      const pump=async()=>{
        while(!this.closed&&cursor<playlist.segments.length&&cursor-first<12&&
              playlist.segments[cursor].start<start+seconds){
          const segment=playlist.segments[cursor++];
          await this.read(segment.url);
          if(release&&this.fastStartReady(index,performance.now()-began)){
            this.earlyIndex=index;release();release=null;
          }
        }
      };
      await Promise.all(Array.from({length:workers},pump));
    };
    const jobs=[fill(this.playlist,index,3)];
    if(this.audioPlaylist)jobs.push(fill(this.audioPlaylist,audioSegmentAt(this.audioPlaylist,start),2));
    const full=Promise.all(jobs);
    if(!early)return full;
    // Keep the normal 22s fill running. Relay reads share the same pending
    // jobs and retry a missing segment if the background fill failed.
    full.catch(()=>{this.earlyIndex=null;});
    await Promise.race([full,early]);
  }
  async *trackStream(playlist,index,repair=null){
    if(playlist.init)yield await this.read(playlist.init);
    const audio=playlist===this.audioPlaylist;
    const limit=audio?2:3,budget=audio?5000000:36000000;
    const segments=playlist.segments,window=new Map();
    let head=index,next=index,bytes=0,active=0,stopped=false;
    // Refill on each completion, independently of FFmpeg's consumption rate.
    // A slow segment never blocks unrelated reads or changes output order.
    const fill=()=>{
      while(!stopped&&!this.closed&&!window.get(head)?.error&&active<limit&&next<segments.length&&next-head<64){
        if(next>head&&(bytes>=budget||segments[next].start-segments[head].start>=(this.lookahead||60)))break;
        const i=next++,slot={};window.set(i,slot);active++;
        slot.job=this.read(segments[i].url).catch(error=>{
          const status=error.sourceStatus;
          // Use the time still available in the play queue to repair a gap.
          // This occupies the original slot and does not grow concurrency.
          if(stopped||this.closed||i===index||!error.retryable||
             (status&&status<500&&![408,429].includes(status)))throw error;
          return this.read(segments[i].url);
        }).then(data=>{
          slot.data=data;bytes+=data.length;
        },error=>{slot.error=error;}).finally(()=>{
          active--;
          if(stopped||this.closed)return;
          let seconds=0;
          for(let j=head;window.get(j)?.data;j++)seconds+=segments[j].duration||0;
          if(!audio)this.aheadSeconds=Math.round(seconds);
          if(!slot.error)fill();
        });
      }
    };
    try{
      while(head<segments.length&&!this.closed){
        fill();
        const slot=window.get(head);
        await slot.job;
        if(this.closed)return;
        // A failed lookahead slot may already have been repaired by the
        // refill worker. Rejoin that read before closing the TV's media pipe.
        if(slot.error){
          const status=slot.error.sourceStatus;
          if(head===index||!slot.error.retryable||(status&&status<500&&![408,429].includes(status)))throw slot.error;
          // A transient upstream failure must not destroy FFmpeg and all
          // processed output just because the receiver hasn't paused yet.
          // Keep the missing chunk first in line. Bound retries and stop
          // scheduling work if this relay was replaced during a read.
          const started=performance.now();
          if(repair)repair.pending++;
          try{
            for(let attempt=0;;attempt++){
              if(this.closed||repair&&!repair.active())return;
              try{slot.data=await this.read(segments[head].url);break;}
              catch(error){
                const code=error.sourceStatus;
                if(!error.retryable||(code&&code<500&&![408,429].includes(code))||
                   (!this.refilling&&!repair)||attempt>=3||performance.now()-started>=90000)throw error;
                if(repair){
                  if(!repair.active())return;
                  await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));
                }
              }
            }
          }finally{if(repair)repair.pending--;}
          bytes+=slot.data.length;
          if(this.closed)return;
        }
        window.delete(head++);bytes-=slot.data.length;
        if(!audio)this.aheadSeconds=Math.max(0,(this.aheadSeconds||0)-Math.round(segments[head-1].duration||0));
        fill();
        yield slot.data;
      }
    }finally{stopped=true;window.clear();}
  }
  async close(){if(this.closed)return;this.closed=true;this.warmedCaption=null;this.captionUpdated?.();this.cache.clear();this.size=0;this.egress?.close();await (this.shared?this.context:this.browser)?.close().catch(()=>{});}
}
