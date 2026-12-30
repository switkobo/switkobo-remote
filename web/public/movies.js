'use strict';
// Catalog browsing is independent of playback. Each title keeps source + type + ID.
const sourceLabels=nativePlayback?{cinejoy:'Server 1',movy:'Server 2',aether:'Server 3'}:{cinejoy:'Cinejoy',movy:'Movy',aether:'Aether',shuttletv:'ShuttleTV',sweetfox:'SweetFox',cinelite:'CineLite'};
const moviePlaybackLabels={...sourceLabels,dulo:'Dulo',fourmovie:'4movie'};
function playbackLabels(type){return !nativePlayback&&type==='movie'?moviePlaybackLabels:sourceLabels;}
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
 const options=[{value:'auto',label:busy?'Checking…':'Auto'},...heights.map(h=>({value:h,label:h+'p'}))];
 if(!heights.length&&!busy)options.push({value:'check',label:movieProvider==='auto'?'Check Cinejoy resolutions':'Check resolutions'});
 const keep=select.dataset.key===key&&heights.includes(Number(select.value));
 syncOptions(select,options,keep?select.value:'auto');select.dataset.key=key;
 select.disabled=busy||catalogUI.resolveBusy||catalogUI.startBusy||(catalogUI.selected.type==='tv'&&!catalogUI.episode);
 select.onchange=()=>{
   if(select.value!=='check')return;
   select.value='auto';
   if(movieProvider==='auto'){movieProvider='cinejoy';$('#movie-provider').value=movieProvider;}
   void playCatalogSelection(false,true);
 };
 window.refreshPickers?.();
}

