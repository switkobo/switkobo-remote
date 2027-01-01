'use strict';
(()=>{
 const languages={en:'English',fr:'French',es:'Spanish',pt:'Portuguese',ar:'Arabic',hi:'Hindi',de:'German',it:'Italian',ru:'Russian',ja:'Japanese',ko:'Korean',zh:'Chinese',yo:'Yoruba'};
 const ui={id:null,page:'manage',revision:0,selected:'off',delay:0,language:'en',busy:false,searching:false,results:null,error:'',message:'',applying:null,settings:false,sequence:0};
 let pendingKeySetup=hash.get('subtitleSetup')==='1';
 const secureKeyEntry=()=>location.protocol==='https:'||['localhost','127.0.0.1','[::1]','::1'].includes(location.hostname);
 function secureSetupURL(){const port=Number(snapshot?.installation?.httpsPort);if(!access||!Number.isInteger(port)||port<1024||port>65535)return null;const url=new URL(location.href);url.protocol='https:';url.port=String(port);url.pathname='/';url.search='';url.hash=new URLSearchParams({access,subtitleSetup:'1'}).toString();return url;}
 const available=()=>Number(snapshot?.subtitles?.version)>=1;
 const active=()=>sheet.open&&(sheetKind==='subtitle-settings'||sheetKind==='cast'&&castScreen==='subtitles');
 const cast=()=>snapshot?.cast||{};
 const dirty=()=>ui.selected!==(cast().subtitle||'off')||Math.round(Number(ui.delay)*1000)/1000!==Number(cast().subtitleDelay||0);
 window.subtitleDraftDirty=(navigating=false)=>available()&&active()&&((ui.page==='settings'&&(Boolean($('#subtitle-api-key')?.value)||$('#subtitle-default-language')?.value!==(snapshot?.subtitles?.language||'en')))||(sheetKind==='cast'&&!ui.applying&&(ui.page==='manage'||!navigating)&&dirty()));
 function navigate(page){if(ui.page==='search'&&page!=='search'){ui.sequence++;ui.searching=false;}ui.page=page;ui.revision++;ui.error='';ui.message='';window.renderCast();if(sheetKind==='subtitle-settings')render();$('#sheet-body').scrollTop=0;$('#sheet-title').focus({preventScroll:true});}
 function leave(){if(ui.page==='manage'&&ui.timing){showTiming(false);return;}requestClose(()=>{if(sheetKind==='subtitle-settings'){dismissSheet();return;}if(ui.page==='manage'){castScreen='player';castSheetSignature='';window.renderCast();$('#cast-subtitle-tools')?.focus({preventScroll:true});}else navigate('manage');});}
 function reset(){ui.timing=false;ui.id=cast().id;ui.selected=cast().subtitle||'off';ui.delay=cast().subtitleDelay||0;ui.language=snapshot?.subtitles?.language||'en';ui.page='manage';ui.revision++;ui.error='';ui.message='';ui.results=null;ui.applying=null;ui.busy=false;ui.searching=false;ui.sequence++;}
 window.openSubtitleTools=()=>{if(ui.id!==cast().id||!ui.applying)reset();castScreen='subtitles';window.renderCast();$('#sheet-body').scrollTop=0;$('#sheet-title').focus({preventScroll:true});};
 $('#subtitle-settings').onclick=()=>{ui.page='settings';ui.revision++;ui.error='';ui.message='';ui.settings=true;openSheet('subtitle-settings','Subtitle settings','');render();};
 const languageOptions=()=>Object.entries(languages).map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('');
 function showTiming(open){
  const body=$('#sheet-body');
  if(open)ui.trackScroll=body.scrollTop;
  ui.timing=open;
  window.renderCast();
  body.scrollTop=open?0:ui.trackScroll||0;
  (open?$('#sheet-title'):$('#open-timing'))?.focus({preventScroll:true});
 }
 function preparePreferences(){
  const form=$('#subtitle-settings-form');
  if(!form||!personalCinema()||sheetKind!=='cast')return;
  form.classList.add('caption-preferences');
  const intro=$('.subtitle-intro');
  intro.outerHTML='<div class="video-backdrop preferences-art" aria-hidden="true"><span class="backdrop-frame"><span class="title-art-anchor"><img src="/icons/cinema-horizon.svg" alt=""></span></span></div>';
  const label=form.querySelector('label[for="subtitle-default-language"]');
  label.insertAdjacentHTML('afterend','<p id="default-scope">Search starts in this language on every device using this server.</p>');
  $('#subtitle-default-language').setAttribute('aria-describedby','default-scope');
  form.append($('#subtitle-status'));
  form.after($('#subtitle-managed-key'));
  $('#subtitle-key-remove').nextElementSibling.textContent='Downloads may include a provider credit.';
 }
 function prepareTracks(){
  const title=$('.track-title');
  if(!title||!personalCinema())return;
  title.classList.add('caption-art');
  if(ui.page==='search'){
   const form=$('#subtitle-search-form');
   form.querySelector('label').classList.add('sr-only');
   $('#subtitle-search').innerHTML=cinemaIcon('search')+'Search';
   $('#subtitle-search').setAttribute('aria-label','Search subtitles');
   form.nextElementSibling.textContent='Choose the release that matches your video.';
   return;
  }
  const button=document.createElement('button');
  button.type='button';button.id='open-timing';
  button.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>Adjust timing<span></span>'+cinemaIcon('chevron-right');
  button.onclick=()=>showTiming(true);
  $('.subtitle-actions').before(button);
  $('.subtitle-actions').nextElementSibling.textContent='SRT or VTT files up to 2 MB are saved on the server.';
  $('#subtitle-apply').nextElementSibling.id='subtitle-reload-note';
  $('#sync-position').after(Object.assign(document.createElement('div'),{id:'sync-times'}));
  $('#sync-times').innerHTML='<span></span><span></span>';
 }
 function syncTrackView(c,busy){
  const button=$('#open-timing');
  if(!button)return;
  button.hidden=ui.selected==='off';
  button.disabled=busy;
  const note=$('#subtitle-reload-note');
  note.hidden=!dirty();
  note.textContent='Applying changes briefly reloads the video.';
  const delay=Number(ui.delay);
  button.querySelector('span').textContent=Number.isFinite(delay)&&delay?(delay>0?'+':'')+delay+' s':'';
  $('#subtitle-timing-section').hidden=!ui.timing;
  $('#subtitle-timing-section').classList.toggle('adjusting-captions',!!ui.timing);
  const times=$('#sync-times');
  times.firstChild.textContent=castTime(c.position||0);
  times.lastChild.textContent=c.duration?castTime(c.duration):'';
  $('#subtitle-reset').disabled=busy||delay===0;
  $('#subtitle-delay-help').textContent=!Number.isFinite(delay)||Math.abs(delay)>120?'Enter a value between −120 and 120 seconds.':delay===0?'Original timing':Math.abs(delay)+' s '+(delay<0?'earlier':'later');
  $('#subtitle-apply').textContent=ui.applying?'Applying changes…':ui.timing?'Apply timing':'Apply changes';
 }
 function syncMeter(c,busy){
  const delay=Number(ui.delay)||0;
  $('#timing-scale').style.setProperty('--offset',Math.max(-46,Math.min(46,delay*8))+'%');
  const position=Number(c.position)||0,duration=Number(c.duration)||0;
  const player=$('#sync-controls');
  player.hidden=!personalCinema();
  if(player.hidden)return;
  const paused=c.state==='paused';
  const play=$('#sync-toggle');
  play.setAttribute('aria-label',paused?'Resume movie':'Pause movie');
  if(play.dataset.state!==c.state){play.dataset.state=c.state;play.innerHTML=cinemaIcon(paused?'play':'pause');}
  const progress=$('#sync-position');
  progress.hidden=!duration;
  progress.max=duration||1;progress.value=position;
  for(const button of player.querySelectorAll('button')){
   button.disabled=busy||!helperOnline||c.busy||!!castPendingAction||!['playing','paused'].includes(c.state)||button!==play&&!duration;
  }
 }
 function listMatches(items,context){
  const number=key=>String(context?.[key]??'').padStart(2,'0');
  const marker=context?.type==='tv'?'s'+number('season')+'e'+number('episode'):String(context?.year||'');
  const token=marker&&new RegExp('(?:^|[^a-z0-9])'+marker.replace(/[^a-z0-9]/gi,'')+'(?:$|[^0-9])','i');
  const matches=r=>!!token&&token.test(r.release||'');
  const ordered=[...items].sort((a,b)=>Number(matches(b))-Number(matches(a)));
  const best=matches(ordered[0]);
  return ordered.map((r,i)=>
   (i===0?'<h3>'+(best?(context.type==='tv'?'Episode match':'Year match'):'Available subtitles')+'</h3>':i>0&&matches(ordered[i-1])&&!matches(r)?'<h3>Other versions</h3>':'')+
   '<button class="subtitle-result" data-result="'+esc(r.id)+'"><span><strong>'+esc(r.label)+(r.hearingImpaired?' (SDH)':'')+'</strong><small>'+esc(r.release||'Release details unavailable')+'</small></span>'+cinemaIcon('plus')+'</button>').join('');
 }
 function settingsHTML(){return '<p class="subtitle-intro"><strong>Search preferences</strong> These defaults apply to all devices using this server.</p><section id="subtitle-managed-key" class="subtitle-key-connection" hidden><h3 id="subtitle-managed-key-title">Shared subtitle key is ready</h3><p id="subtitle-managed-key-text">Your key stays on the server.</p></section><form id="subtitle-settings-form"><section id="subtitle-key-connection" class="subtitle-key-connection" aria-labelledby="subtitle-key-connection-title" hidden><h3 id="subtitle-key-connection-title">Enter your key securely</h3><p id="subtitle-key-connection-text">This connection uses HTTP, so key entry is locked. Open the secure remote to enter your key.</p><button id="subtitle-open-secure" type="button" class="primary wide">Open secure key setup<img src="/icons/cinema-external-link.svg" alt=""></button><p>Save your key once in the secure remote.</p><a id="subtitle-secure-help" href="/setup/" target="_blank" rel="noopener noreferrer">Set up secure access</a></section><label id="subtitle-api-key-label" for="subtitle-api-key">'+(snapshot?.subtitles?.configured?'Replace API key':'Wyzie API key')+'</label><input id="subtitle-api-key" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="512" placeholder="'+(snapshot?.subtitles?.configured?'A key is saved on the server':'wyzie-…')+'"><label for="subtitle-default-language">Default subtitle language</label><select id="subtitle-default-language">'+languageOptions()+'</select><button id="subtitle-settings-save" class="primary wide" type="submit">Save subtitle settings</button></form><button id="subtitle-key-remove" class="subtitle-text-action danger"'+(!snapshot?.subtitles?.configured?' hidden':'')+'>Remove saved key</button><p class="subtitle-small">Free-provider downloads may include an opening provider credit. Importing your own file does not use the service.</p><a id="subtitle-get-key" class="subtitle-external" href="https://sub.wyzie.io/redeem" target="_blank" rel="noopener noreferrer">Get a free Wyzie key<img src="/icons/cinema-external-link.svg" alt=""></a>';}
 function manageHTML(){return '<div class="track-title"><p id="subtitle-context" class="subtitle-context"></p></div><div id="subtitle-tracks" class="subtitle-track-list" role="radiogroup" aria-label="Subtitle track"></div><div class="subtitle-actions"><button id="subtitle-find"><img src="/icons/cinema-search.svg" alt="">Find subtitles</button><button id="subtitle-import"><img src="/icons/cinema-upload.svg" alt="">Import subtitle file</button><input id="subtitle-file" class="sr-only" type="file" accept=".srt,.vtt,text/vtt,application/x-subrip" tabindex="-1"></div><p class="subtitle-small">Import an SRT or VTT file up to 2 MB. Files are saved on the remote server.</p><section id="subtitle-timing-section" class="subtitle-timing-section" aria-labelledby="subtitle-timing-title"><h3 id="subtitle-timing-title">Subtitle timing</h3><div id="sync-controls" hidden><div class="cast-transport"><button id="sync-back" aria-label="Back 10 seconds">'+cinemaIcon('back-ten')+'</button><button id="sync-toggle"></button><button id="sync-ahead" aria-label="Forward 10 seconds">'+cinemaIcon('forward-ten')+'</button></div><progress id="sync-position" aria-label="Movie position"></progress></div><div id="timing-scale" aria-hidden="true"></div><div class="subtitle-timing"><button id="subtitle-earlier" aria-label="Show subtitles 0.5 seconds earlier"><img src="/icons/cinema-minus.svg" alt=""><span>Earlier</span></button><div><label class="sr-only" for="subtitle-delay">Subtitle timing adjustment in seconds</label><input id="subtitle-delay" type="number" inputmode="decimal" step="0.5" min="-120" max="120"><span>seconds</span></div><button id="subtitle-later" aria-label="Show subtitles 0.5 seconds later"><span>Later</span><img src="/icons/cinema-plus.svg" alt=""></button></div><div class="subtitle-timing-caption"><p id="subtitle-delay-help">Positive values show text later.</p><button id="subtitle-reset">Reset</button></div></section><button id="subtitle-apply" class="primary wide">Apply changes</button><p class="subtitle-small">Applying briefly reloads the movie near your current position. Searching and importing do not interrupt it.</p>';}
 function searchHTML(){return '<div class="track-title"><p id="subtitle-context" class="subtitle-context"></p></div><form id="subtitle-search-form"><label for="subtitle-language">Language</label><select id="subtitle-language">'+languageOptions()+'</select><button id="subtitle-search" class="primary wide" type="submit"><img src="/icons/cinema-search.svg" alt="">Search subtitles</button></form><p class="subtitle-small">Choose release details that match your video. A different cut can have different timing.</p><div id="subtitle-results" class="subtitle-results"></div><button id="subtitle-search-settings" class="subtitle-text-action">Subtitle search settings</button>';}
 function render(){
  if(!active())return;
  if(sheetKind==='cast'&&ui.id!==cast().id)reset();
  const body=$('#sheet-body');$('#sheet-title').textContent=ui.page==='settings'?'Subtitle settings':ui.page==='search'?'Find subtitles':ui.timing?'Subtitle timing':'Subtitles';
  const signature='subtitle:'+ui.id+':'+ui.page+':'+ui.revision+':'+available();
  if(body.dataset.subtitleSignature!==signature||!body.querySelector('#subtitle-status')){body.dataset.subtitleSignature=signature;
   window.remoteMotion?.prepare(body,'cast:subtitles:'+ui.page);
   body.innerHTML=(!available()?'<p class="subtitle-intro">Subtitle tools are ready for the next PC helper update. Keep watching; the helper can be restarted after your movie.</p>':ui.page==='settings'?settingsHTML():ui.page==='search'?searchHTML():manageHTML())+'<p id="subtitle-status" class="subtitle-status" role="status"></p>';
   if(available()){if(ui.page==='settings')preparePreferences();else prepareTracks();bind();}
   if(ui.page==='manage'&&available()){const feedback=document.createElement('p');feedback.id='subtitle-footer-status';feedback.className='subtitle-status';feedback.setAttribute('aria-hidden','true');$('#subtitle-status').classList.add('sr-only');$('#subtitle-action-footer').replaceChildren(feedback,$('#subtitle-apply'));}
   syncFooter();
   window.remoteMotion?.present(body,'cast:subtitles:'+ui.page);window.refreshPickers?.();
  }
  if(!available())return;
  const c=cast(),context=c.subtitleMedia,m=c.subtitleMedia?.title||c.title;
  const art=$('.track-title');
  if(art&&personalCinema()&&!art.querySelector('.movie-art')){
   const item=playingItem(c);
   if(item?.poster){art.insertAdjacentHTML('afterbegin','<span class="movie-art" data-size="large" data-poster-key="'+esc(catalogKey(item))+'"><span class="title-art-anchor"><img class="poster-fallback" src="/icons/cinema-film.svg" alt=""></span></span>');loadCatalogPosters();}
  }
  if($('#subtitle-context'))$('#subtitle-context').textContent=[m,ui.timing?(c.subtitles||[]).find(t=>t.id===ui.selected)?.label:context?.type==='tv'?'Season '+context.season+', Episode '+context.episode:context?.year].filter(Boolean).join('\n');
  if(ui.applying?.accepted&&!c.busy&&['playing','paused'].includes(c.state)){
   if(c.subtitle===ui.applying.selected&&Number(c.subtitleDelay||0)===ui.applying.delay){ui.message=c.subtitleWarning||'Subtitle changes applied.';ui.error='';}
   else ui.error=c.transitionError||'The player did not apply that change. Your previous subtitles are still selected.';
   ui.applying=null;
  }
  const busy=ui.busy||Boolean(ui.applying);
  if(ui.page==='manage'){
   syncMeter(c,busy);
   const tracks=[{id:'off',label:'Off',origin:''},...(c.subtitles||[])],holder=$('#subtitle-tracks'),trackSignature=JSON.stringify(tracks);
   if(holder.dataset.tracks!==trackSignature){holder.dataset.tracks=trackSignature;holder.innerHTML=tracks.map(t=>'<button class="subtitle-track" data-track="'+esc(t.id)+'" role="radio" aria-checked="false"><span><strong>'+esc(t.label)+'</strong>'+(t.origin&&t.origin!=='source'?'<small>'+esc(t.origin==='search'?(t.release||'Downloaded subtitle'):t.origin==='import'?'Imported file':'Video source')+'</small>':'')+'</span><img src="/icons/cinema-check.svg" alt="" hidden></button>').join('');
    for(const b of holder.querySelectorAll('button')){b.onclick=()=>selectTrack(b.dataset.track);b.onkeydown=event=>{const keys=['ArrowDown','ArrowUp','ArrowRight','ArrowLeft','Home','End'];if(!keys.includes(event.key))return;event.preventDefault();const buttons=[...holder.querySelectorAll('button')],i=buttons.indexOf(b),next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(i+(['ArrowUp','ArrowLeft'].includes(event.key)?-1:1)+buttons.length)%buttons.length;selectTrack(buttons[next].dataset.track);buttons[next].focus();};}
   }
   for(const b of holder.querySelectorAll('button')){const selected=b.dataset.track===ui.selected;b.setAttribute('aria-checked',String(selected));b.tabIndex=selected?0:-1;b.querySelector('img').hidden=!selected;b.disabled=busy;}
   $('#subtitle-timing-section').hidden=ui.selected==='off';if(document.activeElement!==$('#subtitle-delay'))$('#subtitle-delay').value=String(ui.delay);
   const delay=Number(ui.delay),valid=Number.isFinite(delay)&&Math.abs(delay)<=120;
   $('#subtitle-delay-help').textContent=!valid?'Enter a value between −120 and 120 seconds.':delay===0?'No timing adjustment.':new Intl.NumberFormat(undefined,{minimumFractionDigits:1,maximumFractionDigits:3}).format(Math.abs(delay))+' seconds '+(delay<0?'earlier.':'later.');
   for(const id of ['subtitle-earlier','subtitle-later','subtitle-reset','subtitle-delay','subtitle-find','subtitle-import'])$('#'+id).disabled=busy;
   $('#subtitle-apply').disabled=busy||!valid||!dirty()||!helperOnline||c.busy||!['playing','paused'].includes(c.state);$('#subtitle-apply').textContent=ui.applying?'Applying changes…':'Apply changes';
   syncTrackView(c,busy);
  }
  if(ui.page==='search'){
   $('#subtitle-search').disabled=ui.searching||ui.busy||!snapshot.subtitles.configured||!c.subtitleMedia;$('#subtitle-language').disabled=ui.searching||ui.busy;
   const results=$('#subtitle-results'),key=ui.searching?'searching':JSON.stringify(ui.results);if(results.dataset.results!==key){results.dataset.results=key;results.innerHTML=ui.searching?cinemaSkeleton('subtitles','Searching subtitle providers'):ui.results?.length?listMatches(ui.results,context):ui.results?'<p class="empty">No subtitles found in this language. Try another language or import a file.</p>':'';for(const b of results.querySelectorAll('button'))b.onclick=()=>download(b.dataset.result);}
   for(const b of results.querySelectorAll('button'))b.disabled=ui.busy;
  }
  if(ui.page==='settings'){const secure=secureKeyEntry(),managed=Boolean(snapshot.subtitles.managed),url=secureSetupURL();$('#subtitle-managed-key').hidden=!managed;$('#subtitle-managed-key-title').textContent=snapshot.subtitles.configured?'Shared subtitle key is ready':'Check your server’s subtitle settings';$('#subtitle-managed-key-text').textContent=snapshot.subtitles.configured?'No key setup is needed on this device.':'Update the subtitle key on the remote server to enable search.';$('#subtitle-get-key').hidden=managed;$('#subtitle-key-connection').hidden=secure||managed;$('#subtitle-api-key-label').hidden=!secure||managed;$('#subtitle-api-key').hidden=!secure||managed;$('#subtitle-open-secure').hidden=!url||managed;$('#subtitle-open-secure').firstChild.nodeValue=snapshot.subtitles.configured?'Replace key securely':'Open secure key setup';$('#subtitle-key-connection-title').textContent=snapshot.subtitles.configured?'One key is shared by your devices':'Enter your key securely';$('#subtitle-secure-help').hidden=!url;if(!secure)$('#subtitle-key-connection-text').textContent=url?(snapshot.subtitles.configured?'Subtitle search is ready on all connected devices. Use secure setup only to replace the key.':'This connection uses HTTP, so key entry is locked. Open the secure remote to enter your key.'):'Enable secure access on the remote server to enter your key from this phone.';$('#subtitle-api-key').disabled=ui.busy||!secure||managed;$('#subtitle-default-language').disabled=ui.busy;$('#subtitle-settings-save').disabled=ui.busy;$('#subtitle-settings-save').textContent=secure&&!managed?'Save subtitle settings':'Save language preference';$('#subtitle-settings-save').classList.toggle('subtitle-language-save',!secure||managed);$('#subtitle-key-remove').disabled=ui.busy;$('#subtitle-key-remove').hidden=managed||!snapshot.subtitles.configured;if($('#default-scope')){
    if(managed&&snapshot.subtitles.configured){
     $('#subtitle-managed-key-title').textContent='Subtitle search is ready';
     $('#subtitle-managed-key-text').textContent='The key is saved on your server.';
    }
    $('#subtitle-settings-save').textContent=ui.busy?'Saving…':managed||!secure?'Save language':'Save settings';
   }
   if(ui.busy)$('#subtitle-settings-save').dataset.busy='true';else delete $('#subtitle-settings-save').dataset.busy;}
  let message=ui.error||snapshot.subtitles.warning||ui.message;
  if(!ui.error){if(ui.applying)message='Preparing the subtitle change…';else if(ui.searching)message='';else if(ui.busy)message='Saving subtitle changes…';else if(ui.page==='search'&&!snapshot.subtitles.configured)message=snapshot.subtitles.managed?(snapshot.subtitles.warning||'Check subtitle configuration on the PC.'):'Add your Wyzie key once on the PC or in Subtitle search settings.';else if(ui.page==='search'&&!c.subtitleMedia)message='This video has no title details for online search. You can import a file instead.';}
  const status=$('#subtitle-status');if(status.textContent!==message){status.textContent=message;if(ui.error&&ui.page!=='manage')status.scrollIntoView({block:'nearest',behavior:motionPreference.matches?'auto':'smooth'});}status.classList.toggle('is-error',Boolean(ui.error));if(ui.page==='manage'){const feedback=$('#subtitle-footer-status');feedback.textContent=message;feedback.classList.toggle('is-error',Boolean(ui.error));syncFooter();}
 }
 function selectTrack(id){if(ui.busy||ui.applying)return;ui.selected=id;if(id==='off')ui.delay=0;ui.message='';ui.error='';render();}
 function changeDelay(delta){ui.delay=Math.max(-120,Math.min(120,Math.round(((Number(ui.delay)||0)+delta)*1000)/1000));ui.message='';ui.error='';render();}
 function bind(){
  if(ui.page==='manage'){
   $('#sync-toggle').onclick=e=>castCommand({action:cast().state==='paused'?'play':'pause'},e.currentTarget);
   for(const [id,delta] of [['#sync-back',-10],['#sync-ahead',10]])$(id).onclick=e=>{
    const c=cast();
    if(c.duration>0)void castCommand({action:'seek',position:Math.max(0,Math.min(c.duration-1,(c.position||0)+delta))},e.currentTarget);
   };
   $('#subtitle-delay').oninput=e=>{ui.delay=e.target.value===''?NaN:Number(e.target.value);ui.message='';render();};$('#subtitle-earlier').onclick=()=>changeDelay(-.5);$('#subtitle-later').onclick=()=>changeDelay(.5);$('#subtitle-reset').onclick=()=>{ui.delay=0;ui.error='';ui.message='';render();};$('#subtitle-find').onclick=()=>navigate('search');$('#subtitle-import').onclick=()=>$('#subtitle-file').click();$('#subtitle-file').onchange=importFile;
   $('#subtitle-apply').onclick=async event=>{if(ui.busy||ui.applying)return;const chosen={selected:ui.selected,delay:Math.round(Number(ui.delay)*1000)/1000,accepted:false};ui.delay=chosen.delay;ui.applying=chosen;ui.error='';render();const ok=await castCommand({action:'subtitle',subtitle:chosen.selected,delay:chosen.delay},event.currentTarget);if(ok&&ui.applying===chosen)chosen.accepted=true;else if(!ok){ui.applying=null;ui.error='The subtitle change could not be requested. Try again.';}render();};
  }else if(ui.page==='search'){$('#subtitle-language').value=ui.language;$('#subtitle-language').onchange=e=>{ui.language=e.target.value;ui.results=null;ui.error='';render();};$('#subtitle-search-form').onsubmit=search;$('#subtitle-search-settings').onclick=()=>navigate('settings');}
  else if(ui.page==='settings'){$('#subtitle-default-language').value=snapshot.subtitles.language||'en';$('#subtitle-settings-form').onsubmit=saveSettings;$('#subtitle-open-secure').onclick=()=>{const url=secureSetupURL();if(url)location.assign(url.href);};$('#subtitle-key-remove').onclick=()=>saveSettings(null,true);}
 }
 async function search(event){event.preventDefault();if(ui.searching||ui.busy)return;const id=ui.id,sequence=++ui.sequence;ui.searching=true;ui.error='';ui.message='';render();try{const result=await request('subtitles/search',{id,language:ui.language});if(ui.id===id&&ui.sequence===sequence)ui.results=result.results;}catch(error){if(ui.id===id&&ui.sequence===sequence)ui.error=error.message;}finally{if(ui.id===id&&ui.sequence===sequence){ui.searching=false;render();}}}
 async function download(result){if(ui.busy)return;inFlight++;const id=ui.id;ui.busy=true;ui.error='';render();try{const data=await request('subtitles/download',{id,result});if(ui.id!==id||snapshot?.cast?.id!==id)return;saveSnapshot(data);ui.selected=data.added.id;navigate('manage');ui.message='Subtitle added. Apply changes to use it.';}catch(error){if(ui.id===id)ui.error=error.message;}finally{inFlight--;if(ui.id===id){ui.busy=false;render();}}}
 async function importFile(event){const file=event.target.files?.[0];event.target.value='';if(!file||ui.busy)return;inFlight++;const id=ui.id;ui.busy=true;ui.error='';render();try{if(!/\.(srt|vtt)$/i.test(file.name)||file.size>2000000)throw Error('Choose an SRT or VTT file smaller than 2 MB.');const bytes=new Uint8Array(await file.arrayBuffer()),encoding=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8';let text;try{text=new TextDecoder(encoding,{fatal:true}).decode(bytes);}catch{throw Error('This file encoding is unsupported. Save it as UTF-8 and try again.');}const data=await request('subtitles/import',{id,name:file.name,text});if(ui.id!==id||snapshot?.cast?.id!==id)return;saveSnapshot(data);ui.selected=data.added.id;ui.message='File imported. Apply changes to use it.';}catch(error){if(ui.id===id)ui.error=error.message;}finally{inFlight--;if(ui.id===id){ui.busy=false;render();}}}
 async function saveSettings(event,remove=false){event?.preventDefault();if(ui.busy)return;inFlight++;ui.busy=true;ui.error='';render();const input=$('#subtitle-api-key'),key=input.value;try{if(key&&!secureKeyEntry())throw Error('Use the secure app address or this PC to save an API key.');const result=await request('subtitles/settings',{...(remove?{removeKey:true}:key?{key}:{}),language:$('#subtitle-default-language').value});snapshot.subtitles=result;input.value='';ui.message=remove?'Saved key removed.':$('#default-scope')?'Subtitle settings saved.':'Subtitle settings saved on this PC.';$('#subtitle-key-remove').hidden=!result.configured;}catch(error){ui.error=error.message;}finally{inFlight--;ui.busy=false;render();}}
 function syncFooter(){
  const visible=active()&&available()&&sheetKind==='cast'&&ui.page==='manage';
  const action=visible&&(!personalCinema()||dirty()||!!ui.applying);
  $('#subtitle-action-footer').hidden=!(action||visible&&$('#subtitle-footer-status')?.textContent);
  if(visible)$('#subtitle-apply').hidden=!action;
 }
 const previousRender=window.renderCast;window.renderCast=function(){return window.remoteMotion.transaction(()=>{previousRender();if(pendingKeySetup&&secureKeyEntry()&&helperOnline&&access&&!sheet.open){pendingKeySetup=false;showView('settings');$('#subtitle-settings').click();}if(sheetKind==='subtitle-settings')render();syncFooter();});};
 sheet.addEventListener('close',syncFooter);
 window.subtitleBackAction=()=>({label:ui.page==='manage'&&!ui.timing?'Back to Now playing':'Back to subtitles',run:leave});
 window.renderSubtitles=render;
})();
