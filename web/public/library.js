'use strict';
const libraryUI={page:'search',entries:[],revision:-1,loading:false,manageBusy:false,error:'',version:0,key:null,confirm:null,entryReturn:null,historyLimit:30,discovery:null,discoverBusy:false,discoverError:'',discoverSequence:0,source:storage.get('remote-discover-source')||'aether',type:'all'};
const discoveryLabels={...sourceLabels};
Object.assign(libraryUI,{service:'all',network:false});
if(!discoveryLabels[libraryUI.source])libraryUI.source='aether';
const libraryAvailable=()=>Number(snapshot?.library?.version)>=1;
// Recover public identity on reload without blocking playback controls on catalog requests.
window.playbackPresentation=cast=>{const entry=libraryUI.entries.find(e=>e.key===cast.historyKey);if(!entry&&cast.historyKey&&libraryAvailable()&&!libraryUI.loading&&!libraryUI.historyFailed&&Number(snapshot?.library?.revision)>libraryUI.revision)void loadHistory();return entry?.media||null;};
const historyKey=(item,season,episode)=>item.type==='tv'?'tv:'+item.id+':'+season+':'+episode:'movie:'+item.id;
const historyEntry=(item,season,episode)=>libraryUI.entries.find(e=>e.key===historyKey(item,season,episode));
window.movieResumeLabel=(item,season,episode)=>{const e=historyEntry(item,season,episode);return e&&!e.completed&&e.position>=10?'Resume '+castTime(e.position):'';};
// The remote's Cinema button previews the title watched most recently.
const cinemaEntry={key:'',job:0,retryAt:0};
window.renderCinemaEntry=()=>{
 const button=$('#play-on-tv'),art=$('#cinema-entry-art'),note=$('#cinema-entry-note');
 // Positions save constantly during playback, so history refreshes only once nothing is playing.
 if(helperOnline&&libraryAvailable()&&!libraryUI.loading&&!libraryUI.historyFailed&&(libraryUI.revision<0||!activeCast()&&Number(snapshot.library.revision)>libraryUI.revision))void loadHistory();
 const entry=libraryUI.entries.find(e=>!e.completed&&e.position>=10)||libraryUI.entries[0],media=entry?.media;
 note.textContent=media?(entry.completed?'Last watched ':'Continue ')+media.title:'';note.hidden=!media;
 const key=media?.poster?catalogKey(media):'';
 if(key===cinemaEntry.key||key&&Date.now()<cinemaEntry.retryAt)return;
 cinemaEntry.key=key;const job=++cinemaEntry.job,clear=()=>{art.hidden=true;art.style.backgroundImage='';delete button.dataset.art;};
 if(!key){clear();return;}
 request('catalog/artwork',{id:media.id,source:media.source,type:media.type}).then(async data=>{
  if(job!==cinemaEntry.job)return;
  if(!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data.image))throw Error();
  const decoded=new Image();decoded.src=data.image;await decoded.decode();
  if(job!==cinemaEntry.job)return;
  art.style.backgroundImage='url("'+data.image+'")';art.hidden=false;button.dataset.art=data.wide?'wide':'poster';
 }).catch(()=>{if(job!==cinemaEntry.job)return;clear();cinemaEntry.key='';cinemaEntry.retryAt=Date.now()+60000;});
};
const libraryNav=()=>'<nav class="movie-view-nav" aria-label="Movie views">'+
 (personalCinema()?personalTabs:[['browse','Browse','discover'],['search','Search','search'],['history','History','history'],['usage','Data usage','usage']]).map(([id,label,icon])=>
 '<button type="button" id="movie-view-'+id+'" data-library-view="'+id+'" data-symbol="'+icon+'"><img src="/icons/cinema-'+icon+'.svg" alt="">'+label+'</button>').join('')+'</nav>';
let movieTabTransition=null;
window.settleMovieTabs=()=>{const t=movieTabTransition;if(!t)return;movieTabTransition=null;for(const a of t.animations)a?.cancel();t.ghost?.remove();$('#sheet-body').classList.remove('library-switching');};
function ensureMoviePane(){const body=$('#sheet-body');if(sheetKind!=='cast'||!body.childNodes.length)return null;let pane=$('#library-page-content');if(!pane){pane=document.createElement('div');pane.id='library-page-content';pane.append(...body.childNodes);body.append(pane);}return pane;}
window.movieMotionSurface=ensureMoviePane;
function beginTabSlide(previous,direction){const pane=ensureMoviePane(),body=$('#sheet-body');if(!pane||window.remoteMotion.stablePanes||motionPreference.matches||!previous)return;const width=body.clientWidth,ghost=previous.node;ghost.removeAttribute('id');ghost.classList.add('library-outgoing');ghost.setAttribute('aria-hidden','true');ghost.inert=true;ghost.style.cssText='position:absolute;pointer-events:none;left:'+pane.offsetLeft+'px;top:'+(pane.offsetTop-(previous.scrollTop||0))+'px;width:'+pane.clientWidth+'px;';for(const e of ghost.querySelectorAll('[id]'))e.removeAttribute('id');body.append(ghost);body.classList.add('library-switching');const animations=[window.remoteMotion.tabIn(pane,direction*width),window.remoteMotion.tabOut(ghost,-direction*width)],transition={ghost,animations};movieTabTransition=transition;Promise.all(animations.map(a=>a?.finished.catch(()=>{}))).then(()=>{ghost.remove();if(movieTabTransition===transition){movieTabTransition=null;body.classList.remove('library-switching');}});}
let movieViews=['browse','search','history','usage'];
let finding=false;
const cinemaPage=()=>libraryUI.page==='search'?(finding?'search':'browse'):libraryUI.page==='discover'&&!personalCinema()?'browse':libraryUI.page;
function cloneLibraryPane(pane){
 const copy=pane.cloneNode(true);
 copy.querySelector('.hero-film')?.remove();
 return copy;
}
function switchLibraryView(next,{focus=true}={}){
 if(finding&&next!=='search'&&catalogUI.busy&&!catalogUI.query){cancelTyping();catalogUI.busy=false;catalogUI.searched=false;}
 const previousPage=cinemaPage();
 if(!['discover','search','usage'].includes(next)&&!movieViews.includes(next))return;
 const target=next==='browse'?'search':next;
 if(next===previousPage&&target===libraryUI.page&&!libraryUI.confirm){
   if(next==='search')$('#movie-search')?.focus();
   else $('#sheet-body').scrollTop=0;
   return;
 }
 window.settleMovieTabs();const pane=ensureMoviePane(),previous=!window.remoteMotion.stablePanes&&!motionPreference.matches&&pane?{node:cloneLibraryPane(pane),scrollTop:$('#sheet-body').scrollTop}:null,direction=movieViews.indexOf(next)>movieViews.indexOf(previousPage)?1:-1;
 $('#sheet-body').dataset.tabSwitching='true';
 try{if(target==='search')finding=next==='search';libraryUI.page=target;libraryUI.confirm=null;catalogUI.mode='search';catalogUI.revision++;libraryUI.version++;window.renderCast();$('#sheet-body').scrollTop=0;}finally{delete $('#sheet-body').dataset.tabSwitching;}
 if(focus)(next==='search'?$('#movie-search'):$('#movie-view-'+next))?.focus({preventScroll:true});
 if(window.remoteMotion.stablePanes)window.remoteMotion.fadeIOSPane(ensureMoviePane());
 else beginTabSlide(previous,direction);
 if(next==='discover'&&!libraryUI.discovery&&!libraryUI.discoverBusy)void loadDiscovery();
}
function bindLibraryNav(){for(const b of $$('#movie-library-nav [data-library-view]'))b.onclick=()=>switchLibraryView(b.dataset.libraryView);}
// Claim deliberate horizontal touch gestures only; leave native scrolling and editing alone.
(()=>{
 const body=$('#sheet-body'),surface=body.parentElement;let gesture=null,suppressClickUntil=0;
 const available=()=>sheet.open&&sheetKind==='cast'&&castScreen==='catalog'&&catalogUI.mode==='search'&&movieViews.includes(cinemaPage())&&!libraryUI.confirm&&!catalogUI.startBusy&&!libraryUI.manageBusy&&!inFlight&&!$('#movie-library-nav').hidden&&!sheet.querySelector('[role="listbox"]');
 const ownsGesture=target=>{
  if(target.closest('input,textarea,select,label,a,[contenteditable="true"],[role="combobox"],[role="slider"],button:not(.movie-result):not(.watch-row):not([data-library-view])'))return true;
  for(let e=target;e&&e!==surface;e=e.parentElement){const overflow=getComputedStyle(e).overflowX;if(e.matches('.discover-section .movie-results')||/auto|scroll/.test(overflow)&&e.scrollWidth>e.clientWidth+1)return true;}
  return false;
 };
 surface.addEventListener('touchstart',event=>{
  gesture=null;suppressClickUntil=0;if(event.touches.length!==1||!event.target.closest('#sheet-body,#movie-library-nav')||!available()||ownsGesture(event.target))return;
  const touch=event.touches[0];if(touch.clientX<24||touch.clientX>innerWidth-24)return;
  gesture={id:touch.identifier,x:touch.clientX,y:touch.clientY,page:libraryUI.page,start:performance.now(),claimed:false};
 },{passive:true});
 surface.addEventListener('touchmove',event=>{
  const g=gesture;if(!g)return;if(event.touches.length!==1||!available()||g.page!==libraryUI.page){gesture=null;return;}
  const touch=[...event.touches].find(t=>t.identifier===g.id);if(!touch){gesture=null;return;}
  const dx=touch.clientX-g.x,dy=touch.clientY-g.y;
  if(!g.claimed){if(Math.abs(dy)>10&&Math.abs(dy)>=Math.abs(dx)){gesture=null;return;}if(Math.abs(dx)<12||Math.abs(dx)<Math.abs(dy)*1.5)return;if(!event.cancelable){gesture=null;return;}g.claimed=true;}
  if(event.cancelable)event.preventDefault();
 },{passive:false});
 surface.addEventListener('touchend',event=>{
  const g=gesture;gesture=null;if(!g||!g.claimed)return;suppressClickUntil=performance.now()+500;if(event.cancelable)event.preventDefault();
  const touch=[...event.changedTouches].find(t=>t.identifier===g.id);if(!touch||event.touches.length||!available()||g.page!==libraryUI.page||performance.now()-g.start>1200)return;
  const dx=touch.clientX-g.x,dy=touch.clientY-g.y,threshold=Math.max(48,Math.min(80,body.clientWidth*.18));
  if(Math.abs(dx)<threshold||Math.abs(dx)<Math.abs(dy)*1.5)return;
  const next=movieViews[movieViews.indexOf(cinemaPage())+(dx<0?1:-1)];if(next)switchLibraryView(next,{focus:false});
 },{passive:false});
 surface.addEventListener('touchcancel',()=>{if(gesture?.claimed)suppressClickUntil=performance.now()+500;gesture=null;},{passive:true});
 surface.addEventListener('click',event=>{if(performance.now()<suppressClickUntil&&!event.target.closest('#movie-library-nav,#movie-view-discover,.cinema-head')){suppressClickUntil=0;event.preventDefault();event.stopImmediatePropagation();}},true);
 sheet.addEventListener('close',()=>{gesture=null;suppressClickUntil=0;window.settleMovieTabs();});
})();
function progressRows(entries,quick=false){return entries.map(e=>{const m=e.media;return (quick?'<div class="resume-line">':'')+'<button class="watch-row" data-history-key="'+esc(e.key)+'"><span class="movie-art watch-art"'+(m.poster?' data-poster-key="'+esc(catalogKey(m))+'"':'')+'><img class="poster-fallback" src="/icons/cinema-film.svg" alt=""></span><span class="watch-copy"><strong>'+esc(m.title)+'</strong><small>'+(m.type==='tv'?'Season '+m.season+', Episode '+m.episode+'<br>':'')+(e.completed?'Watched':castTime(e.position)+' of '+castTime(e.duration))+'</small><progress value="'+e.position+'" max="'+e.duration+'" aria-label="Watch progress"></progress></span><img class="watch-chevron" src="/icons/cinema-chevron-right.svg" alt=""></button>'+(quick?'<button class="resume-now" data-resume="'+esc(e.key)+'" aria-label="Resume '+esc(m.title)+' at '+castTime(e.position)+'"><img src="/icons/cinema-play.svg" alt=""></button></div>':'');}).join('');}
function bindHistoryRows(){bindPersonalHistory();for(const b of $$('#sheet-body [data-history-key]'))b.onclick=()=>window.remoteMotion.transaction(()=>{
 const saved=libraryUI.entries.find(e=>e.key===b.dataset.historyKey);
 if(personalCinema()&&saved){
  openPick({...saved.media,source:'tmdb'},false,saved.media);
  return;
 }
 const body=$('#sheet-body');libraryUI.entryReturn={page:libraryUI.page,scroll:body.scrollTop,key:b.dataset.historyKey};
 savedGuide=null;libraryUI.key=b.dataset.historyKey;libraryUI.page='entry';libraryUI.confirm=null;catalogUI.selected=null;catalogUI.mode='search';catalogUI.detailError='';catalogUI.error='';libraryUI.version++;
 window.renderCast();body.scrollTop=0;$('#sheet-title').focus({preventScroll:true});
});}
function backFromSavedTitle(){window.remoteMotion.transaction(()=>{
 const target=libraryUI.entryReturn||{page:'history',scroll:0};libraryUI.page=target.page;libraryUI.confirm=null;libraryUI.version++;catalogUI.mode='search';catalogUI.revision++;
 window.renderCast();$('#sheet-body').scrollTop=target.scroll;
 if(target.key)$('#sheet-body [data-history-key="'+CSS.escape(target.key)+'"]')?.focus({preventScroll:true});
});}
// Saved progress may refresh while the entry is entering. Patch its data in
// place so decoded posters, focus and pressed controls are not discarded.
function patchSavedTitle(parent,desired){
 const matches=(a,b)=>a.nodeType===b.nodeType&&(a.nodeType!==Node.ELEMENT_NODE||(a.tagName===b.tagName&&(a.id||b.id?a.id===b.id:a.classList[0]===b.classList[0])));
 let cursor=parent.firstChild;
 for(const next of [...desired.childNodes]){
  let node=cursor;
  if(!node||!matches(node,next)){
   node=cursor&&[...parent.childNodes].slice([...parent.childNodes].indexOf(cursor)+1).find(n=>matches(n,next)&&next.nodeType===Node.ELEMENT_NODE&&(next.id||next.classList.length));
   if(!node)node=next.cloneNode(true);parent.insertBefore(node,cursor);
  }
  if(node.nodeType===Node.TEXT_NODE){if(node.nodeValue!==next.nodeValue)node.nodeValue=next.nodeValue;}
  else if(node.nodeType===Node.ELEMENT_NODE){
   if(!node.matches('stream-usage,#saved-guide')&&!(node.matches('.movie-art,.screen-art')&&node.dataset.posterKey===next.dataset.posterKey)){
    for(const a of [...node.attributes])if(!next.hasAttribute(a.name)&&a.name!=='data-busy'&&!(a.name==='style'&&node.matches('.movie-preview')))node.removeAttribute(a.name);
    for(const a of [...next.attributes])if(node.getAttribute(a.name)!==a.value)node.setAttribute(a.name,a.value);
    patchSavedTitle(node,next);
   }
  }
  cursor=node.nextSibling;
 }
 while(cursor){const next=cursor.nextSibling;cursor.remove();cursor=next;}
}
function invalidateSuggestions(){libraryUI.discovery=null;libraryUI.discoverSequence++;libraryUI.discoverBusy=false;}
function updateHistoryProfile(entries){const signature=JSON.stringify(entries.map(e=>[e.media.type,e.media.id,e.media.genres,e.position>=30||e.completed]).sort());if(signature!==libraryUI.profileSignature){libraryUI.profileSignature=signature;invalidateSuggestions();}}
// The library is newest first. Keep every checkpoint, but list each title once.
let historyFilter='all';
function historyView(titles){
 const rows=titles.filter(e=>historyFilter==='all'||e.completed===(historyFilter==='done'));
 const filters='<div class="cinema-filter" role="group" aria-label="Filter history">'+['all','progress','done'].map((v,i)=>'<button data-history-filter="'+v+'" aria-pressed="'+(historyFilter===v)+'">'+['All','In progress','Watched'][i]+'</button>').join('')+'</div>';
 if(!rows.length)return filters+'<p class="empty">No titles in this view yet.</p>';
 const lead=rows.find(e=>!e.completed);
 const fraction=e=>Math.min(1,e.position/Math.max(1,e.duration));
 const caption=e=>(e.media.type==='tv'?'S'+e.media.season+' E'+e.media.episode+' &nbsp; ':'')+(e.completed?'Watched':e.duration>e.position?Math.ceil((e.duration-e.position)/60)+' min left':castTime(e.position));
 let html=filters;
 if(lead)html+='<div class="history-feature"><button class="cinema-banner" data-history-key="'+esc(lead.key)+'">'+cover(lead.media,true)+'<strong>'+esc(lead.media.title)+'</strong><small>'+caption(lead)+'</small><progress aria-label="Watch progress" value="'+fraction(lead)+'" max="1"></progress></button>'+
 '<button data-resume-key="'+esc(lead.key)+'" aria-label="Resume '+esc(lead.media.title)+'">'+cinemaIcon('play')+'</button></div>';
 const today=new Date();today.setHours(0,0,0,0);
 const yesterday=new Date(today);yesterday.setDate(today.getDate()-1);
 const others=rows.filter(e=>e!==lead);
 let group='';
 for(const e of others.slice(0,libraryUI.historyLimit)){
  const date=new Date(e.updatedAt);
  const label=date>=today?'Today':date>=yesterday?'Yesterday':date.toLocaleDateString(undefined,{day:'numeric',month:'long',...(date.getFullYear()!==today.getFullYear()?{year:'numeric'}:{})});
  if(label!==group){group=label;html+='<h3>'+esc(label)+'</h3>';}
  html+='<button class="watch-row" data-history-key="'+esc(e.key)+'"><span class="movie-art watch-art"'+(e.media.poster?' data-poster-key="'+esc(catalogKey(e.media))+'"':'')+'><img class="poster-fallback" src="/icons/cinema-film.svg" alt=""></span><span class="watch-copy"><strong>'+esc(e.media.title)+'</strong><small>'+caption(e)+'</small>'+
   (e.completed?'':'<progress value="'+fraction(e)+'" max="1" aria-label="Watch progress"></progress>')+'</span>'+cinemaIcon(e.completed?'check':'chevron-right')+'</button>';
 }
 return html+(others.length>libraryUI.historyLimit?'<button id="history-more" class="secondary-action wide">Show more history</button>':'');
}
function bindPersonalHistory(){
 for(const b of $$('[data-history-filter]'))b.onclick=()=>{
  if(historyFilter===b.dataset.historyFilter)return;
  historyFilter=b.dataset.historyFilter;libraryUI.historyLimit=30;libraryUI.version++;
  window.renderCast();$('#sheet-body').scrollTop=0;
 };
 const play=$('[data-resume-key]');
 if(play)play.onclick=()=>{
  const e=libraryUI.entries.find(x=>x.key===play.dataset.resumeKey);
  if(e)void window.playVideoSelection({libraryKey:e.key,restart:false,title:e.media.title,origin:'catalog',presentation:e.media},play);
 };
}
function historyTitles(){
 const seen=new Set();
 return libraryUI.entries.filter(({media})=>{
  const key=media.type+':'+media.id;
  if(seen.has(key))return false;
  seen.add(key);return true;
 });
}
function continued(){return historyTitles().filter(e=>!e.completed&&e.position>=10).slice(0,3);}
async function loadHistory(){if(libraryUI.loading||!libraryAvailable())return;const epoch=viewerEpoch;libraryUI.loading=true;libraryUI.historyFailed=false;try{const data=await request('library');if(epoch!==viewerEpoch)return;libraryUI.watchlist=data.watchlist||[];libraryUI.viewerRevision=data.viewer?.revision;if(data.viewer)snapshot.viewer=data.viewer;libraryUI.entries=data.entries;updateHistoryProfile(data.entries);libraryUI.revision=data.revision;libraryUI.error=data.warning||'';libraryUI.version++;}catch(e){if(epoch!==viewerEpoch)return;libraryUI.error=e.message;libraryUI.historyFailed=true;libraryUI.version++;}finally{if(epoch!==viewerEpoch)return;libraryUI.loading=false;window.renderCast();if(libraryUI.page==='discover'&&!libraryUI.discovery&&!libraryUI.discoverBusy&&sheet.open)void loadDiscovery();}}
async function loadDiscovery(refresh=false){if(libraryUI.discoverBusy)return;const sequence=++libraryUI.discoverSequence,source=libraryUI.source,type=libraryUI.type;libraryUI.discoverBusy=true;libraryUI.discoverError='';libraryUI.version++;window.renderCast();try{const data=await request('catalog/browse',{...browseQuery(1),...(refresh===true?{refresh:true}:{})});if(sequence===libraryUI.discoverSequence&&personalCinema()&&!libraryUI.expanded&&data.popular?.length>1)await prepareFeature(data.popular.find(i=>i.poster));
 if(sequence===libraryUI.discoverSequence)libraryUI.discovery=data;}catch(e){if(sequence===libraryUI.discoverSequence)libraryUI.discoverError=e.message;}finally{if(sequence===libraryUI.discoverSequence){libraryUI.discoverBusy=false;libraryUI.version++;window.renderCast();}}}
