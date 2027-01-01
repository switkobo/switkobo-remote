'use strict';
// Catalog browsing is independent of playback. Each title keeps source + type + ID.
const sourceLabels=nativePlayback?{cinejoy:'Server 1',movy:'Server 2',aether:'Server 3'}:{cinejoy:'Cinejoy',movy:'Movy',aether:'Aether',shuttletv:'ShuttleTV',sweetfox:'SweetFox',cinelite:'CineLite'};
const streamingLabels=nativePlayback?sourceLabels:{...sourceLabels,bikiniflix:'BikiniFlix'};
const moviePlaybackLabels={...streamingLabels,dulo:'Dulo',fourmovie:'4movie'};
function playbackLabels(type){return !nativePlayback&&type==='movie'?moviePlaybackLabels:streamingLabels;}
let searchSource=storage.get('remote-search-source')||'cinejoy',searchType=storage.get('remote-search-type')||'all';
if(!sourceLabels[searchSource])searchSource='cinejoy';if(!['all','movie','tv'].includes(searchType))searchType='all';
const catalogUI={mode:'search',draft:'',query:'',results:[],searched:false,busy:false,error:'',selected:null,detailBusy:false,detailError:'',scroll:0,revision:0,signature:'',searchSequence:0,detailSequence:0,episodeSequence:0,startBusy:false,resolveBusy:false,resolveSequence:0,pending:null,season:null,episode:null,episodes:[],episodesBusy:false,episodeError:''};
const catalogImages=new Map(),catalogImageJobs=new Map(),catalogImageQueues=[Promise.resolve(),Promise.resolve(),Promise.resolve()];let catalogImageNext=0;
let movieProvider=nativePlayback?'cinejoy':'auto';
const previewHeights=new Map();
let checkingQuality=null;
function previewKey(){
 const item=catalogUI.selected;
 return item?movieProvider+':'+item.type+':'+item.id+(item.type==='tv'?':'+catalogUI.season+':'+catalogUI.episode:''):'';
}
function rememberHeights(key,values){
 const heights=[...new Set((values||[]).filter(h=>[360,480,720,1080,2160].includes(h)))].sort((a,b)=>a-b);
 if(!heights.length)return false;
 previewHeights.set(key,heights);
 if(previewHeights.size>60)previewHeights.delete(previewHeights.keys().next().value);
 return true;
}
function renderPreviewQuality(){
 const select=$('#movie-preview-quality');if(!select)return;
 if(nativePlayback){select.disabled=catalogUI.startBusy||catalogUI.resolveBusy;return;}
 const key=previewKey(),cast=snapshot?.cast;
 if(cast?.provider+':'+cast?.historyKey===key)rememberHeights(key,cast.qualities);
 const heights=previewHeights.get(key)||[],busy=checkingQuality===key;
 const options=[...autoModes,...heights.map(h=>({value:h,label:h===2160?'2160p 4K':h+'p'}))];
 if(!heights.length&&!busy)options.push({value:'check',label:movieProvider==='auto'?(catalogUI.selected.type==='movie'?'Check BikiniFlix resolutions':'Check Movy resolutions'):'Check resolutions'});
 if(busy)options[0]={value:'auto',label:'Checking…'};
 const keep=select.dataset.key===key&&heights.includes(Number(select.value))&&!saveData;
 syncOptions(select,options,keep?select.value:startupQuality());select.dataset.key=key;
 select.disabled=busy||catalogUI.resolveBusy||catalogUI.startBusy||(catalogUI.selected.type==='tv'&&!catalogUI.episode);
 select.onchange=()=>{
   if(select.value!=='check'){rememberQualityMode(select.value);return;}
   select.value=startupQuality();
   if(movieProvider==='auto'){movieProvider=catalogUI.selected.type==='movie'?'bikiniflix':'movy';$('#movie-provider').value=movieProvider;}
   void playCatalogSelection(false,true);
 };
 window.refreshPickers?.();
}

