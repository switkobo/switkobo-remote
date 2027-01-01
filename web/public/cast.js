'use strict';
// Uses the existing authenticated connection and sheet; never stores source sessions in the PWA.
const nativePlayback=location.hostname==='appassets.androidplatform.net';
let movieQuality='480',movieDraft='',castSubmitting=false;
const supportsAutoQuality=()=>!nativePlayback;
const qualityValue=value=>value==='saver'||value.startsWith('auto')?value:Number(value);
let saveData=supportsAutoQuality()&&storage.get('remote-data-saver')==='1';
const autoModes=[{value:'auto',label:'Auto'},{value:'auto1080',label:'Auto up to 1080p'},{value:'auto2160',label:'Auto up to 4K'},{value:'saver',label:'Data Saver'}];
let autoPreference=storage.get('remote-auto-quality');
if(!autoModes.some(m=>m.value===autoPreference&&m.value!=='saver'))autoPreference='auto';
function rememberQualityMode(value){
 if(!supportsAutoQuality())return;
 saveData=value==='saver';
 storage.set('remote-data-saver',saveData?'1':'0');
 // A fixed height belongs to this stream only. Keep the user's Auto preference.
 if(autoModes.some(m=>m.value===value)&&!saveData){
  autoPreference=value;
  storage.set('remote-auto-quality',value);
 }
}
const startupQuality=()=>supportsAutoQuality()?(saveData?'saver':autoPreference):480;
const qualitySummary=id=>supportsAutoQuality()?'<div class="quality-summary" id="'+id+'"><label for="link-quality">Quality</label><select id="link-quality">'+autoModes.map(m=>'<option value="'+m.value+'">'+m.label+'</option>').join('')+'</select></div>':'';
let castScreen='catalog',lastPlaybackOrigin='catalog';
let castSheetSignature='',seekEditing=false,castReadySession=null,castPresentation=null,castPendingAction=null;
window.rememberCastSelection=(selection,id)=>{const item=selection.presentation||selection.media||null;castPresentation={id,item,title:item?.title||(selection.title!=='the selected video'?selection.title:'')||''};};
function playingItem(cast){
 const local=castPresentation?.id===cast.id?castPresentation.item:null;
 if(local?.poster)return local;
 const server=cast.artwork?{...cast.subtitleMedia,...cast.artwork}:null;
 if(server?.poster)return server;
 return window.playbackPresentation?.(cast)||local||server||cast.subtitleMedia;
}
function renderCastOpening(cast){
 const info=castPresentation?.id===cast.id?castPresentation:null,item=playingItem(cast);
 $('#cast-opening-title').textContent=info?.title||cast.subtitleMedia?.title||cast.title||'Getting your video ready';
 const details=[item?.type==='tv'?'':item?.year,item?.type==='tv'&&item.season!==undefined?'Season '+item.season+(item.episode!==undefined?', Episode '+item.episode:''):'',item?.episodeTitle].filter(Boolean);
 if(personalCinema()&&item?.type==='movie'){
  const genre=item.genres?.map(id=>cinemaGenres.movie[id]).find(Boolean);
  if(genre)details.push(genre);
 }
 $('#cast-opening-meta').textContent=details.join(item?.type==='movie'?'   ':'\n');$('#cast-opening-meta').hidden=!details.length;
 const art=$('#cast-opening-art'),key=item?.poster&&item.id&&item.source?catalogKey(item):'';
 if(art.dataset.key!==key||!art.firstElementChild){art.dataset.key=key;art.classList.toggle('has-poster',Boolean(key));if(key){art.dataset.posterKey=key;art.dataset.size='large';}else{delete art.dataset.posterKey;delete art.dataset.size;}const image='<img class="poster-fallback" src="/icons/cinema-'+(key?'film':'tv')+'.svg" alt="">';art.innerHTML=key?'<span class="title-art-anchor">'+image+'</span>':image;window.loadCatalogPosters?.();}
 // Put the technical readings behind the live status without moving the
 // status node out of its slot when polling updates the player.
 if(personalCinema()&&!$('#opening-details')){
  const slot=$('#cast-opening-status-slot');
  const info=document.createElement('details');
  info.id='opening-details';
  const summary=document.createElement('summary');
  summary.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><path d="M2 12a8 8 0 0 1 8 8"/><path d="M2 16a4 4 0 0 1 4 4"/><path d="M2 20h.1"/></svg>'+cinemaIcon('chevron-down');
  slot.before(info);summary.lastElementChild.before(slot);info.append(summary,$('#opening-steps'),$('#cast-opening-help'));
  $('#cast-opening-progress').hidden=true;
 }
 const attempt=cast.attempt;
 const buffering=Object.entries(cast.servers||{}).find(([,s])=>s.state==='buffering'||s.state?.startsWith('trying '))?.[0];
 const help=cast.automatic&&cast.state==='loading'?(buffering?'Preparing '+moviePlaybackLabels[buffering]:'Checking playback servers…'):attempt?attempt.name+' ('+attempt.index+' of '+attempt.total+') for '+attempt.seconds+'s':'Playback will start on '+(cast.screen?.name||snapshot.profile?.name||'your TV')+'.';
 const steps=$('#opening-steps');
 const provider=moviePlaybackLabels[cast.provider]||moviePlaybackLabels[buffering];
 const detailsReady=[provider,cast.quality?cast.quality+'p':''].filter(Boolean);
 const ahead=cast.refill?.ahead??cast.bufferAhead;
 if(Number.isFinite(ahead)&&ahead>0)detailsReady.push(Math.floor(ahead)+'s buffered');
 steps.hidden=!personalCinema()||!detailsReady.length;
 if(!steps.hidden&&steps.textContent!==detailsReady.join('   '))steps.textContent=detailsReady.join('   ');
 $('#cast-opening-help').textContent=helperOnline?help:retryHelp;
 $('#cast-opening-progress').setAttribute('aria-valuetext',helperOnline?(cast.message||'Preparing video'):'Waiting for the server');$('#cast-opening-progress').classList.toggle('is-waiting',!helperOnline);
}
// Keep the bound buttons and pickers intact across state updates.
function arrangePlayerControls(opening){
 const stop=$('#cast-stop'),secondary=$('.cast-secondary');
 if(opening){
  if(stop.parentElement!==secondary)secondary.append(stop);
  return;
 }
 let tools=$('.player-tools');
 if(!tools){
  const transport=$('.cast-transport'),volume=$('.cast-volume');
  const deck=document.createElement('div');
  deck.className='player-deck';
  tools=document.createElement('div');
  tools.className='player-tools';
  transport.before(deck,tools);
  deck.append(volume,transport);
  const subtitles=$('#cast-subtitle-tools'),tracks=$('#cast-subtitle').closest('.cast-subtitles');
  const unified=Number(snapshot?.subtitles?.version)>=1;
  if(unified){
   subtitles.innerHTML=cinemaIcon('captions')+'<span></span>';
   subtitles.className='player-captions';
  }else subtitles.hidden=true;
  tools.append($('#cast-mute'),unified?subtitles:tracks,$('#cast-quality').closest('.cast-subtitles'));
  $('#cast-volume-label').textContent='Vol';
  volume.setAttribute('aria-label','TV volume');
  volume.removeAttribute('aria-labelledby');
  volume.prepend($('#cast-volume-up'));
  $('#cast-mute').append('Mute');
  transport.prepend($('#cast-toggle'));
  for(const id of ['cast-rewind','cast-forward']){
   const button=$('#'+id);
   button.querySelector('img').src='/icons/cinema-skip.svg';
   button.append('10s');
  }
  tools.after($('#cast-volume-help'));
  // Stream telemetry can arrive after playback begins. Keep the controls stationary.
  const rows=document.createElement('div');
  rows.className='cinema-rows';
  const main=document.createElement('div');
  main.className='player-main';
  const identity=$('#cast-player-identity'),timeline=$('#cast-timeline');
  identity.before(main);
  main.append(identity,timeline);
  main.after($('#cast-episodes'),rows);
  const server=$('#cast-server-row'),browse=$('#cast-browse');
  browse.insertAdjacentHTML('beforeend',cinemaIcon('chevron-right'));
  const sleep=$('#cast-sleep-row');
  rows.append($('.cast-playing .delivery'),server,$('#cast-autonext-row'),sleep,browse);
  sleep.append($('#cast-sleep-help'));
 }
 if(stop.parentElement!==tools)tools.append(stop);
}
const sleepMinutes=[15,30,45,60];
function renderSeriesFlow(cast,opening){
 // An older helper reports neither setting.
 const supported=typeof cast.autoNext==='boolean',series=castSeries(cast),busy=!helperOnline||Boolean(castPendingAction);
 const auto=$('#cast-autonext');
 $('#cast-autonext-row').hidden=opening||!supported||!series;
 if(castPendingAction?.action!=='autoNext')auto.value=cast.autoNext===false?'off':'on';
 auto.disabled=busy;
 const sleep=$('#cast-sleep'),timer=cast.sleep,left=timer?.mode==='time'?Math.max(1,Math.ceil(timer.seconds/60)):0;
 $('#cast-sleep-row').hidden=opening||!supported;
 const signature=left+':'+Boolean(series);
 if(sleep.dataset.options!==signature){
  sleep.dataset.options=signature;
  sleep.innerHTML=(left?'<option value="keep">'+left+' min left</option>':'')+'<option value="off">Off</option>'+
   sleepMinutes.map(m=>'<option value="'+m+'">'+(m===60?'1 hour':m+' minutes')+'</option>').join('')+
   '<option value="end">End of '+(series?'episode':'video')+'</option>';
 }
 if(castPendingAction?.action!=='sleep')sleep.value=timer?.mode==='end'?'end':left?'keep':'off';
 sleep.disabled=busy;
 const help=$('#cast-sleep-help'),text=timer?'Stops the video and saves your place'+(cast.screen?'.':', then turns off the TV.'):'';
 if(help.textContent!==text)help.textContent=text;
 help.hidden=opening||!timer;
}
function renderPlayerIdentity(cast){
 const item=playingItem(cast);
 $('#cast-title').textContent=item?.title||cast.title||'Video';
 const details=[personalCinema()||item?.type==='tv'?'':item?.year,item?.type==='tv'&&item.season!==undefined?'Season '+item.season+(item.episode!==undefined?', Episode '+item.episode:''):'',item?.episodeTitle].filter(Boolean);
 $('#cast-player-meta').textContent=details.join('\n');$('#cast-player-meta').hidden=!details.length;
 $('#cast-player-device').textContent=(cast.screen?.name||snapshot.profile?.name||'Your TV')+(cast.quality?' at '+cast.quality+'p':'');
 const art=$('#cast-player-art'),key=item?.poster&&item.id&&item.source?catalogKey(item):'';
 if(art.dataset.key!==key||!art.firstElementChild){art.dataset.key=key;art.classList.toggle('has-poster',Boolean(key));if(key){art.dataset.posterKey=key;art.dataset.size='large';}else{delete art.dataset.posterKey;delete art.dataset.size;}const image='<img class="poster-fallback" src="/icons/cinema-'+(key?'film':'tv')+'.svg" alt="">';art.innerHTML=key?'<span class="title-art-anchor">'+image+'</span>':image;window.loadCatalogPosters?.();}
}
function updateSeekPreview(value,duration){
 const seek=$('#cast-seek'),position=Math.max(0,Math.min(Number(duration)||0,Number(value)||0));
 seek.style.setProperty('--cast-progress',((duration>0?position/duration:0)*100)+'%');
 $('#cast-elapsed').textContent=castTime(position);seek.setAttribute('aria-valuetext',castTime(position)+' of '+castTime(duration));
}
const activeCast=()=>['loading','buffering','playing','paused'].includes(snapshot?.cast?.state);
const castTime=value=>{const n=Math.floor(Math.max(0,Number(value)||0));return (n>=3600?Math.floor(n/3600)+':':'')+String(Math.floor(n/60)%60).padStart(n>=3600?2:1,'0')+':'+String(n%60).padStart(2,'0');};
function openCast(playerShortcut=false){
  if(sheet.open)return;
  const restore=window.cinemaResume?.();
  castScreen=restore?.screen||(activeCast()||snapshot?.cast?.state==='ended'&&castSeries(snapshot.cast)?'player':'catalog');
  if(playerShortcut!==true&&needsProfile()){
   castScreen='catalog';
   profileMode='choose';viewerReturn='browse';libraryUI.page='profiles';libraryUI.confirm=null;catalogUI.mode='search';libraryUI.version++;
  }
  castSheetSignature='';catalogUI.signature='';delete $('#sheet-body').dataset.librarySignature;
  openSheet('cast',activeCast()?'Now playing':'Find a movie','');window.renderCast();
  if(restore)window.restoreCinemaScroll(restore);
}
$('#play-on-tv').onclick=()=>openCast();
let deviceTransfer=null;
const deviceFile=$('#device-file'),deviceButton=$('#choose-video'),transferNote=$('#transfer-note');
function transferStatus(message){
 transferNote.textContent=message;transferNote.hidden=!message;
}
const confirmFile=$('#file-confirm');
function resetFile(){
 confirmFile.hidden=true;deviceFile.value='';deviceButton.querySelector('span').textContent='Choose video';
}
function cancelTransfer(){
 if(!deviceTransfer){resetFile();transferStatus('');return;}$('#sheet-body').inert=false;$('#movie-library-nav').inert=false;
 deviceTransfer.controller.abort();
 if(deviceTransfer.id)void request('video/cancel',{id:deviceTransfer.id}).catch(()=>{});
}
sheet.addEventListener('close',cancelTransfer);
deviceButton.onclick=()=>{
 if(deviceTransfer){cancelTransfer();return;}if(!confirmFile.hidden){resetFile();return;}
 if(activeCast()){transferStatus('Stop the current video before choosing a file.');return;}
 transferStatus('');deviceFile.value='';deviceFile.click();
};
deviceFile.onchange=()=>{
 const file=deviceFile.files[0];if(!file)return;
 if(!file.size||file.size>2*1024**3){transferStatus('Choose an MP4 or MOV up to 2 GB.');resetFile();return;}
 confirmFile.querySelector('strong').textContent=file.name+' ('+(file.size/1048576).toFixed(1)+' MB)';
 confirmFile.hidden=false;deviceButton.querySelector('span').textContent='Cancel';
};
$('#send-video').onclick=async()=>{
 const file=deviceFile.files[0];
 if(!file||deviceTransfer)return;
 if(!file.size||file.size>2*1024**3){transferStatus('Choose an MP4 or MOV up to 2 GB.');return;}
 confirmFile.hidden=true;$('#sheet-body').inert=true;$('#movie-library-nav').inert=true;
 const job=deviceTransfer={controller:new AbortController()},signal=job.controller.signal;
 const label=deviceButton.querySelector('span');
 label.textContent='Cancel transfer';
 transferStatus('Sending video to the Pixel…');
 try{
  const {id,chunk}=await request('video/begin',{size:file.size});
  job.id=id;
  for(let offset=0;offset<file.size;offset+=chunk){
   if(signal.aborted)throw Error('Transfer cancelled.');
   const res=await fetch('/api/video/chunk',{method:'POST',headers:{Authorization:'Bearer '+access,...playbackHeaders(),'Content-Type':'application/octet-stream','X-Transfer':id,'X-Offset':String(offset)},body:await file.slice(offset,offset+chunk).arrayBuffer(),signal});
   const result=await res.json();
   if(!res.ok)throw Error(result.error||'Unable to transfer video.');
   transferStatus('Keep this screen open. Sent '+Math.floor(result.offset/file.size*100)+'% transferred');
  }
  if(signal.aborted)throw Error('Transfer cancelled.');
  if(!sheet.open||sheetKind!=='cast'||castScreen!=='link')throw Error('Transfer cancelled.');
  deviceButton.disabled=true;transferStatus('Opening video…');
  lastPlaybackOrigin='device';
  if(await action('cast/start',{uploadId:id},deviceButton)){
   job.id=null;transferStatus('');
   window.rememberCastSelection({title:'Device video'},snapshot?.cast?.id);
   castScreen='player';castSheetSignature='';window.renderCast();
  }else transferStatus($('#sheet-notice').textContent||'Could not start this video.');
 }catch(error){transferStatus(signal.aborted?'Transfer cancelled.':error.message||'Transfer failed. Try again.');}
 finally{
  if(job.id)void request('video/cancel',{id:job.id}).catch(()=>{});
  $('#sheet-body').inert=false;$('#movie-library-nav').inert=false;label.textContent='Choose video';deviceButton.disabled=false;deviceTransfer=null;deviceFile.value='';
 }
};
if(nativePlayback)deviceButton.hidden=true;
function openVideoInput(){resetFile();transferStatus('');castScreen='link';castSheetSignature='';window.renderCast();$('#sheet-body').scrollTop=0;}
function videoData(bytes){
  if(!bytes)return '0 MB';
  if(bytes<100000)return '<0.1 MB';
  return bytes>=1e9?(bytes/1e9).toFixed(2)+' GB':(bytes/1e6).toFixed(1)+' MB';
}
// Keep native summary keyboard handling and only hide content after closing.
const panelFolds=new WeakMap();
function foldPanel(panel,opening,button=null){
  const previous=panelFolds.get(panel);
  const from=panel.getBoundingClientRect().height;
  previous?.cancel();
  // iOS skips page transitions, but in-place folds only follow Reduce Motion.
  const instant=motionPreference.matches||!panel.animate;
  if(button){
    button.textContent=opening?'Show less':'Read more';
    button.setAttribute('aria-expanded',String(opening));
    panel.classList.toggle('short-summary',!opening);
  }else if(opening||instant)panel.open=opening;
  if(instant)return;
  const summary=panel.querySelector(':scope > summary');
  const to=button||opening?panel.getBoundingClientRect().height:
    summary.getBoundingClientRect().bottom-panel.getBoundingClientRect().top;
  panel.classList.toggle('fold-closing',!opening);
  panel.classList.add('fold-moving');
  let animation,observer;
  const cancel=()=>{
    observer?.disconnect();
    animation?.cancel();
    panel.classList.remove('fold-moving','fold-closing');
    panelFolds.delete(panel);
  };
  function run(start,end,duration){
    const current=animation=panel.animate([{height:start+'px'},{height:end+'px'}],{
      duration,easing:'cubic-bezier(.22,.75,.24,1)',fill:'both'
    });
    animation.onfinish=()=>{
      if(panelFolds.get(panel)?.animation!==current)return;
      if(!button)panel.open=opening;
      cancel();
    };
    panelFolds.set(panel,{opening,animation,cancel});
  }
  run(from,to,opening?290:225);
  // A usage query can replace its skeleton before the panel finishes opening.
  if(opening&&panel.matches('.usage-log')&&window.ResizeObserver){
    const content=panel.querySelector('.usage-body');
    let height=content.offsetHeight;
    observer=new ResizeObserver(()=>{
      if(!panel.isConnected||content.offsetHeight===height)return;
      height=content.offsetHeight;
      const start=panel.getBoundingClientRect().height;
      animation.cancel();
      run(start,panel.getBoundingClientRect().height,180);
    });
    observer.observe(content);
  }
}
$('#sheet-body').addEventListener('click',event=>{
  const summary=event.target.closest('details > summary');
  if(!summary||event.defaultPrevented)return;
  const panel=summary.parentElement;
  if(!panel.matches('.delivery,.play-options,.usage-log,.usage-server,.usage-more'))return;
  event.preventDefault();
  foldPanel(panel,!(panelFolds.get(panel)?.opening??panel.open));
});
function deliveryDetails(saved=false){
  return `<details class="delivery">
    <summary><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.1 19a10 10 0 1 1 15.8 0Z M5.6 12.5l1.2.3 M8.1 8.1l.8 1 M12 6.8V8 M12 14.6l5-5.1"/><circle cx="12" cy="14.6" r="1.75" fill="currentColor" stroke="none"/></svg>
      <span data-read="label"></span><span data-read="total"></span>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m3 6 5 5 5-5"/></svg>
    </summary>
    <dl>
      ${saved?'':'<dt>Recent download</dt><dd data-read="speed"></dd><dt>Video buffered on Pixel</dt><dd data-read="buffer"></dd>'}
      <dt>Session data</dt><dd data-read="total"></dd>
      <dt>Other servers</dt><dd data-read="other"></dd>
      <dt data-read="retries"></dt><dd data-read="retry"></dd>
      <dt>Discarded partial downloads</dt><dd data-read="lost"></dd>
    </dl>
    ${saved?'':'<stream-usage></stream-usage>'}
    <p>Estimated audio and video downloads, including preloading. Categories can overlap. Excludes web pages and network overhead.</p>
  </details>`;
}
function updateDelivery(el,d,cast){
  el.hidden=!d;
  if(!d)return;
  const speed=Number.isFinite(d.mbps)?(d.mbps>0&&d.mbps<.1?'<0.1':d.mbps.toFixed(1))+' Mbps':null;
  const slow=cast&&helperOnline&&(d.slow||cast.refill);
  const label=!cast?'Last session':!helperOnline?'Offline':cast.refill?'Session data':slow?'Slow stream':cast.state==='paused'?'Paused':speed||
    (cast.bufferAhead>0?Math.round(cast.bufferAhead)+'s buffered':cast.state==='loading'?'Connecting':'Waiting for video');
  const values={label,total:videoData(d.bytes),speed:helperOnline&&speed||'—',
    buffer:Number.isFinite(cast?.bufferAhead)?Math.round(cast.bufferAhead)+'s':'—',
    other:videoData(d.otherBytes),retries:d.retries+(d.retries===1?' retry':' retries'),
    retry:videoData(d.retryBytes),lost:videoData(d.discardedBytes)};
  el.classList.toggle('is-slow',!!slow);
  el.querySelectorAll('[data-read]').forEach(node=>{
    const value=values[node.dataset.read];
    if(node.textContent!==value)node.textContent=value;
  });
}
function savedDelivery(d){
  if(!d)return '';
  const host=document.createElement('div');
  host.innerHTML=deliveryDetails(true);
  updateDelivery(host.firstElementChild,d);
  return host.innerHTML;
}
window.renderCast=function(){
  window.refreshPickers?.();
  const cast=snapshot?.cast||{state:'idle'},active=activeCast(),ready=['playing','paused'].includes(cast.state);if(ready)castReadySession=cast.id;
  window.renderCinemaEntry?.();
  $('#play-on-tv').disabled=!helperOnline;$('#remote-playing').hidden=!active;$('#remote-playing').disabled=!helperOnline;
  $('#cast-entry-title').textContent=active?(cast.title||(castPresentation?.id===cast.id?castPresentation.title:'')||'Play on TV'):'Play on TV';
  $('#cast-entry-status').textContent=active?(!helperOnline?reconnectText:cast.delivery?.slow?'Slow stream':cast.state==='playing'?'Playing on '+(cast.screen?.name||'TV'):cast.state==='paused'?'Paused':cast.message||'Preparing movie…'):'Find a movie to watch';
  if(sheetKind!=='cast'||!sheet.open)return;
  // The server started the next episode itself. Follow it from the finished guide.
  if(castScreen==='episodes'&&guide?.origin==='player'&&active&&cast.follows&&cast.follows===guide.session){guide=null;castScreen='player';castSheetSignature='';lastPlaybackOrigin='catalog';}
  if(castScreen==='episodes'&&guide){renderEpisodes();return;}
  if(!active&&castScreen==='player'&&(cast.state==='ended'||(cast.state==='stopped'&&cast.id===castReadySession))&&castSeries(cast)&&!catalogUI.startBusy){openEpisodes(castSeries(cast));return;}
  if(!active&&castScreen==='player'){castScreen=lastPlaybackOrigin==='link'?'link':'catalog';if(lastPlaybackOrigin==='device'&&cast.state==='error'){castScreen='link';transferStatus(cast.message);}if(cast.state==='error'&&lastPlaybackOrigin==='catalog')window.catalogPlaybackFailed?.(cast.message);}
  if(castScreen==='subtitles'){if(active){window.renderSubtitles?.();return;}castScreen='catalog';castSheetSignature='';}
  if(!deviceTransfer&&castScreen!=='link'&&!confirmFile.hidden)resetFile();
  if(castScreen==='link'){
    if(!$('#cast-form')){
      $('#sheet-title').textContent='Add video';castSheetSignature='link';catalogUI.signature='';
      $('#sheet-body').innerHTML='<form id="cast-form" novalidate><label for="movie-link">Video link</label><input id="movie-link" name="movie" placeholder="Paste a video link" type="url" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" required maxlength="4096" value="'+esc(movieDraft)+'">'+qualitySummary('movie-quality')+'<p id="cast-form-message" class="help" role="status"></p><button id="cast-start" class="primary wide" type="submit"><img src="/icons/play.svg" alt="">Play on TV</button></form><p class="cast-footnote">'+(nativePlayback?'Keep your phone on the same Wi-Fi as the TV.':'Keep the remote server awake while watching.')+'</p>';
      if(!nativePlayback){
        const choose=document.createElement('button');
        choose.id='open-device-video';choose.className='secondary-action wide';
        choose.innerHTML='<img src="/icons/cinema-upload.svg" alt=""><span>Choose video from device<small>MP4 or MOV</small></span>'+cinemaIcon('chevron-right');
        choose.onclick=()=>deviceButton.click();
        $('#cast-form').after(choose);
      }
      if(personalCinema()){
        const form=$('#cast-form'),tray=document.createElement('div');
        tray.className='video-tray';
        form.before(tray);
        tray.append(form);
        if($('#open-device-video'))tray.append($('#open-device-video'));
        tray.append($('#sheet-body .cast-footnote'));
        tray.insertAdjacentHTML('beforebegin','<div class="video-backdrop" aria-hidden="true"><span class="backdrop-frame"><span class="title-art-anchor"><img src="/icons/cinema-horizon.svg" alt=""></span></span></div>');
        $('#movie-link').placeholder='Paste a link here';
        $('#cast-start').innerHTML=cinemaIcon('play')+'Play on TV';
        const choice=$('#open-device-video span');
        if(choice)choice.innerHTML='Choose a file<small>MP4 or MOV from this device</small>';
      }
      const linkQuality=$('#link-quality');
      if(linkQuality){linkQuality.value=startupQuality();linkQuality.onchange=()=>rememberQualityMode(linkQuality.value);}
      $('#movie-link').oninput=event=>{movieDraft=event.target.value;};
      $('#cast-form').onsubmit=async event=>{
        event.preventDefault();if(castSubmitting)return;castSubmitting=true;movieDraft=$('#movie-link').value;
        try{await window.playVideoSelection({url:movieDraft,manual:true,quality:startupQuality(),title:'the selected video',origin:'link'},$('#cast-start'));}finally{castSubmitting=false;window.renderCast();}
      };
    }
    $('#cast-start').lastChild.textContent=screenAction();$('#cast-start').disabled=castSubmitting||!helperOnline||!playbackEnabled();
    $('#cast-form-message').textContent=['error','stopped','ended'].includes(cast.state)?cast.message:'';
    return;
  }
  if(castScreen==='catalog'){window.renderCatalog?.();return;}
  const player=castScreen==='player'&&active,opening=player&&!ready&&castReadySession!==cast.id;
  if(!player)return;
  const signature=cast.id+'player';
  window.remoteMotion?.prepare($('#sheet-body'),(opening?'cast:opening:':'cast:player:')+cast.id);
  if(signature!==castSheetSignature){
    castSheetSignature=signature;seekEditing=false;$('#sheet-notice').hidden=true;
    $('#sheet-title').textContent=opening?screenAction():'Now playing';
    {
      $('#sheet-body').innerHTML=`<div class="cast-playing">
        <section id="cast-opening" class="cast-opening" aria-labelledby="cast-opening-title" hidden><div id="cast-opening-art" class="cast-opening-art"></div><h3 id="cast-opening-title"></h3><p id="cast-opening-meta"></p><div id="cast-opening-status-slot"></div><div id="cam-warning" hidden><p role="alert"><strong>CAM detected</strong> This appears to be a camera recording. Picture and sound may be poor.</p><button type="button" class="primary wide" id="accept-cam">Play anyway</button></div><div id="opening-steps" hidden></div><div id="cast-opening-progress" class="cast-opening-progress" role="progressbar" aria-label="Preparing video"><span></span></div><p id="cast-opening-help"></p></section>
        <section id="cast-player-identity" class="cast-player-identity" aria-labelledby="cast-title"><div id="cast-player-art" class="cast-player-art" aria-hidden="true"></div><div class="cast-player-copy"><h3 id="cast-title"></h3><p id="cast-player-meta"></p><div class="player-state"><p id="cast-player-device"></p></div></div></section>
        <p id="cast-status" class="cast-status" role="status"></p>
        <div id="cast-refill" hidden>
          <div><span>Refilling video buffer</span><strong id="refill-time"></strong></div>
          <progress aria-label="Video buffer" max="20" value="0"></progress>
          <span id="refill-info"></span>
        </div>
        ${deliveryDetails()}
        <div id="cast-timeline"><label class="sr-only" for="cast-seek">Movie position</label><input id="cast-seek" type="range" min="0" max="1" step="1" value="0"><div class="cast-times"><output id="cast-elapsed" for="cast-seek" aria-live="off">0:00</output><span id="cast-duration">0:00</span></div>
          <div class="cast-transport" role="group" aria-label="Playback controls"><button id="cast-rewind" aria-label="Back 10 seconds"><img src="/icons/cinema-back-ten.svg" alt=""></button><button id="cast-toggle" class="primary" aria-label="Pause movie"><img src="/icons/cinema-pause.svg" alt=""></button><button id="cast-forward" aria-label="Forward 10 seconds"><img src="/icons/cinema-forward-ten.svg" alt=""></button></div>
          <div id="cast-episodes" class="episode-actions" hidden><button id="cast-guide"><img src="/icons/cinema-list.svg" alt="">Episodes</button><button id="cast-next">Next episode<img src="/icons/cinema-chevron-right.svg" alt=""></button></div>
          <div class="cast-subtitles" id="cast-server-row" hidden><label class="sr-only" for="cast-server">Playback server</label><select id="cast-server" data-inline-label="true" data-short-label="${personalCinema()?'Server':''}"></select></div>
          <div class="cast-subtitles" id="cast-autonext-row" hidden><label class="sr-only" for="cast-autonext">Next episode</label><select id="cast-autonext" data-inline-label="true"><option value="on">Plays automatically</option><option value="off">Waits for you</option></select></div>
          <div class="cast-subtitles" id="cast-sleep-row" hidden><label class="sr-only" for="cast-sleep">Sleep timer</label><select id="cast-sleep" data-inline-label="true" aria-describedby="cast-sleep-help"></select></div><p id="cast-sleep-help" class="help" hidden></p>
          <div class="cast-subtitles"><label class="sr-only" for="cast-quality">Video quality</label><select id="cast-quality" data-inline-label="true" aria-describedby="cast-quality-help"></select></div><p id="cast-quality-help" class="help"></p>
          <div class="cast-subtitles"><label class="sr-only" for="cast-subtitle">Subtitles</label><select id="cast-subtitle" data-inline-label="true"><option value="off">Off</option></select></div><p id="cast-subtitle-help" class="help" hidden></p><button id="cast-subtitle-tools" class="subtitle-text-action">Find subtitles &amp; adjust timing<img src="/icons/cinema-chevron-right.svg" alt=""></button>
          <div class="cast-volume" role="group" aria-labelledby="cast-volume-label"><span id="cast-volume-label">Volume</span><button id="cast-mute" aria-label="Mute or unmute TV"><img src="/icons/cinema-volume-x.svg" alt=""></button><button id="cast-volume-down" aria-label="Lower TV volume"><img src="/icons/cinema-minus.svg" alt=""></button><button id="cast-volume-up" aria-label="Raise TV volume"><img src="/icons/cinema-plus.svg" alt=""></button></div><p id="cast-volume-help" class="help" hidden>Connect the TV remote to adjust volume.</p>
        </div>
        <div class="cast-secondary"><button id="cast-browse" class="catalog-back"><img src="/icons/cinema-search.svg" alt="">Find another movie</button><button id="cast-stop">Stop playback</button></div><p class="cast-footnote sr-only">Playback continues when you close this sheet.</p><p id="cast-progress-warning" class="help" role="status" hidden></p>
      </div>`;
      $('#cast-seek').oninput=event=>{seekEditing=true;updateSeekPreview(event.target.value,snapshot.cast.duration);};
      $('#cast-seek').onpointercancel=()=>{seekEditing=false;window.renderCast();};
      $('#cast-seek').onchange=event=>{const position=Number(event.target.value);seekEditing=false;void castCommand({action:'seek',position},event.target);};
      $('#cast-toggle').onclick=event=>castCommand({action:snapshot.cast.state==='paused'?'play':'pause'},event.currentTarget);
      $('#cast-rewind').onclick=event=>castCommand({action:'seek',position:Math.max(0,snapshot.cast.position-10)},event.currentTarget);
      $('#cast-forward').onclick=event=>castCommand({action:'seek',position:Math.min(snapshot.cast.duration-1,snapshot.cast.position+10)},event.currentTarget);
      $('#cast-guide').onclick=()=>openEpisodes(castSeries(snapshot.cast));
      $('#cast-next').onclick=()=>openEpisodes(castSeries(snapshot.cast),'player',true);
      $('#cast-subtitle-tools').onclick=()=>window.openSubtitleTools?.();
      $('#cast-subtitle').onchange=event=>castCommand({action:'subtitle',subtitle:event.target.value},event.target);
      $('#cast-server').onchange=event=>castCommand({action:'server',provider:event.target.value},event.target);
      $('#cast-autonext').onchange=event=>castCommand({action:'autoNext',enabled:event.target.value==='on'},event.target);
      $('#cast-sleep').onchange=event=>{const value=event.target.value;if(value!=='keep')void castCommand({action:'sleep',sleep:/^\d+$/.test(value)?Number(value):value},event.target);};
      $('#cast-quality').onchange=event=>{const quality=qualityValue(event.target.value);void castCommand({action:'quality',quality},event.target).then(ok=>{if(ok)rememberQualityMode(quality);if(ok&&[480,720,1080].includes(quality)){movieQuality=String(quality);storage.set('remote-movie-quality',movieQuality);}});};
      for(const [id,key]of [['cast-mute','MUTE'],['cast-volume-down','VOLDOWN'],['cast-volume-up','VOLUP']])$('#'+id).onclick=event=>snapshot.cast.screen?action('screen/volume',{id:snapshot.cast.id,key},event.currentTarget):action('key',{key},event.currentTarget);
      $('#cast-browse').onclick=()=>window.browseMovies();
      $('#cast-stop').onclick=event=>castCommand({action:'stop'},event.currentTarget);
    }
    $('#sheet-title').focus({preventScroll:true});
  }
  if(!player)return;
  $('#sheet-title').textContent=opening?screenAction():'Now playing';
  $('.cast-playing').classList.toggle('is-opening',opening);$('#cast-opening').hidden=!opening;$('#cast-player-identity').hidden=opening;$('#cast-browse').hidden=opening;
  const inline=!opening&&personalCinema();
  const statusHost=opening?$('#cast-opening-status-slot'):inline?$('.player-state'):$('.cast-playing');
  if($('#cast-status').parentElement!==statusHost){if(opening||inline)statusHost.prepend($('#cast-status'));else $('#cast-player-identity').after($('#cast-status'));}
  $('#cast-episodes').hidden=opening||!castSeries(cast);
  $('#cast-next').disabled=!ready||cast.busy||!helperOnline;
  renderSeriesFlow(cast,opening);
  const refill=helperOnline&&cast.refill;
  $('#cast-refill').hidden=!refill;
  $('.cast-playing').classList.toggle('recovering',Boolean(!opening&&(refill||!helperOnline||cast.transitionError)));
  if(personalCinema()){
   arrangePlayerControls(opening);
   if(inline&&$('#cast-refill').parentElement!==statusHost)statusHost.append($('#cast-refill'));
  }
  if(refill){
    const bar=$('#cast-refill progress');
    bar.max=refill.target;bar.value=refill.ahead;
    $('#refill-time').textContent=Math.floor(refill.ahead)+'s / '+Math.ceil(refill.target)+'s';
    $('#refill-info').textContent=[Number.isFinite(cast.delivery?.mbps)?cast.delivery.mbps.toFixed(1)+' Mbps':'',
      moviePlaybackLabels[cast.provider],cast.quality?cast.quality+'p':''].filter(Boolean).join('   ');
  }
  updateDelivery($('.cast-playing .delivery'),cast.delivery,cast);
  if(opening)renderCastOpening(cast);else renderPlayerIdentity(cast);
  const warning=Boolean(cast.camWarning);
  $('#cam-warning').hidden=!warning;
  $('#accept-cam').disabled=!helperOnline||Boolean(castPendingAction);
  $('#accept-cam').onclick=e=>castCommand({action:'acceptCam'},e.currentTarget);
  if($('#opening-details'))$('#opening-details').hidden=warning;
  $('#cast-opening-status-slot').hidden=warning;
  if(!personalCinema())$('#cast-opening-progress').hidden=warning;
  if($('#cast-progress-warning')){$('#cast-progress-warning').textContent=snapshot.library?.warning||'';$('#cast-progress-warning').hidden=!snapshot.library?.warning;}
  const pending=castPendingAction?.id===cast.id?castPendingAction:null;
  const pendingMessage=pending?({server:'Preparing '+moviePlaybackLabels[pending.provider]+'…',pause:'Pausing…',play:'Resuming…',seek:'Seeking to '+castTime(pending.position)+'…',subtitle:'Changing subtitles…',quality:typeof pending.quality==='number'?'Preparing '+pending.quality+'p video…':'Changing quality…',stop:'Stopping playback…'})[pending.action]:'';
  const refilling=cast.state==='paused'&&Boolean(cast.message);
  let statusMessage=!helperOnline?reconnectText:pendingMessage||(!cast.busy&&!cast.transitionError&&cast.state==='playing'&&cast.delivery?.slow?'Video may pause while the buffer refills':'')||(refill&&cast.message==='Buffering video…'?'Slow stream':cast.switchingTo?'Preparing '+moviePlaybackLabels[cast.switchingTo]+'…':'')||cast.transitionError||((refilling||cast.busy)&&cast.message?cast.message:cast.state==='playing'?'Playing':cast.state==='paused'?'Paused':cast.message||'Preparing movie…');
  if(opening&&personalCinema()&&helperOnline&&!pendingMessage){
   if(/^Waiting for the TV player/i.test(statusMessage))statusMessage=cast.screen?'Waiting for the player…':'Waiting for your TV…';
   else if(/^Preparing (movie|video)/i.test(statusMessage))statusMessage='Preparing video…';
  }
  if(inline){
    const showProgress=Boolean(refill&&!pendingMessage&&!cast.transitionError);
    $('#cast-refill').hidden=!showProgress;
    if(showProgress)statusMessage='Buffering…';
    $('#cast-player-device').hidden=statusMessage!=='Playing';
    window.cinemaScreenPicker?.($('.player-tools'),cast);
  }
  if($('#cast-status').textContent!==statusMessage)$('#cast-status').textContent=statusMessage;
  $('#cast-status').classList.toggle('sr-only',!opening&&statusMessage==='Playing');
  $('#cast-status').classList.toggle('cast-loading',Boolean((!ready||pending||cast.busy||refilling||(inline&&refill))&&helperOnline&&!opening));
  $('#cast-timeline').hidden=opening||!cast.title;
  $('#cast-stop').textContent=opening?'Cancel':personalCinema()?'Stop':'Stop playback';
  $('#cast-stop').disabled=!helperOnline||pending?.action==='stop'||$('#cast-stop').dataset.busy==='true';
  const seek=$('#cast-seek');seek.max=Math.floor(cast.duration||1);
  if(!seekEditing){seek.value=Math.floor(pending?.action==='seek'?pending.position:cast.position||0);updateSeekPreview(seek.value,cast.duration);}
  $('#cast-duration').textContent=castTime(cast.duration);
  $('#cast-toggle').setAttribute('aria-label',cast.state==='paused'?'Resume movie':'Pause movie');
  $('#cast-toggle img').src='/icons/cinema-'+(cast.state==='paused'?'play':'pause')+'.svg';
  for(const el of [seek,$('#cast-toggle'),$('#cast-rewind'),$('#cast-forward')])el.disabled=!helperOnline||!ready||cast.busy||Boolean(pending)||el.dataset.busy==='true'||el!==$('#cast-toggle')&&!(cast.duration>0);
  const server=$('#cast-server');
  $('#cast-server-row').hidden=nativePlayback||!cast.provider||!!cast.deviceVideo;
  if(cast.provider){
    const key=cast.provider+String(cast.automatic)+cast.subtitleMedia?.type;
    if(server.dataset.active!==key){
      server.dataset.active=key;
      const choices=playbackLabels(cast.subtitleMedia?.type);
      server.replaceChildren(...Object.entries(choices).map(([id,name])=>
        new Option(id===cast.provider&&cast.automatic?name+' (Auto)':name,id)));
    }
    server.value=cast.provider;
    server.disabled=!ready||!helperOnline||cast.busy||Boolean(pending);
  }
  const quality=$('#cast-quality'),qualities=cast.qualities?.length?cast.qualities:cast.quality?[cast.quality]:[],canAdapt=!nativePlayback&&(cast.canAdapt||Boolean(cast.qualityMode)),autoOptions=(cast.autoOptions||[]).filter(h=>qualities.includes(h)),qualitySignature=JSON.stringify([qualities,canAdapt,autoOptions]);
  if(quality.dataset.qualities!==qualitySignature){quality.dataset.qualities=qualitySignature;quality.innerHTML=(canAdapt?'<option value="auto">Auto up to 720p</option><option value="saver">Data Saver</option>':'')+autoOptions.map(h=>'<option value="auto'+h+'">Auto up to '+(h===2160?'4K':h+'p')+'</option>').join('')+qualities.map(h=>'<option value="'+Number(h)+'">'+Number(h)+'p'+(h===720?' HD':h===1080?' Full HD':h===2160?' 4K':'')+'</option>').join('');}
  quality.value=cast.qualityMode==='saver'&&canAdapt?'saver':autoOptions.includes(cast.autoCeiling)&&cast.qualityMode==='auto'?'auto'+cast.autoCeiling:(cast.adaptive||cast.qualityMode==='auto')&&canAdapt?'auto':String(cast.quality||'');quality.disabled=!helperOnline||!ready||cast.busy||Boolean(pending)||qualities.length<2;
  $('#cast-quality-help').textContent=!Array.isArray(cast.qualities)?'Restart the remote server to change quality while watching.':qualities.length>1?(quality.value.startsWith('auto')?'Auto adjusts to your connection.':'Locked at '+cast.quality+'p. Changing quality briefly reloads your video.'):'This stream offers one video quality.';
  quality.dataset.playing=cast.quality?cast.quality+'p':'';
  const subtitles=$('#cast-subtitle'),tracks=cast.subtitles||[],trackSignature=JSON.stringify(tracks);
  if(subtitles.dataset.tracks!==trackSignature){subtitles.dataset.tracks=trackSignature;subtitles.innerHTML='<option value="off">Off</option>'+tracks.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.label)+'</option>').join('');}
  subtitles.value=pending?.action==='subtitle'?pending.subtitle:cast.subtitle||'off';subtitles.disabled=!helperOnline||!ready||cast.busy||Boolean(pending)||!tracks.length;
  quality.closest('.cast-subtitles').hidden=!!cast.deviceVideo;
  $('#cast-quality-help').hidden=!!cast.deviceVideo;
  $('#cast-quality-help').classList.toggle('sr-only',qualities.length>1);
  const captions=$('.player-tools .player-captions');
  subtitles.closest('.cast-subtitles').hidden=!!captions||!!cast.deviceVideo&&!tracks.length;
  if(captions){
    const current=tracks.find(t=>t.id===cast.subtitle)?.label;
    const label=current?.replace(/\s+\([^()]*\)$/, '')||'Subtitles';
    if(captions.lastElementChild.textContent!==label)captions.lastElementChild.textContent=label;
    captions.setAttribute('aria-label',current?'Subtitles, '+current:'Subtitles');
    captions.disabled=!helperOnline||!ready||cast.busy||Boolean(pending);
  }
  $('#cast-subtitle-help').hidden=!!captions||!!cast.deviceVideo||tracks.length>0;
  $('#cast-subtitle-help').textContent=cast.subtitleStatus==='loading'?'Checking subtitles… The movie can play while this finishes.':!ready?'Checking subtitles while the video opens…':cast.subtitleStatus==='failed'?'Subtitles could not be loaded.':'This stream does not include subtitle tracks.';
  for(const id of ['cast-mute','cast-volume-down','cast-volume-up']){const b=$('#'+id);b.disabled=(!cast.screen&&!tvEnabled())||b.dataset.busy==='true';}
  const output=cast.screen?.name||(cast.screen?'player':'TV');
  $('.cast-volume').setAttribute('aria-label',output+' volume');
  $('#cast-mute').setAttribute('aria-label','Mute or unmute '+output);
  $('#cast-volume-up').setAttribute('aria-label','Raise '+output+' volume');
  $('#cast-volume-down').setAttribute('aria-label','Lower '+output+' volume');
  $('#cast-volume-help').hidden=!!cast.screen||tvEnabled();
  window.remoteMotion?.present($('#sheet-body'),(opening?'cast:opening:':'cast:player:')+cast.id);
};
async function castCommand(data,button){
  const id=snapshot?.cast?.id;if(!id||castPendingAction?.id===id&&(data.action!=='stop'||castPendingAction.action==='stop'))return;
  let accepted=false;const pending={...data,id};castPendingAction=pending;window.renderCast();
  if(button){button.dataset.busy='true';button.classList.add('pending');button.disabled=true;}inFlight++;
  // Stop may supersede a pending change. Never let its late reply restore an old session.
  try{const result=await request('cast/control',{...data,id});if(castPendingAction===pending&&snapshot?.cast?.id===id){saveSnapshot(result);accepted=true;}}
  catch(error){if(castPendingAction===pending&&snapshot?.cast?.id===id)notify(error.message,{error:true});}
  finally{inFlight--;if(button){delete button.dataset.busy;button.classList.remove('pending');}if(castPendingAction===pending)castPendingAction=null;render();}
  return accepted;
}
window.renderCast();