// Personal picks take precedence, then recent releases; render each title once.
function distinctDiscoveryRows(data){
 const seen=new Set(),take=items=>(items||[]).filter(item=>{const key=item.type+':'+item.id;if(seen.has(key))return false;seen.add(key);return true;});
 const recommended=take(data.recommended),recent=take(data.recent),popular=take(data.popular);
 return {recommended,recent,popular};
}
// Only use snapshots already on the phone. Opening Search should never start Chromium.
let homeList=null,homeJob=null;
const recentKey=()=> 'cinema-search-'+cinemaViewer;
function recentQueries(){
 try{
  const terms=JSON.parse(storage.get(recentKey()));
  return Array.isArray(terms)?terms.filter(q=>typeof q==='string'&&q.length<=100).slice(0,5):[];
 }catch{return [];}
}
function rememberQuery(query){
 if(!personalCinema()||!query)return;
 const terms=recentQueries().filter(q=>q.toLowerCase()!==query.toLowerCase());
 storage.set(recentKey(),JSON.stringify([query,...terms].slice(0,5)));
}
function searchHub(host){
 const recent=recentQueries(),items=(homeList?.popular||homeList?.items||[]).filter(i=>searchType==='all'||i.type===searchType).slice(0,12);
 const stamp=JSON.stringify([homeList?.expiry,searchType,recent]);
 if(host.dataset.stamp===stamp)return;
 host.dataset.stamp=stamp;
 const [pick,...more]=items;
 host.innerHTML=(recent.length?'<div class="recent-searches"><div><h3>Recent searches</h3><button id="forget-searches">Clear</button></div>'+
 recent.map((q,i)=>'<div><button data-term="'+i+'">'+cinemaIcon('history')+'<span>'+esc(q)+'</span></button><button data-forget="'+i+'" aria-label="Remove '+esc(q)+'">'+cinemaIcon('x')+'</button></div>').join('')+'</div>':'')+
 (pick?'<h3>Popular now</h3><button class="cinema-banner" id="popular-match">'+cover(pick,true)+'<strong>'+esc(pick.title)+'</strong><span class="match-meta">'+movieRatingHTML(pick)+cinemaFacts(pick)+'</span></button>'+discoverSection('More titles',more,'match'):'<button class="wide" id="explore-services">Browse services</button>');
 host.onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.id==='forget-searches'||b.dataset.forget!=null){
   storage.set(recentKey(),JSON.stringify(b.id==='forget-searches'?[]:recent.filter((q,i)=>i!==Number(b.dataset.forget))));
   searchHub(host);return;
  }
  if(b.dataset.term!=null){
   $('#movie-search').value=recent[Number(b.dataset.term)];void searchMovies();return;
  }
  if(b.id==='explore-services')return switchLibraryView('discover');
  const item=b.id==='popular-match'?pick:more.find(i=>catalogKey(i)===b.dataset.discoverKey);
  if(item)openPick(item);
 };
 loadCatalogPosters();
}
function showHomeList(){
 const host=$('#movie-home');
 if(!host)return;
 host.hidden=(finding&&(catalogUI.searched||catalogUI.busy||!!catalogUI.error))||!helperOnline;
 if(host.hidden){host.replaceChildren();delete host.dataset.stamp;return;}
 if(!homeList||homeList.expiry<Date.now()){
  if(personalCinema()&&finding){if(recentQueries().length||homeList)searchHub(host);else if(!host.firstElementChild)host.innerHTML=cinemaSkeleton('popular','Loading popular titles');}
  if(personalCinema()&&!finding&&!host.firstElementChild)host.innerHTML=cinemaSkeleton('home','Loading featured titles');
  if(!homeJob){
   const source=libraryUI.source,epoch=viewerEpoch;
   homeJob=request('catalog/home',{source:libraryUI.source}).then(async data=>{
    if(source!==libraryUI.source||epoch!==viewerEpoch)return;
    const {recommended,popular}=distinctDiscoveryRows(data);
    const items=personalCinema()?[...recommended,...popular]:data.popular||[];
    if(personalCinema()&&!finding)await prepareFeature(featuredPick(items.slice(0,14)));
    if(source!==libraryUI.source||epoch!==viewerEpoch)return;
    homeList={items,popular:popular.length?popular:items,expiry:Date.now()+600000};
   }).catch(()=>{if(epoch!==viewerEpoch)return;homeList={items:[],expiry:Date.now()+60000};}).finally(()=>{homeJob=null;showHomeList();});
  }
  return;
 }
 if(personalCinema()){if(finding)searchHub(host);else showSpotlight(host);return;}
 const stamp=libraryUI.source+':'+homeList.expiry+':'+finding+':'+continued().map(e=>e.key).join();
 if(host.dataset.stamp===stamp)return;
 host.dataset.stamp=stamp;
 const items=homeList.items.slice(0,10);
 const fresh=items.findIndex(item=>item.poster&&!continued().some(e=>e.media.type===item.type&&e.media.id===item.id));
 const feature=!finding&&items.length>3&&items.some(i=>i.poster)?items.splice(fresh>=0?fresh:items.findIndex(i=>i.poster),1)[0]:null;
 const lead=feature?'<button class="home-feature" data-home-key="'+esc(catalogKey(feature))+'" aria-label="Preview '+esc(feature.title)+'">'+
  '<span class="movie-art" data-size="large"'+(feature.poster?' data-poster-key="'+esc(catalogKey(feature))+'"':'')+'><img class="poster-fallback" src="/icons/cinema-film.svg" alt=""></span>'+
  '<span class="feature-content"><strong>'+esc(feature.title)+'</strong><small>'+esc([feature.year,feature.type==='tv'?'Series':'Movie'].filter(Boolean).join(' '))+'</small>'+
  '<span class="feature-open">View title <img src="/icons/cinema-chevron-right.svg" alt=""></span></span></button>':'';
 const choices=feature?[feature,...items]:items;
 host.innerHTML=items.length?lead+discoverSection('Popular now',items,'home').replaceAll('data-discover-key','data-home-key'):
 '<button class="home-explore wide"><img src="/icons/cinema-film.svg" alt="">Browse popular movies and series<img src="/icons/cinema-chevron-right.svg" alt=""></button>';
 const explore=document.createElement('button');
 explore.className='home-more';explore.id=personalCinema()?'explore-services':'movie-view-discover';explore.textContent=libraryUI.source==='tmdb'?'Explore':'See all';
 host.querySelector('h3')?.append(explore);
 explore.onclick=()=>switchLibraryView('discover');
 const empty=host.querySelector('.home-explore');if(empty){empty.id=explore.id;empty.onclick=explore.onclick;}
 host.querySelectorAll('[data-home-key]').forEach(b=>b.onclick=()=>{
  const previous=catalogUI.results;catalogUI.results=choices;
  try{void previewMovie(b.dataset.homeKey);}finally{catalogUI.results=previous;}
 });
 loadCatalogPosters();
}
function discoverCards(items,id){return items.map(i=>'<button class="movie-result" data-discover-key="'+esc(catalogKey(i))+'" id="'+id+'-'+resultID(i)+'" aria-label="Preview '+esc(i.title)+(movieRatingLabel(i)?', '+esc(movieRatingLabel(i)):'')+'"><span class="movie-art"'+(i.poster?' '+(id==='db'?'data-grid-poster':'data-poster-key')+'="'+esc(catalogKey(i))+'"':'')+'><img class="poster-fallback" src="/icons/cinema-film.svg" alt="">'+releaseTag(i)+'</span><strong>'+esc(i.title)+'</strong><small>'+esc(i.year||'Year unavailable')+' '+(i.type==='tv'?'Series':'Movie')+'</small>'+movieRatingHTML(i)+'</button>').join('');}
function discoverSection(name,items,id){return items?.length?'<section class="discover-section"><h3>'+name+'</h3><div class="movie-results">'+discoverCards(items,id)+'</div></section>':'';}
function watchProgressHTML(entry){
 const duration=Math.max(1,Number(entry.duration)||1),position=Math.min(duration,Math.max(0,Number(entry.position)||0)),date=new Date(entry.updatedAt),dateLabel=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',...(date.getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})}).format(date);
 return '<div class="watch-progress-summary"><div class="watch-progress-times"><span>'+(entry.completed?'<strong>Watched</strong>':'<strong>'+castTime(position)+'</strong> watched')+'</span><span>'+castTime(duration)+' total</span></div><progress value="'+(entry.completed?duration:position)+'" max="'+duration+'" aria-label="Viewing progress" aria-valuetext="'+(entry.completed?'Marked as watched':castTime(position)+' watched out of '+castTime(duration))+'"></progress><time datetime="'+date.toISOString()+'">Last watched '+esc(dateLabel)+'</time></div>';
}
function libraryEntryHTML(){
 const e=libraryUI.entries.find(e=>e.key===libraryUI.key);if(!e)return '<p class="empty">This title is no longer in your history.</p>';const m=e.media;
 const summary='<div class="movie-preview"><div class="movie-art"'+(m.poster?' data-poster-key="'+esc(catalogKey(m))+'" data-size="large"':'')+'><span class="title-art-anchor"><img class="poster-fallback" src="/icons/cinema-film.svg" alt=""></span></div><div class="movie-preview-heading saved-heading"><h3>'+esc(m.title)+'</h3><p>'+(m.year?'<span>'+esc(m.year)+'</span> ':'')+'<span>'+(m.type==='tv'?'Season&nbsp;'+m.season+', Episode&nbsp;'+m.episode:'Movie')+'</span></p>'+movieRatingHTML(m,true)+'</div></div>'+(m.episodeTitle?'<p>'+esc(m.episodeTitle)+'</p>':'')+watchProgressHTML(e);
 const status='<p id="library-action-status" class="catalog-status" role="status">'+esc(libraryUI.manageBusy?'Saving changes…':catalogUI.detailError||catalogUI.error||libraryUI.error)+'</p>';
 if(libraryUI.confirm==='remove')return summary+'<div class="watch-confirm"><h3>Remove from history?</h3><p>This removes this '+(m.type==='tv'?'episode':'title')+' and its saved position. You can still find and play it again.</p>'+status+'<button id="library-remove-confirm" class="primary wide">Remove from history</button><button id="library-cancel" class="catalog-back wide">Keep title</button></div>';
 return summary+status+'<button id="library-resume" class="primary wide">'+(e.completed?'Watch again':'Resume '+castTime(e.position))+'</button>'+
  (m.type==='tv'?'<section id="saved-guide" aria-label="Episodes"></section>':'')+
  (nativePlayback?'':'<button id="saved-server" class="secondary-action wide"><img src="/icons/cinema-server.svg" alt="">Change server</button>')+savedDelivery(e.usage)+'<div class="watch-actions">'+(!e.completed?'<div class="watch-secondary"><button id="library-start-over"><span>Start over</span><img class="action-end-icon" src="/icons/cinema-rotate-ccw.svg" alt=""></button><button id="library-mark-watched"><span>Mark as watched</span><img class="action-end-icon" src="/icons/cinema-check.svg" alt=""></button></div>':'')+'<button id="library-remove" class="watch-remove danger">'+(m.type==='tv'?'Remove episode from history':'Remove from history')+'</button></div>';
}
async function manageHistory(input,preview=null){
 const epoch=viewerEpoch,previewKey=preview&&$('#title-progress').dataset.key;
 if(libraryUI.manageBusy)return;
 const {page,key,confirm}=libraryUI;
 const stillHere=()=>preview?preview.isConnected&&$('#title-progress')?.dataset.key===previewKey:sheet.open&&sheetKind==='cast'&&libraryUI.page===page&&libraryUI.key===key&&libraryUI.confirm===confirm;
 libraryUI.manageBusy=true;libraryUI.error='';libraryUI.version++;window.renderCast();
 let focus=false;
 try{
  const data=await request('library/manage',input);
  if(epoch!==viewerEpoch)return;
  libraryUI.entries=data.entries;updateHistoryProfile(data.entries);libraryUI.revision=data.revision;
  libraryUI.error=data.warning||'';
  // A save can finish after the viewer has already switched tabs.
  if(preview){
   if(stillHere()){notify(data.warning||(input.action==='remove'?'Removed from history':'Marked as watched'));$('#movie-play')?.focus({preventScroll:true});}
  }else if(stillHere()){
   libraryUI.confirm=null;
   if(input.action==='remove'||input.action==='clear')libraryUI.page='history';
   focus=!libraryUI.error;
  }
 }catch(e){if(preview){if(stillHere())$('#library-action-status').textContent=e.message;}else libraryUI.error=e.message;}
 finally{
  libraryUI.manageBusy=false;libraryUI.version++;window.renderCast();
  if(focus)$('#'+(input.action==='watched'?'library-resume':'movie-view-history'))?.focus({preventScroll:true});
  if(sheet.open&&sheetKind==='cast'&&libraryUI.page==='discover'&&!libraryUI.discovery&&!libraryUI.discoverBusy)void loadDiscovery();
 }
}
function playSaved(restart){const e=libraryUI.entries.find(e=>e.key===libraryUI.key);if(!e)return;void window.playVideoSelection({libraryKey:e.key,restart,title:e.media.title,origin:'catalog',presentation:e.media},$('#library-resume'));}
function renderLibraryPage(){
 if(libraryUI.page==='profiles'&&((profileMode==='edit'&&$('.profile-editor:not(.pin-step)'))||(profileMode==='pin'&&$('.pin-step'))))return;
 const body=$('#sheet-body'),signature=libraryUI.page+':'+libraryUI.version+':'+libraryUI.key+':'+libraryUI.confirm+':'+Boolean(catalogUI.startBusy)+':'+libraryUI.manageBusy+':'+(catalogUI.detailError||catalogUI.error);
 if(body.dataset.librarySignature!==signature){window.remoteMotion?.prepare(body,'library:'+libraryUI.page+(libraryUI.page==='entry'?':'+libraryUI.key:'')+(libraryUI.confirm?':confirm:'+libraryUI.confirm:''));const focused=body.contains(document.activeElement)?document.activeElement.id:null,scroll=body.scrollTop;body.dataset.librarySignature=signature;catalogUI.signature='';$('#sheet-title').textContent=libraryUI.page==='usage'?'Data usage':libraryUI.page==='discover'?'Discover':libraryUI.page==='entry'?'Saved title':'Viewing history';let html='';
 if(!libraryAvailable())html+='<p class="help">Restart the remote server after watching to enable discovery and saved progress.</p>';
 else if(libraryUI.confirm==='clear')html+='<div class="watch-confirm"><h3>Clear viewing history?</h3><p>This removes all saved positions for this profile and resets your suggestions.</p><p class="catalog-status" role="status">'+esc(libraryUI.manageBusy?'Saving changes…':libraryUI.error)+'</p><button id="library-clear-confirm" class="primary wide">Clear viewing history</button><button id="library-cancel" class="catalog-back wide">Keep history</button></div>';
 else if(libraryUI.page==='profiles'){$('#sheet-title').textContent='Profiles';html=viewerHTML();}
 else if(libraryUI.page==='usage'){html+='<stream-usage standalone></stream-usage>';}
 else if(libraryUI.page==='history'&&personalCinema()&&libraryUI.loading&&libraryUI.revision<0)html=cinemaSkeleton('history','Loading history');
 else if(libraryUI.page==='history'){const titles=historyTitles();html+='<p id="history-status" class="catalog-status" role="status">'+esc(libraryUI.error||(libraryUI.loading&&!personalCinema()?'Loading history…':''))+'</p>'+(libraryUI.error?'<button id="history-retry" class="secondary-action wide">Try loading history again</button>':'')+(libraryUI.entries.length?(personalCinema()?'<div class="watch-history personal-history">'+historyView(titles)+'</div>':'<div class="watch-history">'+progressRows(titles.slice(0,libraryUI.historyLimit))+'</div>'+(titles.length>libraryUI.historyLimit?'<button id="history-more" class="secondary-action wide">Show more history</button>':''))+'<button id="library-clear" class="catalog-back wide danger">Clear viewing history</button>':'<div class="library-empty"><p class="empty">Movies and episodes you play here will appear in your history.</p><button id="history-find-title" class="secondary-action wide">Find a title</button></div>');}
 else if(libraryUI.page==='entry')html+=libraryEntryHTML();
 else if(libraryUI.page==='mine')html=myListHTML();
 else if(libraryUI.page==='discover'&&personalCinema())html=serviceHTML();
 else{const d=libraryUI.discovery;html+='<div class="catalog-filters"><div><label for="discover-source">Discover in</label><select id="discover-source">'+Object.entries(discoveryLabels).map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('')+'</select></div><div><label for="discover-type">Show</label><select id="discover-type"><option value="all">All titles</option><option value="movie">Movies</option><option value="tv">Series</option></select></div></div>'+'<p class="catalog-status'+(libraryUI.discoverBusy?' cast-loading':'')+'" role="status">'+esc(libraryUI.discoverError||(libraryUI.discoverBusy?'Finding titles on '+discoveryLabels[libraryUI.source]+'…':''))+'</p>'+(libraryUI.discoverError&&!d?'<button id="discover-retry" class="secondary-action wide">Try again</button>':'');if(d){const rows=distinctDiscoveryRows(d);html+=discoverSection('Picked for you',rows.recommended,'recommended')+(!rows.recommended.length?'<p class="help discover-note">'+(d.recommendationBasis?'This selection has no new genre matches yet. Try another source.':'Play a few titles to build suggestions from the genres you watch.')+'</p>':'<p class="help discover-note">Based on genres in your local viewing history.</p>')+discoverSection('Popular now',rows.popular,'popular')+discoverSection('Recent titles',rows.recent,'recent')+'<button id="discover-refresh" class="secondary-action wide" aria-busy="'+libraryUI.discoverBusy+'" aria-disabled="'+libraryUI.discoverBusy+'"><img src="/icons/cinema-refresh-cw.svg" alt="">'+(libraryUI.discoverBusy?'Refreshing titles…':libraryUI.discoverError?'Try refreshing again':'Refresh titles')+'</button>';}}
 const existingPane=$('#library-page-content');if(existingPane&&body.dataset.libraryPage===libraryUI.page){const template=document.createElement('template');template.innerHTML=html;const oldFilters=body.querySelector('.catalog-filters'),newFilters=template.content.querySelector('.catalog-filters');if(oldFilters&&newFilters)newFilters.replaceWith(oldFilters);if((libraryUI.page==='entry'&&body.dataset.libraryEntryKey===libraryUI.key||libraryUI.page==='history')&&body.dataset.libraryConfirm===(libraryUI.confirm||''))patchSavedTitle(existingPane,template.content);else if(libraryUI.page!=='usage'||!existingPane.querySelector('stream-usage'))existingPane.replaceChildren(template.content);}else body.innerHTML=html;body.dataset.libraryPage=libraryUI.page;body.dataset.libraryEntryKey=libraryUI.key||'';body.dataset.libraryConfirm=libraryUI.confirm||'';bindLibraryNav();bindHistoryRows();bindViewers();const bind=(id,fn)=>{const b=$('#'+id);if(b)b.onclick=fn;};bind('library-remove',()=>{libraryUI.confirm='remove';libraryUI.version++;window.renderCast();});bind('library-remove-confirm',()=>manageHistory({action:'remove',key:libraryUI.key}));bind('library-mark-watched',()=>manageHistory({action:'watched',key:libraryUI.key}));bind('library-clear',()=>{libraryUI.confirm='clear';libraryUI.version++;window.renderCast();});bind('library-clear-confirm',()=>manageHistory({action:'clear',confirm:true}));bind('library-cancel',()=>{const confirm=libraryUI.confirm;libraryUI.confirm=null;libraryUI.version++;window.renderCast();$('#'+(confirm==='remove'?'library-remove':'library-clear'))?.focus({preventScroll:true});});bind('saved-server',()=>{
  const entry=libraryUI.entries.find(e=>e.key===libraryUI.key);
  if(!savedPlaybackOptions(entry?.media))return;
  window.renderCast();
  $('#sheet-body').scrollTop=0;
  const field=$('#movie-provider');
  requestAnimationFrame(()=>{
   if(!field?.isConnected||!sheet.open)return;
   window.refreshPickers?.();
   $('#movie-provider-picker')?.click();
  });
 });bind('library-resume',()=>playSaved(false));bind('library-start-over',()=>playSaved(true));bind('history-find-title',()=>switchLibraryView('search'));bind('history-retry',()=>{libraryUI.historyFailed=false;void loadHistory();});bind('history-more',()=>{libraryUI.historyLimit+=30;libraryUI.version++;window.renderCast();});bind('discover-retry',loadDiscovery);bind('discover-refresh',()=>loadDiscovery(true));
 bindPersonal();
 if($('#discover-source')){for(const [id,key]of [['discover-source','source'],['discover-type','type']]){const select=$('#'+id);select.value=libraryUI[key];select.onchange=()=>{libraryUI[key]=select.value;libraryUI.network=false;if(key==='source')homeList=null;if(key==='source')storage.set('remote-discover-source',select.value);libraryUI.discoverSequence++;libraryUI.discoverBusy=false;libraryUI.discovery=null;void loadDiscovery();};}}
 for(const b of $$('#sheet-body [data-discover-key]'))if(!b.closest('.database-grid'))b.onclick=()=>{if(libraryUI.page==='mine')return openPick(libraryUI.watchlist.find(i=>catalogKey(i)===b.dataset.discoverKey));const d=libraryUI.discovery,items=[...(d.popular||[]),...(d.recent||[]),...(d.recommended||[])];const previous=catalogUI.results;catalogUI.results=[...new Map(items.map(i=>[catalogKey(i),i])).values()];void previewMovie(b.dataset.discoverKey);catalogUI.results=previous;};window.refreshPickers?.();loadCatalogPosters();body.scrollTop=scroll;if(focused)$('#'+focused)?.focus({preventScroll:true});window.remoteMotion?.present(body,'library:'+libraryUI.page+(libraryUI.page==='entry'?':'+libraryUI.key:'')+(libraryUI.confirm?':confirm:'+libraryUI.confirm:''));}
 if(libraryUI.page==='entry'&&!libraryUI.confirm)syncWatchlistButton(libraryUI.entries.find(e=>e.key===libraryUI.key)?.media);
 if(libraryUI.page==='discover'&&libraryUI.discovery&&$('.service-hub .spotlight'))bindFeature(libraryUI.discovery.popular.find(i=>i.poster));
 if($('#saved-guide'))syncSavedGuide(libraryUI.entries.find(e=>e.key===libraryUI.key));
 for(const button of $$('#sheet-body #library-remove-confirm,#sheet-body #library-clear-confirm,#sheet-body #library-mark-watched,#sheet-body #library-remove,#sheet-body #library-cancel'))button.disabled=libraryUI.manageBusy;
 for(const id of ['library-resume','library-start-over'])if($('#'+id))$('#'+id).disabled=libraryUI.manageBusy||catalogUI.startBusy||!playbackEnabled();
}
const baseRenderCatalog=window.renderCatalog;
window.renderCatalog=function(){configureCatalogues();
 if(sheetKind==='cast'&&sheet.open&&castScreen==='catalog'&&catalogUI.mode==='search'&&libraryUI.page!=='profiles'&&needsProfile()){profileMode='choose';libraryUI.page='profiles';libraryUI.version++;}
 if(sheetKind!=='cast'||!sheet.open||castScreen!=='catalog')return;if(libraryAvailable()&&!libraryUI.loading&&!libraryUI.historyFailed&&(libraryUI.revision<0||Number(snapshot.library.revision)>libraryUI.revision||snapshot.viewer?.revision>libraryUI.viewerRevision))void loadHistory();
 if(catalogUI.mode==='search'&&libraryUI.page!=='search'){renderLibraryPage();ensureMoviePane();return;}
 baseRenderCatalog();delete $('#sheet-body').dataset.librarySignature;delete $('#sheet-body').dataset.libraryPage;
 if(catalogUI.mode==='search'){if(!$('#continue-watching')){const continued=document.createElement('section');continued.id='continue-watching';continued.className='continue-watching';ensureMoviePane();$('#movie-results').after(continued);}const list=$('#continue-watching'),entries=continued(),signature=JSON.stringify(entries.map(e=>[e.key,e.position,e.completed,e.media.poster,e.media.source]));if(list.dataset.signature!==signature){list.dataset.signature=signature;const rows=document.createElement('template');rows.innerHTML=entries.length?'<h3>Continue watching</h3>'+progressRows(entries,true):'';patchSavedTitle(list,rows.content);list.hidden=!entries.length;bindHistoryRows();for(const button of list.querySelectorAll('[data-resume]'))button.onclick=()=>{const e=libraryUI.entries.find(x=>x.key===button.dataset.resume);if(e)void window.playVideoSelection({libraryKey:e.key,restart:false,title:e.media.title,origin:'catalog',presentation:e.media},button);};loadCatalogPosters();}
  if(!$('#movie-home')){const home=document.createElement('div');home.id='movie-home';list.after(home);}
  if(!personalCinema())renderWatchlist();
  if(personalCinema())list.hidden=true;
  showHomeList();
 }
 else if(catalogUI.mode==='detail'){syncWatchlistButton(catalogUI.selected,$('.feature-buttons'));const e=historyEntry(catalogUI.selected,catalogUI.season,catalogUI.episode);syncTitleHistory(catalogUI.selected,e);let b=$('#movie-start-over');if(e&&!e.completed&&e.position>=10){if(!b){b=document.createElement('button');b.id='movie-start-over';b.className='secondary-action wide';b.innerHTML='<span>Start over</span><img class="action-end-icon" src="/icons/cinema-rotate-ccw.svg" alt="">';b.onclick=()=>playCatalogSelection(true);($('.feature-buttons')||$('#movie-play')).after(b);}b.disabled=catalogUI.startBusy||catalogUI.resolveBusy||!playbackEnabled();}else b?.remove();}
 ensureMoviePane();
};
const baseBrowseMovies=window.browseMovies;window.browseMovies=()=>{libraryUI.page='search';baseBrowseMovies();};

