import {QualityPolicy} from './quality-policy.mjs';
import {ProviderRace,routes} from './provider-race.mjs';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {randomBytes,createHash} from 'node:crypto';
import {createMediaRelay} from './cast-relay.mjs';
import {MovieSource,movieURL,vttToSrt} from './cast-source.mjs';
import {localAddress,RemoteError} from './protocol.mjs';
import {wakeTargets} from './wake.mjs';
import {watchMedia} from './watch-library.mjs';
import {subtitleDelay} from './subtitles.mjs';
import {PlaybackTrace} from './cast-diagnostics.mjs';

export const xmlEscape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const unescape=value=>value.replace(/&(?:amp|lt|gt|quot|apos);/g,x=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}[x]));
export const xmlValue=(xml,name)=>unescape(xml.match(new RegExp('<'+name+'(?:\\s[^>]*)?>([^<]*)</'+name+'>'))?.[1]||'');
export function seconds(value){if(typeof value!=='string'||!/^\d{1,3}:\d{2}:\d{2}(\.\d+)?$/.test(value))return null;return value.split(':').reduce((n,v)=>n*60+Number(v),0);}
export const timeText=value=>{const s=Math.max(0,Math.floor(value));return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(v=>String(v).padStart(2,'0')).join(':');};

export class TVPlayer{
  constructor(address,{fetcher=fetch}={}){this.address=localAddress(address);this.fetcher=fetcher;}
  async soap(action,args={}){
    const service='urn:schemas-upnp-org:service:AVTransport:1';
    let response;try{response=await this.fetcher('http://'+this.address+':9197/upnp/control/AVTransport1',{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),headers:{'Content-Type':'text/xml; charset="utf-8"',SOAPAction:'"'+service+'#'+action+'"'},body:'<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:'+action+' xmlns:u="'+service+'"><InstanceID>0</InstanceID>'+Object.entries(args).map(([key,value])=>'<'+key+'>'+xmlEscape(value)+'</'+key+'>').join('')+'</u:'+action+'></s:Body></s:Envelope>'});}catch{const error=new RemoteError('The TV player did not respond. Check playback on the TV.');error.tvAction=action;error.noReply=true;throw error;}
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
  async load({uri,title,duration,caption,previousURI,isCurrent=()=>true,onReady=()=>{}}){
    const check=()=>{if(!isCurrent())throw new RemoteError('This playback session has ended.',409);};
    check();const current=await this.status();check();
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
export class CastManager{
  constructor({store,port=48765,addresses=[],sourceFactory=()=>new MovieSource(),playerFactory=address=>new TVPlayer(address),adapter=address=>wakeTargets(address).map(t=>t.local).find(a=>addresses.includes(a)),spawnProcess=spawn,relayFactory=createMediaRelay,mediaKey=null,library=null,subtitleStore=null,journal=null,catalog=null}={}){
    this.catalog=catalog;this.speeds=new Map();
    Object.assign(this,{store,port,addresses,sourceFactory,playerFactory,adapter,spawnProcess,relayFactory,mediaKey,library,subtitleStore,journal});this.data=idle();this.connections=new Set();this.generation=0;
  }
  snapshot(){const m=this.watch;const attempt=this.data.attempt;
    const reserve=[...this.connections].at(-1)?.relay?.reserve??this.warmRelay?.reserve;
    return {...this.data,processedAhead:reserve?.seconds??null,processedBytes:reserve?.bytes??0,automatic:Boolean(this.race),servers:this.race?.results,bufferAhead:(this.rendition||this.source)?.aheadSeconds??null,...(attempt?{attempt:{name:attempt.name,index:attempt.index,total:attempt.total,seconds:Math.floor((Date.now()-attempt.started)/1000)}}:{}),qualities:[...new Set([...(this.source?.qualities||[]),this.data.quality].filter(h=>Number.isInteger(h)&&h>0&&h<=2160))].sort((a,b)=>a-b),diagnostics:this.trace?.snapshot()||null,historyKey:m?.key||null,provider:m?.provider||null,requestedQuality:this.requestedQuality,artwork:m?{source:m.source,poster:Boolean(m.posterURL),episodeTitle:m.episodeTitle}:null,subtitleMedia:m?{id:m.id,type:m.type,title:m.title||this.data.title,year:m.year,season:m.season,episode:m.episode}:null,subtitles:this.data.subtitles.map(s=>({...s}))};}
  subtitleKey(){return this.watch?.key||'session:'+this.data.id;}
  requireSession(id){if(!this.active()||id!==this.data.id||!this.source)throw new RemoteError('This playback session has ended. Open the current movie again.',409);}
  syncSubtitles(){this.data.subtitles=this.source.subtitles.map(({id,label,origin='source',language='',release=''})=>({id,label,origin,language,release}));}
  addSubtitle(id,input){this.requireSession(id);if(!this.subtitleStore)throw new RemoteError('Subtitle storage is unavailable.',503);const track=this.subtitleStore.add(this.subtitleKey(),input);const saved=this.subtitleStore.get(this.subtitleKey()).tracks;this.source.subtitles=[...this.source.subtitles.filter(t=>!t.id.startsWith('ext-')),...saved];this.syncSubtitles();this.data.subtitleStatus='ready';return {id:track.id,label:track.label};}
  active(){return ['loading','buffering','playing','paused'].includes(this.data.state);}
  start(input,{actor='client',localSource=null}={}){
    const url=localSource?null:movieURL(input.url),quality=input.quality??480;
    if(![480,720,1080].includes(quality))throw new RemoteError('Choose 480p, 720p or 1080p video quality.');
    if(this.finishing||this.active())throw new RemoteError('Stop the current movie before opening another.',409);
    if(!this.store.data.profile)throw new RemoteError('Connect a TV first.');
    const address=this.store.data.profile.address,local=this.adapter(address);
    if(!local)throw new RemoteError('The remote server and TV need to be on the same home network.');
    const media=localSource?null:watchMedia(input.media,url),saved=media?this.library?.entries.get(media.key):null;
    if(media&&!media.posterURL&&saved?.media?.posterURL)media.posterURL=saved.media.posterURL;
    this.watch=media;this.library?.begin(media);this.confirmed=null;this.freshCheckpoint=true;this.lastCheckpoint=0;this.checkpointFingerprint='';
    this.resume=input.restart?null:saved&&!saved.completed?saved:null;
    const id=randomBytes(12).toString('hex'),generation=++this.generation;
    this.trace=new PlaybackTrace();this.transition=null;this.rendition=null;this.abort=new AbortController();this.race=media?.title&&input.manual!==true?new ProviderRace(this,media,quality):null;this.source=this.race?null:localSource||this.sourceFactory();this.player=this.playerFactory(address);this.address=address;this.local=local;
    this.data={...idle(),id,deviceVideo:Boolean(localSource),state:'loading',message:'Opening video…',subtitleStatus:'loading',busy:true};
    this.recoveryStart=Boolean(media&&input.manual===true&&input.recover===true&&quality===720);
    this.policy=new QualityPolicy();this.adjusting=false;this.requestedQuality=quality;this.controlRequests=[];this.completedMediaBytes=0;this.lastDiagnosticWrite=0;this.auditControl('start',actor);
    this.job=this.prepare(url,generation,quality).catch(error=>this.fail(error,generation));
  }
  async prepare(url,generation,quality){
    if(this.race){
      this.data.message='Finding the fastest stream…';
      await this.race.run();
    }else{
      const source=this.source,trace=this.trace,signal=this.abort.signal;
      await source.open(url,{
        catalog:this.catalog,quality:this.recoveryStart?360:quality,position:this.resume?.position||0,signal,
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
  async startPrepared(generation,quality){
    const source=this.source;
    this.data.autoCeiling=720;
    this.data.autoOptions=[1080,2160].filter(h=>source.renditions?.has(720)&&source.renditions.has(h));
    this.data.canAdapt=Boolean((this.race||this.recoveryStart)&&(source.renditions?.has(480)||source.renditions?.has(360))&&source.renditions.has(720));
    if(this.recoveryStart)this.data.fellBack=source.quality<quality;
    this.data.adaptive=this.data.canAdapt&&quality===720;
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
    Object.assign(this.data,{title:source.title,quality:source.quality||quality,duration:source.playlist.duration,subtitleStatus:source.subtitles.length?'ready':source.subtitleStatus||'unavailable'});this.syncSubtitles();
    const position=this.resume?Math.min(this.resume.position,Math.max(0,this.data.duration-1)):0,track=this.resume?.subtitleLabel?source.subtitles.find(s=>s.label.toLowerCase()===this.resume.subtitleLabel.toLowerCase()):null;
    const selected=preferences?(preferences.selected==='off'?'off':source.subtitles.find(t=>storedTrack?t.id===preferences.selected:preferences.sourceLabel&&t.label===preferences.sourceLabel)?.id||track?.id||'off'):track?.id||'off';
    await this.loadAt(position,selected,generation,preferences?.delay||0);
    if(generation!==this.generation)return;
    this.data.busy=false;this.startedAt=Date.now();
  }
  async loadAt(position,subtitle,generation=this.generation,delay=this.data.subtitleDelay||0,kind='start',source=this.rendition||this.source,trace=this.trace){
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
      if((kind==='start'||kind==='adaptive'||kind==='server')&&source.prime)await source.prime(index);
      else await source.buffer(index,2);
      phase('bufferMs');
      if(generation!==this.generation)return;
      const track=source.subtitles.find(s=>s.id===subtitle);captionText=track?vttToSrt(track.text,offset,delay):null;
      if(!captionText?.trim())captionText=null;
      if(captionText){
        directory=await fs.mkdtemp(path.join(os.tmpdir(),'tv-remote-captions-'));
        await fs.writeFile(path.join(directory,'captions.srt'),captionText,{mode:0o600});
      }
      relay=this.relayFactory({source,index,offset,subtitleDirectory:directory,spawnProcess:this.spawnProcess,onDiagnostic:e=>trace?.event(e)});this.preparingRelay=relay;
      await relay.ready;
      phase('converterMs');
      if(generation!==this.generation){relay.close();return;}
      if(relay.closed)throw new RemoteError('The replacement converter stopped before the video was ready.');
    }catch(error){
      relay?.close();if(this.preparingRelay===relay)this.preparingRelay=null;
      if(directory){await removeCaptions(directory);directory=null;}
      if(generation===this.generation&&previousURI){
        Object.assign(this.data,{state:previousState,position:previousPosition,message:'',transitionError:'Could not prepare that change. Your current video was kept '+(previousState==='paused'?'paused.':'playing.')+' Try again.'});
        error.preservePlayback=true;
      }
      throw error;
    }
    try{
      if(generation!==this.generation)return;
      await this.player.load({uri,title:this.data.title,duration:this.data.duration-offset,caption:null,previousURI,isCurrent:()=>generation===this.generation,onReady:()=>{
        if(generation!==this.generation)throw new RemoteError('This playback session has ended.',409);
        if(relay.closed)throw new RemoteError('The replacement converter stopped before the video was ready.');
        // TVPlayer invokes this only after the receiver has confirmed STOPPED.
        this.stopStreams();
        Object.assign(this,{token,index,offset,uri,captionText,subtitleDirectory:directory,warmRelay:relay,rendition:source});Object.assign(this.data,{quality:source.quality||this.data.quality,duration:source.playlist.duration});if(kind==='quality')this.requestedQuality=source.quality;if(this.preparingRelay===relay)this.preparingRelay=null;committed=true;
      }});
      if(generation!==this.generation)return;
      phase('handoffMs');this.transition={row,started:transitionStarted,trace};
      this.data.subtitle=subtitle;this.data.subtitleDelay=delay;this.startedAt=Date.now();this.data.message='Waiting for the TV player…';
      if(this.subtitleStore)try{this.subtitleStore.select(this.subtitleKey(),subtitle,delay,this.source.subtitles.find(t=>t.id===subtitle)?.label||'');this.data.subtitleWarning='';}catch{this.data.subtitleWarning='Subtitles were applied, but the choice could not be saved for next time.';}
    }finally{
      if(!committed)relay?.close();if(this.preparingRelay===relay)this.preparingRelay=null;
      if(!committed&&directory)await removeCaptions(directory);
    }
  }
  async playback(action,generation=this.generation){
    const player=this.player,expected=action==='pause'?'PAUSED_PLAYBACK':'PLAYING';
    if(this.mediaKey)await this.mediaKey(action==='pause'?'KEY_PAUSE':'KEY_PLAY');
    else await player.soap(action==='pause'?'Pause':'Play',action==='play'?{Speed:1}:{});
    for(let attempt=0;attempt<5;attempt++){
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
    const target=policy.sample({now,quality,position:this.data.position,ceiling:this.data.autoCeiling,has1080:this.data.autoOptions?.includes(1080),
      lower:this.source.renditions?.has(480)?480:this.source.renditions?.has(360)?360:null,ahead:source.aheadSeconds,
      retries:this.trace.fetches.retries,playing:this.data.state==='playing',
      remaining:this.data.duration-this.data.position});
    if(!target)return;
    const slow=policy.slow;
    policy.attempted(now,target);
    const token=this.uri,retries=this.trace.fetches.retries;
    const current=()=>generation===this.generation&&this.uri===token&&this.data.adaptive&&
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
  async refresh(generation=this.generation){
    if(this.refreshing||this.data.busy||generation!==this.generation||!this.active())return;
    this.refreshing=true;
    try{
      const result=await this.player.status();if(generation!==this.generation||this.data.busy)return;
      if(result.uri&&result.uri!==this.uri){await this.finish('stopped','Playback ended on the TV.',false);return;}
      if(result.transport==='PLAYING'&&this.pauseAfterLoad){this.pauseAfterLoad=false;const paused=await this.playback('pause',generation);if(generation===this.generation){this.data.state='paused';if(paused.time!==null)this.data.position=this.offset+paused.time;this.observeProgress(true);}return;}
      if(result.transport==='PLAYING'||result.transport==='PAUSED_PLAYBACK'){
        // PLAYING may be reported after only the first few packets.
        if(result.time>=25||result.transport==='PAUSED_PLAYBACK'||Date.now()-this.startedAt>=60000)this.race?.confirm();
        if(this.transition){const t=this.transition;t.trace?.phase(t.row,'confirmedMs',performance.now()-t.started);this.transition=null;}
        this.data.state=result.transport==='PLAYING'?'playing':'paused';this.data.message='';
        if(result.time!==null)this.data.position=Math.min(this.data.duration,this.offset+result.time);
        this.lastHealthy=Date.now();this.observeProgress();this.recordDiagnostics('status');this.considerQuality(generation);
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
        const ended=this.data.position>=this.data.duration-8;await this.finish(ended?'ended':'error',ended?'Movie finished.':'The TV stopped playback. Try again.',false);
      }else if(Date.now()-this.startedAt>45000){throw new RemoteError('The TV did not start this movie. Stop playback and try again.');}
    }catch(error){const deadline=this.data.state==='buffering'?45000:15000;if(generation===this.generation&&Date.now()-Math.max(this.lastHealthy||0,this.startedAt)>deadline)await this.fail(error,generation);}
    finally{this.refreshing=false;}
  }
  async switchServer(provider,generation,current){
    const old=this.source,oldAbort=this.abort,oldUri=this.uri;
    const source=this.sourceFactory(),controller=new AbortController(),signal=controller.signal;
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
        catalog:this.catalog,signal,position:position(current),quality:this.data.adaptive?720:this.data.quality,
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
      await source.prime(Math.max(0,source.playlist.segments.findLastIndex(s=>s.start<=start)));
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
      this.abort=controller;this.source=source;this.watch=media;this.trace=trace;this.race=null;
      this.pauseAfterLoad=paused;this.policy=new QualityPolicy();
      const levels=source.renditions;
      this.data.autoOptions=[1080,2160].filter(h=>levels?.has(720)&&levels.has(h));
      this.data.canAdapt=Boolean(levels?.has(720)&&(levels.has(480)||levels.has(360)));
      if(!this.data.autoOptions.includes(this.data.autoCeiling))this.data.autoCeiling=720;
      this.data.adaptive=Boolean(this.data.adaptive&&(this.data.canAdapt||this.data.autoCeiling>720));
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
  async control(input,{actor='client'}={}){
    if(typeof input.id!=='string'||input.id!==this.data.id)throw new RemoteError('This playback session has ended. Open Play on TV again.',409);
    if(['stop','pause','play','seek','subtitle','quality','server'].includes(input.action))this.auditControl(input.action,actor);
    if(input.action==='stop'){await this.finish('stopped','Playback stopped.');return;}
    if(!['pause','play','seek','subtitle','quality','server'].includes(input.action))throw new RemoteError('Choose a supported playback action.');
    if(this.data.busy||!['playing','paused'].includes(this.data.state))throw new RemoteError('Wait for the movie to be ready.',409);
    const generation=this.generation;let deferred=false;this.data.busy=true;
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
        const ceiling=input.quality==='auto'&&this.data.canAdapt?720:
          this.data.autoOptions?.find(h=>input.quality==='auto'+h);
        if(ceiling&&[360,480,720,1080,2160].includes(this.data.quality)&&this.data.quality<=ceiling){
          this.data.autoCeiling=ceiling;
          this.policy=new QualityPolicy();this.data.adaptive=true;this.requestedQuality=720;
          this.data.fellBack=this.data.quality<720;return;
        }
        if(ceiling)input={...input,quality:ceiling};
        if(!Number.isInteger(input.quality)||!this.snapshot().qualities.includes(input.quality))throw new RemoteError('Choose a quality available for this video.');
        if(input.quality===this.data.quality){
          this.data.adaptive=false;this.data.fellBack=false;this.requestedQuality=input.quality;return;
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
          if(generation===this.generation){this.data.adaptive=Boolean(ceiling);this.data.fellBack=false;this.pauseAfterLoad=paused;
            if(ceiling){this.policy=new QualityPolicy();this.data.autoCeiling=ceiling;this.requestedQuality=720;}}
        })().catch(error=>{if(!error.preservePlayback)return this.fail(error,generation);}).finally(()=>{if(generation===this.generation)this.data.busy=false;});return;
      }else if(input.action==='seek'){
        if(typeof input.position!=='number'||!Number.isFinite(input.position)||input.position<0||input.position>this.data.duration)throw new RemoteError('Choose a time within this movie.');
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
    this.confirmed={...this.data,subtitleLabel:this.data.subtitles.find(s=>s.id===this.data.subtitle)?.label||''};this.saveProgress(force);
  }
  saveProgress(force=false,ended=false){
    if(!this.library||!this.confirmed||(!force&&Date.now()-this.lastCheckpoint<10000))return;
    const fingerprint=[Math.floor(this.confirmed.position),this.confirmed.duration,this.confirmed.subtitleLabel,this.confirmed.quality].join(':');if(!force&&fingerprint===this.checkpointFingerprint)return;this.checkpointFingerprint=fingerprint;
    this.library.record(this.watch,(this.data.adaptive||this.data.fellBack||this.data.quality>1080)?{...this.confirmed,quality:this.requestedQuality>1080?720:this.requestedQuality}:this.confirmed,{fresh:this.freshCheckpoint,ended});this.freshCheckpoint=false;this.lastCheckpoint=Date.now();
  }
  auditControl(action,actor){
    this.controlRequests??=[];this.controlRequests.push({action,actor:['phone','browser','pc-client','client'].includes(actor)?actor:'client',at:new Date().toISOString()});if(this.controlRequests.length>16)this.controlRequests.shift();this.recordDiagnostics('control-request',true);
  }
  recordDiagnostics(cause,force=false,state=this.data.state){
    if(!this.journal||!this.data.id||(!force&&Date.now()-(this.lastDiagnosticWrite||0)<10000))return;
    this.lastDiagnosticWrite=Date.now();
    try{this.journal.record({session:createHash('sha256').update(this.data.id).digest('hex').slice(0,12),at:new Date().toISOString(),state,cause,title:String(this.watch?.title||this.data.title||'').replace(/https?:\/\/\S+/g,'[link]').slice(0,120),provider:this.watch?.provider||null,quality:this.data.quality||this.requestedQuality||null,requestedQuality:this.requestedQuality||null,position:this.data.position,subtitleOn:this.data.subtitle!=='off',controlRequests:(this.controlRequests||[]).map(r=>({...r})),media:{connections:this.connections.size,bytesWritten:(this.completedMediaBytes||0)+[...this.connections].reduce((n,c)=>n+Math.max(0,(c.socket?.bytesWritten||0)-(c.startBytes||0)),0),queuedBytes:[...this.connections].reduce((n,c)=>n+(c.relay?.output?.readableLength||0)+(c.relay?.reserve?.bytes||0),0),sourceRequests:this.source?.jobs?.size||0,cacheBytes:this.source?.size||0},diagnostics:this.trace?.snapshot()||null});}catch{}
  }
  stopStreams(){
    this.warmRelay?.close();this.warmRelay=null;
    for(const {child,res,relay} of this.connections){res.destroy();if(relay)relay.close();else child.kill();}this.connections.clear();
    const directory=this.subtitleDirectory;this.subtitleDirectory=null;
    if(directory)void removeCaptions(directory);
  }
  finish(state='stopped',message='',stopTV=true){
    if(!this.finishing)this.finishing=this.finishSession(state,message,stopTV).finally(()=>{this.finishing=null;});
    return this.finishing;
  }
  async finishSession(state,message,stopTV){
    if(this.active())this.saveProgress(true,state==='ended');
    const cause=message==='Playback ended on the TV.'?'receiver-uri-changed':message==='The TV stopped playback. Try again.'?'receiver-stopped':state==='error'?'playback-error':this.controlRequests?.at(-1)?.action==='stop'?'requested-stop':state;
    this.recordDiagnostics(cause,true,state);
    const player=this.player,uri=this.uri;++this.generation;clearInterval(this.timer);
    this.data.busy=true;
    // Keep serving the current URI until Samsung has acknowledged Stop.
    // Cutting the HTTP response first looks like a corrupt file to the TV.
    if(stopTV&&player&&uri){
      try{
        const result=await player.status();
        if(result.uri===uri&&!['STOPPED','NO_MEDIA_PRESENT'].includes(result.transport)){
          if(player.stopTransport)await player.stopTransport();
          else await player.soap('Stop');
        }
      }catch{this.trace?.event({event:'receiver-error'});}
    }
    this.preparingRelay?.close();this.preparingRelay=null;this.abort?.abort();this.stopStreams();this.token=null;this.uri=null;
    this.data={...this.data,state,message,busy:false};
    if(!this.race)await this.source?.close();
  }
  async fail(error,generation=this.generation){if(generation!==this.generation)return;this.trace?.event({event:error.tvCode?'receiver-error':'playback-error',code:Number(error.tvCode)||undefined});await this.finish('error',error instanceof RemoteError?error.message:'Playback could not start. Try again.');}
  async close(){await this.finish('stopped','Playback stopped.');}
  async handle(req,res,url){
    const ip=req.socket.remoteAddress?.replace(/^::ffff:/,'');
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
    const close=()=>{if(this.connections.delete(connection)){this.completedMediaBytes=(this.completedMediaBytes||0)+Math.max(0,(connection.socket?.bytesWritten||0)-connection.startBytes);trace?.event({event:res.writableFinished?'media-complete':'media-disconnected'});this.recordDiagnostics('media-closed',true);}relay.close();};res.on('close',close);
    try{await relay.ready;if(res.destroyed)return;res.writeHead(200,headers);await pipeline(relay.output,res);}
    catch{trace?.event({event:'media-pipe-failed'});if(!res.destroyed)res.destroy();}
    finally{close();}
  }
}
