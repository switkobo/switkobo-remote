import {DeliveryMeter,mediaRate} from './delivery-meter.mjs';
import {QualityPolicy} from './quality-policy.mjs';
import {PlayerPreview,ProviderRace,routes,automaticOrder} from './provider-race.mjs';import {ProviderHistory} from './provider-history.mjs';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {randomBytes,createHash} from 'node:crypto';
import {findLGRenderer,tvDescriptionURL} from './renderer.mjs';
import {canHandoff,directBrowserStream} from './browser-direct.mjs';
import {createMediaRelay,transportGuard,browserStream} from './cast-relay.mjs';
import {MovieSource,movieURL,vttToSrt} from './cast-source.mjs';
import {localAddress,RemoteError} from './protocol.mjs';
import {wakeTargets} from './wake.mjs';
import {watchMedia} from './watch-library.mjs';
import {subtitleDelay} from './subtitles.mjs';
import {PlaybackTrace} from './cast-diagnostics.mjs';
import {nextEpisode,sleepChoice,NEXT_DELAY,NEXT_LIMIT} from './up-next.mjs';

export const xmlEscape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const unescape=value=>value.replace(/&(?:amp|lt|gt|quot|apos);/g,x=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}[x]));
export const xmlValue=(xml,name)=>unescape(xml.match(new RegExp('<'+name+'(?:\\s[^>]*)?>([^<]*)</'+name+'>'))?.[1]||'');
export function seconds(value){if(typeof value!=='string'||!/^\d{1,3}:\d{2}:\d{2}(\.\d+)?$/.test(value))return null;return value.split(':').reduce((n,v)=>n*60+Number(v),0);}
export const timeText=value=>{const s=Math.max(0,Math.floor(value));return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(v=>String(v).padStart(2,'0')).join(':');};