// The navigation is a fixed sheet sibling; only the content below it scrolls.
function syncMovieNavigation(){
 const host=$('#movie-library-nav'),visible=sheet.open&&sheetKind==='cast'&&castScreen==='catalog'&&catalogUI.mode==='search'&&(!libraryUI.confirm||libraryUI.manageBusy);
 host.hidden=!visible||(personalCinema()&&!personalTabs.some(([id])=>id===cinemaPage()));if(host.hidden)return;
 const selected=libraryUI.page==='profiles'?viewerReturn:libraryUI.page==='entry'?(libraryUI.entryReturn?.page==='search'?(finding?'search':'browse'):libraryUI.entryReturn?.page):cinemaPage();
 if(!host.firstElementChild||host.dataset.personal!==String(personalCinema())){host.dataset.personal=String(personalCinema());host.innerHTML=libraryNav(selected);bindLibraryNav();}
 for(const button of host.querySelectorAll('[data-library-view]')){
  const active=button.dataset.libraryView===selected;
  if(active)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
  const img=button.querySelector('img');
  const src='/icons/cinema-'+button.dataset.symbol+(active?'-active':'')+'.svg';
  if(img.getAttribute('src')!==src)img.src=src;
 }
}
const renderCastWithLibrary=window.renderCast;
window.renderCast=function(){renderCastWithLibrary();syncMovieNavigation();syncGridWatch();};
sheet.addEventListener('close',()=>{$('#movie-library-nav').hidden=true;});
syncMovieNavigation();