const catalogIdentity=item=>({id:item.id,source:item.source||'cinejoy',type:item.type||'movie'});
const catalogKey=item=>(item.source||'cinejoy')+'-'+(item.type||'movie')+'-'+item.id;
const resultID=item=>'movie-result-'+(item.type==='tv'?'tv-':'')+item.id;
function catalogChanged(){catalogUI.revision++;window.renderCast();}
function cancelCatalogResolve(){catalogUI.resolveSequence++;catalogUI.resolveBusy=false;}
// Keep recommendation navigation out of saved media and playback payloads.
const titleTrail=new WeakMap(),relatedCache=new Map();
let relatedObserver;
function openSuggestion(next,button){
 const {selected,season,episode,scroll}=catalogUI;
 const trail=titleTrail.get(selected)||[];
 const parent={item:{...selected},season,episode,provider:movieProvider,scroll,
  top:$('#sheet-body').scrollTop,left:button.parentElement.scrollLeft,key:catalogKey(next)};
 openPick(next,false,null,{trail:[...trail.slice(-9),parent]});
}
const relatedPosition=new WeakMap();
function restoreRelatedScroll(host,item){
 const restore=relatedPosition.get(item),rail=host.querySelector('.suggestions');
 if(!restore||!rail||catalogUI.detailBusy||catalogUI.episodesBusy||catalogUI.summaryBusy)return;
 relatedPosition.delete(item);
 rail.scrollLeft=restore.left;
 $('#sheet-body').scrollTop=restore.top;
 rail.querySelector('[data-suggestion="'+CSS.escape(restore.key)+'"]')?.focus({preventScroll:true});
}
function showRelated(host,item){
 relatedObserver?.disconnect();
 const key=releaseCacheKey(item);
 const render=({cast=[],titles=[]})=>{
  if(!host.isConnected||catalogUI.selected!==item)return;
  const people=cast.map(person=>{
   const initials=person.name.split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('');
   return '<li><span class="movie-art portrait" aria-hidden="true"'+(person.photo?' data-lazy-key="portrait:'+esc(person.photo)+'"':'')+'><span>'+esc(initials)+'</span><img class="poster-fallback" alt=""></span><strong>'+esc(person.name)+'</strong><small>'+esc(person.character)+'</small></li>';
  }).join('');
  const cards=titles.map(title=>'<button type="button" data-suggestion="'+esc(catalogKey(title))+'" aria-label="Preview '+esc(title.title)+'">'+
   '<span class="movie-art"'+(title.poster?' data-lazy-key="'+esc(catalogKey(title))+'"':'')+'><img class="poster-fallback" src="/icons/cinema-film.svg" alt="">'+releaseTag(title)+'</span></button>').join('');
  host.innerHTML=(people?'<section><h3>Cast</h3><ul tabindex="0" aria-label="Cast" class="title-rail cast-rail">'+people+'</ul></section>':'')+
   (cards?'<section><h3>You may also like</h3><div class="title-rail suggestions">'+cards+'</div></section>':'');
  host.onclick=event=>{
   const button=event.target.closest('[data-suggestion]');
   const title=button&&titles.find(t=>catalogKey(t)===button.dataset.suggestion);
   if(title&&!catalogUI.startBusy&&!catalogUI.resolveBusy)openSuggestion(title,button);
  };
  relatedObserver?.disconnect();
  const load=art=>{art.dataset.posterKey=art.dataset.lazyKey;loadCatalogPosters(art);};
  if('IntersectionObserver' in window){
   relatedObserver=new IntersectionObserver((entries,observer)=>{
    for(const entry of entries)if(entry.isIntersecting&&entry.target.isConnected){
     observer.unobserve(entry.target);load(entry.target);
    }
   },{root:$('#sheet-body'),rootMargin:'120px 0px'});
  }
  for(const art of host.querySelectorAll('[data-lazy-key]'))relatedObserver?relatedObserver.observe(art):load(art);
  restoreRelatedScroll(host,item);
 };
 const cached=relatedCache.get(key);
 if(cached?.until>Date.now())return render(cached.data);
 host.innerHTML=cinemaSkeleton('related','Loading cast and recommendations');
 cinemaDetails(item,true).catch(()=>null).then(detail=>detail?.related??request('catalog/related',catalogIdentity(item))).then(data=>{
  relatedCache.set(key,{data,until:Date.now()+600000});
  if(relatedCache.size>32)relatedCache.delete(relatedCache.keys().next().value);
  render(data);
 }).catch(()=>{
  if(!host.isConnected)return;
  host.innerHTML='<button class="wide secondary-action">Retry cast and recommendations</button>';
  host.firstChild.onclick=()=>showRelated(host,item);
 });
}
sheet.addEventListener('close',()=>relatedObserver?.disconnect());
function catalogBack(){
 const trail=titleTrail.get(catalogUI.selected);
 if(trail?.length){
  const parent=trail.at(-1);
  const preferred=parent.season!=null?{season:parent.season,episode:parent.episode}:null;
  openPick(parent.item,false,preferred,{trail:trail.slice(0,-1),restore:parent});
  return;
 }
 schedulePreview(null);cancelCatalogResolve();catalogUI.detailSequence++;catalogUI.episodeSequence++;
 catalogUI.mode='search';catalogUI.detailError='';catalogChanged();
 const body=$('#sheet-body'),form=$('#movie-search-form');
 // A small scroll to reveal the first result can put the field behind the
 // fixed header. Keep deeper results anchored when the form is out of view.
 body.scrollTop=form&&catalogUI.scroll<form.offsetHeight?0:catalogUI.scroll;
 $('#'+resultID(catalogUI.selected))?.focus({preventScroll:true});
}
function usableMovieRating(item){const r=item?.rating;return r?.source==='tmdb'&&typeof r.value==='number'&&Number.isFinite(r.value)&&r.value>0&&r.value<=10&&Number.isSafeInteger(r.votes)&&r.votes>0&&r.votes<=1000000000?r:null;}
function movieRatingLabel(item){const r=usableMovieRating(item);return r?'TMDB '+(item.type==='tv'?'series':'movie')+' rating '+r.value.toFixed(1)+' out of 10, based on '+new Intl.NumberFormat().format(r.votes)+' '+(r.votes===1?'vote':'votes'):'';}
// Match the space used by each Cinema view without adding focusable controls.
function cinemaSkeleton(kind,label){
 const lines='<span class="sk-lines"><i></i><i></i><i></i></span>';
 const posters='<span class="sk-posters">'+'<i></i>'.repeat(kind==='grid'?2:4)+'</span>';
 const heading='<i class="sk-heading"></i>',banner='<i class="sk-banner"></i>';
 const rows=('<span class="sk-row"><i></i>'+lines+'</span>').repeat(4);
 let shapes;
 if(kind==='home'||kind==='service'){
  shapes='<span class="sk-feature">'+lines+'<span class="sk-actions"><i></i><i></i></span></span>';
  shapes+=heading+posters+(kind==='service'?'<i class="sk-browse"></i>':'');
 }else if(kind==='list'||kind==='popular')shapes=heading+banner+heading+posters;
 else if(kind==='history'||kind==='seasons'){
  const filters='<span class="sk-filters"><i></i><i></i><i></i></span>';
  shapes=(kind==='history'?filters+banner+heading:heading+filters)+rows;
  if(kind==='seasons')kind='episodes';
 }
 else if(kind==='related')shapes=heading+posters+heading+posters;
 else if(kind==='grid')shapes=posters;
 else if(kind==='summary')shapes=lines;
 else if(kind==='region')shapes='<i></i>';
 else if(kind==='subtitles')shapes=('<span class="sk-row">'+lines+'</span>').repeat(3);
 else if(kind==='usage')shapes=lines+'<i class="sk-chart"></i>'+lines;
 else shapes=rows;
 return '<span class="cinema-skeleton sk-'+kind+'" role="status"><span class="sr-only">'+esc(label)+'</span><span aria-hidden="true">'+shapes+'</span></span>';
}
function movieRatingHTML(item,detail=false){
 const r=usableMovieRating(item);if(!r)return '';
 return '<span class="movie-rating" role="img" aria-label="'+esc(movieRatingLabel(item))+'"><img src="/icons/cinema-star.svg" alt=""><span class="rating-number"><strong>'+r.value.toFixed(1)+'</strong><span class="rating-scale">/10</span></span><span class="rating-source">TMDB'+(detail&&item.type==='tv'?' series':'')+'</span>'+(detail?'<span class="rating-votes">'+new Intl.NumberFormat().format(r.votes)+' '+(r.votes===1?'vote':'votes')+'</span>':'')+'</span>';
}
function catalogSearchHTML(){
 return '<button id="catalog-current" class="catalog-current" hidden><img src="/icons/cinema-play.svg" alt=""><span></span><img src="/icons/cinema-chevron-right.svg" alt=""></button><form id="movie-search-form" class="movie-search-form" role="search"><label class="sr-only" for="movie-search">Title</label><div class="title-search-row"><div class="movie-search-field"><img src="/icons/cinema-search.svg" alt=""><input id="movie-search" type="search" placeholder="Search titles" autocomplete="off" maxlength="100" enterkeyhint="search" value="'+esc(catalogUI.draft)+'"><button id="movie-search-clear" type="button" aria-label="Clear title" hidden><img src="/icons/cinema-x.svg" alt=""></button><button id="movie-search-submit" type="submit" aria-label="Search titles"><img src="/icons/cinema-arrow-right.svg" alt=""></button></div><button id="catalog-paste" type="button" title="Add video" aria-label="Add video"><img src="/icons/cinema-plus.svg" alt=""></button></div><div class="catalog-filters"><div><label for="catalog-source">Search in</label><select id="catalog-source">'+Object.entries(discoveryLabels).map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('')+'</select></div><div><label for="catalog-type">Show</label><select id="catalog-type"><option value="all">All titles</option><option value="movie">Movies</option><option value="tv">Series</option></select></div></div></form><p id="catalog-upgrade-help" class="catalog-status" hidden>Restart the remote server after watching to enable the new sources and series.</p><p id="movie-search-status" class="catalog-status" role="status"></p><button type="button" class="secondary-action wide" id="search-fallback" hidden></button><div id="movie-results" class="movie-results" aria-label="Search results"></div>';
}
function catalogDetailHTML(){
 const item=catalogUI.selected,tv=item.type==='tv';
 return '<div class="movie-preview"><div class="movie-art" data-poster-key="'+esc(catalogKey(item))+'" data-size="large"><span class="title-art-anchor"><img class="poster-fallback" src="/icons/cinema-film.svg" alt=""></span></div>'+(personalCinema()&&item.source==='tmdb'?'<div class="trailer-space"></div>':'')+'<div class="movie-preview-heading"><h3>'+esc(item.title)+'</h3><p>'+esc(item.year||'Year unavailable')+' '+(tv?'Series':'Movie')+'</p><div id="movie-rating">'+movieRatingHTML(item,true)+'</div></div></div><div id="release-note" hidden></div><p id="movie-synopsis" class="movie-synopsis"></p><button type="button" id="synopsis-more" aria-expanded="false" hidden>Read more</button><p id="movie-detail-error" class="catalog-status" role="status"></p><button type="button" id="change-server" class="wide" hidden>Choose another server</button>'+
 (tv?'<button type="button" id="preview-episodes"><img src="/icons/cinema-list.svg" alt="">Browse episodes</button><div class="episode-options"><div><label for="movie-season">Season</label><select id="movie-season"></select></div><div><label for="movie-episode">Episode</label><select id="movie-episode"></select></div></div><p id="movie-episode-help" class="catalog-status" role="status"></p><button id="movie-episodes-retry" class="secondary-action wide" hidden>Try loading episodes again</button>':'')+
 '<div class="movie-options"><div><label for="movie-provider">Play using</label><select id="movie-provider">'+(nativePlayback?'':'<option value="auto">Automatic</option>')+''+Object.entries(playbackLabels(tv?'tv':'movie')).map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('')+'</select></div><div><label for="movie-preview-quality">Quality</label><select id="movie-preview-quality"><option value="480">480p</option><option value="720">720p</option><option value="1080">1080p</option></select></div></div><button id="movie-play" class="primary wide"><img src="/icons/cinema-play.svg" alt="">'+(tv&&!destination?'Play episode on TV':screenAction())+'</button><p id="movie-play-help" class="cast-footnote"></p>';
}
function syncOptions(select,options,value,empty){const html=options.length?options.map(i=>'<option value="'+esc(i.value)+'">'+esc(i.label)+'</option>').join(''):'<option value="">'+esc(empty)+'</option>';if(select.dataset.options!==html){select.innerHTML=html;select.dataset.options=html;}select.value=value===null?'':String(value);}
window.renderCatalog=function(){
 if(sheetKind!=='cast'||!sheet.open||castScreen!=='catalog')return;
 const modernCatalog=Number(snapshot?.catalog?.version)>=2;if(!modernCatalog){searchSource='cinejoy';searchType='movie';}
 const anchor=catalogUI.mode==='detail'&&$('#sheet-body').contains(document.activeElement)?document.activeElement:null,anchorTop=anchor?.getBoundingClientRect().top;
 const signature=catalogUI.mode+':'+catalogUI.revision;
 if(catalogUI.signature!==signature||!$('#sheet-body').querySelector(catalogUI.mode==='search'?'#movie-search':catalogUI.mode==='detail'?'#movie-play':'#movie-replace')){
  const previousScreen=$('#sheet-body').dataset.motionScreen;
  window.remoteMotion?.prepare($('#sheet-body'),'catalog:'+catalogUI.mode+(catalogUI.mode==='detail'?':'+catalogKey(catalogUI.selected):''));
  catalogUI.signature=signature;castSheetSignature='';$('#sheet-notice').hidden=true;
  $('#sheet-title').textContent=catalogUI.mode==='search'?screenAction():catalogUI.mode==='replace'?'Replace the current video?':'Title preview';
  if(catalogUI.mode==='search'){
   if(!$('#movie-search')){
   $('#sheet-body').innerHTML=catalogSearchHTML();const input=$('#movie-search');input.oninput=event=>{catalogUI.draft=input.value;$('#movie-search-clear').hidden=!input.value;$('#movie-search-submit').disabled=catalogUI.busy&&input.value.trim()===catalogUI.query;liveInput(input,event);};
   if(personalCinema()){searchFilters($('#movie-search-form'));input.oncompositionend=()=>liveInput(input,{});}
   input.autocapitalize='none';input.spellcheck=false;
   $('.movie-search-field').onclick=event=>{if(event.target===input||event.target.closest('button'))return;window.remoteMotion?.settleSurface();input.focus({preventScroll:true});};
   $('#movie-search-clear').onclick=()=>{cancelTyping();catalogUI.draft='';catalogUI.query='';catalogUI.searchSequence++;catalogUI.busy=false;catalogUI.results=[];catalogUI.searched=false;catalogUI.error='';catalogChanged();$('#movie-search').focus();};
   $('#catalog-paste').onclick=openVideoInput;
   $('#movie-search-form').onsubmit=e=>{e.preventDefault();void searchMovies();};$('#catalog-source').value=searchSource;$('#catalog-type').value=searchType;
   for(const [selector,kind] of [['#catalog-source','source'],['#catalog-type','type']])$(selector).onchange=e=>{catalogUI.draft=input.value;catalogUI.searchSequence++;catalogUI.busy=false;catalogUI.results=[];catalogUI.searched=false;catalogUI.error='';if(kind==='source'){searchSource=e.target.value;storage.set('remote-search-source',searchSource);}else{searchType=e.target.value;storage.set('remote-search-type',searchType);}catalogChanged();if(catalogUI.draft.trim().length>=2)void searchMovies();};
   $('#catalog-current').onclick=()=>{castScreen='player';castSheetSignature='';window.renderCast();};
   }
   if($('#movie-search').value!==catalogUI.draft)$('#movie-search').value=catalogUI.draft;
   const results=$('#movie-results');results.innerHTML=personalCinema()&&catalogUI.busy?cinemaSkeleton('search','Searching for titles'):personalCinema()?catalogUI.results.map(matchRow).join(''):catalogUI.results.map(item=>'<button id="'+resultID(item)+'" class="movie-result" data-key="'+esc(catalogKey(item))+'" aria-label="Preview '+esc(item.title)+(item.year?' ('+esc(item.year)+')':'')+(movieRatingLabel(item)?', '+esc(movieRatingLabel(item)):'')+'"><span class="movie-art"'+(item.poster?' data-poster-key="'+esc(catalogKey(item))+'"':'')+'><img class="poster-fallback" src="/icons/cinema-film.svg" alt=""></span><strong>'+esc(item.title)+'</strong><small>'+esc(item.year||'Year unavailable')+' '+(item.type==='tv'?'Series':'Movie')+'</small>'+movieRatingHTML(item)+'</button>').join('');
   results.onclick=e=>{const target=e.target.closest('.movie-result');if(target){rememberQuery(catalogUI.query);void previewMovie(target.dataset.key);}};
  }else if(catalogUI.mode==='detail'){
   $('#sheet-body').innerHTML=catalogDetailHTML();
   if(personalCinema()){
    const buttons=document.createElement('div');buttons.className='feature-buttons';
    $('.movie-preview').after(buttons);buttons.append($('#movie-play'));
    const options=$('.movie-options'),details=document.createElement('details');
    details.className='play-options';
    details.innerHTML='<summary>'+cinemaIcon('quality')+'Playback options'+cinemaIcon('chevron-down')+'</summary>';
    options.before(details);details.append(options);
    $('#change-server').addEventListener('click',()=>{if(!details.open||details.classList.contains('fold-closing'))foldPanel(details,true);});
   }
   $('#movie-provider').value=movieProvider;$('#movie-provider').onchange=e=>{movieProvider=e.target.value;catalogUI.detailError='';window.renderCast();};
   $('#movie-preview-quality').value=movieQuality;$('#movie-preview-quality').onchange=e=>{movieQuality=e.target.value;storage.set('remote-movie-quality',movieQuality);};$('#movie-play').onclick=()=>playCatalogSelection(false);
   if(catalogUI.selected.type==='tv'){
    $('#preview-episodes').onclick=()=>openEpisodes({...catalogUI.selected,season:catalogUI.season,episode:catalogUI.episode,provider:movieProvider},'preview');
    $('#movie-season').onchange=e=>{void loadEpisodes(Number(e.target.value));};$('#movie-episode').onchange=e=>{catalogUI.episode=Number(e.target.value);window.renderCast();};$('#movie-episodes-retry').onclick=()=>loadEpisodes(catalogUI.season);}
  }else{
   const pending=catalogUI.pending,current=snapshot?.cast?.title||'the current video';
   $('#sheet-body').innerHTML='<p class="catalog-replace-copy">This will stop '+esc(current)+' on '+esc(destination?screenName():'your TV')+' and play '+esc(pending?.title||'the selected video')+'.</p><button id="movie-replace" class="primary wide">'+screenAction()+'</button><button id="movie-keep" class="catalog-back wide">Keep watching</button>';
   if(personalCinema()){
    const incoming=pending?.presentation||pending?.media;
    const title=incoming?.title||pending?.title||'the selected video';
    const body=$('#sheet-body'),tray=document.createElement('div');
    tray.className='switch-tray';
    const playing=snapshot?.cast;
    const art=playing?.artwork||playing?.subtitleMedia;
    const progress=playing?.position>0?castTime(playing.position)+(playing.duration?' / '+castTime(playing.duration):''):'';
    const info=pending?.season&&pending?.episode?'Season '+pending.season+'   Episode '+pending.episode:incoming?.year||'';
    const keep=$('#movie-keep'),start=$('#movie-replace');
    tray.append(start,keep);
    body.innerHTML='<div class="switch-art">'+(incoming?.poster?cover(incoming,true,true):'')+'<h3>'+esc(title)+'</h3>'+(info?'<span>'+esc(String(info))+'</span>':'')+'</div>';
    body.append(tray);
    start.innerHTML=cinemaIcon('play')+'Switch to this video';
    keep.innerHTML=(art?.poster?'<span class="keep-poster" aria-hidden="true">'+cover(art)+'</span>':'')+'<span>Keep watching<strong>'+esc(current)+'</strong>'+(progress?'<small>'+progress+'</small>':'')+'</span>'+cinemaIcon('chevron-right');
    start.insertAdjacentHTML('beforebegin','<p class="catalog-replace-copy">This will stop the current video on '+esc(destination?screenName():'TV')+'.</p>');
    loadCatalogPosters();
   }
   $('#movie-replace').onclick=()=>{if(catalogUI.pending?.replaceId!==snapshot?.cast?.id&&activeCast()){catalogUI.pending.replaceId=snapshot.cast.id;catalogChanged();return;}void startMovieSelection(catalogUI.pending,$('#movie-replace'),true);};
   $('#movie-keep').onclick=()=>{catalogUI.pending=null;catalogUI.mode=catalogUI.selected?'detail':'search';catalogUI.revision++;castScreen='player';castSheetSignature='';window.renderCast();};
  }
  if(catalogUI.mode!=='search')$('#sheet-body').scrollTop=0;
  window.remoteMotion?.present($('#sheet-body'),'catalog:'+catalogUI.mode+(catalogUI.mode==='detail'?':'+catalogKey(catalogUI.selected):''));
  if(catalogUI.mode==='search'&&previousScreen==='catalog:search'&&catalogUI.results.length)window.remoteMotion?.results($('#movie-results'));
  loadCatalogPosters();
 }
 if(catalogUI.mode==='search'){
  $('#catalog-source').disabled=!modernCatalog;$('#catalog-type').disabled=!modernCatalog;$('#catalog-source').value=searchSource;$('#catalog-type').value=searchType;$('#catalog-upgrade-help').hidden=modernCatalog;
  const current=$('#catalog-current');current.hidden=!activeCast();current.querySelector('span').textContent=(snapshot?.cast?.title||'Current video')+(snapshot?.cast?.state==='paused'?' (paused)':snapshot?.cast?.state==='playing'?' (now playing)':' (loading…)');
  $('#movie-search-clear').hidden=!catalogUI.draft;$('#movie-search-submit').disabled=!helperOnline||(catalogUI.busy&&catalogUI.draft.trim()===catalogUI.query);
  const alternate=$('#search-fallback'),nextSource=searchSource==='aether'?(nativePlayback?'cinejoy':'cinelite'):'aether';
  alternate.hidden=searchSource==='tmdb'||!helperOnline||catalogUI.busy||!catalogUI.searched||catalogUI.results.length>0;
  alternate.textContent='Search on '+sourceLabels[nextSource];
  alternate.onclick=()=>{const source=$('#catalog-source');source.value=nextSource;source.dispatchEvent(new Event('change',{bubbles:true}));};
  const status=$('#movie-search-status');status.textContent=!helperOnline?'Cannot reach the remote server. Check your Wi-Fi connection.':catalogUI.error||(catalogUI.busy?'Searching '+discoveryLabels[searchSource]+'…':!catalogUI.searched?'':catalogUI.results.length?catalogUI.results.length+' results from '+discoveryLabels[searchSource]+' for “'+catalogUI.query+'”':'No titles found for “'+catalogUI.query+'”. Try another title or source.');if(personalCinema()&&catalogUI.results.length&&!catalogUI.busy&&!catalogUI.error&&helperOnline)status.textContent='Top matches';
  status.classList.toggle('cast-loading',catalogUI.busy&&!personalCinema());
  if(personalCinema()&&catalogUI.busy)status.textContent='';
 }else if(catalogUI.mode==='detail'){
  const item=catalogUI.selected,tv=item.type==='tv',rating=movieRatingHTML(item,true),synopsis=item.synopsis||(catalogUI.detailBusy?'Loading description…':'No description supplied by this catalog.');
  if(item.source==='tmdb'){
   const line=$('.movie-preview-heading p'),facts=cinemaFacts(item,true,catalogUI.episodes.find(e=>e.number===catalogUI.episode));
   const note=$('#release-note'),release=item.release;
   if(note){
    const pending=release&&release.status!=='Digital available';
    const date=pending&&release.digital&&new Date(release.digital+'T00:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
    const text=[pending&&release.status,date&&'Digital release '+date].filter(Boolean).join('   ');
    note.hidden=!text;
    if(note.textContent!==text)note.textContent=text;
   }
   if(line&&line.innerHTML!==facts)line.innerHTML=facts;
  }
  if($('#movie-rating').innerHTML!==rating)$('#movie-rating').innerHTML=rating;
  if(personalCinema()&&catalogUI.summaryBusy&&!item.synopsis){
   const summary=$('#movie-synopsis');if(!summary.firstElementChild)summary.innerHTML=cinemaSkeleton('summary','Loading description');
  }else if($('#movie-synopsis').textContent!==synopsis||$('#movie-synopsis').firstElementChild){$('#movie-synopsis').textContent=synopsis;if(!catalogUI.detailBusy)window.remoteMotion?.value($('#movie-synopsis'));}
  const more=$('#synopsis-more'),summary=$('#movie-synopsis');
  more.hidden=summary.textContent.length<145;
  summary.classList.toggle('short-summary',!more.hidden&&more.getAttribute('aria-expanded')==='false');
  more.onclick=()=>foldPanel(summary,more.getAttribute('aria-expanded')!=='true',more);
  if(personalCinema()){
   const error=$('#movie-detail-error'),failed=!!catalogUI.detailError&&snapshot.cast?.state==='error'&&catalogUI.detailError===snapshot.cast.message;
   const preview=$('.movie-preview');
   preview.classList.toggle('interrupted',failed);
   if(failed){
    let block=$('#recovery-copy');
    if(!block){
     block=document.createElement('section');block.id='recovery-copy';
     block.innerHTML='<h3>Playback stopped</h3><div class="saved-point" hidden><progress aria-label="Saved progress"></progress></div>';
     block.querySelector(".saved-point").before(error);
     $('.feature-buttons').before(block);
     $('.feature-buttons').after($('#change-server'));
     $('#sheet-body').scrollTop=0;
    }
    const checkpoint=historyEntry(item,catalogUI.season,catalogUI.episode);
    const point=block.querySelector('.saved-point');
    point.hidden=!(checkpoint&&!checkpoint.completed&&checkpoint.position>=10&&checkpoint.duration>0);
    if(!point.hidden){
     const bar=point.querySelector('progress');
     bar.max=checkpoint.duration;bar.value=checkpoint.position;
     const label=castTime(checkpoint.position)+' of '+castTime(checkpoint.duration);
     bar.setAttribute('aria-valuetext',label);
    }
   }else if($('#recovery-copy')){
    const block=$('#recovery-copy');
    block.before(error,$('#change-server'));block.remove();
   }
  }
  $('#movie-detail-error').textContent=catalogUI.detailError||'';$('#movie-detail-error').hidden=!catalogUI.detailError;
  const switcher=$('#change-server');
  switcher.hidden=!catalogUI.detailError||(tv&&!catalogUI.episode);
  switcher.onclick=()=>{const picker=$('#movie-provider-picker');picker?.scrollIntoView({block:'center'});picker?.click();};
  if(tv){
   syncOptions($('#movie-season'),(item.seasons||[]).map(s=>({value:s.number,label:s.number===0?'Specials':String(s.number)})),catalogUI.season,'No seasons available');
   syncOptions($('#movie-episode'),catalogUI.episodes.map(e=>({value:e.number,label:e.number+'. '+e.title})),catalogUI.episode,catalogUI.episodesBusy?'Loading episodes…':'Choose an episode');
   $('#preview-episodes').disabled=catalogUI.detailBusy||catalogUI.episodesBusy||catalogUI.resolveBusy||!catalogUI.episode;
   $('#movie-season').disabled=catalogUI.detailBusy||catalogUI.resolveBusy||!item.seasons?.length;$('#movie-episode').disabled=catalogUI.resolveBusy||catalogUI.episodesBusy||!catalogUI.episodes.length;
   const help=$('#movie-episode-help');help.textContent=catalogUI.episodeError||(catalogUI.detailBusy?'Loading seasons…':catalogUI.episodesBusy?'Loading episodes…':!catalogUI.detailBusy&&!item.seasons?.length?'No seasons were supplied. Try another source.':'');help.hidden=!help.textContent||(personalCinema()&&!catalogUI.episodeError&&(catalogUI.detailBusy||catalogUI.episodesBusy));$('#movie-episodes-retry').hidden=!catalogUI.episodeError;
  }
  const resumable=personalCinema()&&historyEntry(item,catalogUI.season,catalogUI.episode);
  $('#movie-provider').disabled=catalogUI.startBusy||catalogUI.resolveBusy;renderPreviewQuality();$('#movie-play').disabled=catalogUI.startBusy||catalogUI.resolveBusy||!playbackEnabled()||(tv&&!resumable&&(catalogUI.detailBusy||catalogUI.episodesBusy||!catalogUI.episodes.some(e=>e.number===catalogUI.episode)));
  if(!catalogUI.startBusy)schedulePreview(!catalogUI.detailError&&movieProvider==='auto'&&!$('#movie-play').disabled&&!activeCast()
    ?{type:item.type,id:item.id,...(tv?{season:catalogUI.season,episode:catalogUI.episode}:{})}:null);
  const playLabel=catalogUI.resolveBusy?'Finding on Aether…':window.movieResumeLabel?.(item,catalogUI.season,catalogUI.episode)||(resumable?.completed?'Watch again':$('#recovery-copy')?'Try again':tv&&!destination?'Play episode on TV':screenAction());if(!catalogUI.startBusy&&$('#movie-play').textContent!==playLabel)$('#movie-play').innerHTML='<img src="/icons/cinema-play.svg" alt="">'+playLabel;
  $('#movie-play-help').textContent=!helperOnline?'Check that the remote server is running.':!playbackEnabled()?'Choose a screen in Remote to play.':'Play on '+screenName();
 }else if($('#movie-replace'))$('#movie-replace').disabled=catalogUI.startBusy||!playbackEnabled();
 if(anchor?.isConnected&&Number.isFinite(anchorTop)){
  const shift=anchor.getBoundingClientRect().top-anchorTop;
  if(Math.abs(shift)>=1)$('#sheet-body').scrollTop+=shift;
 }
};
let typingTimer,liveController;
function cancelTyping(){
 clearTimeout(typingTimer);
 liveController?.abort();liveController=null;
}
function liveInput(input,event){
 if(!personalCinema()||!finding)return;
 cancelTyping();
 const query=input.value.trim();
 catalogUI.searchSequence++;
 Object.assign(catalogUI,{busy:false,searched:query.length>=2,error:'',results:[],query:''});
 if(query.length>=2)catalogUI.busy=true;
 catalogChanged();
 if(query.length<2||event.isComposing)return;
 typingTimer=setTimeout(()=>{
  if(input.isConnected&&sheet.open&&castScreen==='catalog'&&finding&&input.value.trim()===query)void searchMovies(true);
 },330);
}
sheet.addEventListener('close',()=>{
 clearTimeout(typingTimer);
 if(personalCinema()&&catalogUI.busy&&!catalogUI.query){catalogUI.busy=false;catalogUI.searched=false;catalogUI.revision++;}
});
function searchFilters(form){
 const controls=document.createElement('div');
 controls.className='cinema-filter';controls.setAttribute('role','group');controls.setAttribute('aria-label','Filter titles');
 controls.innerHTML=['all','movie','tv'].map((type,i)=>'<button type="button" data-search-type="'+type+'" aria-pressed="'+(type===searchType)+'">'+['All','Movies','Series'][i]+'</button>').join('');
 controls.onclick=e=>{
  const type=e.target.dataset.searchType;
  if(!type||type===searchType)return;
  cancelTyping();
  for(const b of controls.children)b.setAttribute('aria-pressed',String(b.dataset.searchType===type));
  const field=$('#catalog-type');field.value=type;field.dispatchEvent(new Event('change',{bubbles:true}));
 };
 form.append(controls);
}
function matchRow(item){
 const genre=item.genres?.map(id=>cinemaGenres[item.type]?.[id]).find(Boolean);
 return '<button id="'+resultID(item)+'" class="movie-result match-row" data-key="'+esc(catalogKey(item))+'" aria-label="Preview '+esc(item.title)+(item.year?' ('+esc(item.year)+')':'')+'">'+
 '<span class="movie-art"'+(item.poster?' data-poster-key="'+esc(catalogKey(item))+'"':'')+'><img class="poster-fallback" src="/icons/cinema-film.svg" alt=""></span>'+
 '<span class="match-copy"><strong>'+esc(item.title)+'</strong>'+releaseTag(item)+'<small>'+(item.type==='tv'?'Series':'Movie')+'</small>'+
 '<span class="match-meta">'+movieRatingHTML(item)+esc([item.year,genre].filter(Boolean).join('   '))+'</span></span>'+cinemaIcon('chevron-right')+'</button>';
}
async function searchMovies(live=false){
 catalogUI.draft=$('#movie-search').value;
 const query=catalogUI.draft.trim();
 if(!live&&query===catalogUI.query&&(catalogUI.busy||catalogUI.results.length)){rememberQuery(query);document.activeElement?.blur();return;}
 cancelTyping();
 if(query.length<2){catalogUI.error='Enter at least two characters.';catalogChanged();$('#movie-search').focus();return;}
 const sequence=++catalogUI.searchSequence,source=searchSource,type=searchType;if(!live)document.activeElement?.blur();catalogUI.query=query;catalogUI.busy=true;catalogUI.error='';catalogUI.results=[];catalogUI.searched=true;catalogChanged();
 const controller=new AbortController();
 if(live)liveController=controller;
 try{const data=await request('catalog/search',{query,source,type},controller);if(sequence!==catalogUI.searchSequence)return;
 if(!live&&data.results.length)rememberQuery(query);catalogUI.results=data.results.map(i=>({...i,source:i.source||source,type:i.type||'movie'}));}catch(e){if(sequence===catalogUI.searchSequence)catalogUI.error=e.message;}finally{if(sequence===catalogUI.searchSequence){catalogUI.busy=false;catalogChanged();}}
}
let previewTimer,preparedMediaKey='',sentPreview=false;
function schedulePreview(media){
 const key=media?JSON.stringify(media):'';
 if(key===preparedMediaKey)return;
 preparedMediaKey=key;
 clearTimeout(previewTimer);
 if(!key){
  if(sentPreview)void request('cast/preview',{cancel:true}).catch(()=>{});
  sentPreview=false;
  return;
 }
 previewTimer=setTimeout(()=>{
  if(!sheet.open||document.hidden||catalogUI.startBusy||activeCast()||castScreen!=='catalog'||catalogUI.mode!=='detail')return;
  sentPreview=true;
  void request('cast/preview',media).catch(()=>{});
 },600);
}
sheet.addEventListener('close',()=>schedulePreview(null));
document.addEventListener('visibilitychange',()=>{if(document.hidden)schedulePreview(null);});
async function previewMovie(key,preferred=null,navigation=null){
 const item=catalogUI.results.find(i=>catalogKey(i)===key);if(!item)return;cancelCatalogResolve();catalogUI.scroll=navigation?.restore?.scroll??$('#sheet-body').scrollTop;catalogUI.selected={...item};
 if(navigation)titleTrail.set(catalogUI.selected,navigation.trail);
 if(navigation?.restore)relatedPosition.set(catalogUI.selected,navigation.restore);
 catalogUI.mode='detail';catalogUI.summaryBusy=item.source==='tmdb'||item.type==='tv';catalogUI.detailBusy=item.type==='tv';catalogUI.detailError='';catalogUI.episodes=[];catalogUI.episode=null;catalogUI.season=null;catalogUI.episodeError='';catalogUI.episodesBusy=false;catalogUI.episodeSequence++;
 const recent=preferred||(personalCinema()&&item.type==='tv'&&libraryUI.entries.find(e=>e.media.type==='tv'&&e.media.id===item.id)?.media);
 if(recent&&item.type==='tv'){catalogUI.season=recent.season;catalogUI.episode=recent.episode;}
 if(item.source==='tmdb')catalogUI.selected.previewSeason=recent?.season??1;
 movieProvider=navigation?.restore?.provider||(nativePlayback?item.source:'auto');const sequence=++catalogUI.detailSequence;catalogChanged();$('#sheet-title').focus({preventScroll:true});
 if(item.type!=='tv'&&item.source!=='tmdb')return;
 try{const detail=item.source==='tmdb'?await cinemaDetails(catalogUI.selected,true):await request('catalog/details',catalogIdentity(item));if(sequence!==catalogUI.detailSequence)return;
 if(item.type==='movie'){
  Object.assign(catalogUI.selected,{release:detail.release||item.release,trailer:detail.trailer,synopsis:detail.synopsis||item.synopsis||'',runtime:detail.runtime,genres:detail.genres?.length?detail.genres:item.genres});
  return;
 }
 const {guide,related,...metadata}=detail;
 Object.assign(catalogUI.selected,metadata,{synopsis:detail.synopsis||catalogUI.selected.synopsis||''});if(item.type==='tv'){const seasons=catalogUI.selected.seasons||[];const first=seasons.find(s=>s.number===recent?.season)||seasons.find(s=>s.number===1)||seasons.find(s=>s.number>0)||seasons[0];if(recent&&!seasons.some(s=>s.number===recent.season)){catalogUI.episodeError='Season unavailable. You can still resume the saved episode.';}else if(first)void loadEpisodes(first.number,recent?.season===first.number?recent.episode:null,guide);}}
 catch(e){if(item.type==='tv'&&sequence===catalogUI.detailSequence){if(recent)catalogUI.episodeError=e.message;else catalogUI.detailError=e.message;}}
 finally{if(sequence===catalogUI.detailSequence){catalogUI.summaryBusy=false;catalogUI.detailBusy=false;window.renderCast();}}
}
async function loadEpisodes(season,preferred=null,guide=null){
 const item=catalogUI.selected;if(!item||item.type!=='tv')return;const sequence=++catalogUI.episodeSequence;catalogUI.season=season;catalogUI.episode=preferred;catalogUI.episodes=[];catalogUI.episodeError='';catalogUI.episodesBusy=true;window.renderCast();
 try{const data=guide?.season===season&&guide.episodes?.length?guide:await request('catalog/episodes',{...catalogIdentity(item),season});if(sequence!==catalogUI.episodeSequence)return;catalogUI.episodes=data.episodes;catalogUI.episode=preferred??data.episodes[0]?.number??null;if(!data.episodes.length)catalogUI.episodeError='This season has no episodes available. Choose another season or source.';}
 catch(e){if(sequence===catalogUI.episodeSequence)catalogUI.episodeError=e.message;}
 finally{if(sequence===catalogUI.episodeSequence){catalogUI.episodesBusy=false;window.renderCast();}}
}
sheet.addEventListener('close',cancelCatalogResolve);
async function aetherPlaybackURL(item,season,episodeNumber,current){
 let target=item;
 if(item.source!=='aether'){
  const data=await request('catalog/search',{query:item.title.slice(0,100),source:'aether',type:item.type});if(!current())return null;
  const match=data.results.find(i=>String(i.id)===String(item.id)&&i.type===item.type);
  if(!match)throw Error('This title was not found on Aether. Try another playback source.');
  target=match;
  if(item.type==='tv'||!target.page){target=await request('catalog/details',{id:match.id,source:'aether',type:item.type});if(!current())return null;}
 }
 if(item.source==='aether'&&!target.page){target=await request('catalog/details',catalogIdentity(item));if(!current())return null;}
 if(!target.page)throw Error('Aether did not provide a playable page for this title. Try again or choose another source.');
 if(item.type!=='tv')return target.page;
 const selectedSeason=target.seasons?.find(s=>s.number===season);
 if(!selectedSeason?.id)throw Error('This season is not available on Aether. Choose another playback source.');
 const episodes=item.source==='aether'?catalogUI.episodes:(await request('catalog/episodes',{id:item.id,source:'aether',type:'tv',season})).episodes;if(!current())return null;
 const selectedEpisode=episodes.find(e=>e.number===episodeNumber);
 if(!selectedEpisode?.id)throw Error('This episode is not available on Aether. Choose another playback source.');
 return target.page+'/'+selectedSeason.id+'/'+selectedEpisode.id;
}
async function playCatalogSelection(restart=false,inspect=false){
 if(catalogUI.resolveBusy||catalogUI.startBusy)return;
 const item=catalogUI.selected;if(!item)return;
 const tv=item.type==='tv',season=catalogUI.season,episode=catalogUI.episodes.find(e=>e.number===catalogUI.episode);let url,title=item.title;
 if(tv&&!episode){
  const saved=personalCinema()&&historyEntry(item,season,catalogUI.episode);
  if(saved&&!inspect)return window.playVideoSelection({libraryKey:saved.key,restart,title:item.title,origin:'catalog',presentation:saved.media},$('#movie-play'));
  return;
 }
 const quality=qualityValue($('#movie-preview-quality')?.value||startupQuality());
 if(movieProvider==='aether'){
  const sequence=++catalogUI.resolveSequence;
  const current=()=>sequence===catalogUI.resolveSequence&&sheet.open&&!sheet.dataset.closing&&sheetKind==='cast'&&castScreen==='catalog'&&catalogUI.mode==='detail'&&catalogUI.selected===item&&movieProvider==='aether';
  catalogUI.resolveBusy=true;catalogUI.detailError='';window.renderCast();
  try{url=await aetherPlaybackURL(item,season,episode?.number,current);if(!current())return;}
  catch(e){if(current())catalogUI.detailError=e.message;return;}
  finally{if(sequence===catalogUI.resolveSequence){catalogUI.resolveBusy=false;window.renderCast();}}
  if(!url)return;
 }
 else if(movieProvider==='bikiniflix'||(!tv&&movieProvider==='auto'))url='https://bikiniflix.xyz/watch/'+item.type+'/'+item.id+(tv?'?season='+season+'&episode='+episode.number:'');
 else if(!tv&&movieProvider==='dulo')url='https://dulo.foo/watch/movie/'+item.id;
 else if(!tv&&movieProvider==='fourmovie')url='https://4movie.in/movie/'+item.id;
 else if(movieProvider==='shuttletv')url='https://shuttletv.pk/watch/'+item.id+(tv?'?s='+season+'&e='+episode.number:'');
 else if(movieProvider==='cinelite')url='https://cinelite.st/watch/'+item.id+(tv?'/'+season+'/'+episode.number:'');
 else if(movieProvider==='sweetfox')url='https://sweetfox.st/#title/'+item.type+'/'+item.id+(tv?'?s='+season+'&e='+episode.number:'');
 else if(movieProvider==='movy'||movieProvider==='auto')url=(nativePlayback?'https://www.movy.sx/':'https://www.movy.sc/')+(tv?'tv/'+item.id+'/'+season+'/'+episode.number:'movie/'+item.id);
 else url='https://cinejoy.pk/'+(tv?'watch/tv/'+item.id+'/'+season+'/'+episode.number:'movie/'+item.id);
 if(tv)title+=' S'+season+' E'+episode.number+' '+episode.title;
 if(inspect){
  const key=previewKey(),field=$('#movie-preview-quality');
  const current=()=>field?.isConnected&&key===previewKey()&&catalogUI.selected===item&&!catalogUI.startBusy;
  checkingQuality=key;catalogUI.detailError='';window.renderCast();
  try{
   const result=await request('catalog/qualities',{url,media:{...catalogIdentity(item),season,episode:episode?.number}});
   if(!rememberHeights(key,result.qualities))throw Error('No resolutions were listed. You can still play using Auto.');
  }catch(e){if(current())catalogUI.detailError=e.message;}
  finally{if(checkingQuality===key)checkingQuality=null;if(current())window.renderCast();}
  return;
 }
 document.activeElement?.blur();return window.playVideoSelection({url,manual:movieProvider!=='auto',quality,title,origin:'catalog',restart:restart===true,presentation:{...item,season,episode:episode?.number,episodeTitle:episode?.title||''},media:{...catalogIdentity(item),title:item.title,year:item.year||'',synopsis:item.synopsis||'',genres:item.genres||[],season,episode:episode?.number,episodeTitle:episode?.title||''}},$('#movie-play'));
}
const artWidths={small:185,medium:342,card:500,large:780,hero:1280};
function rememberArtwork(key,image){
 catalogImages.set(key,image);
 let bytes=0;
 for(const value of catalogImages.values())bytes+=value.length;
 while(catalogImages.size>1&&(catalogImages.size>48||bytes>16000000)){
  const oldest=catalogImages.keys().next().value;
  bytes-=catalogImages.get(oldest).length;catalogImages.delete(oldest);
 }
}
function fetchArtwork(ref,size){
 const key=ref+':'+size;
 if(catalogImages.has(key))return Promise.resolve(catalogImages.get(key));
 if(catalogImageJobs.has(key))return catalogImageJobs.get(key);
 const [source,type,id]=ref.split('-');
 const priority=size==='hero'||size==='large';
 const slot=priority?0:catalogImageNext++%catalogImageQueues.length;
 const queue=priority?Promise.resolve():catalogImageQueues[slot];
 const job=queue.then(async()=>{
  const data=await request('catalog/poster',ref.startsWith('portrait:')?{portrait:ref.slice(9)}:{id,source,type,size});
  if(!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data.image))throw Error('Missing artwork');
  const preload=new Image();preload.src=data.image;
  await preload.decode();
  if(!preload.naturalWidth)throw Error('Unreadable artwork');
  rememberArtwork(key,data.image);
  return data.image;
 }).finally(()=>catalogImageJobs.delete(key));
 catalogImageJobs.set(key,job);
 if(!priority)catalogImageQueues[slot]=job.catch(()=>{});
 return job;
}
function loadCatalogPosters(only=null){
 for(const node of only?.dataset?.posterKey?[only]:document.querySelectorAll('#sheet-body [data-poster-key]')){
  const ref=node.dataset.posterKey,img=node.querySelector('img');
  if(!img)continue;
  const feature=node.dataset.size==='large',density=window.devicePixelRatio||1;
  const width=(node.clientWidth||img.clientWidth||(feature?innerWidth:120))*density;
  const size=ref.startsWith('portrait:')?'medium':feature?
   (width>780&&!navigator.connection?.saveData?'hero':'large'):
   width>342?'card':width>185?'medium':'small';
  const rank=artWidths[size],key=ref+':'+size;
  const current=()=>node.isConnected&&node.dataset.posterKey===ref&&node.querySelector('img')===img;
  const shown=()=>Number(img.dataset.posterRank)||0;
  if(shown()>=rank||img.dataset.loadingArt===key||img.dataset.retryPending===key)continue;
  const apply=(image,tier)=>{
   if(!current()||shown()>=artWidths[tier])return;
   const upgrade=shown()>0;
   node.classList.remove('poster-missing');
   img.dataset.posterRank=String(artWidths[tier]);img.src=image;
   if(node.closest('.home-feature,.movie-preview,.cast-player-identity'))node.parentElement.style.setProperty('--cover','url('+image+')');
   img.classList.remove('poster-fallback');
   if(upgrade&&!motionPreference.matches)img.animate([{opacity:.88},{opacity:1}],{duration:180,easing:'ease-out'});
   else if(!upgrade&&!node.closest('#sheet.personal'))window.remoteMotion?.poster(img);
  };
  const cached=['hero','large','card','medium','small'].find(tier=>catalogImages.has(ref+':'+tier));
  if(cached)apply(catalogImages.get(ref+':'+cached),cached);
  if(shown()>=rank)continue;
  if(feature&&!shown()){
   const preview=['card','medium','small'].find(t=>catalogImageJobs.has(ref+':'+t))||'small';
   fetchArtwork(ref,preview).then(image=>apply(image,preview)).catch(()=>{});
  }
  img.dataset.loadingArt=key;
  fetchArtwork(ref,size).then(image=>apply(image,size)).catch(()=>{
   if(!current()||shown()>=rank)return;
   const retries=Number(img.dataset.retries||0);
   if(retries>=2){if(!shown())node.classList.add('poster-missing');return;}
   img.dataset.retries=String(retries+1);img.dataset.retryPending=key;
   setTimeout(()=>{
    delete img.dataset.retryPending;
    if(current()&&shown()<rank)loadCatalogPosters(node);
   },retries?2400:700);
  }).finally(()=>{if(img.dataset.loadingArt===key)delete img.dataset.loadingArt;});
 }
}
window.playVideoSelection=async(selection,button)=>{
 if(catalogUI.startBusy)return false;
 if(activeCast()){
  catalogUI.pending={...selection,replaceId:snapshot.cast.id};catalogUI.mode='replace';castScreen='catalog';catalogChanged();$('#sheet-title').focus({preventScroll:true});return false;
 }
 return startMovieSelection(selection,button,false);
};
async function startMovieSelection(selection,button,replace){
 if(!selection||catalogUI.startBusy)return false;catalogUI.startBusy=true;window.renderCast();
 try{
  if(replace&&activeCast()){const stopped=await action('cast/control',{id:snapshot.cast.id,action:'stop'},button);if(!stopped)return false;}
  lastPlaybackOrigin=selection.origin;catalogUI.detailError='';
  const ok=await action('cast/start',selection.libraryKey?{libraryKey:selection.libraryKey,...(supportsAutoQuality()&&startupQuality()!=='auto'?{quality:startupQuality()}:{}),restart:selection.restart===true}:{url:selection.url,...(selection.manual?{manual:true}:{}),quality:selection.quality??startupQuality(),...(selection.media?{media:selection.media,restart:selection.restart===true}:{})},button);
  if(ok){window.rememberCastSelection?.(selection,snapshot?.cast?.id);castScreen='player';castSheetSignature='';catalogUI.pending=null;catalogUI.mode=catalogUI.selected?'detail':'search';catalogUI.revision++;}
  else{const error=$('#sheet-notice').textContent;castScreen=selection.origin==='link'?'link':'catalog';catalogUI.pending=null;catalogUI.mode=catalogUI.selected?'detail':'search';catalogUI.revision++;if(selection.origin==='catalog')catalogUI.detailError=error;}
  window.renderCast();return ok;
 }finally{catalogUI.startBusy=false;window.renderCast();}
}
// History and quick resume skip the normal search preview. Rebuild the
// failed selection from its saved identity, without a new catalog search.
function savedPlaybackOptions(item,message=''){
 if(!item?.id||!['movie','tv'].includes(item.type))return false;
 const tv=item.type==='tv';
 if(tv&&(!Number.isInteger(item.season)||!Number.isInteger(item.episode)))return false;
 cancelCatalogResolve();
 catalogUI.detailSequence++;catalogUI.episodeSequence++;
 // A saved checkpoint can be played immediately. Only a fetched season
 // may seed the episode guide or Next episode.
 const cached=tv&&savedGuide&&catalogKey(savedGuide.item)===catalogKey(item)&&savedGuide.cache.get(item.season);
 const complete=cached&&cached.some(row=>row.number===item.episode);
 const series=complete?{seasons:savedGuide.item.seasons}:{partialSeries:true,seasons:[{number:item.season}]};
 Object.assign(catalogUI,{selected:{...item,...(tv?series:{})},
  detailBusy:false,episodesBusy:false,episodeError:'',error:'',detailError:message,
  season:tv?item.season:null,episode:tv?item.episode:null,
  episodes:complete?cached:tv?[{number:item.episode,title:item.episodeTitle||''}]:[],mode:'detail',scroll:$('#sheet-body').scrollTop});
 movieProvider='auto';
 catalogUI.revision++;
 return true;
}
window.catalogPlaybackFailed=message=>{
 const cast=snapshot?.cast,item=cast&&playingItem(cast);
 const current=catalogUI.selected;
 const same=current&&item&&current.id===item.id&&current.type===item.type&&
  (item.type!=='tv'||(catalogUI.season===item.season&&catalogUI.episode===item.episode));
 if(!nativePlayback&&!same&&savedPlaybackOptions(item,message))return;
 catalogUI.detailError=message;catalogUI.mode=current?'detail':'search';
 if(!current)catalogUI.error=message;
 catalogUI.revision++;
};