const catalogIdentity=item=>({id:item.id,source:item.source||'cinejoy',type:item.type||'movie'});
const catalogKey=item=>(item.source||'cinejoy')+'-'+(item.type||'movie')+'-'+item.id;
const resultID=item=>'movie-result-'+(item.type==='tv'?'tv-':'')+item.id;
function catalogChanged(){catalogUI.revision++;window.renderCast();}
function cancelCatalogResolve(){catalogUI.resolveSequence++;catalogUI.resolveBusy=false;}
function catalogBack(){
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
function movieRatingHTML(item,detail=false){
 const r=usableMovieRating(item);if(!r)return '';
 return '<span class="movie-rating" role="img" aria-label="'+esc(movieRatingLabel(item))+'"><img src="/icons/cinema-star.svg" alt=""><span class="rating-number"><strong>'+r.value.toFixed(1)+'</strong><span class="rating-scale">/10</span></span><span class="rating-source">TMDB'+(detail&&item.type==='tv'?' series':'')+'</span>'+(detail?'<span class="rating-votes">'+new Intl.NumberFormat().format(r.votes)+' '+(r.votes===1?'vote':'votes')+'</span>':'')+'</span>';
}
function catalogSearchHTML(){
 return '<button id="catalog-current" class="catalog-current" hidden><img src="/icons/cinema-play.svg" alt=""><span></span><img src="/icons/cinema-chevron-right.svg" alt=""></button><form id="movie-search-form" class="movie-search-form" role="search"><label class="sr-only" for="movie-search">Title</label><div class="movie-search-field"><img src="/icons/cinema-search.svg" alt=""><input id="movie-search" type="search" placeholder="Search movies and series" autocomplete="off" maxlength="100" enterkeyhint="search" value="'+esc(catalogUI.draft)+'"><button id="movie-search-clear" type="button" aria-label="Clear title" hidden><img src="/icons/cinema-x.svg" alt=""></button><button id="movie-search-submit" type="submit" aria-label="Search titles"><img src="/icons/cinema-arrow-right.svg" alt=""></button></div><div class="catalog-filters"><div><label for="catalog-source">Search in</label><select id="catalog-source">'+Object.entries(sourceLabels).map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('')+'</select></div><div><label for="catalog-type">Show</label><select id="catalog-type"><option value="all">All titles</option><option value="movie">Movies</option><option value="tv">Series</option></select></div></div></form><p id="catalog-upgrade-help" class="catalog-status" hidden>Restart the remote server after watching to enable the new sources and series.</p><p id="movie-search-status" class="catalog-status" role="status"></p><button type="button" class="secondary-action wide" id="search-fallback" hidden></button><div id="movie-results" class="movie-results" aria-label="Search results"></div>';
}
function catalogDetailHTML(){
 const item=catalogUI.selected,tv=item.type==='tv';
 return '<div class="movie-preview"><div class="movie-art" data-poster-key="'+esc(catalogKey(item))+'" data-size="large"><img class="poster-fallback" src="/icons/cinema-film.svg" alt=""></div><div class="movie-preview-heading"><h3>'+esc(item.title)+'</h3><p>'+esc(item.year||'Year unavailable')+' '+(tv?'Series':'Movie')+'</p><div id="movie-rating">'+movieRatingHTML(item,true)+'</div></div></div><p id="movie-synopsis" class="movie-synopsis"></p><button type="button" id="synopsis-more" aria-expanded="false" hidden>Read more</button><p id="movie-detail-error" class="catalog-status" role="status"></p><button type="button" id="change-server" class="wide" hidden>Choose another server</button>'+
 (tv?'<button type="button" id="preview-episodes"><img src="/icons/cinema-list.svg" alt="">Browse episodes</button><div class="episode-options"><div><label for="movie-season">Season</label><select id="movie-season"></select></div><div><label for="movie-episode">Episode</label><select id="movie-episode"></select></div></div><p id="movie-episode-help" class="catalog-status" role="status"></p><button id="movie-episodes-retry" class="secondary-action wide" hidden>Try loading episodes again</button>':'')+
 '<div class="movie-options"><div><label for="movie-provider">Play using</label><select id="movie-provider">'+(nativePlayback?'':'<option value="auto">Automatic</option>')+''+Object.entries(playbackLabels(tv?'tv':'movie')).map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('')+'</select></div><div><label for="movie-preview-quality">Quality</label><select id="movie-preview-quality"><option value="480">480p</option><option value="720">720p</option><option value="1080">1080p</option></select></div></div><button id="movie-play" class="primary wide"><img src="/icons/cinema-play.svg" alt="">'+(tv?'Play episode on TV':'Play on TV')+'</button><p id="movie-play-help" class="cast-footnote"></p>';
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
  $('#sheet-title').textContent=catalogUI.mode==='search'?'Play on TV':catalogUI.mode==='replace'?'Replace the current video?':'Title preview';
  if(catalogUI.mode==='search'){
   if(!$('#movie-search')){
   $('#sheet-body').innerHTML=catalogSearchHTML();const input=$('#movie-search');input.oninput=()=>{catalogUI.draft=input.value;$('#movie-search-clear').hidden=!input.value;$('#movie-search-submit').disabled=catalogUI.busy&&input.value.trim()===catalogUI.query;};
   input.autocapitalize='none';input.spellcheck=false;
   $('.movie-search-field').onclick=event=>{if(event.target===input||event.target.closest('button'))return;window.remoteMotion?.settleSurface();input.focus({preventScroll:true});};
   $('#movie-search-clear').onclick=()=>{catalogUI.draft='';catalogUI.query='';catalogUI.searchSequence++;catalogUI.busy=false;catalogUI.results=[];catalogUI.searched=false;catalogUI.error='';catalogChanged();$('#movie-search').focus();};
   $('#movie-search-form').onsubmit=e=>{e.preventDefault();void searchMovies();};$('#catalog-source').value=searchSource;$('#catalog-type').value=searchType;
   for(const [selector,kind] of [['#catalog-source','source'],['#catalog-type','type']])$(selector).onchange=e=>{catalogUI.draft=input.value;catalogUI.searchSequence++;catalogUI.busy=false;catalogUI.results=[];catalogUI.searched=false;catalogUI.error='';if(kind==='source'){searchSource=e.target.value;storage.set('remote-search-source',searchSource);}else{searchType=e.target.value;storage.set('remote-search-type',searchType);}catalogChanged();if(catalogUI.draft.trim().length>=2)void searchMovies();};
   $('#catalog-current').onclick=()=>{castScreen='player';castSheetSignature='';window.renderCast();};
   }
   if($('#movie-search').value!==catalogUI.draft)$('#movie-search').value=catalogUI.draft;
   const results=$('#movie-results');results.innerHTML=catalogUI.results.map(item=>'<button id="'+resultID(item)+'" class="movie-result" data-key="'+esc(catalogKey(item))+'" aria-label="Preview '+esc(item.title)+(item.year?' ('+esc(item.year)+')':'')+(movieRatingLabel(item)?', '+esc(movieRatingLabel(item)):'')+'"><span class="movie-art"'+(item.poster?' data-poster-key="'+esc(catalogKey(item))+'"':'')+'><img class="poster-fallback" src="/icons/cinema-film.svg" alt=""></span><strong>'+esc(item.title)+'</strong><small>'+esc(item.year||'Year unavailable')+' '+(item.type==='tv'?'Series':'Movie')+'</small>'+movieRatingHTML(item)+'</button>').join('');
   results.onclick=e=>{const target=e.target.closest('.movie-result');if(target)void previewMovie(target.dataset.key);};
  }else if(catalogUI.mode==='detail'){
   $('#sheet-body').innerHTML=catalogDetailHTML();
   $('#movie-provider').value=movieProvider;$('#movie-provider').onchange=e=>{movieProvider=e.target.value;catalogUI.detailError='';window.renderCast();};
   $('#movie-preview-quality').value=movieQuality;$('#movie-preview-quality').onchange=e=>{movieQuality=e.target.value;storage.set('remote-movie-quality',movieQuality);};$('#movie-play').onclick=()=>playCatalogSelection(false);
   if(catalogUI.selected.type==='tv'){
    $('#preview-episodes').onclick=()=>openEpisodes({...catalogUI.selected,season:catalogUI.season,episode:catalogUI.episode,provider:movieProvider},'preview');
    $('#movie-season').onchange=e=>{void loadEpisodes(Number(e.target.value));};$('#movie-episode').onchange=e=>{catalogUI.episode=Number(e.target.value);window.renderCast();};$('#movie-episodes-retry').onclick=()=>loadEpisodes(catalogUI.season);}
  }else{
   const pending=catalogUI.pending,current=snapshot?.cast?.title||'the current video';
   $('#sheet-body').innerHTML='<p class="catalog-replace-copy">This will stop '+esc(current)+' on your TV and play '+esc(pending?.title||'the selected video')+'.</p><button id="movie-replace" class="primary wide">Play on TV</button><button id="movie-keep" class="catalog-back wide">Keep watching</button>';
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
  alternate.hidden=!helperOnline||catalogUI.busy||!catalogUI.searched||catalogUI.results.length>0;
  alternate.textContent='Search on '+sourceLabels[nextSource];
  alternate.onclick=()=>{const source=$('#catalog-source');source.value=nextSource;source.dispatchEvent(new Event('change',{bubbles:true}));};
  const status=$('#movie-search-status');status.textContent=!helperOnline?'Cannot reach the remote server. Check your Wi-Fi connection.':catalogUI.error||(catalogUI.busy?'Searching '+sourceLabels[searchSource]+'…':!catalogUI.searched?'':catalogUI.results.length?catalogUI.results.length+' results from '+sourceLabels[searchSource]+' for “'+catalogUI.query+'”':'No titles found for “'+catalogUI.query+'”. Try another title or source.');status.classList.toggle('cast-loading',catalogUI.busy);
 }else if(catalogUI.mode==='detail'){
  const item=catalogUI.selected,tv=item.type==='tv',rating=movieRatingHTML(item,true),synopsis=item.synopsis||(catalogUI.detailBusy?'Loading description…':'No description supplied by this catalog.');
  if($('#movie-rating').innerHTML!==rating)$('#movie-rating').innerHTML=rating;
  if($('#movie-synopsis').textContent!==synopsis){$('#movie-synopsis').textContent=synopsis;if(!catalogUI.detailBusy)window.remoteMotion?.value($('#movie-synopsis'));}
  const more=$('#synopsis-more'),summary=$('#movie-synopsis');
  more.hidden=summary.textContent.length<145;
  summary.classList.toggle('short-summary',!more.hidden&&more.getAttribute('aria-expanded')==='false');
  more.onclick=()=>{const expand=summary.classList.toggle('short-summary');more.textContent=expand?'Read more':'Show less';more.setAttribute('aria-expanded',String(!expand));};
  $('#movie-detail-error').textContent=catalogUI.detailError||'';$('#movie-detail-error').hidden=!catalogUI.detailError;
  const switcher=$('#change-server');
  switcher.hidden=!catalogUI.detailError||(tv&&!catalogUI.episode);
  switcher.onclick=()=>{const picker=$('#movie-provider-picker');picker?.scrollIntoView({block:'center'});picker?.click();};
  if(tv){
   syncOptions($('#movie-season'),(item.seasons||[]).map(s=>({value:s.number,label:s.number===0?'Specials':String(s.number)})),catalogUI.season,'No seasons available');
   syncOptions($('#movie-episode'),catalogUI.episodes.map(e=>({value:e.number,label:e.number+'. '+e.title})),catalogUI.episode,catalogUI.episodesBusy?'Loading episodes…':'Choose an episode');
   $('#preview-episodes').disabled=catalogUI.detailBusy||catalogUI.episodesBusy||catalogUI.resolveBusy||!catalogUI.episode;
   $('#movie-season').disabled=catalogUI.detailBusy||catalogUI.resolveBusy||!item.seasons?.length;$('#movie-episode').disabled=catalogUI.resolveBusy||catalogUI.episodesBusy||!catalogUI.episodes.length;
   const help=$('#movie-episode-help');help.textContent=catalogUI.episodeError||(catalogUI.detailBusy?'Loading seasons…':catalogUI.episodesBusy?'Loading episodes…':!catalogUI.detailBusy&&!item.seasons?.length?'No seasons were supplied. Try another source.':'');help.hidden=!help.textContent;$('#movie-episodes-retry').hidden=!catalogUI.episodeError;
  }
  $('#movie-provider').disabled=catalogUI.startBusy||catalogUI.resolveBusy;renderPreviewQuality();$('#movie-play').disabled=catalogUI.startBusy||catalogUI.resolveBusy||!tvEnabled()||(tv&&(catalogUI.detailBusy||catalogUI.episodesBusy||!catalogUI.episodes.some(e=>e.number===catalogUI.episode)));
  if(!catalogUI.startBusy)schedulePreview(!catalogUI.detailError&&movieProvider==='auto'&&!$('#movie-play').disabled&&!activeCast()
    ?{type:item.type,id:item.id,...(tv?{season:catalogUI.season,episode:catalogUI.episode}:{})}:null);
  const playLabel=catalogUI.resolveBusy?'Finding on Aether…':window.movieResumeLabel?.(item,catalogUI.season,catalogUI.episode)||(tv?'Play episode on TV':'Play on TV');if(!catalogUI.startBusy&&$('#movie-play').textContent!==playLabel)$('#movie-play').innerHTML='<img src="/icons/cinema-play.svg" alt="">'+playLabel;
  $('#movie-play-help').textContent=!helperOnline?'Check that the remote server is running.':!tvEnabled()?'Connect to your TV from the remote header before playing.':'Play on '+(snapshot?.profile?.name||'Your TV');
 }else if($('#movie-replace'))$('#movie-replace').disabled=catalogUI.startBusy||!tvEnabled();
 if(anchor?.isConnected&&Number.isFinite(anchorTop))$('#sheet-body').scrollTop+=anchor.getBoundingClientRect().top-anchorTop;
};
async function searchMovies(){
 const query=$('#movie-search').value.trim();catalogUI.draft=query;if(query.length<2){catalogUI.error='Enter at least two characters.';catalogChanged();$('#movie-search').focus();return;}if(catalogUI.busy&&query===catalogUI.query)return;
 const sequence=++catalogUI.searchSequence,source=searchSource,type=searchType;document.activeElement?.blur();catalogUI.query=query;catalogUI.busy=true;catalogUI.error='';catalogUI.results=[];catalogUI.searched=true;catalogChanged();
 try{const data=await request('catalog/search',{query,source,type});if(sequence!==catalogUI.searchSequence)return;catalogUI.results=data.results.map(i=>({...i,source:i.source||source,type:i.type||'movie'}));}catch(e){if(sequence===catalogUI.searchSequence)catalogUI.error=e.message;}finally{if(sequence===catalogUI.searchSequence){catalogUI.busy=false;catalogChanged();}}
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
async function previewMovie(key){
 const item=catalogUI.results.find(i=>catalogKey(i)===key);if(!item)return;cancelCatalogResolve();catalogUI.scroll=$('#sheet-body').scrollTop;catalogUI.selected={...item};catalogUI.mode='detail';catalogUI.detailBusy=item.type==='tv';catalogUI.detailError='';catalogUI.episodes=[];catalogUI.episode=null;catalogUI.season=null;catalogUI.episodeError='';catalogUI.episodesBusy=false;catalogUI.episodeSequence++;movieProvider=nativePlayback?item.source:'auto';const sequence=++catalogUI.detailSequence;catalogChanged();$('#sheet-title').focus({preventScroll:true});
 if(item.type!=='tv')return;
 try{const detail=await request('catalog/details',catalogIdentity(item));if(sequence!==catalogUI.detailSequence)return;Object.assign(catalogUI.selected,detail,{synopsis:detail.synopsis||catalogUI.selected.synopsis||''});if(item.type==='tv'){const seasons=catalogUI.selected.seasons||[];const first=seasons.find(s=>s.number===1)||seasons.find(s=>s.number>0)||seasons[0];if(first)void loadEpisodes(first.number);}}
 catch(e){if(sequence===catalogUI.detailSequence)catalogUI.detailError=e.message;}
 finally{if(sequence===catalogUI.detailSequence){catalogUI.detailBusy=false;window.renderCast();}}
}
async function loadEpisodes(season){
 const item=catalogUI.selected;if(!item||item.type!=='tv')return;const sequence=++catalogUI.episodeSequence;catalogUI.season=season;catalogUI.episode=null;catalogUI.episodes=[];catalogUI.episodeError='';catalogUI.episodesBusy=true;window.renderCast();
 try{const data=await request('catalog/episodes',{...catalogIdentity(item),season});if(sequence!==catalogUI.episodeSequence)return;catalogUI.episodes=data.episodes;catalogUI.episode=data.episodes[0]?.number??null;if(!data.episodes.length)catalogUI.episodeError='This season has no episodes available. Choose another season or source.';}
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
 if(tv&&!episode)return;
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
 else if(!tv&&movieProvider==='dulo')url='https://dulo.foo/watch/movie/'+item.id;
 else if(!tv&&movieProvider==='fourmovie')url='https://4movie.in/movie/'+item.id;
 else if(movieProvider==='shuttletv')url='https://shuttletv.pk/watch/'+item.id+(tv?'?s='+season+'&e='+episode.number:'');
 else if(movieProvider==='cinelite')url='https://cinelite.st/watch/'+item.id+(tv?'/'+season+'/'+episode.number:'');
 else if(movieProvider==='sweetfox')url='https://sweetfox.st/#title/'+item.type+'/'+item.id+(tv?'?s='+season+'&e='+episode.number:'');
 else if(movieProvider==='movy')url=(nativePlayback?'https://www.movy.sx/':'https://www.movy.sc/')+(tv?'tv/'+item.id+'/'+season+'/'+episode.number:'movie/'+item.id);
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
function loadCatalogPosters(only=null){
 for(const node of only?.dataset?.posterKey?[only]:document.querySelectorAll('#sheet-body [data-poster-key]')){
  const ref=node.dataset.posterKey,[source,type,id]=ref.split('-'),size=node.dataset.size||'small',key=ref+':'+size;
  const current=()=>node.isConnected&&node.dataset.posterKey===ref;
  const apply=async(image,rank=size==='large'?2:1)=>{
   if(!current()||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image||''))return;
   const img=node.querySelector('img');if(img.src===image)return;
   const preload=new Image();preload.src=image;await preload.decode().catch(()=>{});if(!current()||!preload.naturalWidth||node.querySelector("img")!==img||(Number(img.dataset.posterRank)||0)>rank)return;img.dataset.posterRank=String(rank);
   const first=img.classList.contains('poster-fallback');img.src=image;if(node.closest('.home-feature,.movie-preview,.cast-player-identity'))node.parentElement.style.setProperty('--cover','url('+image+')');img.classList.remove('poster-fallback');if(first)window.remoteMotion?.poster(img);
  };
  if(catalogImages.has(key)){apply(catalogImages.get(key));continue;}const alternate=ref+(size==='large'?':small':':large');
  if(catalogImages.has(alternate)){
   apply(catalogImages.get(alternate),size==='large'?1:2);
   if(size==='small')continue;
  }
  let job=catalogImageJobs.get(key);
  if(!job){const slot=catalogImageNext++%3,queue=size==='large'?Promise.resolve():catalogImageQueues[slot];job=queue.then(()=>request('catalog/poster',{id,source,type,size})).then(data=>{catalogImages.set(key,data.image);while(catalogImages.size>48)catalogImages.delete(catalogImages.keys().next().value);return data.image;}).finally(()=>catalogImageJobs.delete(key));catalogImageJobs.set(key,job);if(size!=='large')catalogImageQueues[slot]=job.catch(()=>{});}void job.then(apply).catch(()=>{
   if(!current()||node.dataset.retryPending)return;
   const retries=Number(node.dataset.retries||0);
   if(retries>=2)return;
   node.dataset.retries=String(retries+1);
   node.dataset.retryPending='1';
   setTimeout(()=>{
    delete node.dataset.retryPending;
    if(current()&&node.querySelector('img.poster-fallback'))loadCatalogPosters(node);
   },retries?2400:700);
  });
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
  const ok=await action('cast/start',selection.libraryKey?{libraryKey:selection.libraryKey,restart:selection.restart===true}:{url:selection.url,...(selection.manual?{manual:true}:{}),quality:selection.quality,...(selection.media?{media:selection.media,restart:selection.restart===true}:{})},button);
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
 Object.assign(catalogUI,{selected:{...item,...(tv?{seasons:[{number:item.season}]}:{})},
  detailBusy:false,episodesBusy:false,episodeError:'',error:'',detailError:message,
  season:tv?item.season:null,episode:tv?item.episode:null,
  episodes:tv?[{number:item.episode,title:item.episodeTitle||''}]:[],mode:'detail',scroll:$('#sheet-body').scrollTop});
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
let guide=null;
function castSeries(cast){
 const media=cast?.subtitleMedia;
 if(media?.type!=='tv'||!Number.isInteger(media.episode)||!Number.isInteger(media.season))return null;
 const item=playingItem(cast);
 return {...item,...media,...cast.artwork,source:cast.artwork?.source||item?.source||'cinejoy',
   manual:cast.automatic===false,provider:cast.provider||item?.provider||item?.source||'cinejoy',
   quality:cast.quality>1080?720:cast.adaptive||cast.fellBack?cast.requestedQuality:[480,720,1080].includes(cast.quality)?cast.quality:cast.requestedQuality};
}
function guideActive(g){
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
 const key=catalogKey(media),same=catalogUI.selected&&catalogKey(catalogUI.selected)===key;
 const item={...(same?catalogUI.selected:{}),...media};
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
 renderEpisodes();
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
   g.loading=false;renderEpisodes();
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
 if(g.origin!=='preview'&&(!helperOnline||!tvEnabled())){notify('Connect to the TV to play this episode.',{error:true});return;}
 if(g.origin!=='preview'&&activeCast()&&snapshot.cast.historyKey==='tv:'+g.item.id+':'+g.season+':'+episode.number){
  g.origin='player';guideBack();return;
 }
 const item=g.item;
 cancelCatalogResolve();catalogUI.detailSequence++;catalogUI.episodeSequence++;
 Object.assign(catalogUI,{selected:item,season:g.season,episode:episode.number,episodes:g.rows,
   episodesBusy:false,episodeError:'',detailError:'',detailBusy:false,mode:'detail',pending:null});
 movieProvider=g.origin==='preview'||item.manual?item.provider:nativePlayback?item.source:'auto';
 if([480,720,1080].includes(item.quality))movieQuality=String(item.quality);
 guide=null;castScreen='catalog';catalogChanged();
 if(g.origin==='preview'){$('#movie-episode-picker')?.focus({preventScroll:true});return;}
 await playCatalogSelection(false);
}
function renderEpisodes(){
 const g=guide;if(!g||!guideActive(g))return;
 const cast=snapshot.cast,active=activeCast(),body=$('#sheet-body');
 const finished=g.origin==='player'&&cast?.id===g.session&&cast?.state==='ended';
 const seasons=g.item.seasons||[],selected=seasons.find(s=>s.number===g.season);
 const signature=JSON.stringify([g.sequence,g.loading,g.error,active,finished,cast?.id,libraryUI.revision,helperOnline]);
 if(g.signature===signature&&$('#episode-guide'))return;
 g.signature=signature;
 const old=$('#episode-guide'),scroll=body.scrollTop,rail=$('#episode-seasons')?.scrollLeft||0,focus=document.activeElement?.id;
 $('#sheet-title').textContent=finished?'Episode finished':'Episodes';
 $('#sheet-notice').hidden=true;
 const next=g.origin==='preview'?null:g.next,tag=finished?'Finished':active&&g.origin==='player'&&cast?.id===g.session?'Now playing':'Selected';
 const status=tag+' S'+g.anchor+' E'+g.number;
 const rowHTML=g.rows.map(e=>{
  const key='tv:'+g.item.id+':'+g.season+':'+e.number;
  const entry=libraryUI.entries.find(x=>x.key===key),current=active&&cast.historyKey===key;
  const watched=entry?.completed||(finished&&g.season===g.anchor&&e.number===g.number);
  const label=current?'Now playing':watched?'Watched':entry?.position?'Resume at '+castTime(entry.position):'';
  return '<button id="episode-row-'+e.number+'" data-episode="'+e.number+'" class="episode-row"'+(current?' aria-current="true"':'')+'><span>'+String(e.number).padStart(2,'0')+'</span><strong>'+esc(e.title||'Episode '+e.number)+(label?'<small>'+label+'</small>':'')+'</strong><img alt="" src="/icons/cinema-'+(current?'tv':watched?'check':g.origin==='preview'?'chevron-right':'play')+'.svg"></button>';
 }).join('');
 body.innerHTML='<div id="episode-guide">'+
 '<section class="episode-intro"><div class="movie-art" '+(g.item.poster?'data-poster-key="'+esc(catalogKey(g.item))+'"':'')+'><img class="poster-fallback" src="/icons/cinema-series.svg" alt=""></div><div><h3>'+esc(g.item.title)+'</h3><p>'+status+'</p></div></section>'+
 (next?'<button id="guide-next"><img alt="" src="/icons/cinema-play.svg"><span><strong>'+esc(next.title||'Episode '+next.number)+'</strong>Next episode (S'+g.season+' E'+next.number+')</span></button>':'')+
 '<div id="episode-seasons" role="group" aria-label="Seasons"><span>Season</span>'+[...seasons].sort((a,b)=>(a.number||Infinity)-(b.number||Infinity)).map(s=>'<button id="guide-season-'+s.number+'" data-season="'+s.number+'" aria-label="'+seasonLabel(s.number)+'" aria-pressed="'+(s.number===g.season)+'">'+(s.number||'Specials')+'</button>').join('')+'</div>'+
 '<p id="episode-info" role="status">'+esc(g.loading?'Loading '+seasonLabel(g.season).toLowerCase()+'…':g.error||[(selected?.name&&selected.name!==seasonLabel(g.season)?selected.name:''),g.rows.length+(g.rows.length===1?' episode':' episodes'),g.last?'Last listed episode':''].filter(Boolean).join(', '))+'</p>'+
 (g.error?'<button id="guide-retry" class="secondary-action wide">Try again</button>':'')+rowHTML+'</div>';
 for(const b of body.querySelectorAll('[data-season]'))b.onclick=()=>{g.advance=false;void fetchGuide(g,Number(b.dataset.season));};
 for(const b of body.querySelectorAll('[data-episode]'))b.onclick=()=>selectGuideEpisode(g,g.rows.find(e=>e.number===Number(b.dataset.episode)));
 if($('#guide-next'))$('#guide-next').onclick=()=>selectGuideEpisode(g,next);
 if($('#guide-retry'))$('#guide-retry').onclick=()=>fetchGuide(g,g.season,true);
 loadCatalogPosters();
 body.scrollTop=old?scroll:0;
 const strip=$('#episode-seasons'),tab=strip.querySelector('[aria-pressed=true]');
 strip.scrollLeft=rail;
 if(tab){const d=tab.getBoundingClientRect(),r=strip.getBoundingClientRect();if(d.right>r.right||d.left<r.left)strip.scrollLeft+=d.left-r.left-(r.width-d.width)/2;}
 if(old&&focus)document.getElementById(focus)?.focus({preventScroll:true});
 if(!g.loading&&!g.error&&g.season===g.anchor&&!g.next&&g.last&&scroll===0){
  const row=document.getElementById('episode-row-'+g.number);
  if(row&&row.getBoundingClientRect().bottom>body.getBoundingClientRect().bottom)row.scrollIntoView({block:'nearest'});
 }
}
sheet.addEventListener('close',()=>{guide=null;});