// The selected viewer belongs to this browser. A cast keeps its original owner.
let viewerBusy=false,viewerReturn='browse',viewerEpoch=0;
const viewerName=()=>snapshot?.viewer?.profiles.find(p=>p.id===cinemaViewer)?.name||'Home';
// A profile belongs to the household. Only the last selection belongs to this browser.
let profileMode='choose',editingPerson=null,chosenHere=false;
function needsProfile(){
 // The helper also sends a device back here when the profile needs a PIN it has not entered.
 return Boolean(snapshot.viewer?.access)||(personalCinema()&&snapshot.viewer&&!chosenHere&&storage.get('cinema-profile-confirmed')!==cinemaViewer);
}
function landscape(n){
 const [sky,sun,hill,land]=[['#ff9b60','#ffe39f','#bf4b47','#571d36'],['#8bdedc','#fff7c6','#39959d','#173c56'],['#b1a0ed','#ffddd2','#765ab1','#302c62'],['#f4cb80','#fff1db','#a67945','#452f35']][n%4];
 return '<span class="landscape"><svg viewBox="0 0 120 120" preserveAspectRatio="xMidYMid slice" aria-hidden=true><rect width="120" height="120" fill="'+sky+'"/><circle cx="'+[77,41,65,55][n%4]+'" cy="40" r="23" fill="'+sun+'"/><path fill="'+hill+'" d="'+['M0 75L27 43L57 72L90 56L120 76V120H0','M0 66Q30 52 60 66T120 66V120H0','M0 74L20 55L32 60L53 34L102 80L120 62V120H0','M0 68Q60 20 120 77V120H0'][n%4]+'"/><path fill="'+land+'" d="'+['M0 76Q33 104 83 76L120 63V120H0','M0 71Q27 70 58 88T120 91V120H0','M0 83L22 72L42 85L103 62L120 58V120H0','M0 86Q66 62 120 85V120H0'][n%4]+'"/><path d="M17 31q4 -2 7 2q1 -5 7 -5m1 -9q4 0 6 3q2 -4 6 -4" fill="none" stroke="'+land+'" stroke-width="2" stroke-linecap="round"/></svg></span>'
};