window.browseMovies=()=>{cancelCatalogResolve();catalogUI.mode='search';catalogUI.revision++;castScreen='catalog';window.renderCast();};


// A guide is scoped to the episode it was opened from. Merely browsing never
// issues a transport command, including when the player reaches the credits.
let guide=null,savedGuide=null;
function syncSavedGuide(entry){
 const m=entry.media;
 if(savedGuide?.item.id===m.id){
  savedGuide.anchor=m.season;savedGuide.number=m.episode;
  renderEpisodes(savedGuide);
  return;
 }
 const g=savedGuide={inline:true,origin:'preview',item:{...m,quality:entry.quality},
  anchor:m.season,number:m.episode,cache:new Map(),sequence:0};
 void fetchGuide(g,m.season,true);
}
function savedEpisodes(g){
 return libraryUI.entries.filter(({media})=>media.type==='tv'&&media.id===g.item.id);
}
function chooseSavedEpisode(g,number){
 const entry=savedEpisodes(g).find(({media})=>media.season===g.season&&media.episode===number);
 if(!entry)return false;
 if(libraryUI.manageBusy||catalogUI.startBusy)return true;
 libraryUI.key=entry.key;libraryUI.version++;
 window.renderCast();
 $('#sheet-body').scrollTop=0;
 $('#library-resume')?.focus({preventScroll:true});
 return true;
}
function castSeries(cast){
 const media=cast?.subtitleMedia;
 if(media?.type!=='tv'||!Number.isInteger(media.episode)||!Number.isInteger(media.season))return null;
 const item=playingItem(cast);
 return {...item,...media,...cast.artwork,source:cast.artwork?.source||item?.source||'cinejoy',
   manual:cast.automatic===false,provider:cast.provider||item?.provider||item?.source||'cinejoy',
   quality:cast.adaptive||cast.fellBack?cast.requestedQuality:cast.quality||cast.requestedQuality};
}
function guideActive(g){
 if(g.inline)return savedGuide===g&&(!g.host||g.host.isConnected);
 return guide===g&&sheet.open&&!sheet.dataset.closing&&sheetKind==='cast'&&castScreen==='episodes';
}
function guideBack(){
 const origin=guide?.origin;
 guide=null;
 castScreen=origin==='player'&&activeCast()?'player':'catalog';
 if(castScreen==='catalog'&&origin==='player'){catalogUI.mode='search';libraryUI.page='search';}
 castSheetSignature='';catalogUI.signature='';delete $('#sheet-body').dataset.librarySignature;
 window.renderCast();
 $('#sheet-title').focus({preventScroll:true});
}
function openEpisodes(media,origin='player',advance=false){
 if(!media||catalogUI.startBusy)return;
 const key=catalogKey(media),same=catalogUI.selected&&!catalogUI.selected.partialSeries&&catalogKey(catalogUI.selected)===key;
 const item={...(same?catalogUI.selected:{}),...media};
 if(item.partialSeries){delete item.seasons;delete item.partialSeries;}
 const g=guide={item,origin,anchor:media.season,number:media.episode,season:media.season,
   session:snapshot.cast?.id,cache:new Map(),sequence:0,loading:true,rows:[],error:'',advance};
 if(same&&catalogUI.episodes.length&&!catalogUI.episodesBusy)g.cache.set(catalogUI.season,catalogUI.episodes);
 castScreen='episodes';castSheetSignature='';catalogUI.signature='';
 delete $('#sheet-body').dataset.librarySignature;
 window.renderCast();
 $('#sheet-title').focus({preventScroll:true});
 if(libraryAvailable()&&!libraryUI.loading)void loadHistory();
 void fetchGuide(g,media.season,true);
}
function seasonLabel(n){return n===0?'Specials':'Season '+n;}
async function fetchGuide(g,season,initial=false){
 const seq=++g.sequence;
 const valid=()=>guideActive(g)&&seq===g.sequence;
 g.loading=true;g.rows=[];g.season=season;g.error='';g.next=null;g.last=false;
 renderEpisodes(g);
 try{
  if(!g.item.seasons?.length){
   const data=await request('catalog/details',catalogIdentity(g.item));
   if(!valid())return;
   g.item={...g.item,...data,poster:data.poster||g.item.poster};
  }
  if(!g.item.seasons?.length)throw Error('No seasons available for this series.');
  if(!g.item.seasons.some(s=>s.number===season))throw Error('Choose an available season.');
  let rows=g.cache.get(season);
  if(!rows){
   const data=await request('catalog/episodes',{...catalogIdentity(g.item),season});
   if(!valid())return;
   rows=data.episodes;
  }
  if(!rows?.length)throw Error('No episodes available for this season.');
  g.rows=[...rows].sort((a,b)=>a.number-b.number);
  g.cache.set(season,g.rows);
  if(season===g.anchor){
   g.next=g.rows.find(e=>e.number>g.number);
   const following=g.item.seasons.filter(s=>s.number>season).sort((a,b)=>a.number-b.number)[0];
   if(!g.next&&following&&initial&&season!==0&&(g.advance||(g.origin==='player'&&snapshot.cast?.id===g.session&&snapshot.cast?.state==='ended'))){
    return fetchGuide(g,following.number,true);
   }
   g.last=!g.next&&(!following||season===0)&&g.origin!=='preview';
  }else if(initial)g.next=g.rows[0];
 }catch(e){if(valid()){g.error=e.message;g.advance=false;}}
 finally{
  if(valid()){
   g.loading=false;renderEpisodes(g);
   if(g.advance&&g.next&&g.session===snapshot.cast?.id&&activeCast()){
    g.advance=false;
    void selectGuideEpisode(g,g.next);
   }
   g.advance=false;
  }
 }
}
async function selectGuideEpisode(g,episode){
 if(!guideActive(g)||g.loading||catalogUI.startBusy||!g.rows.includes(episode))return;
 if(g.origin!=='preview'&&(!helperOnline||!playbackEnabled())){notify('Choose a screen in Remote to play this episode.',{error:true});return;}
 if(g.origin!=='preview'&&activeCast()&&snapshot.cast.historyKey==='tv:'+g.item.id+':'+g.season+':'+episode.number){
  g.origin='player';guideBack();return;
 }
 const item=g.item;
 if(g.inline)catalogUI.scroll=$('#sheet-body').scrollTop;
 cancelCatalogResolve();catalogUI.detailSequence++;catalogUI.episodeSequence++;
 Object.assign(catalogUI,{selected:item,season:g.season,episode:episode.number,episodes:g.rows,
   episodesBusy:false,episodeError:'',detailError:'',detailBusy:false,mode:'detail',pending:null});
 movieProvider=!g.inline&&(g.origin==='preview'||item.manual)?item.provider:nativePlayback?item.source:'auto';
 if([480,720,1080].includes(item.quality))movieQuality=String(item.quality);
 guide=null;castScreen='catalog';catalogChanged();
 if(g.origin==='preview'){$('#movie-episode-picker')?.focus({preventScroll:true});return;}
 await playCatalogSelection(false);
}
let stillObserver;
function loadEpisodeStills(body){
 stillObserver?.disconnect();
 const root=$('#sheet-body');
 function reveal(node){
  const key='still:'+node.dataset.still;
  const apply=image=>{
   if(!node.isConnected)return;
   if(!/^data:image\/(jpeg|png|webp);base64,/.test(image)){node.classList.add('still-missing');return;}
   const img=node.querySelector('img');img.onload=()=>node.classList.add('loaded');img.onerror=()=>node.classList.add('still-missing');img.src=image;
  };
  if(catalogImages.has(key)){apply(catalogImages.get(key));return;}
  const slot=catalogImageNext++%3;
  catalogImageQueues[slot]=catalogImageQueues[slot].then(async()=>{
   if(!node.isConnected)return;
   if(catalogImages.has(key)){apply(catalogImages.get(key));return;}
   const data=await request('catalog/poster',{still:node.dataset.still});
   rememberArtwork(key,data.image);
   apply(data.image);
  }).catch(()=>{ node.classList.add('still-missing'); });
 }
 if('IntersectionObserver' in window)stillObserver=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){stillObserver.unobserve(entry.target);reveal(entry.target);}
 },{root,rootMargin:'240px'});
 for(const node of body.querySelectorAll('[data-still]')){
  if(stillObserver)stillObserver.observe(node);else reveal(node);
 }
}
sheet.addEventListener('close',()=>stillObserver?.disconnect());
function episodeCard(g,e,entry,current,watched){
 const number=e.number,selected=current||g.season===g.anchor&&g.number===number;
 const percent=entry&&!watched&&entry.duration>0?entry.position/entry.duration:0;
 const status=current?'Now playing':watched?'Watched':percent?Math.ceil((entry.duration-entry.position)/60)+' min left':minutesLabel(e.runtime);
 return '<button id="episode-row-'+number+'" data-episode="'+number+'" class="episode-row scene-row"'+(selected?' aria-current="true"':'')+'>'+
  '<span class="episode-still"'+(e.still?' data-still="'+esc(e.still)+'"':'')+'>'+String(number).padStart(2,'0')+
  (e.still?'<img alt="">':'')+(percent?'<progress aria-label="Watch progress" value="'+percent+'" max="1"></progress>':'')+'</span>'+
  '<strong>'+esc(e.title||'Episode '+number)+'<small>E'+number+' &nbsp; '+esc(status)+'</small></strong>'+
  cinemaIcon(current?'tv':watched?'check':g.origin==='preview'?'chevron-right':'play')+'</button>';
}
// The server counts down to the next episode. This only mirrors it.
let upNextClock=null,upNextTimer=0;
const upNextBar='<div id="up-next" role="group" aria-label="Next episode" hidden><span id="up-next-count"></span><span class="sr-only" role="status"></span><button id="up-next-cancel" type="button">Cancel countdown</button></div>';
function syncUpNext(){
 const bar=$('#up-next'),cast=snapshot?.cast,g=guide,next=cast?.upNext;
 const counting=Boolean(bar&&next&&g?.origin==='player'&&cast.id===g.session&&cast.state==='ended'&&sheet.open);
 if(!counting){
  upNextClock=null;clearInterval(upNextTimer);upNextTimer=0;
  if(bar)bar.hidden=true;
  return;
 }
 const now=performance.now(),reported=now+next.seconds*1000;
 if(upNextClock?.id!==cast.id||Math.abs(upNextClock.deadline-reported)>2500)upNextClock={id:cast.id,deadline:reported};
 const seconds=Math.max(0,Math.ceil((upNextClock.deadline-now)/1000));
 const label='Starts in '+seconds+(seconds===1?' second':' seconds');
 const count=$('#up-next-count');
 if(count.textContent!==label)count.textContent=label;
 if(bar.hidden){
  bar.hidden=false;
  bar.querySelector('[role=status]').textContent='The next episode starts automatically.';
 }
 const cancel=$('#up-next-cancel');
 cancel.disabled=!helperOnline||Boolean(castPendingAction);
 cancel.onclick=event=>castCommand({action:'cancelNext'},event.currentTarget);
 upNextTimer||=setInterval(syncUpNext,500);
}
sheet.addEventListener('close',syncUpNext);
function episodeFeature(g,episode,saved,next,bar=''){
 const line=episode?'S'+g.season+' E'+episode.number+' &nbsp; '+esc(episode.title||''):'';
 const resume=saved&&!saved.completed&&saved.position>=10&&saved.duration>saved.position;
 const playing=activeCast()&&snapshot.cast.historyKey==='tv:'+g.item.id+':'+g.season+':'+episode?.number;
 const label=playing?'Now playing':resume?'Resume &nbsp; '+Math.ceil((saved.duration-saved.position)/60)+' min left':(saved?.completed?'Replay':'Play')+' episode '+episode?.number;
 const upcoming=next&&next===episode;
 const action=upcoming?'Play next episode':label;
 return '<section class="episode-feature">'+cover(g.item,true,true)+'<h3>'+esc(g.item.title)+'</h3><p>'+line+'</p>'+
 (episode?'<button id="'+(upcoming?'guide-next':'episode-feature-play')+'" class="primary wide">'+cinemaIcon('play')+action+'</button>':'')+
 bar+(next&&!upcoming?'<button id="guide-next" class="episode-up-next"><span>Next: S'+g.season+' E'+next.number+'</span><strong>'+esc(next.title||'Episode '+next.number)+'</strong>'+cinemaIcon('chevron-right')+'</button>':'')+'</section>';
}
function renderEpisodes(g=guide){
 if(!g || !guideActive(g))return;
 const cast=snapshot.cast,active=activeCast(),body=$(g.inline?'#saved-guide':'#sheet-body');
 if(!body)return;
 const finished=g.origin==='player'&&cast?.id===g.session&&cast?.state==='ended';
 const seasons=[...(g.item.seasons||[])],rows=[...g.rows];
 if(g.inline){
  for(const {media:m} of savedEpisodes(g)){
   if(!seasons.some(s=>s.number===m.season))seasons.push({number:m.season});
   if(m.season===g.season&&!rows.some(e=>e.number===m.episode))rows.push({number:m.episode,title:m.episodeTitle});
  }
  rows.sort((a,b)=>a.number-b.number);
 }
 const selected=seasons.find(s=>s.number===g.season);
 const signature=JSON.stringify([g.anchor,g.season,g.number,g.sequence,g.loading,g.error,active,finished,cast?.id,libraryUI.revision,helperOnline]);
 if(g.signature===signature&&$('#episode-guide')){syncUpNext();return;}
 g.signature=signature;
 const old=$('#episode-guide'),scroll=body.scrollTop,rail=$('#episode-seasons')?.scrollLeft||0,focus=document.activeElement?.id;
 if(!g.inline){
 $('#sheet-title').textContent=finished?'Episode finished':'Episodes';
 $('#sheet-notice').hidden=true;
 }
 const next=g.origin==='preview'?null:g.next,tag=finished?'Finished':active&&g.origin==='player'&&cast?.id===g.session?'Now playing':'Selected';
 const status=tag+' S'+g.anchor+' E'+g.number;
 const personal=personalCinema();
 const saved=libraryUI.entries.find(x=>x.media.type==='tv'&&x.media.id===g.item.id&&x.media.season===g.season&&rows.some(e=>e.number===x.media.episode));
 const selectedEpisode=rows.find(e=>e.number===(g.season===g.anchor?g.number:saved?.media.episode))||rows[0];
 const progress=selectedEpisode&&historyEntry(g.item,g.season,selectedEpisode.number);
 const spotlight=next&&(finished||g.season!==g.anchor||(!active&&progress?.completed))?next:selectedEpisode;
 const rowHTML=rows.map(e=>{
  const key='tv:'+g.item.id+':'+g.season+':'+e.number;
  const entry=libraryUI.entries.find(x=>x.key===key),current=active&&cast.historyKey===key;
  const watched=entry?.completed||(finished&&g.season===g.anchor&&e.number===g.number);
  if(personal)return episodeCard(g,e,entry,current,watched);
  const label=[minutesLabel(e.runtime),current?'Now playing':watched?'Watched':entry?.position?'Resume at '+castTime(entry.position):''].filter(Boolean).join(' · ');
  return '<button id="episode-row-'+e.number+'" data-episode="'+e.number+'" class="episode-row"'+(current||(g.inline&&g.anchor===g.season&&g.number===e.number)?' aria-current="true"':'')+'><span>'+String(e.number).padStart(2,'0')+'</span><strong>'+esc(e.title||'Episode '+e.number)+(label?'<small>'+label+'</small>':'')+'</strong><img alt="" src="/icons/cinema-'+(current?'tv':watched?'check':g.origin==='preview'?'chevron-right':'play')+'.svg"></button>';
 }).join('');
 const refresh=old?.dataset.guideSeason===String(g.season)&&old.querySelector('.scene-row');
 body.innerHTML='<div id="episode-guide" data-guide-season="'+g.season+'" class="'+(refresh?'refreshing':'')+'">'+
 (g.inline?'<h3>Episodes</h3>':personal?episodeFeature(g,spotlight,spotlight===selectedEpisode?progress:null,next,finished?upNextBar:''):'<section class="episode-intro"><div class="movie-art" '+(g.item.poster?'data-poster-key="'+esc(catalogKey(g.item))+'"':'')+'><img class="poster-fallback" src="/icons/cinema-series.svg" alt=""></div><div><h3>'+esc(g.item.title)+'</h3><p>'+status+'</p></div></section>'+(finished?upNextBar:''))+
 (next&&(!personal||g.inline)?'<button id="guide-next"><img alt="" src="/icons/cinema-play.svg"><span><strong>'+esc(next.title||'Episode '+next.number)+'</strong>Next episode (S'+g.season+' E'+next.number+')</span></button>':'')+
 '<div id="episode-seasons" role="group" aria-label="Seasons"><span>Season</span>'+[...seasons].sort((a,b)=>(a.number||Infinity)-(b.number||Infinity)).map(s=>'<button id="guide-season-'+s.number+'" data-season="'+s.number+'" aria-label="'+seasonLabel(s.number)+'" aria-pressed="'+(s.number===g.season)+'">'+(personal?seasonLabel(s.number):s.number||'Specials')+'</button>').join('')+'</div>'+
 (personal&&g.loading?cinemaSkeleton('episodes','Loading episodes'):'<p id="episode-info" role="status">'+esc(g.loading?'Loading '+seasonLabel(g.season).toLowerCase()+'…':g.error||[(selected?.name&&selected.name!==seasonLabel(g.season)?selected.name:''),rows.length+(rows.length===1?' episode':' episodes'),g.last?'Last listed episode':''].filter(Boolean).join(', '))+'</p>')+
 (g.error?'<button id="guide-retry" class="secondary-action wide">Try again</button>':'')+rowHTML+'</div>';
 for(const b of body.querySelectorAll('button[data-season]'))b.onclick=()=>{
  const season=Number(b.dataset.season);
  if(g.host){
   if(g.loading||catalogUI.startBusy||catalogUI.resolveBusy||season===g.season)return;
   const saved=savedEpisodes(g).find(e=>e.media.season===season);
   catalogUI.detailError='';void loadEpisodes(season,saved?.media.episode);return;
  }
  g.advance=false;void fetchGuide(g,season);
 };
 for(const b of body.querySelectorAll('[data-episode]'))b.onclick=()=>{
  const number=Number(b.dataset.episode);
  if(g.host){if(!g.loading&&!catalogUI.startBusy&&!catalogUI.resolveBusy)selectTitleEpisode(g,number);return;}
  if(g.inline&&chooseSavedEpisode(g,number))return;
  void selectGuideEpisode(g,g.rows.find(e=>e.number===number));
 };
 if(personal){
  loadEpisodeStills(body);
  const primary=$('#episode-feature-play');
  if(primary)primary.onclick=async()=>{
   if(g.origin!=='preview')return selectGuideEpisode(g,spotlight);
   if(!playbackEnabled()){notify('Choose a screen in Remote to play.');return;}
   await selectGuideEpisode(g,spotlight);
   if(catalogUI.mode==='detail'&&catalogUI.episode===spotlight.number)$('#movie-play')?.click();
  };
 }
 if($('#guide-next'))$('#guide-next').onclick=event=>snapshot.cast?.upNext&&finished?castCommand({action:'next'},event.currentTarget):selectGuideEpisode(g,next);
 syncUpNext();
 if($('#guide-retry'))$('#guide-retry').onclick=()=>fetchGuide(g,g.season,true);
 loadCatalogPosters();
 body.scrollTop=old?scroll:0;
 const strip=$('#episode-seasons'),tab=strip.querySelector('[aria-pressed=true]');
 strip.scrollLeft=rail;
 if(tab){const d=tab.getBoundingClientRect(),r=strip.getBoundingClientRect();if(d.right>r.right||d.left<r.left)strip.scrollLeft+=d.left-r.left-(r.width-d.width)/2;}
 if(old&&focus)document.getElementById(focus)?.focus({preventScroll:true});
 if(!personal&&!g.loading&&!g.error&&g.season===g.anchor&&!g.next&&g.last&&scroll===0){
  const row=document.getElementById('episode-row-'+g.number);
  if(row&&row.getBoundingClientRect().bottom>body.getBoundingClientRect().bottom)row.scrollIntoView({block:'nearest'});
 }
}
sheet.addEventListener('close',()=>{guide=null;});