export class TVPlayer{
  constructor(address,{fetcher=fetch,brand='samsung',rendererDiscovery=findLGRenderer}={}){this.address=localAddress(address);this.fetcher=fetcher;this.brand=brand;this.rendererDiscovery=rendererDiscovery;}
  async soap(action,args={}){
    if(!this.endpoint){
      this.endpoint=this.brand==='lg'?await this.rendererDiscovery(this.address):'http://'+this.address+':9197/upnp/control/AVTransport1';
      if(!tvDescriptionURL(this.endpoint,this.address)){this.endpoint=null;throw new RemoteError('The TV returned an invalid video receiver.',502);}
    }
    const service='urn:schemas-upnp-org:service:AVTransport:1';
    let response;try{response=await this.fetcher(this.endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),headers:{'Content-Type':'text/xml; charset="utf-8"',SOAPAction:'"'+service+'#'+action+'"'},body:'<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:'+action+' xmlns:u="'+service+'"><InstanceID>0</InstanceID>'+Object.entries(args).map(([key,value])=>'<'+key+'>'+xmlEscape(value)+'</'+key+'>').join('')+'</u:'+action+'></s:Body></s:Envelope>'});}catch{const error=new RemoteError('The TV player did not respond. Check playback on the TV.');error.tvAction=action;error.noReply=true;throw error;}
    const reader=response.body.getReader();const chunks=[];let size=0;
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536){await reader.cancel();throw new RemoteError('The TV player returned an invalid response.');}chunks.push(value);}
    const text=Buffer.concat(chunks).toString();
    if(!response.ok||text.includes('<s:Fault>')||text.includes('<errorCode>')){const error=new RemoteError('The TV could not '+({Pause:'pause this video',Play:'play this video',Stop:'stop this video',SetAVTransportURI:'open this video'}[action]||'complete this playback action')+'. Try again.');error.tvCode=xmlValue(text,'errorCode');error.tvAction=action;throw error;}
    return text;
  }
  async stopTransport(check=()=>{}){
    await this.soap('Stop');check();
    let stopped=false;
    for(let attempt=0;attempt<8;attempt++){
      const state=xmlValue(await this.soap('GetTransportInfo'),'CurrentTransportState');check();
      if(['STOPPED','NO_MEDIA_PRESENT'].includes(state)){stopped=true;break;}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    if(!stopped)throw new RemoteError('The TV is still stopping the previous video. Try again.');
  }
  async load({uri,title,duration,caption,previousURI,expectedTransport,isCurrent=()=>true,onReady=()=>{}}){
    const check=()=>{if(!isCurrent())throw new RemoteError('This playback session has ended.',409);};
    check();const current=await this.status();check();
    if(expectedTransport&&(current.uri!==previousURI||current.transport!==expectedTransport)){
      const error=new RemoteError('TV playback changed while preparing the stream.');
      error.preservePlayback=true;throw error;
    }
    if(previousURI&&current.uri&&current.uri!==previousURI&&current.uri!==uri)throw new RemoteError('Another video is now open on the TV.');
    if(['PLAYING','PAUSED_PLAYBACK','TRANSITIONING'].includes(current.transport)){
      await this.stopTransport(check);
    }

    const metadata='<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:sec="http://www.sec.co.kr/"><item id="movie" parentID="0" restricted="1"><dc:title>'+xmlEscape(title)+'</dc:title><upnp:class>object.item.videoItem</upnp:class><res duration="'+timeText(duration)+'" protocolInfo="http-get:*:video/mpeg:DLNA.ORG_OP=00;DLNA.ORG_CI=1">'+xmlEscape(uri)+'</res>'+(caption?'<sec:CaptionInfoEx sec:type="srt">'+xmlEscape(caption)+'</sec:CaptionInfoEx>':'')+'</item></DIDL-Lite>';
    check();onReady();check();
    try{await this.soap('SetAVTransportURI',{CurrentURI:uri,CurrentURIMetaData:metadata});}
    catch(error){
      check();if(!error.noReply)throw error;
      const status=await this.status();check();
      if(status.uri!==uri)throw error;
      if(status.transport==='PLAYING')return;
    }
    check();
    for(let attempt=0;attempt<8;attempt++){
      check();try{await this.soap('Play',{Speed:1});return;}catch(error){
        check();
        if(error.noReply){
          const status=await this.status();check();
          if(status.uri===uri&&status.transport==='PLAYING')return;
          throw error;
        }
        if(error.tvCode!=='701')throw error;
        const state=await this.status();check();if(state.transport==='PLAYING'&&(!state.uri||state.uri===uri))return;
        if(attempt===7)throw error;await new Promise(resolve=>setTimeout(resolve,250));
      }
    }
  }
  async status(){const t=await this.soap('GetTransportInfo'),p=await this.soap('GetPositionInfo');return {transport:xmlValue(t,'CurrentTransportState'),time:seconds(xmlValue(p,'RelTime')),uri:xmlValue(p,'TrackURI')};}
}
const idle=()=>({id:null,state:'idle',title:'',message:'',position:0,duration:0,subtitles:[],subtitleStatus:'unknown',subtitle:'off',subtitleDelay:0,busy:false,transitionError:''});
async function removeCaptions(directory){
  for(let attempt=0;attempt<6;attempt++){
    try{await fs.unlink(path.join(directory,'captions.srt')).catch(error=>{if(error.code!=='ENOENT')throw error;});await fs.rmdir(directory).catch(error=>{if(error.code!=='ENOENT')throw error;});return;}
    catch{await new Promise(resolve=>setTimeout(resolve,200));}
  }
}
// Predict starvation using continuous cached video at the TV playhead.
// A healthy short queue, a seek, or one noisy sample is not enough.
export function anticipate(previous,{position,ahead,now,risk,slowPolls}){
  const elapsed=previous?(now-previous.now)/1000:0;
  const advanced=position-previous?.position;
  const continuous=elapsed>0&&elapsed<=5&&advanced>0&&advanced<=elapsed+2;
  const falling=continuous&&previous.ahead-ahead>=advanced*.65;
  const drain=falling?previous.drain+advanced:0;
  const warning=ahead<=20&&(risk||drain>=4);
  const pause=warning&&(ahead<=4||ahead<=12&&(slowPolls>=1||drain>=4)||ahead<=15&&risk&&drain>=5);
  return {position,ahead,now,drain,warning,pause};
}
export class CastManager{
  constructor({store,port=48765,addresses=[],sourceFactory=()=>new MovieSource(),playerFactory=address=>new TVPlayer(address,{brand:store.data.profile?.brand}),adapter=address=>wakeTargets(address).map(t=>t.local).find(a=>addresses.includes(a)),spawnProcess=spawn,relayFactory=createMediaRelay,mediaKey=null,library=null,subtitleStore=null,journal=null,usage=null,catalog=null,history=null,episodeGuide=null,nextDelay=NEXT_DELAY}={}){
    this.usage=usage;this.catalog=catalog;this.speeds=history||new ProviderHistory();this.episodeGuide=episodeGuide;this.nextDelay=nextDelay;this.chain=0;
    Object.assign(this,{store,port,addresses,sourceFactory,playerFactory,adapter,spawnProcess,relayFactory,mediaKey,library,subtitleStore,journal});this.data=idle();this.connections=new Set();this.generation=0;
  }
  fork(){return new CastManager({...this,history:this.speeds});}
  delivery(){
    if(!this.meter)return null;
    const view=this.rendition||this.source;
    const sample=this.meter.sample(this.source);
    const rate=sample.measured?mediaRate(view,this.data.position):null;
    const ready=[...this.connections].at(-1)?.relay?.reserve?.seconds||0;
    const behind=rate>0&&sample.mbps<rate*.9&&ready<12;
    const ahead=view?.aheadSeconds;
    const low=Number.isFinite(ahead)&&ahead<(this.data.quality>720?18:10);
    const slow=this.data.state!=='paused'&&low&&(behind||sample.stalled||this.slowPolls>=2);
    return {...this.meter.usage(),mbps:sample.mbps??null,slow:Boolean(slow||this.data.state==='playing'&&this.forecast?.warning),stalled:Boolean(sample.stalled),behind};
  }
  snapshot(){const m=this.watch;const attempt=this.data.attempt;
    const reserve=[...this.connections].at(-1)?.relay?.reserve??this.warmRelay?.reserve;
    const stream=this.browserStream;
    const browser=stream?{mode:stream.upstream?'direct':stream.file?'file':stream.direct?'relay':'conversion',
      mediaBytes:stream.mediaBytes??null}:null;
    return {...this.data,...this.flow(),...(browser?{browser}:{}),delivery:stream?.upstream?null:this.delivery(),processedAhead:reserve?.seconds??null,processedBytes:reserve?.bytes??0,refill:this.refillStatus(),automatic:Boolean(this.autoServers),servers:this.race?.results,bufferAhead:(this.rendition||this.source)?.aheadSeconds??null,...(attempt?{attempt:{name:attempt.name,index:attempt.index,total:attempt.total,seconds:Math.floor((Date.now()-attempt.started)/1000)}}:{}),qualities:[...new Set([...(this.source?.qualities||[]),this.data.quality].filter(h=>Number.isInteger(h)&&h>0&&h<=2160))].sort((a,b)=>a-b),diagnostics:this.trace?.snapshot()||null,historyKey:m?.key||null,provider:m?.provider||null,requestedQuality:this.requestedQuality,artwork:m?{source:m.source,poster:Boolean(m.posterURL),episodeTitle:m.episodeTitle}:null,subtitleMedia:m?{id:m.id,type:m.type,title:m.title||this.data.title,year:m.year,season:m.season,episode:m.episode}:null,subtitles:this.data.subtitles.map(s=>({...s}))};}
  // Series flow and the sleep timer run here, not on the phone, so they
  // still work while the phone is locked.
  get autoNext(){return this.store?.data?.autoNext!==false;}
  flow(){
    const left=at=>Math.max(0,Math.ceil((at-Date.now())/1000));
    const sleep=this.sleep;
    return {autoNext:this.autoNext,
      ...(this.nextAt&&this.upcoming?{upNext:{...this.upcoming,seconds:left(this.nextAt)}}:{}),
      ...(sleep?{sleep:sleep.mode==='end'?{mode:'end'}:{mode:'time',seconds:left(sleep.at)}}:{})};
  }
  clearNext(){clearTimeout(this.nextTimer);this.nextTimer=null;this.nextAt=0;}
  findNext(media,id){
    this.upcoming=null;
    if(media?.type!=='tv'||!this.episodeGuide)return;
    void nextEpisode(media,this.episodeGuide).then(next=>{if(this.data.id===id)this.upcoming=next;},()=>{});
  }
  afterFinish(){
    if(this.data.state==='ended'){
      const follows=this.autoNext&&this.upcoming&&this.watch?.title&&this.chain<NEXT_LIMIT&&this.sleep?.mode!=='end';
      if(follows){
        this.nextAt=Date.now()+this.nextDelay;
        this.nextTimer=setTimeout(()=>this.startNext('auto'),this.nextDelay);
        this.nextTimer.unref?.();
        // Find the next stream during the countdown.
        if(this.autoServers)try{this.preparePreview({id:this.watch.id,type:'tv',season:this.upcoming.season,episode:this.upcoming.episode});}catch{}
      }else if(this.sleep)void this.fireSleep();
    }else if(this.data.state==='error'&&this.sleep){
      // Nobody chose an episode that started by itself, so nobody is there to retry it.
      if(this.data.follows)void this.fireSleep();else this.setSleep(null);
    }
  }
  startNext(actor){
    const next=this.upcoming,media=this.watch,waiting=this.nextAt>0;
    this.clearNext();
    if(!waiting||!next||!media||this.data.state!=='ended'||this.finishing)return;
    const target={type:'tv',id:media.id,season:next.season,episode:next.episode},pages=routes(target,this.catalog);
    const manual=!this.autoServers&&['cinejoy','movy','shuttletv','cinelite','bikiniflix','sweetfox'].includes(media.provider);
    const mode=this.data.qualityMode,quality=mode==='saver'?'saver':mode==='manual'?this.requestedQuality:this.preferredCeiling>720?'auto'+this.preferredCeiling:'auto';
    const {key,page,provider,episodeTitle,...details}=media;
    const previous=this.data.id,chain=actor==='auto'?this.chain+1:0;
    try{
      this.start({url:(manual?pages[media.provider]:pages.movy)(),quality,...(manual?{manual:true}:{}),
        media:{...details,season:next.season,episode:next.episode,episodeTitle:next.title}},
        {actor,library:this.sessionLibrary,screen:this.player?.browser?this.player:null,viewer:this.viewer});
      this.data.follows=previous;this.chain=chain;
    }catch(error){
      this.preparePreview(null);
      this.data={...this.data,message:error instanceof RemoteError?error.message:'The next episode could not start.'};
      if(this.sleep)void this.fireSleep();
    }
  }
  setSleep(choice){
    clearTimeout(this.sleepTimer);this.sleepTimer=null;this.sleep=null;
    if(!choice)return;
    if(choice.mode==='end'){this.sleep={mode:'end'};return;}
    const wait=choice.minutes*60000;
    this.sleep={mode:'time',at:Date.now()+wait};
    this.sleepTimer=setTimeout(()=>void this.fireSleep(),wait);
    this.sleepTimer.unref?.();
  }
  async fireSleep(){
    const tv=this.player&&!this.player.browser;
    this.setSleep(null);this.clearNext();this.preparePreview(null);
    if(this.active()){this.sleeping=true;try{await this.finish('stopped','Sleep timer stopped playback.');}finally{this.sleeping=false;}this.clearNext();this.preparePreview(null);}
    else if(this.data.id)this.data={...this.data,message:'Sleep timer ended.'};
    if(tv&&this.mediaKey)try{await this.mediaKey('KEY_POWEROFF');}catch{}
  }
  subtitleKey(){
    const prefix=this.viewer&&this.viewer!=='main'?this.viewer+':':'';
    return this.watch?.key?prefix+this.watch.key:'session:'+this.data.id;
  }
  requireSession(id){if(!this.active()||id!==this.data.id||!this.source)throw new RemoteError('This playback session has ended. Open the current movie again.',409);}
  syncSubtitles(){this.data.subtitles=this.source.subtitles.map(({id,label,origin='source',language='',release=''})=>({id,label,origin,language,release}));}
  addSubtitle(id,input){this.requireSession(id);if(!this.subtitleStore)throw new RemoteError('Subtitle storage is unavailable.',503);const track=this.subtitleStore.add(this.subtitleKey(),input);const saved=this.subtitleStore.get(this.subtitleKey()).tracks;this.source.subtitles=[...this.source.subtitles.filter(t=>!t.id.startsWith('ext-')),...saved];this.syncSubtitles();this.data.subtitleStatus='ready';return {id:track.id,label:track.label};}
  active(){return ['loading','buffering','playing','paused'].includes(this.data.state);}
  async availableQualities(input){
    this.preparePreview(null);
    const url=movieURL(input.url),media=watchMedia(input.media,url);
    if(!media)throw new RemoteError('Choose a catalog title to check video quality.');
    if(this.probe)throw new RemoteError('A quality check is already running. Try again shortly.',409);
    const source=this.sourceFactory(),abort=new AbortController();
    this.probe=abort;
    let timer;
    try{
      await Promise.race([source.open(url,{signal:abort.signal,catalog:this.catalog,inspectOnly:true,playlistWaitMs:30000}),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(new RemoteError('Quality check timed out. Use Auto or try another server.')),45000);})]);
      return {qualities:[...new Set([...(source.qualities||[]),source.quality].filter(h=>[360,480,720,1080,2160].includes(h)))].sort((a,b)=>a-b)};
    }finally{
      clearTimeout(timer);abort.abort();this.probe=null;await source.close().catch(()=>{});
    }
  }
  preparePreview(input){
    if(!input){this.preview?.close();this.preview=null;return;}
    if(this.probe||this.active()||this.finishing)return;
    const {id,type,season,episode}=input;
    if(!['movie','tv'].includes(type)||!['string','number'].includes(typeof id)||!/^\d{1,10}$/.test(String(id))||
       (type==='tv'&&(!Number.isInteger(season)||!Number.isInteger(episode))))throw new RemoteError('Invalid title preview.');
    const media=watchMedia({id,type},routes({id,type,season,episode}).shuttletv());
    if(!media)throw new RemoteError('Invalid title preview.');
    if(this.preview?.key===media.key&&!this.preview.closed)return;
    this.preview?.close();
    this.preview=new PlayerPreview(this,media);
  }
  start(input,{actor='client',localSource=null,library=this.library,screen=null,viewer='main'}={}){
    const url=localSource?null:movieURL(input.url),auto=!localSource&&(input.quality==null||['auto','auto1080','auto2160'].includes(input.quality)),saver=!localSource&&input.quality==='saver',quality=saver?360:auto?(input.media?.title||input.quality==='auto2160'||input.quality==='auto1080'?720:480):input.quality??480;
    if(![360,480,720,1080,2160].includes(quality))throw new RemoteError('Choose a supported video quality.');
    if(this.finishing||this.active())throw new RemoteError('Stop the current movie before opening another.',409);
    if(!screen&&!this.store.data.profile)throw new RemoteError('Connect a TV first.');
    const address=screen?.ip||this.store.data.profile.address,local=screen?'localhost':this.adapter(address);
    if(!local)throw new RemoteError('The remote server and TV need to be on the same home network.');
    const media=localSource?null:watchMedia(input.media,url),saved=media?library?.entries.get(media.key):null;
    if(media&&!media.posterURL&&saved?.media?.posterURL)media.posterURL=saved.media.posterURL;
    const retry=this.data.state==='error'&&media&&media.key===this.watch?.key;
    this.probe?.abort();this.clearNext();if(actor!=='auto')this.chain=0;
    this.viewer=viewer;this.forceRelay=false;this.forceRemux=false;this.watch=media;this.sessionLibrary=library;library?.begin(media);this.confirmed=null;this.freshCheckpoint=true;this.lastCheckpoint=0;this.checkpointFingerprint='';
    this.resume=input.restart?null:saved&&!saved.completed?saved:null;
    // A short lead-in can avoid reopening the exact segment a TV rejected.
    const lead=input.resumeLead??(retry?12:0);
    this.progressFloor=0;
    if(this.resume&&Number.isFinite(lead)&&lead>0){
      this.progressFloor=this.resume.position;
      this.resume={...this.resume,position:Math.max(0,this.resume.position-Math.min(15,lead))};
    }
    const id=randomBytes(12).toString('hex'),generation=++this.generation;
    const preview=media?.title&&input.manual!==true&&this.preview&&!this.preview.closed&&this.preview.key===media.key?this.preview.claim():null;
    if(!preview)this.preview?.close();
    this.preview=null;
    this.recoveries=0;this.slowPolls=0;this.nextAdapt=0;this.pauseAfterLoad=false;
    this.autoServers=Boolean(media?.title&&input.manual!==true&&!localSource);
    this.forecast=null;this.lowerJob=null;this.emergencyAfter=0;this.hold=null;this.nextHold=0;this.nextFallback=0;
    this.lastRefill=null;
    this.stableFrom=null;this.nextUpgrade=0;
    this.meter=localSource?null:new DeliveryMeter(undefined,this.usage);
    this.trace=new PlaybackTrace();this.transition=null;this.rendition=null;this.abort=new AbortController();this.race=media?.title&&input.manual!==true?new ProviderRace(this,media,quality,preview):null;this.source=this.race?null:localSource||this.sourceFactory();this.player=screen||this.playerFactory(address);this.address=address;this.local=local;
    if(this.source){this.meter?.attach(this.source,media?.provider);this.meter?.select(this.source);}
    this.data={...idle(),id,...(screen?{screen:{id:screen.id,name:screen.name}}:{}),qualityMode:saver?'saver':auto?'auto':'manual',deviceVideo:Boolean(localSource),state:'loading',message:'Opening video…',subtitleStatus:'loading',busy:true};
    this.preferredCeiling=input.quality==='auto2160'?2160:input.quality==='auto1080'?1080:720;
    this.recoveryStart=Boolean(media&&input.manual===true&&input.recover===true&&quality===720);
    this.policy=new QualityPolicy();this.adjusting=false;this.requestedQuality=quality;this.controlRequests=[];this.completedMediaBytes=0;this.lastDiagnosticWrite=0;this.auditControl('start',actor);this.findNext(media,id);
    // Only warm a previously selected source track, never an imported file or Off.
    const prefs=this.subtitleStore?.get(this.subtitleKey());
    this.startCaptionLabel=prefs?.selected==='off'||(prefs?.selected?.startsWith('ext-')&&prefs.selected!=='ext-current')
      ?null:prefs?.sourceLabel||this.resume?.subtitleLabel;
    this.job=this.prepare(url,generation,quality).catch(error=>this.fail(error,generation));
  }
  async prepare(url,generation,quality){
    if(this.race){
      this.data.message='Checking available servers…';
      await this.race.run();
    }else{
      const source=this.source,trace=this.trace,signal=this.abort.signal;
      await source.open(url,{
        tryDirect:this.player?.acceptsDirect===true,
        catalog:this.catalog,captionLabel:this.startCaptionLabel,autoCeiling:this.preferredCeiling,dataSaver:this.data.qualityMode==='saver',quality:this.recoveryStart?360:quality,position:this.resume?.position||0,signal,
        onTiming:e=>trace.sourcePhase(e),onDiagnostic:e=>trace.event(e),onFetch:e=>trace.fetched(e),
        onStage:message=>{if(!signal.aborted)this.data.message=message;},
        onSubtitles:()=>{if(!signal.aborted){this.syncSubtitles();this.data.subtitleStatus=source.subtitleStatus;}}
      });
    }
    if(generation!==this.generation)return;
    try{await this.startPrepared(generation,quality);}
    catch(error){
      if(generation!==this.generation||!await this.race?.replace())throw error;
      if(generation===this.generation)await this.startPrepared(generation,quality);
    }
    if(generation!==this.generation)return;
    this.timer=setInterval(()=>{void this.refresh(generation);},1500);this.timer.unref?.();
  }
  configureAuto(source){
    const levels=source.renditions;
    this.data.autoOptions=[1080,2160].filter(h=>levels?.has(h)&&levels.size>1);
    // Keep the preference across handoffs, even when this server has fewer levels.
    this.data.autoCeiling=this.data.autoOptions.filter(h=>h<=this.preferredCeiling).at(-1)??720;
    this.data.canAdapt=Boolean(levels?.has(720)&&(levels.has(480)||levels.has(360)));
    // Sparse ladders use the measured playback path, which checks actual heights.
    this.data.adaptive=Boolean(this.data.qualityMode==='auto'&&levels?.has(720)&&
      (this.data.autoCeiling>720||this.data.canAdapt));
  }
  async startPrepared(generation,quality){
    const source=this.source;
    if(this.recoveryStart){this.data.fellBack=source.quality<quality;this.data.qualityMode='auto';}
    this.configureAuto(source);
    const media=this.watch;
    const trace=this.trace;
    const preferences=this.subtitleStore?.get(this.subtitleKey());
    // A track carried between providers exists only for that session.
    // Resolve its language again after a restart instead of looking for a saved file.
    const storedTrack=preferences?.selected.startsWith('ext-')&&preferences.selected!=='ext-current';
    if((preferences?preferences.selected!=='off'&&!storedTrack:Boolean(this.resume?.subtitleLabel))){
      if(source.waitForCaption)await source.waitForCaption(preferences?.sourceLabel||this.resume?.subtitleLabel);
      else await source.subtitlesReady;
    }
    if(generation!==this.generation)return;
    if(preferences)source.subtitles.push(...preferences.tracks.filter(t=>!source.subtitles.some(s=>s.id===t.id)));
    Object.assign(this.data,{title:source.title,quality:source.quality||null,duration:source.playlist.duration,subtitleStatus:source.subtitles.length?'ready':source.subtitleStatus||'unavailable'});this.syncSubtitles();
    const position=this.resume?Math.min(this.resume.position,Math.max(0,this.data.duration-1)):0,track=this.resume?.subtitleLabel?source.subtitles.find(s=>s.label.toLowerCase()===this.resume.subtitleLabel.toLowerCase()):null;
    const selected=preferences?(preferences.selected==='off'?'off':source.subtitles.find(t=>storedTrack?t.id===preferences.selected:preferences.sourceLabel&&t.label===preferences.sourceLabel)?.id||track?.id||'off'):track?.id||'off';
    let initial=source;
    if(!this.race&&source.initialRatio>=0.9&&this.lowerQuality()){
      this.data.message='Preparing a lower quality for this connection…';
      try{initial=await this.prepareAutomaticQuality(this.lowerQuality(),position);}
      catch{/* Keep the validated original if a variant is unavailable. */}
      if(generation!==this.generation)return;
      if(initial!==source)trace.event({event:'quality-downshift'});
    }
    // A fast page load can win Auto despite slow or retried video segments.
    // Reuse the winning stream's cached reads, including on manual starts.
    const shakyShuttle=media?.provider==='shuttletv'&&
      (source.hadStartupRetry||source.initialRatio>=0.5||initial.initialRatio>=0.5);
    if(shakyShuttle||(!this.race&&(source.initialRatio>=0.5||initial.initialRatio>=0.5))){
      this.data.message='Building a playback buffer…';
      await this.buildReserve(initial,position,shakyShuttle?30:18);
      if(generation!==this.generation)return;
    }
    await this.loadAt(position,selected,generation,preferences?.delay||0,'start',initial);
    if(generation!==this.generation)return;
    if(generation!==this.generation)return;
    this.data.busy=false;this.startedAt=Date.now();
  }
  lowerQuality(){
    if(this.data.qualityMode!=='auto'||!this.source?.prepareQuality)return null;
    return this.snapshot().qualities.filter(q=>q<this.data.quality).at(-1);
  }
  upgradeTarget(pressure){
    const position=this.data.position;
    if(this.data.qualityMode!=='auto'||!this.data.quality||!this.source?.prepareQuality||!pressure||
       pressure.slow||this.delivery()?.behind||pressure.ahead<16||!this.connections.size||this.data.duration-position<60){
      this.stableFrom=null;return null;
    }
    // Count seconds actually played. Pauses, seeks and a full buffer on a
    // frozen receiver must never qualify as a sustained improvement.
    this.stableFrom??=position;
    if(position-this.stableFrom<45||Date.now()<this.nextUpgrade)return null;
    return this.snapshot().qualities.find(q=>q>this.data.quality&&q<=this.data.autoCeiling);
  }
  async prepareAutomaticQuality(quality,position){
    // A failing alternate must not block the controls through all source retries.
    let timer;
    try{
      return await Promise.race([this.source.prepareQuality(quality,position),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(new RemoteError('Quality preparation timed out.')),10000);})]);
    }finally{clearTimeout(timer);}
  }
  async buildReserve(source,position,seconds){
    if(!source.reserve)return;
    const index=Math.max(0,source.playlist.segments.findLastIndex(s=>s.start<=position));
    // A slow speculative request must not indefinitely delay the handoff.
    let timer;
    try{
      await Promise.race([source.reserve(index,seconds),new Promise(resolve=>{timer=setTimeout(resolve,8000);})]);
    }catch{/* loadAt still checks the required segments. */}
    finally{clearTimeout(timer);}
  }
  canRecover(){
    return this.recoveries===0||(this.recoveries<3&&this.data.position-this.recoveryFrom>=45);
  }
  async adapt(generation,recover,upgrade=null){
    const current=this.rendition,quality=upgrade||this.lowerQuality(),position=this.data.position;
    this.stableFrom=null;this.nextUpgrade=Date.now()+90000;
    if(!upgrade)this.nextAdapt=Date.now()+30000;
    this.slowPolls=0;
    if(recover)this.recoveries++;
    this.data.busy=true;
    this.data.message=recover?'Reconnecting video…':'Preparing '+quality+'p for this connection…';
    let next=current;
    try{
      if(quality){
        try{next=await this.prepareAutomaticQuality(quality,position);}
        catch{if(!recover)return;}
      }
      if(generation!==this.generation)return;
      // Only commit an upgrade if the candidate downloads with headroom.
      if(upgrade&&(!(next.initialRatio<0.6)||current.pressure(position).slow))return;
      const leadIn=Math.max(0,position-12);
      await this.buildReserve(next,recover?leadIn:position,recover?36:14);
      if(generation!==this.generation)return;
      const status=await this.player.status();
      if(generation!==this.generation||status.uri!==this.uri)return;
      // The stream can run dry while its replacement is downloading.
      if(!upgrade&&!recover&&status.transport==='STOPPED'&&this.canRecover()&&!this.connections.size&&
         this.disconnectedAt&&Date.now()-this.disconnectedAt<20000){
        recover=true;this.recoveries++;
      }
      if(status.transport!==(recover?'STOPPED':'PLAYING'))return;
      const at=recover?leadIn:Number.isFinite(status.time)?this.offset+status.time:position;
      if(at>=next.playlist.duration-8)return;
      if(upgrade){
        if(!this.connections.size||current.pressure(at).ahead<12||!(next.pressure?.(at).ahead>=10))return;
      }else if(!recover&&current.pressure(at).ahead>=16)return;
      if(next!==current)this.trace.event({event:upgrade?'quality-upshift':'quality-downshift'});
      if(recover)this.trace.event({event:'stream-recovery'});
      await this.loadAt(at,this.data.subtitle,generation,this.data.subtitleDelay||0,recover?'recovery':'adaptive',next);
    }catch(error){
      if(generation===this.generation&&!error.preservePlayback&&this.data.state==='buffering')await this.fail(error,generation);
    }finally{
      if(generation===this.generation){
        this.data.busy=false;
        if(this.data.state==='playing')this.data.message='';
      }
    }
  }
  async checkPrint(source,kind){
    if(source.sourcePrint!=='camera'||this.acceptedPrint===this.data.id)return;
    if(kind!=='start')throw new RemoteError('CAM detected. Choose a different server to avoid a camera recording.');
    const session=this.data,signal=this.abort.signal;
    signal.throwIfAborted();
    session.camWarning=true;
    session.message='CAM detected. Picture and sound may be poor.';
    try{
      await new Promise((resolve,reject)=>{
        const cancel=()=>reject(new RemoteError('Camera recording declined. Try another server.'));
        const timer=setTimeout(cancel,90000);
        const cleanup=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);};
        this.printPrompt={session,resolve,cleanup};
        signal.addEventListener('abort',cancel,{once:true});
      });
      signal.throwIfAborted();
      this.acceptedPrint=session.id;
    }finally{
      if(this.printPrompt?.session===session){this.printPrompt.cleanup();this.printPrompt=null;}
      delete session.camWarning;
    }
  }
  async loadAt(position,subtitle,generation=this.generation,delay=this.data.subtitleDelay||0,kind='start',source=this.rendition||this.source,trace=this.trace){
    if(source.sourcePrint==='camera')await this.checkPrint(source,kind);
    const row=trace?.begin(kind),transitionStarted=performance.now();let phaseStarted=transitionStarted;
    const phase=name=>{const now=performance.now();trace?.phase(row,name,now-phaseStarted);phaseStarted=now;};
    const previousURI=this.uri,previousState=this.data.state,previousPosition=this.data.position;
    const index=Math.max(0,source.playlist.segments.findLastIndex(s=>s.start<=position));
    const offset=source.playlist.segments[index].start,token=randomBytes(24).toString('hex');
    const uri='http://'+this.local+':'+this.port+'/media/'+token+'/video.ts';
    let directory=null,captionText=null,committed=false,relay=null;
    Object.assign(this.data,{state:'buffering',message:'Preparing video…',position:offset,transitionError:''});
    // Keep the active token, encoder and TCP connection alive during all preparation.
    try{
      // Start with a continuous runway for the receiver. Keep short seeks responsive.
      const handoff=this.player.browser&&this.player.acceptsDirect&&!this.forceRelay&&!this.forceRemux&&
        (!subtitle||subtitle==='off')&&canHandoff(source);
      if(handoff){
        // The receiver buffers the media. Only the init record was needed here.
      }else if(kind==='start'&&source.earlyIndex===index&&source.fastStartReady(index,0)){
        source.earlyIndex=null;
      }else if((kind==='start'||kind==='adaptive'||kind==='server')&&source.prime)await source.prime(index);
      else await source.buffer(index,2);
      phase('bufferMs');
      if(generation!==this.generation)return;
      const track=source.subtitles.find(s=>s.id===subtitle);captionText=track?vttToSrt(track.text,offset,delay):null;
      if(!captionText?.trim())captionText=null;
      if(captionText){
        directory=await fs.mkdtemp(path.join(os.tmpdir(),'tv-remote-captions-'));
        await fs.writeFile(path.join(directory,'captions.srt'),captionText,{mode:0o600});
      }
      const direct=this.player.browser&&!captionText&&!this.forceRemux&&directBrowserStream(source,index,handoff);
      relay=direct||this.relayFactory({source,index,offset,subtitleDirectory:directory,spawnProcess:this.spawnProcess,onDiagnostic:e=>trace?.event(e)});this.preparingRelay=relay;
      await relay.ready;
      phase('converterMs');
      if(generation!==this.generation){relay.close();return;}
      if(relay.closed)throw new RemoteError('The replacement converter stopped before the video was ready.');
    }catch(error){
      relay?.close();if(this.preparingRelay===relay)this.preparingRelay=null;
      if(directory){await removeCaptions(directory);directory=null;}
      if(generation===this.generation&&previousURI&&kind!=='recovery'){
        Object.assign(this.data,{state:previousState,position:previousPosition,message:'',transitionError:'Could not prepare that change. Your current video was kept '+(previousState==='paused'?'paused.':'playing.')+' Try again.'});
        error.preservePlayback=true;
      }
      throw error;
    }
    try{
      if(generation!==this.generation)return;
      const expectedTransport=kind==='adaptive'?'PLAYING':kind==='recovery'?'STOPPED':(kind==='failover'||kind==='refill')?'PAUSED_PLAYBACK':kind==='server'?(previousState==='paused'?'PAUSED_PLAYBACK':'PLAYING'):undefined;
      await this.player.load({uri,upstream:relay.upstream===true,fileOffset:relay.file?offset:null,title:this.data.title,duration:this.data.duration-offset,caption:null,previousURI,expectedTransport,isCurrent:()=>generation===this.generation,onReady:()=>{
        if(generation!==this.generation)throw new RemoteError('This playback session has ended.',409);
        if(relay.closed)throw new RemoteError('The replacement converter stopped before the video was ready.');
        // TVPlayer invokes this only after the receiver has confirmed STOPPED.
        this.stopStreams();
        if(kind==='failover'){
          const previous=this.source;this.race?.close();this.race=null;this.policy=new QualityPolicy();
          this.source=source;this.meter?.select(source);this.watch=this.hold.media;this.hold.candidate=null;
          this.data.playbackProvider=this.watch.provider;
          this.configureAuto(source);
          this.progressFloor=Math.max(this.progressFloor,previousPosition);
          this.trace.event({event:'alternate-server'});void previous.close().catch(()=>{});
        }
        this.clearHold();
        this.disconnectedAt=0;this.starvedAt=0;this.rejectedAt=0;this.slowPolls=0;this.stableFrom=null;
        if(kind==='recovery')this.progressFloor=Math.max(this.progressFloor,previousPosition);
        if(kind==='seek')this.progressFloor=0;
        if(kind==='recovery'||kind==='seek')this.recoveryFrom=offset;
        if(kind==='quality')this.data.qualityMode='manual';
        Object.assign(this,{token,index,offset,uri,captionText,subtitleDirectory:directory,warmRelay:relay,rendition:source});Object.assign(this.data,{quality:source.quality||this.data.quality,duration:source.playlist.duration});if(kind==='quality')this.requestedQuality=source.quality;if(this.preparingRelay===relay)this.preparingRelay=null;committed=true;
      }});
      if(generation!==this.generation)return;
      if(this.player.browser){
        const stream=relay.direct?relay:await browserStream(relay,this.player);
        if(generation!==this.generation){stream.close();return;}
        this.browserStream=stream;this.directWaiting=0;
        this.connections.add({relay,res:{destroy:()=>stream.close()}});
      }
      phase('handoffMs');this.transition={row,started:transitionStarted,trace};
      this.data.subtitle=subtitle;this.data.subtitleDelay=delay;this.startedAt=Date.now();this.data.message=kind==='recovery'?'Resuming a few seconds earlier…':this.player.browser?'Waiting for '+this.player.name+'…':'Waiting for the TV player…';
      if(this.subtitleStore)try{this.subtitleStore.select(this.subtitleKey(),subtitle,delay,this.source.subtitles.find(t=>t.id===subtitle)?.label||'');this.data.subtitleWarning='';}catch{this.data.subtitleWarning='Subtitles were applied, but the choice could not be saved for next time.';}
    }catch(error){
      if(error.preservePlayback&&!committed&&generation===this.generation){
        Object.assign(this.data,{state:previousState,position:previousPosition,message:''});
      }
      throw error;
    }finally{
      if(!committed)relay?.close();if(this.preparingRelay===relay)this.preparingRelay=null;
      if(!committed&&directory)await removeCaptions(directory);
    }
  }
  async playback(action,generation=this.generation){
    const player=this.player,expected=action==='pause'?'PAUSED_PLAYBACK':'PLAYING';
    if(this.mediaKey&&!player.browser)await this.mediaKey(action==='pause'?'KEY_PAUSE':'KEY_PLAY');
    else await player.soap(action==='pause'?'Pause':'Play',action==='play'?{Speed:1}:{});
    for(let attempt=0;attempt<(player.browser?32:5);attempt++){
      if(generation!==this.generation)throw new RemoteError('This playback session has ended.',409);
      const result=await player.status();
      if(generation!==this.generation)throw new RemoteError('This playback session has ended.',409);
      if(result.transport===expected)return result;
      await new Promise(resolve=>setTimeout(resolve,150));
    }
    throw new RemoteError('The TV has not confirmed this action. Try again.');
  }
  considerQuality(generation){
    const policy=this.policy;
    if(!this.data.adaptive||this.adjusting||!policy)return;
    const quality=this.data.quality,now=Date.now(),source=this.rendition||this.source;
    const target=policy.sample({now,quality,behind:this.data.qualityMode==='auto'&&this.delivery()?.behind,position:this.data.position,ceiling:this.data.autoCeiling,has1080:this.data.autoOptions?.includes(1080),
      lower:this.source.renditions?.has(480)?480:this.source.renditions?.has(360)?360:null,ahead:source.aheadSeconds,
      retries:this.trace.fetches.retries,playing:this.data.state==='playing',
      remaining:this.data.duration-this.data.position});
    if(!target||(target>quality&&now<this.nextUpgrade))return;
    const slow=policy.slow;
    policy.attempted(now,target);
    const token=this.uri,retries=this.trace.fetches.retries;
    const current=()=>generation===this.generation&&this.uri===token&&this.data.adaptive&&
      (target<=quality||Date.now()>=this.nextUpgrade)&&
      !this.data.busy&&this.data.state==='playing'&&policy===this.policy;
    // Probe the replacement in the background. Leave the active connection
    // and controls alone unless there is enough playable data to switch.
    this.adjusting=true;
    void (async()=>{
      const position=this.data.position;
      const next=await this.source.prepareQuality(target,position);
      if(!current())return;
      const index=Math.max(0,next.playlist.segments.findLastIndex(s=>s.start<=position));
      await next.prime(index,22);
      if(!current())return;
      if(target>quality&&(Date.now()-now>10000||this.trace.fetches.retries!==retries||source.aheadSeconds<20))return;
      if(!slow&&target<quality&&source.aheadSeconds>=(quality>720?24:16))return;
      const status=await this.player.status();
      if(!current()||status.transport!=='PLAYING'||status.uri!==token||!Number.isFinite(status.time))return;
      const resume=this.offset+status.time;
      if(Math.abs(resume-position)>14)return;
      this.data.busy=true;
      try{
        await this.loadAt(resume,this.data.subtitle,generation,this.data.subtitleDelay||0,'adaptive',next);
        if(generation===this.generation)this.data.fellBack=target<720;
      }catch(error){
        if(!error.preservePlayback)await this.fail(error,generation);
      }finally{if(generation===this.generation)this.data.busy=false;}
    })().catch(()=>{/* A failed background probe leaves the current stream intact. */})
      .finally(()=>{if(generation===this.generation)this.adjusting=false;});
  }
  startupFailed(result){
    if(!this.race?.backup||result.transport!=='STOPPED'||this.connections.size)return false;
    const opening=this.data.state==='buffering';
    if(opening&&Date.now()-this.startedAt<8000)return false;
    if(!opening&&(this.data.state!=='playing'||this.data.position>=this.data.duration-8))return false;
    const {events,fetches}=this.trace.snapshot();
    return fetches.failures>0||events.some(e=>['converter-failed','converter-exit','invalid-media','invalid-timestamps','source-pipe-failed','source-http-failed','media-rejected-range'].includes(e.event))||
      events.filter(e=>e.event==='media-disconnected').length>=2;
  }
  refillStatus(){
    const hold=this.hold;
    if(!hold||this.data.state!=='paused')return null;
    const ahead=this.rendition.pressure(hold.position).ahead;
    const target=Math.max(1,Math.min(hold.target??20,this.data.duration-hold.position-.1));
    return {ahead:Math.max(0,Math.min(target,ahead)),target};
  }
  // A prepared rendition stays on the current provider. Never commit after
  // a seek, a user pause, a different TV input or a recovered original.
  prepareLower(position){
    const height=this.lowerQuality();
    if(!height||this.lowerJob||this.adjusting||Date.now()<this.nextAdapt)return;
    const token=this.uri,source=this.source;
    const task=this.lowerJob={token,height,position};
    this.nextAdapt=Date.now()+30000;
    void (async()=>{
      try{
        const next=await this.prepareAutomaticQuality(height,position);
        if(this.lowerJob!==task||token!==this.uri)return;
        await this.buildReserve(next,position,25);
        if(this.lowerJob===task&&source===this.source&&token===this.uri)task.next=next;
      }catch{ /* Leave the original stream connected. */ }
      finally{if(!task.next&&this.lowerJob===task)this.lowerJob=null;}
    })();
  }
  fallbackRoutes(){
    if(!this.autoServers||!this.watch)return [];
    const pages=routes(this.watch,this.catalog);
    return automaticOrder(this.watch,this.speeds).filter(name=>name!==this.watch.provider)

      .map(name=>pages[name]());
  }
  clearHold(){
    const hold=this.hold;this.hold=null;this.lowerJob=null;this.forecast=null;
    if(hold?.candidate)void hold.candidate.close().catch(()=>{});
    if(hold?.view)hold.view.refilling=false;
    if(hold)this.data.message='';
  }
  async pauseForBuffer(generation){
    this.data.busy=true;this.nextHold=Date.now()+30000;
    try{
      const paused=await this.playback('pause',generation);
      if(generation!==this.generation||paused.uri!==this.uri)return;
      if(Number.isFinite(paused.time))this.data.position=this.offset+paused.time;
      const position=this.data.position;
      // A 20s reserve gives only 5-8s of headroom above the next pause.
      // Repeated drains on this stream need a longer runway, even if the
      // previous pause ended before the quality check had time to run.
      const previous=this.lastRefill;
      const repeated=previous?.uri===this.uri&&position>=previous.position&&position-previous.position<60;
      const earlyDrain=this.watch?.provider==='shuttletv'||this.forecast?.ahead>12;
      const target=repeated?36:earlyDrain?30:20;
      this.hold={started:Date.now(),position,pages:this.fallbackRoutes(),view:this.rendition,target,repeated};
      this.stableFrom=null;
      this.nextUpgrade=Math.max(this.nextUpgrade||0,Date.now()+90000);
      this.rendition.refilling=true;
      if(this.watch?.provider)this.speeds.stall(this.watch.type,this.watch.provider);
      Object.assign(this.data,{state:'paused',message:'Buffering video…',transitionError:''});
      this.trace.event({event:'buffer-pause'});this.recordDiagnostics('buffer-pause',true);this.observeProgress(true);
      void this.buildReserve(this.rendition,position,Math.max(30,target+6)).catch(()=>{});
      if(repeated&&!this.lowerJob){
        this.nextAdapt=0;
        this.hold.triedLower=true;
        this.prepareLower(position);
      }
    }catch{ /* A receiver without Pause support keeps the original stream. */ }
    finally{if(generation===this.generation)this.data.busy=false;}
  }
  async prepareFallback(hold){
    const page=hold.pages.shift(),trace=this.trace,quality=this.data.quality||this.requestedQuality;
    this.nextFallback=Date.now()+6000;
    const candidate=hold.candidate=this.sourceFactory();
    try{
      hold.media=watchMedia(this.watch,page);
      if(!hold.media||hold.media.key!==this.watch.key)return;
      this.meter?.attach(candidate,hold.media.provider);
      await candidate.open(page,{signal:this.abort.signal,catalog:this.catalog,position:hold.position,dataSaver:this.data.qualityMode==='saver',quality:this.data.qualityMode==='saver'?360:quality||480,keepTracks:true,
        playlistWaitMs:22000,onFetch:e=>trace.fetched(e),onDiagnostic:e=>trace.event(e)});
      if(this.hold!==hold||!Number.isFinite(candidate.playlist.duration)||Math.abs(candidate.playlist.duration-this.data.duration)>3||
         (this.data.qualityMode==='manual'&&quality!==candidate.quality))return;
      await this.buildReserve(candidate,hold.position,25);
      if(this.hold===hold&&candidate.pressure(hold.position).ahead>=Math.min(20,this.data.duration-hold.position-.1))hold.ready=true;
    }catch{ /* Keep the original connection when the alternate is unavailable. */ }
    finally{
      if(!hold.ready&&hold.candidate===candidate){
        hold.candidate=null;await candidate.close().catch(()=>{});
      }
    }
  }
  async refill(generation,result){
    const hold=this.hold,elapsed=Date.now()-hold.started;
    if(result.uri!==this.uri||result.transport!=='PAUSED_PLAYBACK'){
      this.clearHold();return;
    }
    const {ahead,target}=this.refillStatus();
    // A high-bitrate stream may hit the byte cap before the extended target.
    // Keep the original minimum as an escape if no alternative is ready.
    const readyMinimum=Math.min(20,target);
    const task=this.lowerJob,lower=task?.next;
    const readyLower=lower&&task.token===this.uri&&this.data.qualityMode==='auto'&&
      lower.pressure?.(hold.position).ahead>=readyMinimum;
    const limited=elapsed>=12000&&ahead>=readyMinimum&&!hold.ready&&!readyLower;
    if((ahead>=target||limited)&&this.connections.size){
      this.data.busy=true;
      try{
        const playing=await this.playback('play',generation);
        if(generation!==this.generation||playing.uri!==this.uri)return;
        this.lastRefill={uri:this.uri,position:hold.position};
        this.clearHold();this.data.state='playing';this.nextHold=Date.now()+5000;
        this.slowPolls=0;this.trace.event({event:'buffer-resume'});
      }catch{
        if(generation===this.generation){this.clearHold();this.data.transitionError='Video buffered. Press Play to resume.';}
      }finally{if(generation===this.generation)this.data.busy=false;}
      return;
    }
    if(elapsed>=3000&&!task&&!hold.triedLower){
      hold.triedLower=true;
      this.prepareLower(hold.position);
    }
    if(readyLower||(!this.connections.size&&ahead>=readyMinimum&&elapsed>=3000)){
      this.data.busy=true;
      this.lowerJob=null;
      try{
        await this.loadAt(hold.position,this.data.subtitle,generation,this.data.subtitleDelay||0,'refill',readyLower?lower:this.rendition);
        if(readyLower&&generation===this.generation){
          this.data.fellBack=true;this.policy?.reset();this.nextUpgrade=Date.now()+90000;
          this.trace.event({event:'quality-downshift'});
        }
      }catch(error){
        if(generation===this.generation&&!error.preservePlayback)await this.fail(error,generation);
      }finally{if(generation===this.generation)this.data.busy=false;}
      return;
    }
    if(elapsed>=6000&&(!this.lowerJob||elapsed>=15000)&&hold.pages.length&&!hold.candidate&&Date.now()>=this.nextFallback){
      void this.prepareFallback(hold).catch(()=>{});
    }
    if(hold.ready){
      const next=hold.candidate;
      this.data.busy=true;
      try{
        // Keep the original tracks and IDs, including locally imported subtitles.
        next.subtitles=this.source.subtitles.slice();
        await this.loadAt(hold.position,this.data.subtitle,generation,this.data.subtitleDelay||0,'failover',next);
      }catch(error){
        if(generation===this.generation){
          this.clearHold();
          if(!error.preservePlayback)await this.fail(error,generation);
        }
      }finally{if(generation===this.generation)this.data.busy=false;}
      return;
    }
    if(elapsed>95000){
      this.clearHold();this.data.transitionError='The video source is still slow. Press Play to retry or choose another server.';
    }else this.data.message=hold.candidate?'Checking another server…':this.lowerJob?'Preparing lower quality…':'Buffering video…';
  }
  async refresh(generation=this.generation){
    if(this.refreshing||this.data.busy||generation!==this.generation||!this.active())return;
    this.refreshing=true;
    try{
      const result=await this.player.status();if(generation!==this.generation||this.data.busy)return;
      if(this.player.browser){
        if(result.transport==='OFFLINE'&&this.player.reconnecting){
          this.saveProgress();
          this.directWaiting=0;
          return;
        }
        if(result.transport==='ENDED'){this.data.position=this.data.duration;await this.finish('ended','Movie finished.',false);return;}
        const direct=this.browserStream?.upstream;
        if(direct&&result.transport==='TRANSITIONING')this.directWaiting||=Date.now();
        else this.directWaiting=0;
        const timedOut=direct&&this.directWaiting&&Date.now()-this.directWaiting>=12000;
        if((result.transport==='ERROR'||timedOut)&&this.browserStream?.direct&&!this.forceRemux){
          if(direct)this.forceRelay=true;
          else this.forceRemux=true;
          this.data.busy=true;
          try{await this.loadAt(this.data.position,this.data.subtitle,generation,this.data.subtitleDelay||0,'recovery');}
          catch(error){await this.fail(error,generation);}
          finally{if(generation===this.generation)this.data.busy=false;}
          return;
        }
        if(result.transport==='OFFLINE'||result.transport==='ERROR'||this.browserStream?.failed){
          await this.finish('error',result.transport==='OFFLINE'?'Screen disconnected. Reopen the receiver and resume.':'This browser could not play the video. Try another quality.',false);return;
        }
      }
      if(result.uri&&result.uri!==this.uri){await this.finish('stopped','Playback ended on the TV.',false);return;}
      if(!this.race?.backup&&this.data.state==='buffering'&&this.rejectedAt&&!this.connections.size){
        if(Date.now()-this.rejectedAt>=5000)await this.finish('error','The TV closed the video before playback started. Try Resume or choose another server.',false);
        return;
      }
      if(result.transport==='PLAYING'&&this.pauseAfterLoad){this.pauseAfterLoad=false;const paused=await this.playback('pause',generation);if(generation===this.generation){this.data.state='paused';if(paused.time!==null)this.data.position=this.offset+paused.time;this.observeProgress(true);}return;}
      if(result.transport==='PLAYING'||result.transport==='PAUSED_PLAYBACK'){
        if(result.transport==='PLAYING'&&result.time>=1)this.race?.recordStart?.();
        // PLAYING may be reported after only the first few packets.
        if(result.time>=25||result.transport==='PAUSED_PLAYBACK'||Date.now()-this.startedAt>=60000)this.race?.confirm();
        if(this.transition){const t=this.transition;t.trace?.phase(t.row,'confirmedMs',performance.now()-t.started);this.transition=null;}
        this.data.state=result.transport==='PLAYING'?'playing':'paused';this.data.message='';
        if(result.time!==null)this.data.position=Math.min(this.data.duration,this.offset+result.time);
        this.lastHealthy=Date.now();this.observeProgress();this.recordDiagnostics('status');
        if(this.browserStream?.upstream)return;
        if(this.hold){await this.refill(generation,result);return;}
        const pressure=this.data.state==='playing'?this.rendition?.pressure?.(this.data.position):null;
        const managed=this.data.adaptive;
        const measured=pressure&&this.delivery();
        const ahead=Math.max(pressure?.ahead??0,[...this.connections].at(-1)?.relay?.reserve?.seconds||0);
        const risk=Boolean(pressure?.slow||measured?.behind||measured?.stalled||[...this.connections].at(-1)?.relay?.repairing);
        this.forecast=pressure&&Number.isFinite(ahead)?anticipate(this.forecast,{
          position:this.data.position,ahead,now:Date.now(),risk,slowPolls:this.slowPolls
        }):null;
        const slow=this.forecast?.warning;
        const upgrade=managed?null:this.upgradeTarget(pressure);
        this.slowPolls=slow?this.slowPolls+1:0;
        if(slow){
          this.starvedAt=Date.now();
          this.rendition.lookahead=Math.max(this.rendition.lookahead||0,120);
          const remaining=this.data.duration-this.data.position;
          const connected=this.connections.size&&result.uri===this.uri;
          if(connected&&remaining>ahead+3&&this.forecast.pause&&
              (Date.now()>=this.nextHold||ahead<=4&&Date.now()>=this.emergencyAfter)){
            this.emergencyAfter=Date.now()+6000;
            await this.pauseForBuffer(generation);
          }else if(connected&&remaining>30&&ahead>12&&ahead<=20&&this.slowPolls>=2){
            this.prepareLower(this.data.position);
          }
        }else if(upgrade&&result.uri===this.uri){
          this.job=this.adapt(generation,false,upgrade);await this.job;
        }
        if(!this.hold&&this.lowerJob&&(ahead>=20||this.lowerJob.token!==this.uri||
            Math.abs(this.data.position-this.lowerJob.position)>24))this.lowerJob=null;
        if(managed&&!slow&&!this.lowerJob&&!this.hold&&this.data.state==='playing')this.considerQuality(generation);
      }else if(this.startupFailed(result)){
        const position=this.data.position,duration=this.data.duration;
        const subtitleLabel=this.data.subtitles.find(s=>s.id===this.data.subtitle)?.label;
        this.data.busy=true;this.data.message='Trying the backup stream…';
        try{
          if(await this.race.replace(duration)&&generation===this.generation){
            this.resume={position,duration,subtitleLabel};
            this.rendition=null;this.policy.reset();
            await this.startPrepared(generation,this.requestedQuality);
          }else if(generation===this.generation)await this.finish('error','The TV stopped playback. Try again.',false);
        }catch(error){await this.fail(error,generation);}
        finally{if(generation===this.generation)this.data.busy=false;}
      }else if(result.transport==='STOPPED'&&this.data.state!=='buffering'){
        const interrupted=this.data.state==='playing'||Boolean(this.hold);
        this.clearHold();
        // A normal Stop, an external input change, and the TV's short initial
        // probe are not reasons to restart playback.
        if(interrupted&&result.uri===this.uri&&this.canRecover()&&
           this.data.duration-this.data.position>10&&!this.connections.size&&
           Date.now()-this.disconnectedAt<10000&&Date.now()-this.starvedAt<12000){
          this.job=this.adapt(generation,true);await this.job;return;
        }
        const ended=this.data.position>=this.data.duration-8;await this.finish(ended?'ended':'error',ended?'Movie finished.':'The TV stopped playback. Try again.',false);
      }else if(Date.now()-this.startedAt>45000){throw new RemoteError('The TV did not start this movie. Stop playback and try again.');}
    }catch(error){const deadline=this.data.state==='buffering'?45000:15000;if(generation===this.generation&&Date.now()-Math.max(this.lastHealthy||0,this.startedAt)>deadline)await this.fail(error,generation);}
    finally{this.refreshing=false;}
  }
  async switchServer(provider,generation,current){
    const old=this.source,oldAbort=this.abort,oldUri=this.uri;
    const source=this.sourceFactory(),controller=new AbortController(),signal=controller.signal;
    this.meter?.attach(source,provider);
    const cancel=()=>controller.abort();
    oldAbort.signal.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(cancel,65000);
    const trace=new PlaybackTrace(),paused=this.data.state==='paused';
    const position=status=>Number.isFinite(status.time)?this.offset+status.time:this.data.position;
    let committed=false;
    try{
      const url=await routes(this.watch,this.catalog)[provider](signal);
      signal.throwIfAborted();
      const media=watchMedia(this.watch,url);
      if(media?.key!==this.watch.key||media.provider!==provider)throw Error('Wrong episode');
      await source.open(url,{
        tryDirect:this.player?.acceptsDirect===true,
        catalog:this.catalog,signal,position:position(current),autoCeiling:this.preferredCeiling,dataSaver:this.data.qualityMode==='saver',quality:this.data.qualityMode==='saver'?360:this.data.adaptive?720:this.data.quality,
        onTiming:e=>trace.sourcePhase(e),onDiagnostic:e=>trace.event(e),onFetch:e=>trace.fetched(e),
        onSubtitles:()=>{if(this.source===source&&!signal.aborted){this.syncSubtitles();this.data.subtitleStatus=source.subtitleStatus;}}
      });
      signal.throwIfAborted();
      if(!source.playlist?.duration||Math.abs(source.playlist.duration-this.data.duration)>Math.max(12,this.data.duration*.01))
        throw Error('Different cut');
      const status=async()=>{
        const result=await this.player.status();
        signal.throwIfAborted();
        if(generation!==this.generation||result.uri!==oldUri||!['PLAYING','PAUSED_PLAYBACK'].includes(result.transport))
          throw Error('Receiver changed');
        return result;
      };
      const start=position(await status());
      if(!canHandoff(source))await source.prime(Math.max(0,source.playlist.segments.findLastIndex(s=>s.start<=start)));
      const latest=await status();
      clearTimeout(timer);
      const track=old.subtitles.find(t=>t.id===this.data.subtitle);
      const carried=old.subtitles.filter(t=>t.id.startsWith('ext-'));
      if(track&&!track.id.startsWith('ext-'))carried.push({...track,id:'ext-current'});
      source.subtitles.push(...carried);
      const subtitle=track&&!track.id.startsWith('ext-')?'ext-current':this.data.subtitle;
      await this.loadAt(Math.min(position(latest),source.playlist.duration-1),subtitle,generation,this.data.subtitleDelay||0,'server',source,trace);
      if(generation!==this.generation)return;
      committed=true;
      oldAbort.signal.removeEventListener('abort',cancel);
      this.abort=controller;this.source=source;this.meter?.select(source);this.watch=media;this.autoServers=false;this.trace=trace;this.race=null;
      this.pauseAfterLoad=paused;this.policy=new QualityPolicy();
      this.configureAuto(source);
      this.data.fellBack=this.data.quality<this.requestedQuality;
      this.data.subtitleStatus=source.subtitles.length?'ready':source.subtitleStatus;
      this.syncSubtitles();this.confirmed=null;this.lastCheckpoint=0;
      oldAbort.abort();void Promise.resolve(old.close()).catch(()=>{});
    }catch(error){
      if(generation!==this.generation)return;
      if(this.uri!==oldUri)return this.fail(error,generation);
      this.data.state=paused?'paused':'playing';this.data.message='';
      this.data.transitionError='Could not switch servers. Try another server.';
    }finally{
      clearTimeout(timer);oldAbort.signal.removeEventListener('abort',cancel);
      if(!committed){cancel();await Promise.resolve(source.close()).catch(()=>{});}
    }
  }
  async moveTo(id,screen){
    this.requireSession(id);
    if(this.data.busy||!['playing','paused'].includes(this.data.state))throw new RemoteError('Wait for playback to be ready.',409);
    const previous=this.player,generation=this.generation,paused=this.data.state==='paused';
    if(previous===screen||(!screen&&!previous.browser))return;
    const address=screen?.ip||this.store.data.profile?.address;
    const local=screen?'localhost':address&&this.adapter(address);
    if(!local)throw new RemoteError('Connect your TV first.');
    this.data.busy=true;
    let moved=false;
    try{
      const status=await previous.status();
      if(generation!==this.generation||status.uri!==this.uri)throw new RemoteError('The video has changed.',409);
      const position=Number.isFinite(status.time)?this.offset+status.time:this.data.position;
      this.saveProgress(true);
      await previous.stopTransport();
      if(generation!==this.generation)return;
      moved=true;this.clearHold();this.stopStreams();this.uri=null;this.token=null;
      this.player=screen||this.playerFactory(address);this.address=address;this.local=local;
      if(screen)this.data.screen={id:screen.id,name:screen.name};else delete this.data.screen;
      this.pauseAfterLoad=paused;
      this.job=this.loadAt(position,this.data.subtitle,generation,this.data.subtitleDelay||0,'seek')
        .catch(error=>this.fail(error,generation)).finally(()=>{if(generation===this.generation)this.data.busy=false;});
    }finally{if(!moved&&generation===this.generation)this.data.busy=false;}
  }
  async control(input,{actor='client'}={}){
    if(typeof input.id!=='string'||input.id!==this.data.id)throw new RemoteError('This playback session has ended. Open Play on TV again.',409);
    if(input.action==='acceptCam'&&this.printPrompt?.session===this.data){this.printPrompt.resolve();return;}
    if(['stop','pause','play','seek','subtitle','quality','server'].includes(input.action)){this.chain=0;this.auditControl(input.action,actor);}
    if(input.action==='stop'){await this.finish('stopped','Playback stopped.');return;}
    if(['next','cancelNext','autoNext','sleep'].includes(input.action)){
      this.chain=0;
      if(input.action==='next'){
        if(!this.nextAt)throw new RemoteError('The next episode is no longer queued.',409);
        this.startNext(actor);
      }else if(input.action==='cancelNext'){this.clearNext();this.preparePreview(null);}
      else if(input.action==='autoNext'){
        if(typeof input.enabled!=='boolean')throw new RemoteError('Choose whether the next episode plays automatically.');
        if(this.store.update)this.store.update({autoNext:input.enabled});else this.store.data.autoNext=input.enabled;
        if(!input.enabled&&this.nextAt){this.clearNext();this.preparePreview(null);}
      }else{
        const choice=sleepChoice(input.sleep);
        if(choice===undefined)throw new RemoteError('Choose a listed sleep timer.');
        if(choice&&!this.active())throw new RemoteError('Start a video before setting a sleep timer.',409);
        this.setSleep(choice);
      }
      return;
    }
    if(!['pause','play','seek','subtitle','quality','server'].includes(input.action))throw new RemoteError('Choose a supported playback action.');
    if(this.data.busy||!['playing','paused'].includes(this.data.state))throw new RemoteError('Wait for the movie to be ready.',409);
    const generation=this.generation;let deferred=false;this.data.busy=true;
    this.clearHold();this.nextHold=Date.now()+15000;
    try{
      // Refuse to control a different video that was opened with another remote.
      const current=await this.player.status();if(generation!==this.generation)throw new RemoteError('This playback session has ended.',409);if(current.uri&&current.uri!==this.uri)throw new RemoteError('This movie is no longer open on the TV.');
      if(input.action==='server'){
        const provider=input.provider;
        if(!this.watch?.title||typeof provider!=='string'||!Object.hasOwn(routes(this.watch,this.catalog),provider))
          throw new RemoteError('Choose a listed playback server.');
        if(provider===this.watch.provider)return;
        this.race?.confirm();
        deferred=true;this.data.switchingTo=provider;this.data.transitionError='';
        this.job=this.switchServer(provider,generation,current).finally(()=>{
          if(generation===this.generation){this.data.busy=false;delete this.data.switchingTo;}
        });
        return;
      }
      if(['quality','seek','subtitle','pause'].includes(input.action))this.race?.confirm();
      if(input.action==='quality'){
        if(input.quality==='auto'&&!this.data.canAdapt&&!(this.data.quality>720&&this.snapshot().qualities.includes(720))){
          this.preferredCeiling=this.data.autoCeiling=720;
          this.data.qualityMode='auto';this.data.adaptive=false;this.stableFrom=null;this.nextAdapt=0;this.slowPolls=0;this.data.transitionError='';return;
        }
        const ceiling=input.quality==='auto'?720:
          this.data.autoOptions?.find(h=>input.quality==='auto'+h);
        if(ceiling&&[360,480,720,1080,2160].includes(this.data.quality)&&this.data.quality<=ceiling){
          this.preferredCeiling=this.data.autoCeiling=ceiling;
          this.policy=new QualityPolicy();this.data.qualityMode='auto';this.data.adaptive=this.snapshot().qualities.includes(720);this.requestedQuality=720;
          this.data.fellBack=this.data.quality<720;return;
        }
        const saver=input.quality==='saver';
        if(saver)input={...input,quality:this.snapshot().qualities[0]};
        if(ceiling)input={...input,quality:ceiling};
        if(!Number.isInteger(input.quality)||!this.snapshot().qualities.includes(input.quality))throw new RemoteError('Choose a quality available for this video.');
        if(input.quality===this.data.quality){
          this.data.qualityMode=saver?'saver':'manual';this.data.adaptive=false;this.data.fellBack=false;this.requestedQuality=input.quality;return;
        }
        if(!this.source.prepareQuality)throw new RemoteError('This source does not offer another video quality.');
        const paused=this.data.state==='paused',previousMessage=this.data.message;
        this.data.message='Preparing '+input.quality+'p video…';this.data.transitionError='';
        deferred=true;this.job=(async()=>{
          let next;
          try{next=await this.source.prepareQuality(input.quality,Number.isFinite(current.time)?this.offset+current.time:this.data.position);}
          catch(error){if(generation===this.generation){this.data.message=previousMessage;this.data.transitionError='Could not load that quality. Your current video was kept '+(paused?'paused.':'playing.')+' Try again.';}error.preservePlayback=true;throw error;}
          if(generation!==this.generation)return;
          const latest=await this.player.status();if(generation!==this.generation)return;if(latest.uri&&latest.uri!==this.uri)throw new RemoteError('This movie is no longer open on the TV.');
          const position=Number.isFinite(latest.time)?this.offset+latest.time:this.data.position;
          await this.loadAt(Math.min(position,Math.max(0,next.playlist.duration-1)),this.data.subtitle,generation,this.data.subtitleDelay||0,'quality',next);
          if(generation===this.generation){this.data.qualityMode=saver?'saver':ceiling?'auto':'manual';this.data.adaptive=Boolean(ceiling&&this.snapshot().qualities.includes(720));this.data.fellBack=false;this.pauseAfterLoad=paused;
            if(ceiling){this.policy=new QualityPolicy();this.preferredCeiling=this.data.autoCeiling=ceiling;this.requestedQuality=720;}}
        })().catch(error=>{if(!error.preservePlayback)return this.fail(error,generation);}).finally(()=>{if(generation===this.generation)this.data.busy=false;});return;
      }else if(input.action==='seek'){
        if(typeof input.position!=='number'||!Number.isFinite(input.position)||input.position<0||input.position>this.data.duration)throw new RemoteError('Choose a time within this movie.');
        if(this.browserStream?.file){
          const position=Math.min(input.position,Math.max(0,this.data.duration-1));
          this.player.seekFile(position);
          this.offset=0;this.progressFloor=0;this.data.position=position;
          return;
        }
        const paused=this.data.state==='paused';this.job=this.loadAt(Math.min(input.position,Math.max(0,this.data.duration-1)),this.data.subtitle,generation,this.data.subtitleDelay||0,'seek').then(()=>{if(generation===this.generation)this.pauseAfterLoad=paused;}).catch(error=>{if(!error.preservePlayback)return this.fail(error,generation);}).finally(()=>{if(generation===this.generation)this.data.busy=false;});return;
      }else if(input.action==='subtitle'){
        if(input.subtitle!=='off'&&!this.data.subtitles.some(s=>s.id===input.subtitle))throw new RemoteError('Choose an available subtitle track.');
        const delay=input.delay===undefined?(input.subtitle===this.data.subtitle?this.data.subtitleDelay||0:0):subtitleDelay(input.delay);
        const paused=this.data.state==='paused';this.job=this.loadAt(Number.isFinite(current.time)?this.offset+current.time:this.data.position,input.subtitle,generation,delay,'subtitle').then(()=>{if(generation===this.generation)this.pauseAfterLoad=paused;}).catch(error=>{if(!error.preservePlayback)return this.fail(error,generation);}).finally(()=>{if(generation===this.generation)this.data.busy=false;});return;
      }else{
        const result=await this.playback(input.action,generation);if(generation!==this.generation)return;
        const expected=input.action==='pause'?'PAUSED_PLAYBACK':'PLAYING';if(result.transport!==expected)throw new RemoteError('The TV has not confirmed this action. Try again.');
        this.data.state=input.action==='pause'?'paused':'playing';if(result.time!==null)this.data.position=this.offset+result.time;this.observeProgress(true);
      }
    }finally{if(generation===this.generation&&!deferred&&this.data.state!=='buffering')this.data.busy=false;}
  }
  observeProgress(force=false){
    if(!['playing','paused'].includes(this.data.state)||!this.watch)return;
    if(this.data.position<this.progressFloor)return;
    this.progressFloor=0;
    this.confirmed={...this.data,subtitleLabel:this.data.subtitles.find(s=>s.id===this.data.subtitle)?.label||''};this.saveProgress(force);
  }
  saveProgress(force=false,ended=false){
    if(!this.sessionLibrary||!this.confirmed||(!force&&Date.now()-this.lastCheckpoint<10000))return;
    const fingerprint=[Math.floor(this.confirmed.position),this.confirmed.duration,this.confirmed.subtitleLabel,this.confirmed.quality].join(':');if(!force&&fingerprint===this.checkpointFingerprint)return;this.checkpointFingerprint=fingerprint;
    if(this.meter)this.confirmed.usage=this.meter.usage();
    this.sessionLibrary.record(this.watch,(this.data.adaptive||this.data.fellBack)?{...this.confirmed,quality:this.requestedQuality}:this.confirmed,{fresh:this.freshCheckpoint,ended});this.freshCheckpoint=false;this.lastCheckpoint=Date.now();
  }
  auditControl(action,actor){
    this.controlRequests??=[];this.controlRequests.push({action,actor:['phone','browser','pc-client','client'].includes(actor)?actor:'client',at:new Date().toISOString()});if(this.controlRequests.length>16)this.controlRequests.shift();this.recordDiagnostics('control-request',true);
  }
  recordDiagnostics(cause,force=false,state=this.data.state){
    if(!this.journal||!this.data.id||(!force&&Date.now()-(this.lastDiagnosticWrite||0)<10000))return;
    this.lastDiagnosticWrite=Date.now();
    try{this.journal.record({session:createHash('sha256').update(this.data.id).digest('hex').slice(0,12),at:new Date().toISOString(),state,cause,title:String(this.watch?.title||this.data.title||'').replace(/https?:\/\/\S+/g,'[link]').slice(0,120),provider:this.watch?.provider||null,quality:this.data.quality||this.requestedQuality||null,requestedQuality:this.requestedQuality||null,position:this.data.position,subtitleOn:this.data.subtitle!=='off',controlRequests:(this.controlRequests||[]).map(r=>({...r})),media:{ahead:this.forecast?.ahead??null,drain:this.forecast?.drain??null,connections:this.connections.size,bytesWritten:(this.completedMediaBytes||0)+[...this.connections].reduce((n,c)=>n+Math.max(0,(c.socket?.bytesWritten||0)-(c.startBytes||0)),0),queuedBytes:[...this.connections].reduce((n,c)=>n+(c.relay?.output?.readableLength||0)+(c.relay?.reserve?.bytes||0),0),sourceRequests:this.source?.jobs?.size||0,cacheBytes:this.source?.size||0},diagnostics:this.trace?.snapshot()||null});}catch{}
  }
  stopStreams(){
    this.browserStream?.close();this.browserStream=null;
    this.warmRelay?.close();this.warmRelay=null;
    for(const {child,res,relay} of this.connections){res.destroy();if(relay)relay.close();else child.kill();}this.connections.clear();
    const directory=this.subtitleDirectory;this.subtitleDirectory=null;
    if(directory)void removeCaptions(directory);
  }
  finish(state='stopped',message='',stopTV=true){
    if(!this.finishing)this.finishing=this.finishSession(state,message,stopTV).finally(()=>{this.finishing=null;this.afterFinish();});
    return this.finishing;
  }
  async finishSession(state,message,stopTV){
    this.clearHold();this.clearNext();
    if(state==='stopped'&&!this.sleeping)this.setSleep(null);
    if(this.active())this.saveProgress(true,state==='ended');
    const cause=message==='Playback ended on the TV.'?'receiver-uri-changed':message==='The TV stopped playback. Try again.'?'receiver-stopped':state==='error'?'playback-error':this.controlRequests?.at(-1)?.action==='stop'?'requested-stop':state;
    this.recordDiagnostics(cause,true,state);
    const player=this.player,uri=this.uri;++this.generation;clearInterval(this.timer);
    this.data.busy=true;
    // Keep serving the current URI until Samsung has acknowledged Stop.
    // Cutting the HTTP response first looks like a corrupt file to the TV.
    if(player?.browser)player.stopTransport();
    else if(stopTV&&player&&uri){
      try{
        const result=await player.status();
        if(result.uri===uri&&!['STOPPED','NO_MEDIA_PRESENT'].includes(result.transport)){
          if(player.stopTransport)await player.stopTransport();
          else await player.soap('Stop');
        }
      }catch{this.trace?.event({event:'receiver-error'});}
    }
    this.preparingRelay?.close();this.preparingRelay=null;this.abort?.abort();this.stopStreams();this.token=null;this.uri=null;
    if(state==='error')this.race?.markFailed?.();
    this.data={...this.data,state,message,busy:false,camWarning:false};
    if(!this.race)await this.source?.close();
    this.usage?.flush();
  }
  async fail(error,generation=this.generation){if(generation!==this.generation)return;this.trace?.event({event:error.tvCode?'receiver-error':'playback-error',code:Number(error.tvCode)||undefined});await this.finish('error',error instanceof RemoteError?error.message:'Playback could not start. Try again.');}
  async close(){this.preparePreview(null);this.probe?.abort();await this.finish('stopped','Playback stopped.');}
  async handle(req,res,url){
    const ip=req.socket.remoteAddress?.replace(/^::ffff:/,'');
    if(this.player?.browser){
      const prefix='/media/'+this.token+'/';
      if(!this.token||ip!==(this.player.ip||this.address)||!url.pathname.startsWith(prefix)||!['GET','HEAD'].includes(req.method))return res.writeHead(404).end();
      for(let i=0;i<40&&!this.browserStream&&prefix==='/media/'+this.token+'/';i++)await new Promise(done=>setTimeout(done,50));
      if(!this.browserStream||prefix!=='/media/'+this.token+'/')return res.writeHead(404).end();
      return this.browserStream.serve(url.pathname.slice(prefix.length),res,req);
    }
    if(!this.token||ip!==this.address||this.store.data.profile?.address!==this.address||url.pathname!=='/media/'+this.token+'/video.ts'||!['GET','HEAD'].includes(req.method)){if(this.token&&ip===this.address&&this.store.data.profile?.address===this.address&&url.pathname.startsWith('/media/'))this.trace?.event({event:'media-stale-request'});res.writeHead(404).end();return;}
    if(req.headers.range&&!/^bytes=0-\d*$/.test(req.headers.range)){this.trace?.event({event:'media-rejected-range'});res.writeHead(416).end();return;}
    const headers={'Content-Type':'video/mpeg','transferMode.dlna.org':'Streaming','contentFeatures.dlna.org':'DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000','Connection':'close'};
    if(req.method==='HEAD'){this.trace?.event({event:'media-head'});res.writeHead(200,headers).end();return;}
    if(this.connections.size>=2){this.trace?.event({event:'media-rejected-limit'});res.writeHead(503).end();return;}
    const trace=this.trace,warm=this.warmRelay&&!this.warmRelay.closed;
    trace?.event({event:warm?'media-get-warm':'media-get-cold'});
    const relay=warm?this.warmRelay:this.relayFactory({source:this.rendition||this.source,index:this.index,offset:this.offset,subtitleDirectory:this.subtitleDirectory,spawnProcess:this.spawnProcess,onDiagnostic:e=>trace?.event(e)});
    if(this.warmRelay===relay)this.warmRelay=null;
    const connection={child:relay.child,res,relay,socket:res.socket,startBytes:res.socket?.bytesWritten||0};this.connections.add(connection);
    const openedAt=Date.now(),token=this.token;
    this.rejectedAt=0;
    res.on('close',()=>{
      if(token!==this.token||res.writableFinished)return;
      // Samsung normally closes its first request to probe the format.
      if(!warm&&this.data.state==='buffering')this.rejectedAt=Date.now();
      if(Date.now()-openedAt<2000)return;
      this.disconnectedAt=Date.now();
      if(this.rendition?.pressure?.(this.data.position).slow)this.starvedAt=this.disconnectedAt;
    });
    const close=()=>{if(this.connections.delete(connection)){this.completedMediaBytes=(this.completedMediaBytes||0)+Math.max(0,(connection.socket?.bytesWritten||0)-connection.startBytes);trace?.event({event:res.writableFinished?'media-complete':'media-disconnected'});this.recordDiagnostics('media-closed',true);}relay.close();};res.on('close',close);
    try{await relay.ready;if(res.destroyed)return;res.writeHead(200,headers);await pipeline(relay.output,transportGuard({refilling:()=>Boolean(this.hold&&token===this.token)}),res);}
    catch{trace?.event({event:'media-pipe-failed'});if(!res.destroyed)res.destroy();}
    finally{close();}
  }
}