function avatarIndex(p){
 return p.avatar??Math.max(0,snapshot.viewer.profiles.indexOf(p))%4;
}
const pinField=(id,label)=>'<label for="'+id+'">'+label+'</label><input id="'+id+'" type="password" inputmode="numeric" pattern="[0-9]{4}" minlength="4" maxlength="4" autocomplete="off" required>';
// PIN entry is a step inside the Cinema sheet, so it never opens a dialog over a dialog.
let pinTask=null,pinTimer=null;
function pinPage(){
 const {kind,person}=pinTask,name=esc(person.name);
 const title={unlock:'Enter the PIN for '+name,edit:'Enter the PIN for '+name,leave:'Enter a PIN to open '+name,set:'Set a PIN for '+name,change:'Change the PIN for '+name,remove:'Remove the PIN for '+name}[kind];
 const help={leave:'This device is in a kids profile. Use the PIN of any profile that has one.',set:'Use 4 digits. Each device asks for the PIN the first time it opens this profile.',change:'Other devices will be asked for the new PIN.',remove:'Anyone with this remote will be able to open the profile.'}[kind]||'';
 return '<section class="viewers profile-editor pin-step"><h3>'+title+'</h3><form id="pin-form" novalidate>'+
  (kind==='set'?'':pinField('pin-current',kind==='change'||kind==='remove'?'Current PIN':'4 digit PIN'))+
  (kind==='set'||kind==='change'?pinField('pin-new','New 4 digit PIN')+pinField('pin-repeat','Repeat new PIN'):'')+
  (help?'<p class="help">'+help+'</p>':'')+'<p id="viewer-error" role="alert"></p><p id="pin-wait"></p>'+
  '<button type="submit" class="primary wide">'+{unlock:'Unlock profile',edit:'Unlock profile',leave:'Unlock profile',set:'Save PIN',change:'Save PIN',remove:'Remove PIN'}[kind]+'</button>'+
  '<button type="button" id="pin-cancel" class="catalog-back wide">'+(pinTask.from==='edit'?'Back to profile':'Back to profiles')+'</button></form></section>';
}
function pinStep(kind,person,from=profileMode,wait=0){
 pinTask={kind,person,from,wait};profileMode='pin';editingPerson=null;libraryUI.page='profiles';libraryUI.version++;
 window.renderCast();$('#sheet-body').scrollTop=0;
 ($('#pin-form input')||$('#sheet-title')).focus({preventScroll:true});
}
function pinLeave(){
 clearInterval(pinTimer);
 const {from,person}=pinTask;pinTask=null;
 profileStep(from==='edit'?'edit':from==='manage'?'manage':'choose',from==='edit'?snapshot.viewer.profiles.find(p=>p.id===person.id):null);
}
function bindPin(){
 const form=$('#pin-form'),save=form.querySelector('[type=submit]'),error=$('#viewer-error'),note=$('#pin-wait');
 const fields=[...form.querySelectorAll('input')];
 for(const field of fields)field.oninput=()=>{field.value=field.value.replace(/\D/g,'').slice(0,4);};
 // The helper decides how long to wait. This only counts the time down and holds the button.
 const hold=seconds=>{
  clearInterval(pinTimer);
  const until=Date.now()+seconds*1000;
  const tick=()=>{
   const left=Math.ceil((until-Date.now())/1000);
   if(!form.isConnected||left<=0){clearInterval(pinTimer);if(form.isConnected){note.textContent='';save.disabled=false;for(const f of fields)f.disabled=false;fields[0].focus({preventScroll:true});}return;}
   note.textContent='You can try again in '+(left>=60?Math.ceil(left/60)+(left>60?' minutes':' minute'):left+(left===1?' second':' seconds'));
  };
  save.disabled=true;for(const f of fields)f.disabled=true;tick();pinTimer=setInterval(tick,1000);
 };
 if(pinTask.wait){error.textContent='Too many wrong PINs.';hold(pinTask.wait);}
 $('#pin-cancel').onclick=pinLeave;
 form.onsubmit=async e=>{
  e.preventDefault();
  if(viewerBusy||save.disabled)return;
  const {kind,person}=pinTask,value=id=>$('#'+id)?.value||'';
  const fail=(message,field)=>{error.textContent=message;field?.focus({preventScroll:true});};
  if(kind!=='set'&&!/^\d{4}$/.test(value('pin-current')))return fail('Enter the 4 digit PIN.',$('#pin-current'));
  if(kind==='set'||kind==='change'){
   if(!/^\d{4}$/.test(value('pin-new')))return fail('Enter a new PIN with 4 digits.',$('#pin-new'));
   if(value('pin-new')!==value('pin-repeat'))return fail('The two new PINs do not match.',$('#pin-repeat'));
  }
  viewerBusy=true;save.disabled=true;error.textContent='';const label=save.textContent;save.textContent=kind==='remove'?'Removing PIN…':kind==='set'||kind==='change'?'Saving PIN…':'Checking PIN…';
  try{
   if(kind==='unlock'||kind==='leave'||kind==='edit'){
    const data=await request('library/unlock',{pin:value('pin-current')},new AbortController(),person.id);
    viewerBusy=false;clearInterval(pinTimer);
    if(kind!=='edit'){pinTask=null;applyViewer(data);return;}
    snapshot.viewer.profiles=data.viewer.profiles;pinTask=null;
    profileStep('edit',data.viewer.profiles.find(p=>p.id===person.id));
    return;
   }
   const data=await request('library/pin',kind==='remove'?{remove:true,current:value('pin-current')}:{pin:value('pin-new'),...(kind==='change'?{current:value('pin-current')}:{})},new AbortController(),person.id);
   viewerBusy=false;
   snapshot.viewer.profiles=data.viewer.profiles;
   if(person.id===cinemaViewer)snapshot.viewer=data.viewer;
   notify(kind==='remove'?'PIN removed from '+person.name+'.':'PIN saved for '+person.name+'.');
   pinTask=null;profileStep('edit',data.viewer.profiles.find(p=>p.id===person.id));
  }catch(e){
   if(!form.isConnected)return;
   save.textContent=label;save.disabled=false;
   // While waiting, the countdown line below carries the time, so the alert does not repeat it.
   error.textContent=e.detail?.wait?(e.status===429?'Too many wrong PINs.':'Wrong PIN.'):e.message;
   for(const f of fields)if(f.id==='pin-current')f.value='';
   if(e.detail?.wait)hold(e.detail.wait);else (kind==='set'?$('#pin-new'):$('#pin-current')).focus({preventScroll:true});
  }finally{viewerBusy=false;}
 };
}
const personLabel=p=>p.kids?'Kids':p.locked?'PIN protected':'';
function profilePage(){
 if(profileMode==='pin')return pinPage();
 const people=snapshot.viewer.profiles,edit=profileMode==='edit',manage=profileMode==='manage';
 const error='<p id="viewer-error" role="alert"></p>';
 if(edit){
  const selected=editingPerson?avatarIndex(editingPerson):people.length%4;
  const locked=Boolean(editingPerson?.locked);
  return '<section class="viewers profile-editor"><h3>'+(editingPerson?'Edit profile':'New profile')+'</h3>'+
   '<form id="viewer-form"><fieldset><legend>Choose an avatar</legend>'+['Sunset','Ocean','Mountains','Dunes'].map((name,n)=>
   '<label><input type="radio" name="avatar" value="'+n+'" aria-label="'+name+'" '+(n===selected?'checked':'')+'>'+landscape(n)+'</label>').join('')+'</fieldset>'+
   '<label for="viewer-name">Profile name</label><input id="viewer-name" required maxlength="24" autocomplete="off" value="'+esc(editingPerson?.name||'')+'">'+regionHTML()+
   '<p class="help">This sets your streaming catalogue. You can change it later.</p><label class="release-filter"><input type="checkbox" id="hide-unreleased" '+(editingPerson?.hideUnreleased?'checked':'')+'>Hide movies awaiting digital release</label>'+
   '<label class="release-filter"><input type="checkbox" id="kids-profile" aria-describedby="kids-help" '+(editingPerson?.kids?'checked':'')+(locked?' disabled':'')+'>Kids profile</label>'+
   '<p class="help" id="kids-help">'+(locked?'Remove the PIN to make this a kids profile.':'Shows only titles rated PG or lower. Titles without a rating stay hidden. Give another profile a PIN so a child cannot leave this one.')+'</p>'+
   (editingPerson?'<div class="pin-row"'+(editingPerson.kids?' hidden':'')+'><p>Profile PIN<span>'+(locked?'Set':'Not set')+'</span></p><button type="button" id="pin-set">'+(locked?'Change PIN':'Set PIN')+'</button>'+(locked?'<button type="button" id="pin-remove">Remove PIN</button>':'')+'</div>':'<p class="help">You can set a PIN after creating the profile.</p>')+
   error+'<button type="button" id="retry-regions" hidden>Retry loading regions</button>'+
   '<button type="submit" class="primary wide" disabled>'+(editingPerson?'Save changes':'Create profile')+'</button></form></section>';
 }
 const inKids=Boolean(snapshot.viewer.kidsLock);
 return '<section class="viewers chooser"><h3>'+(manage?'Manage profiles':'Who’s watching?')+'</h3><div class="profile-grid">'+
  people.map(p=>'<button class="person" data-person="'+esc(p.id)+'">'+landscape(avatarIndex(p))+'<span>'+esc(p.name)+(personLabel(p)?'<small>'+personLabel(p)+'</small>':'')+'</span></button>').join('')+
  (people.length<10&&!inKids?'<button id="add-person" class="person">'+cinemaIcon('plus')+'<span>Add profile</span></button>':'')+'</div>'+
  (inKids?'<p class="help kids-note">Open another profile to manage profiles.</p>':'<button id="manage-people">'+(manage?'Done':'Manage profiles')+'</button>')+error+
  (!needsProfile()?'<button id="profile-usage">Data usage</button>':'')+'</section>';
}
function profileStep(mode,person=null){
 profileMode=mode;editingPerson=person;libraryUI.version++;
 window.renderCast();$('#sheet-body').scrollTop=0;$('#sheet-title').focus({preventScroll:true});
}
function profileBack(){
 if(viewerBusy)return;
 if(profileMode==='pin')return pinLeave();
 if(profileMode==='edit'){
  if(window.profileDirty()&&!confirm('Discard profile changes?'))return;
  profileStep(editingPerson?'manage':'choose');
 }else if(profileMode==='manage')profileStep('choose');
 else if(needsProfile())$('#close-sheet').click();
 else switchLibraryView(viewerReturn,{focus:false});
}
window.profileDirty=()=>sheetKind==='cast'&&!!$('#viewer-form')?.dataset.edited;
function bindPeople(){
 if($('#pin-form'))return bindPin();
 const form=$('#viewer-form');
 if(!form){
  for(const b of $$('.chooser [data-person]'))b.onclick=()=>{
   const person=snapshot.viewer.profiles.find(p=>p.id===b.dataset.person);
   if(profileMode!=='manage')return switchViewer(null,person.id);
   // A protected profile is opened with its PIN before it can be edited.
   if(person.locked&&!person.open)pinStep('edit',person,'manage');else profileStep('edit',person);
  };
  if($('#add-person'))$('#add-person').onclick=()=>profileStep('edit');
  if($('#manage-people'))$('#manage-people').onclick=()=>profileStep(profileMode==='manage'?'choose':'manage');
  if($('#profile-usage'))$('#profile-usage').onclick=()=>switchLibraryView('usage',{focus:false});
  return;
 }
 const field=$('#viewer-region'),retry=$('#retry-regions'),save=form.querySelector('[type=submit]');
 const dirty=()=>{form.dataset.edited='true';};
 form.oninput=dirty;form.onchange=dirty;
 const kids=$('#kids-profile'),pinRow=form.querySelector('.pin-row');
 kids.onchange=()=>{if(pinRow)pinRow.hidden=kids.checked;};
 for(const [id,kind] of [['pin-set',editingPerson?.locked?'change':'set'],['pin-remove','remove']]){
  const button=$('#'+id);
  if(button)button.onclick=()=>{
   if(window.profileDirty()&&!confirm('Discard profile changes?'))return;
   pinStep(kind,editingPerson,'edit');
  };
 }
 async function loadRegions(){
  retry.hidden=true;$('#viewer-error').textContent='';
  if(!form.querySelector('.sk-region'))field.insertAdjacentHTML('beforebegin',cinemaSkeleton('region','Loading regions'));
  try{
   const {regions}=await request('catalog/regions',{});
   if(!form.isConnected)return;
   if(!regions.length)throw Error('No regions available.');
   const current=editingPerson?(editingPerson.region||snapshot.catalog.tmdb.region):'';
   field.replaceChildren(new Option('Choose a region',''),...regions.map(r=>new Option(r.name,r.code)));
   field.value=regions.some(r=>r.code===current)?current:'';
   field.required=true;field.disabled=false;save.disabled=!field.value;
   field.onchange=()=>{save.disabled=!field.value;};
   window.refreshPickers?.();
  }catch(e){if(form.isConnected){$('#viewer-error').textContent=e.message;retry.hidden=false;}}
  finally{form.querySelector('.sk-region')?.remove();}
 }
 retry.onclick=loadRegions;void loadRegions();
 form.onsubmit=e=>{
  e.preventDefault();
  if(!field.value||field.disabled)return;
  void switchViewer({action:editingPerson?'rename':'create',name:$('#viewer-name').value,region:field.value,hideUnreleased:$('#hide-unreleased').checked,...(kids.disabled?{}:{kids:kids.checked}),avatar:Number(form.elements.avatar.value)},editingPerson?.id);
 };
}
function viewerHTML(){
 if(personalCinema()||profileMode==='pin')return profilePage();
 const people=snapshot.viewer.profiles.map(p=>'<button class="viewer-choice" data-person="'+esc(p.id)+'" aria-pressed="'+(p.id===cinemaViewer)+'"><span class="initial">'+esc(Array.from(p.name)[0].toUpperCase())+'</span>'+esc(p.name)+(personLabel(p)?' <small>'+personLabel(p)+'</small>':'')+(p.id===cinemaViewer?'<img alt="" src="/icons/cinema-check.svg">':'')+'</button>').join('');
 return '<section class="viewers">'+people+regionHTML()+'<form id="viewer-form"><label for="viewer-name">New profile</label><div><input id="viewer-name" autocomplete="off" maxlength="24" required><button class="primary" type="submit">Create</button></div></form><button id="rename-viewer">Rename current profile</button><p class="help">A profile with a PIN asks for it once on each device.</p><p id="viewer-error" role="alert"></p></section>';
}
function bindViewers(){
 if($(".chooser,.profile-editor")&&libraryUI.page==="profiles"&&(personalCinema()||profileMode==='pin'))return bindPeople();
 const form=$('#viewer-form');
 if(!form)return;
 if(personalCinema()&&!$('#profile-usage')){
  const b=document.createElement('button');b.id='profile-usage';b.className='secondary-action wide';b.textContent='Data usage';
  b.onclick=()=>switchLibraryView('usage',{focus:false});form.after(b);
 }
 const field=$('#viewer-name');
 if($('#viewer-region'))void bindRegion();
 $('#rename-viewer').onclick=()=>{
  form.dataset.rename='yes';form.querySelector('label').textContent='Profile name';
  form.querySelector('button').textContent='Save';field.value=viewerName();field.focus();field.select();
 };
 form.onsubmit=e=>{e.preventDefault();void switchViewer({action:form.dataset.rename?'rename':'create',name:field.value});};
 for(const button of $$('.viewer-choice'))button.onclick=()=>switchViewer(null,button.dataset.person);
}
// Everything a newly opened profile resets in this browser.
function applyViewer(data){
 historyFilter='all';cancelTyping();chosenHere=true;storage.set('cinema-profile-confirmed',data.viewer.id);profileMode='choose';editingPerson=null;
 viewerEpoch++;
 cinemaViewer=data.viewer.id;storage.set('cinema-viewer',cinemaViewer);
 snapshot.viewer=data.viewer;snapshot.library.revision=data.revision;
 invalidateSuggestions();savedGuide=null;homeList=null;libraryUI.service=personalCinema()?'netflix':'all';libraryUI.network=false;libraryUI.genre=0;libraryUI.expanded=false;selectedPick='';
 Object.assign(libraryUI,{entries:data.entries,watchlist:data.watchlist,revision:data.revision,viewerRevision:data.viewer.revision,
   key:null,entryReturn:null,confirm:null,historyLimit:30,historyFailed:false,error:data.warning||'',loading:false,discovery:null});
 updateHistoryProfile(data.entries);libraryUI.version++;
 Object.assign(catalogUI,{draft:'',query:'',searched:false,results:[],selected:null,busy:false,error:'',detailError:'',signature:''});
 catalogUI.searchSequence++;catalogUI.detailSequence++;catalogUI.episodeSequence++;
 viewerBusy=false;switchLibraryView('browse',{focus:false});
 $('#viewer-picker')?.focus({preventScroll:true});
}
async function switchViewer(change,id){
 if(viewerBusy||libraryUI.manageBusy)return;
 viewerBusy=true;
 if(polling){polling.abort();polling=false;}
 const panel=$('.viewers');
 panel.inert=true;
 try{
  // Opening a profile goes through the helper, which asks for a PIN when one is needed.
  const data=change?await request('library/profile',change,new AbortController(),id||cinemaViewer):await request('library/unlock',{},new AbortController(),id);
  if(personalCinema()&&(change?.action==='rename'||change?.kids)){
   snapshot.viewer.profiles=data.viewer.profiles;
   if(id===cinemaViewer){snapshot.viewer=data.viewer;invalidateSuggestions();homeList=null;libraryUI.discovery=null;void loadHistory();}
   viewerBusy=false;profileStep('choose');return;
  }
  applyViewer(data);
 }catch(e){
  const person=!change&&e.detail?.locked?snapshot.viewer.profiles.find(p=>p.id===id):null;
  if(person){viewerBusy=false;panel.inert=false;pinStep(e.detail.locked==='kids'?'leave':'unlock',person,'choose',e.detail.wait||0);return;}
  panel.querySelector('#viewer-error').textContent=e.message;
 }
 finally{panel.inert=false;viewerBusy=false;}
}
function updateViewerButton(visible){
 const b=$('#viewer-picker');
 b.hidden=!visible||!snapshot?.viewer;
 if(b.hidden)return;
 const initial=Array.from(viewerName())[0].toUpperCase();
 if(personalCinema()){
  const p=snapshot.viewer.profiles.find(p=>p.id===cinemaViewer);
  const index=p?avatarIndex(p):0;
  if(b.dataset.avatar!==String(index)){b.innerHTML=landscape(index);b.dataset.avatar=index;}
 }else{delete b.dataset.avatar;if(b.textContent!==initial)b.textContent=initial;}
 b.setAttribute('aria-label','Switch profile, '+viewerName());
 b.disabled=libraryUI.manageBusy||viewerBusy;
 b.onclick=()=>{
  if(libraryUI.page!=='usage')viewerReturn=cinemaPage();
  profileMode='choose';editingPerson=null;libraryUI.page='profiles';libraryUI.version++;
  window.renderCast();$('#sheet-body').scrollTop=0;$('#sheet-title').focus({preventScroll:true});
 };
}
function syncWatchlistButton(item,container){
 if(!snapshot?.viewer||!item)return;
 const target=container||$('.movie-preview-heading');if(!target)return;
 let b=$('#watch-save');
 if(!b){b=document.createElement('button');b.id='watch-save';target.append(b);}
 const saved=libraryUI.watchlist?.some(m=>m.id===item.id&&m.type===item.type);
 b.disabled=viewerBusy||libraryUI.loading||libraryUI.historyFailed;
 b.setAttribute('aria-pressed',String(!!saved));
 b.setAttribute('aria-label',saved?'Remove from watchlist':'Add to watchlist');
 const icon=saved?'saved':'save';
 if(b.dataset.icon!==icon){
  b.dataset.icon=icon;b.innerHTML='<img alt="" src="/icons/cinema-'+icon+'.svg">'+(saved?'Saved':container?'My list':'Watchlist');
 }
 b.onclick=async()=>{
  if(viewerBusy)return;
  viewerBusy=true;b.disabled=true;
  try{
   const data=await request('library/profile',{action:saved?'unsave':'save',item:{...catalogIdentity(item),title:item.title,year:item.year,poster:item.poster,synopsis:item.synopsis,genres:item.genres,rating:item.rating}});
   libraryUI.watchlist=data.watchlist;libraryUI.viewerRevision=data.viewer.revision;snapshot.viewer=data.viewer;
   libraryUI.version++;
  }catch(e){notify(e.message,{error:true});}
  finally{viewerBusy=false;window.renderCast();}
 };
}
function renderWatchlist(){
 const items=libraryUI.watchlist||[];
 const old=$('#watchlist');
 if(finding||!items.length){old?.remove();return;}
 const stamp=items.map(catalogKey).join();
 if(old?.dataset.stamp===stamp)return;
 old?.remove();
 const rail=document.createElement('div');rail.id='watchlist';rail.dataset.stamp=stamp;
 rail.innerHTML=discoverSection('Watchlist',items,'saved');
 // Keep a long watchlist from filling the helper's poster queue on every visit.
 if('IntersectionObserver' in window&&items.length>6){
  const observer=new IntersectionObserver(entries=>{
   for(const {target,isIntersecting} of entries){
    if(!isIntersecting)continue;
    observer.unobserve(target);
    target.dataset.posterKey=target.dataset.pendingPoster;
    delete target.dataset.pendingPoster;
    loadCatalogPosters(target);
   }
  },{root:rail.querySelector('.movie-results'),rootMargin:'0px 240px'});
  for(const node of rail.querySelectorAll('[data-poster-key]')){
   node.dataset.pendingPoster=node.dataset.posterKey;
   delete node.dataset.posterKey;
   observer.observe(node);
  }
 }
 $('#movie-home').before(rail);
 for(const b of rail.querySelectorAll('[data-discover-key]'))b.onclick=()=>{
  const previous=catalogUI.results;catalogUI.results=items;
  try{void previewMovie(b.dataset.discoverKey);}finally{catalogUI.results=previous;}
 };
 loadCatalogPosters();
}
function configureCatalogues(){
 if(nativePlayback||!snapshot?.catalog?.tmdb||discoveryLabels.tmdb)return;
 discoveryLabels.tmdb='TMDB';
 searchSource=libraryUI.source='tmdb';
 libraryUI.type='movie';libraryUI.service='netflix';libraryUI.genre=0;
 movieViews=personalTabs.map(t=>t[0]);
 homeList=null;invalidateSuggestions();catalogUI.signature='';
}
const serviceNames={all:'All services',netflix:'Netflix',prime:'Prime Video',disney:'Disney+',apple:'Apple TV+',max:'Max'};
function catalogTail(d){
 return d.more?'<div id="catalog-tail" role="status" aria-live="polite"></div>':'';
}
function browseQuery(page){
 const {source,type,service,network,genre}=libraryUI;
 return {source,type,...(source==='tmdb'?{service,network,genre,page}:{})};
}
let gridWatch=null;
function stopGridWatch(){
 gridWatch?.observer?.disconnect();
 gridWatch?.controller?.abort();
 gridWatch=null;
}
function syncGridWatch(){
 const grid=$('#library-page-content .database-grid');
 if(gridWatch?.grid===grid)return;
 stopGridWatch();
 if(!grid||!sheet.open||catalogUI.mode!=='search'||libraryUI.page!=='discover')return;
 const data=libraryUI.discovery,tail=grid.querySelector('#catalog-tail');
 const watch=gridWatch={grid};
 const current=()=>gridWatch===watch&&grid.isConnected&&libraryUI.discovery===data&&sheet.open;
 function retry(label){
  const b=document.createElement('button');b.type='button';b.textContent=label;
  b.onclick=loadMore;tail.replaceChildren(b);
 }
 async function loadMore(){
  if(!current()||watch.busy||!data.more)return;
  watch.busy=true;watch.controller=new AbortController();watch.observer?.unobserve(tail);
  tail.innerHTML=cinemaSkeleton('grid','Loading more titles');
  try{
   const page=(data.page||1)+1;
   const chunk=await request('catalog/browse',browseQuery(page),watch.controller);
   if(!current())return;
   const seen=new Set(data.popular.map(catalogKey));
   const additions=chunk.popular.filter(item=>{
    const key=catalogKey(item);
    if(seen.has(key))return false;
    seen.add(key);return true;
   });
   data.page=page;data.more=!!chunk.more;
   data.popular.push(...additions);
   libraryUI.expanded=true;
   const row=grid.querySelector('.movie-results');
   row.insertAdjacentHTML('beforeend',discoverCards(additions,'db'));
   observePosters(row);
   tail.textContent='';
   if(!data.more)tail.remove();
   else if(!additions.length||!watch.observer)retry('Load more titles');
   else watch.observer.observe(tail);
  }catch{
   if(current())retry('Couldn’t load more titles. Retry');
  }finally{watch.busy=false;}
 }
 function observePosters(root){
  for(const art of root.querySelectorAll('[data-grid-poster]')){
   art.dataset.lazyKey=art.dataset.gridPoster;delete art.dataset.gridPoster;
   if(watch.observer)watch.observer.observe(art);
   else{art.dataset.posterKey=art.dataset.lazyKey;loadCatalogPosters(art);}
  }
 }
 if('IntersectionObserver' in window){
  watch.observer=new IntersectionObserver(entries=>{
   if(!current())return;
   for(const {target,isIntersecting} of entries){
    if(!isIntersecting)continue;
    if(target===tail){void loadMore();continue;}
    watch.observer.unobserve(target);
    target.dataset.posterKey=target.dataset.lazyKey;
    loadCatalogPosters(target);
   }
  },{root:$('#sheet-body'),rootMargin:'500px 0px'});
 }
 grid.onclick=event=>{
  const b=event.target.closest('[data-discover-key]');
  if(!b)return;
  const item=data.popular.find(i=>catalogKey(i)===b.dataset.discoverKey);
  if(item)openPick(item);
 };
 observePosters(grid);
 if(tail){
  if(watch.observer)watch.observer.observe(tail);
  else retry('Load more titles');
 }
}
sheet.addEventListener('close',stopGridWatch);
function reloadDatabase(){
 libraryUI.discoverSequence++;libraryUI.discoverBusy=false;libraryUI.discovery=null;
 void loadDiscovery();$('#sheet-body').scrollTop=0;
}