function syncTitleGuide(item){
 let section=$('#saved-guide');
 if(!section){
  section=document.createElement('section');section.id='saved-guide';section.setAttribute('aria-label','Episodes');
  $('.play-options').after(section);
  $('#preview-episodes').hidden=true;
  $('.episode-options').hidden=true;
 }
 if(catalogUI.season==null){
  if(catalogUI.detailBusy){
   if(!section.firstElementChild)section.innerHTML=cinemaSkeleton('seasons','Loading seasons');
  }else section.replaceChildren();
  return;
 }
 if(savedGuide?.host!==section){
  savedGuide={host:section,inline:true,origin:'preview',item,sequence:0,cache:new Map()};
 }
 const g=savedGuide;
 Object.assign(g,{anchor:catalogUI.season,number:catalogUI.episode,season:catalogUI.season,
  rows:catalogUI.episodes,loading:catalogUI.episodesBusy||catalogUI.detailBusy,error:''});
 if(!g.loading&&g.rows.length)g.cache.set(g.season,g.rows);
 renderEpisodes(g);
}
function selectTitleEpisode(g,number){
 const episode=g.rows.find(e=>e.number===number);
 if(!episode&&!savedEpisodes(g).some(e=>e.media.season===g.season&&e.media.episode===number))return;
 catalogUI.episode=number;catalogUI.detailError='';
 window.renderCast();
 $('#sheet-body').scrollTop=0;
 $('#movie-play')?.focus({preventScroll:true});
}