function regionHTML(){
 if(!snapshot.catalog?.tmdb)return '<p class="help">Streaming regions are available after TMDB setup.</p>';
 return '<label for="viewer-region">Streaming region</label>'+cinemaSkeleton('region','Loading regions')+'<select id="viewer-region" disabled><option>Unavailable</option></select>';
}
async function bindRegion(){
 const field=$('#viewer-region');
 try{
  const {regions}=await request('catalog/regions',{});
  if(!field.isConnected)return;
  if(!regions.length)throw Error('No regions available.');
  const current=snapshot.viewer.region||snapshot.catalog.tmdb.region;
  field.replaceChildren(...regions.map(r=>new Option(r.name,r.code)));
  if(!regions.some(r=>r.code===current))field.prepend(new Option('Choose region',''));
  field.value=regions.some(r=>r.code===current)?current:'';
  field.disabled=false;window.refreshPickers?.();
  field.onchange=async()=>{
   if(!field.value||viewerBusy)return;
   const previous=snapshot.viewer.region||snapshot.catalog.tmdb.region;
   viewerBusy=true;field.disabled=true;window.refreshPickers?.();
   try{
    const data=await request('library/profile',{action:'region',region:field.value});
    snapshot.viewer=data.viewer;libraryUI.viewerRevision=data.viewer.revision;
    invalidateSuggestions();
    notify('Streaming region saved');
   }catch(e){field.value=previous;notify(e.message,{error:true});}
   finally{viewerBusy=false;field.disabled=false;window.refreshPickers?.();}
  };
 }catch(e){field.replaceChildren(new Option('Unavailable',''));window.refreshPickers?.();if(field.isConnected)$('#viewer-error').textContent=e.message;}
 finally{field.parentElement?.querySelector('.sk-region')?.remove();}
}

// The catalogue decides what to browse. Playback is resolved only after selection.
const personalCinema=()=>!nativePlayback&&!!snapshot?.catalog?.tmdb&&libraryAvailable();
const personalTabs=[['browse','Discover','discover'],['discover','Services','services'],['mine','My list','bookmark'],['history','History','history']];
const cinemaIcon=name=>'<img src="/icons/cinema-'+name+'.svg" alt="">';
function releaseCacheKey(item){
 return [catalogKey(item),snapshot.viewer?.region,snapshot.viewer?.hideUnreleased].join(':');
}
function releaseTag(item){
 const status=item.release?.status;
 return status&&status!=='Digital available'?'<span class="release-tag">'+esc(status)+'</span>':'';
}
function cover(item,large=false,pinned=false){
 return '<span class="screen-art"'+(item.poster?' data-poster-key="'+esc(catalogKey(item))+'"':'')+(large?' data-size="large"':'')+'>'+(pinned?'<span class="title-art-anchor">':'')+'<img class="poster-fallback" src="/icons/cinema-film.svg" alt="">'+(pinned?'</span>':'')+(large?'':releaseTag(item))+'</span>';
}
function openPick(item,play=false,preferred=null,navigation=null){
 const previous=catalogUI.results;catalogUI.results=[item];
 try{
  void previewMovie(catalogKey(item),preferred,navigation);
  if(play&&item.type==='movie'){
   if(!playbackEnabled())notify('Choose a screen in Remote to play.');
   else if(!activeCast()&&catalogUI.mode==='detail')$('#movie-play')?.click();
  }
 }finally{catalogUI.results=previous;}
}
// TMDB supplies genre IDs on list pages. Only the highlighted title needs a detail request.
const sharedGenres={16:'Animation',35:'Comedy',80:'Crime',99:'Documentary',18:'Drama',10751:'Family',9648:'Mystery',37:'Western'};
const cinemaGenres={
 movie:{...sharedGenres,28:'Action',12:'Adventure',14:'Fantasy',36:'History',27:'Horror',10402:'Music',10749:'Romance',878:'Sci-Fi',10770:'TV Movie',53:'Thriller',10752:'War'},
 tv:{...sharedGenres,10759:'Action & Adventure',10762:'Kids',10763:'News',10764:'Reality',10765:'Sci-Fi & Fantasy',10766:'Soap',10767:'Talk',10768:'War & Politics'}
};
function genreOptions(type,selected){
 return '<option value="0">Genres</option>'+Object.entries(cinemaGenres[type]||sharedGenres)
  .sort((a,b)=>a[1].localeCompare(b[1])).map(([id,name])=>'<option value="'+id+'" '+(Number(id)===selected?'selected':'')+'>'+esc(name)+'</option>').join('');
}
function minutesLabel(n){
 if(!Number.isInteger(n)||n<=0)return '';
 return [n>=60?Math.floor(n/60)+'h':'',n%60?n%60+'m':''].filter(Boolean).join(' ');
}
function cinemaFacts(item,preview=false,episode=null){
 const series=item.type==='tv',lengths=item.episodeLengths||[];
 const genres=(item.genres||[]).map(id=>cinemaGenres[item.type]?.[id]).filter(Boolean);
 let runtime=minutesLabel(item.runtime);
 if(series){
  runtime='';
  if(episode?.runtime)runtime=minutesLabel(episode.runtime)+' this episode';
  else if(lengths.length)runtime=(lengths.length===1?minutesLabel(lengths[0]):lengths[0]+'–'+lengths.at(-1)+'m')+' per episode';
  else if(item.latestMinutes)runtime=minutesLabel(item.latestMinutes)+' latest episode';
 }
 const format=series?(item.seasonCount?item.seasonCount+(item.seasonCount===1?' season':' seasons'):'Series'):((preview&&!personalCinema())||!genres.length?'Movie':'');
 return [item.year,format,runtime,...genres.slice(0,preview&&!personalCinema()?3:1)].filter(Boolean).map(value=>'<span>'+esc(String(value))+'</span>').join(' ');
}
const titleRequests=new Map();
function cinemaDetails(item,preview=false){
 const season=item.type==='tv'?(item.previewSeason??1):null;
 const key=releaseCacheKey(item)+(preview?':preview:'+season:''),previous=titleRequests.get(key);
 if(previous?.until>Date.now())return previous.job;
 const job=request('catalog/details',{...catalogIdentity(item),...(preview?{preview,season}:{})}).catch(error=>{
  if(titleRequests.get(key)?.job===job)titleRequests.delete(key);
  throw error;
 });
 titleRequests.set(key,{job,until:Date.now()+600000});
 if(titleRequests.size>64)titleRequests.delete(titleRequests.keys().next().value);
 return job;
}
function featuredPick(items){
 return items.find(i=>catalogKey(i)===selectedPick)||items.find(i=>i.poster&&i.type==='movie')||items[0];
}
async function prepareFeature(item){
 if(!item||item.source!=='tmdb'||item.runtime||item.seasonCount)return;
 // Keep browsing available if the details provider is slow or offline.
 const details=await Promise.race([
  cinemaDetails(item).catch(()=>null),
  new Promise(resolve=>setTimeout(resolve,900,null))
 ]);
 if(!details)return;
 for(const field of ['runtime','episodeLengths','seasonCount','latestMinutes','rating']){
  if(details[field]!=null)item[field]=details[field];
 }
 if(details.genres?.length)item.genres=details.genres;
}
let pickSequence=0;
function featureHTML(item,compact=false){
 const rating=usableMovieRating(item);
 return '<article class="spotlight'+(compact?' compact':'')+'">'+cover(item,true,!compact)+
 (!compact&&item.source==='tmdb'?'<div class="hero-preview"></div>':'')+
 '<button class="spot-title" aria-label="Preview '+esc(item.title)+'">'+esc(item.title)+'</button>'+
 '<div class="spot-info">'+(rating?'<span>'+cinemaIcon('star')+' '+rating.value.toFixed(1)+'</span>':'')+
 '<span class="spot-facts">'+cinemaFacts(item)+'</span></div>'+
 '<div class="spot-actions"><button class="spot-play">'+cinemaIcon('play')+
 (item.type==='tv'?'Episodes':window.movieResumeLabel(item)||screenAction())+'</button>'+
 (!compact&&snapshot.viewer?'<button id="watch-save"></button>':'')+'</div></article>';
}
function bindFeature(item){
 const hero=$('#movie-home .spotlight')||$('#sheet-body .service-hub .spotlight');if(!hero||!item)return;

 const play=hero.querySelector('.spot-play'),label=item.type==='tv'?'Episodes':window.movieResumeLabel(item)||screenAction();
 if(play.textContent!==label)play.innerHTML=cinemaIcon('play')+esc(label);
 hero.querySelector('.spot-title').onclick=()=>openPick(item);
 play.onclick=()=>openPick(item,true);
 if(hero.querySelector('#watch-save'))syncWatchlistButton(item,hero.querySelector('.spot-actions'));
}
let selectedPick='';
// The Discover hero steps through tonight's picks by itself. The progress bar's own animation is the
// clock, so pausing the bar pauses the rotation and the bar never shows a time that is not true.
const featureAuto={clock:null,key:'',bar:null,held:false,off:storage.get('remote-picks-auto')==='off'};
function stopFeatureClock(){
 const clock=featureAuto.clock;Object.assign(featureAuto,{clock:null,key:''});
 if(clock){clock.onfinish=null;clock.cancel();}
 featureAuto.bar?.remove();featureAuto.bar=null;
}
const featureIdle=hero=>!document.hidden&&!featureAuto.held&&sheet.open&&sheetKind==='cast'&&hero.getClientRects().length>0&&hero.getBoundingClientRect().bottom>120&&!hero.querySelector(':focus-visible,[aria-expanded=true]');
function armFeature(host,items){
 const toggle=host.querySelector('#picks-auto'),able=!motionPreference.matches&&items.filter(i=>i.poster).length>1;
 if(toggle){
  toggle.hidden=!able;const label=featureAuto.off?'Play featured titles':'Pause featured titles';
  if(toggle.getAttribute('aria-label')!==label){toggle.setAttribute('aria-label',label);toggle.innerHTML=cinemaIcon(featureAuto.off?'play':'pause');}
 }
 const active=host.querySelector('[data-pick][aria-pressed=true]');
 if(!able||featureAuto.off||!active||!active.animate){stopFeatureClock();return;}
 if(featureAuto.clock&&featureAuto.key===selectedPick&&featureAuto.bar?.isConnected)return;
 stopFeatureClock();
 const bar=document.createElement('i');bar.className='pick-progress';bar.setAttribute('aria-hidden','true');active.insertBefore(bar,active.lastElementChild);
 const clock=bar.animate([{transform:'scaleX(0)'},{transform:'scaleX(1)'}],{duration:8000,easing:'linear',fill:'forwards'});
 Object.assign(featureAuto,{clock,key:selectedPick,bar});
 clock.onfinish=()=>{
  if(featureAuto.clock!==clock)return;
  const hero=host.querySelector('.spotlight');
  if(!host.isConnected||!hero){stopFeatureClock();return;}
  // Never change the title under someone who is reading elsewhere, holding it or tabbing through it.
  if(!featureIdle(hero)){clock.currentTime=0;clock.play();return;}
  void stepFeature(host,1);
 };
 if(document.hidden||featureAuto.held)clock.pause();
}
async function stepFeature(host,direction){
 const list=homeList,rotating=(list?.items||[]).slice(0,14).filter(i=>i.poster);if(rotating.length<2)return;
 const at=rotating.findIndex(i=>catalogKey(i)===selectedPick),item=rotating[(Math.max(at,0)+direction+rotating.length)%rotating.length],sequence=++pickSequence;
 await prepareFeature(item);
 if(sequence!==pickSequence||list!==homeList||!host.isConnected)return;
 selectedPick=catalogKey(item);showSpotlight(host);
 const rail=host.querySelector('.pick-rail'),active=rail?.querySelector('[aria-pressed=true]');
 if(active){const r=rail.getBoundingClientRect(),a=active.getBoundingClientRect();rail.scrollTo({left:rail.scrollLeft+a.left-r.left-(r.width-a.width)/2,behavior:motionPreference.matches?'auto':'smooth'});}
}
document.addEventListener('visibilitychange',()=>{const clock=featureAuto.clock;if(!clock)return;if(document.hidden)clock.pause();else if(!featureAuto.held&&clock.playState==='paused')clock.play();});
function bindFeatureGestures(host){
 if(host.featureGestures)return;host.featureGestures=true;
 // No swipe has happened yet. A zero here would swallow taps during the page's first 400 ms.
 let start=null,swipedAt=-Infinity;
 host.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||!e.target.closest('.spotlight:not(.compact)'))return;
  start={x:e.clientX,y:e.clientY};featureAuto.held=true;featureAuto.clock?.pause();
 });
 const release=e=>{
  if(!start)return;const dx=e.clientX-start.x,dy=e.clientY-start.y;start=null;featureAuto.held=false;
  if(e.type==='pointerup'&&Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.5){swipedAt=performance.now();void stepFeature(host,dx<0?1:-1);return;}
  if(!document.hidden&&featureAuto.clock?.playState==='paused')featureAuto.clock.play();
 };
 host.addEventListener('pointerup',release);host.addEventListener('pointercancel',release);
 // A swipe ends on the title button, which would otherwise open the title that was just swiped away.
 host.addEventListener('click',e=>{if(performance.now()-swipedAt<400&&e.target.closest('.spotlight')){e.preventDefault();e.stopImmediatePropagation();}},true);
}
function showSpotlight(host){
 host.onclick=null;
 const items=homeList.items.slice(0,14);
 if(!items.length){
  if(host.querySelector('.empty'))return;
  host.innerHTML='<p class="empty">No picks available right now.</p><button class="wide">Try again</button>';
  host.querySelector('button').onclick=()=>{homeList=null;host.replaceChildren();showHomeList();};return;
 }
 const pick=featuredPick(items);
 const featured=catalogKey(pick);
 if(host.dataset.stamp!==String(homeList.expiry)){
  host.dataset.stamp=String(homeList.expiry);
  host.innerHTML='<section class="picks"><div class="picks-head"><h3>Tonight’s picks</h3><button type="button" id="picks-auto" class="picks-auto" hidden></button></div><div class="pick-rail">'+items.map((i,n)=>
   '<button aria-label="Feature '+esc(i.title)+'" data-pick="'+n+'">'+cover(i)+'<span>'+esc(i.title)+'</span></button>').join('')+'</div></section>';
  for(const b of host.querySelectorAll('[data-pick]'))b.onclick=async()=>{
   const sequence=++pickSequence, list=homeList;
   const item=items[Number(b.dataset.pick)];
   if(catalogKey(item)===selectedPick)return openPick(item);
   await prepareFeature(item);
   if(sequence!==pickSequence||list!==homeList||!b.isConnected)return;
   selectedPick=catalogKey(item);showSpotlight(host);
  };
  host.querySelector('#picks-auto').onclick=()=>{
   featureAuto.off=!featureAuto.off;storage.set('remote-picks-auto',featureAuto.off?'off':'on');armFeature(host,items);
   const hero=host.querySelector('.spotlight');
   if(hero)discoverTrailer.feature(hero,featuredPick(items));
  };
 }
 const old=host.querySelector('.spotlight');
 if(!old||old.dataset.feature!==featured){
  const leaving=old?.querySelector('.screen-art');
  discoverTrailer.clear();
  old?.remove();host.insertAdjacentHTML('afterbegin',featureHTML(pick));
  const hero=host.firstElementChild;hero.dataset.feature=selectedPick=featured;
  if(leaving){
   // The outgoing artwork dissolves over the incoming one while the new title settles in.
   leaving.removeAttribute('data-poster-key');leaving.classList.add('leaving');hero.querySelector('.screen-art').after(leaving);
   const fade=animateUI(leaving,[{opacity:1},{opacity:0}],520,{easing:'ease-out',fill:'forwards'});
   if(fade)fade.finished.then(()=>leaving.remove(),()=>leaving.remove());else leaving.remove();
   for(const [n,part]of [hero.querySelector('.spot-title'),hero.querySelector('.spot-info')].entries())animateUI(part,[{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}],360,{delay:100+n*70,fill:'backwards'});
  }
  for(const b of host.querySelectorAll('[data-pick]'))b.setAttribute('aria-pressed',String(items[Number(b.dataset.pick)]===pick));
  loadCatalogPosters();
 }
 bindFeature(pick);bindFeatureGestures(host);armFeature(host,items);
 discoverTrailer.feature(host.querySelector('.spotlight'),pick);
}
function myListHTML(){
 const items=libraryUI.watchlist||[],resume=continued(),recent=historyTitles().filter(e=>!resume.includes(e)).slice(0,4);
 if(libraryUI.historyFailed)return '<p class="empty">'+esc(libraryUI.error)+'</p><button id="history-retry">Retry</button>';
 if(libraryUI.revision<0&&libraryUI.loading)return cinemaSkeleton('list','Loading your list');
 return '<div class="personal-list">'+(resume.length?'<h3>Continue watching</h3><div class="resume-cards">'+resume.map(e=>
  '<article>'+cover(e.media,true)+'<button data-history-key="'+esc(e.key)+'"><strong>'+esc(e.media.title)+'</strong><small>'+
  (e.media.type==='tv'?'S'+e.media.season+' · E'+e.media.episode+' · ':'')+(e.duration>e.position?Math.ceil((e.duration-e.position)/60)+' min left':castTime(e.position))+
  '</small></button><button data-resume="'+esc(e.key)+'" aria-label="Resume '+esc(e.media.title)+'">'+cinemaIcon('play')+'</button>'+
  '<progress aria-label="Watch progress" max="'+Math.max(e.duration,e.position,1)+'" value="'+e.position+'"></progress></article>').join('')+'</div>':'')+
  (items.length?discoverSection('Saved for later',items,'my-saved'):'<h3>Saved for later</h3><p class="empty">Bookmark a movie or series to find it here.</p><button id="find-saved">Find a title</button>')+
  (recent.length?'<h3>Recently watched</h3>'+progressRows(recent):'')+'</div>';
}
function serviceHTML(){
 const {service,type,discovery:d,discoverBusy,discoverError,network,genre}=libraryUI;
 const logos={netflix:'netflix',prime:'primevideo',disney:'disneyplus'};
 const region=snapshot.viewer?.region||snapshot.catalog.tmdb.region;
 const country=Intl.DisplayNames?new Intl.DisplayNames(['en'],{type:'region'}).of(region):region;
 const name=serviceNames[service],all=service==='all';
 const studio={netflix:'Netflix',prime:'Amazon MGM Studios',disney:'Walt Disney Pictures',apple:'Apple Studios'}[service];
 const items=d?.popular||[];
 const feature=items.length>1&&!libraryUI.expanded?items.find(i=>i.poster):null;
 const shelf=items.filter(i=>i!==feature);
 return '<section class="service-hub"><div class="brand-row">'+['netflix','prime','disney','max','apple','all'].map(id=>
  '<button data-service="'+id+'" aria-label="'+serviceNames[id]+'" aria-pressed="'+(id===service)+'">'+(logos[id]?'<img src="/brands/'+logos[id]+'.svg" alt="">':id==='max'?'Max':id==='all'?'All':serviceNames[id])+'</button>').join('')+'</div>'+
  '<div class="service-tabs">'+['movie','tv'].map(t=>'<button data-kind-filter="'+t+'" aria-pressed="'+(type===t)+'">'+(t==='movie'?'Movies':'Series')+'</button>').join('')+
  '<select aria-label="Genre" id="service-genre">'+genreOptions(type,genre)+'</select></div>'+
  (studio?'<button type="button" id="network" role="switch" aria-checked="'+network+'">'+esc(service==='netflix'?'Netflix Originals':type==='tv'?name+' originals':'Films by '+studio)+'<span aria-hidden="true"></span></button>':'')+
  (discoverBusy?cinemaSkeleton(libraryUI.expanded?'grid':'service','Loading titles'):discoverError?'<p class="empty" role="alert">'+esc(discoverError)+'</p><button id="discover-retry">Try again</button>':
  d&&!items.length?'<p class="empty">No matching titles'+(!all&&!network?' on '+esc(name)+' in '+esc(country):'')+'. Try another filter or region.</p>':
  d?(feature?featureHTML(feature,true):'')+'<div class="database-grid '+(libraryUI.expanded||!feature?'expanded':'shelf')+'">'+discoverSection((network||all?'Popular titles':'Popular on '+name),shelf,'db')+((libraryUI.expanded||!feature)?catalogTail(d):'')+'</div>'+
  (libraryUI.expanded||!feature?'':'<button id="browse-grid" class="wide">Browse all '+(type==='tv'?'series':'movies')+cinemaIcon('chevron-right')+'</button>'):'')+
  '</section>';
}
function bindPersonal(){
 if(libraryUI.page==='mine'){
  $('#find-saved')?.addEventListener('click',()=>switchLibraryView('search'));
  for(const b of $$('.personal-list [data-resume]'))b.onclick=()=>{
   const e=libraryUI.entries.find(x=>x.key===b.dataset.resume);
   if(e)void window.playVideoSelection({libraryKey:e.key,restart:false,title:e.media.title,origin:'catalog',presentation:e.media},b);
  };
 }
 if(libraryUI.page!=='discover'||!$('.service-hub'))return;
 const refresh=change=>{Object.assign(libraryUI,{expanded:false,network:false},change);reloadDatabase();};
 for(const b of $$('.brand-row button'))b.onclick=()=>refresh({service:b.dataset.service});
 for(const b of $$('[data-kind-filter]'))b.onclick=()=>refresh({type:b.dataset.kindFilter,genre:0});
 $('#service-genre').onchange=e=>refresh({genre:Number(e.target.value),network:libraryUI.network});
 const originals=$('#network');
 if(originals)originals.onclick=()=>refresh({network:!libraryUI.network});
 const expand=$('#browse-grid');
 if(expand)expand.onclick=()=>{libraryUI.expanded=true;libraryUI.version++;window.renderCast();$('#sheet-body').scrollTop=0;};

 const active=$('.brand-row [aria-pressed=true]');
 if(active)active.parentElement.scrollLeft=Math.max(0,active.offsetLeft+active.offsetWidth-active.parentElement.clientWidth);
}

// A checkpoint enriches the catalogue preview regardless of where it was opened.
function syncTitleHistory(item,entry){
 const buttons=$('.feature-buttons');
 if(!buttons||!personalCinema())return;
 let progress=$('#title-progress'),actions=$('#title-history');
 if(!progress){
  progress=document.createElement('div');progress.id='title-progress';buttons.before(progress);
  actions=document.createElement('div');actions.id='title-history';$('#movie-play-help').after(actions);
 }
 const tv=item.type==='tv',episode=catalogUI.episodes.find(e=>e.number===catalogUI.episode);
 const label=tv&&catalogUI.episode!=null?'Season '+catalogUI.season+', Episode '+catalogUI.episode:'';
 const title=episode?.title||entry?.media.episodeTitle;
 const copy=[label,title].filter(Boolean).map(t=>'<span>'+esc(t)+'</span>').join('');
 const key=JSON.stringify([entry,copy]);
 if(progress.dataset.key!==key){
  progress.dataset.key=key;
  progress.innerHTML=(copy?'<p class="selected-episode">'+copy+'</p>':'')+(entry?watchProgressHTML(entry):'');
  actions.innerHTML=entry?'<div class="cinema-rows watch-actions">'+savedDelivery(entry.usage)+
   (entry.completed?'':'<button id="library-mark-watched">Mark as watched</button>')+
   '<button id="library-remove" class="watch-remove danger">Remove '+(tv?'episode ':'')+'from history</button></div>'+
   '<div class="watch-confirm" hidden><h3>Remove '+(tv?'episode':'title')+' from history?</h3><p>This also removes its saved position.</p><button id="library-remove-confirm" class="primary wide">Remove from history</button><button id="library-cancel" class="catalog-back wide">Cancel</button></div><p role="status" id="library-action-status"></p>':'';
  if(entry){
   const confirm=actions.querySelector('.watch-confirm'),menu=actions.querySelector('.watch-actions');
   const toggle=open=>{confirm.hidden=!open;menu.hidden=open;$(open?'#library-cancel':'#library-remove').focus();};
   $('#library-remove').onclick=()=>toggle(true);
   $('#library-cancel').onclick=()=>toggle(false);
   const update=action=>manageHistory({action,key:entry.key},actions);
   $('#library-remove-confirm').onclick=()=>update('remove');
   if($('#library-mark-watched'))$('#library-mark-watched').onclick=()=>update('watched');
  }
 }
 for(const b of actions.querySelectorAll('button'))b.disabled=libraryUI.manageBusy;
 if(tv)syncTitleGuide(item);
 if(item.source==='tmdb'){
  let related=$('#title-related');
  if(!related){
   related=document.createElement('div');related.id='title-related';actions.after(related);
   showRelated(related,item);
  }else restoreRelatedScroll(related,item);
 }
}
