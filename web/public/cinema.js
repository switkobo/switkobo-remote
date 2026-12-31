'use strict';
// Cinema shares the remote snapshot and action queue. Switching views only
// changes the phone UI, never the TV transport.
(()=>{
 const body=$('#sheet-body'),mini=$('#cinema-mini'),back=$('#cinema-back');
 let resume=null,underPlayer=null,gesture=null;
 function remember(){
   return {screen:castScreen,title:$('#sheet-title').textContent,session:snapshot?.cast?.id,scroll:body.scrollTop,
     rows:[...body.querySelectorAll('.movie-results')].map(row=>row.scrollLeft),
     guide:castScreen==='episodes'?guide:null};
 }
 window.restoreCinemaScroll=state=>{
   const restore=()=>{
     if(!sheet.open||sheetKind!=='cast'||castScreen!==state.screen)return;
     body.scrollTop=state.scroll;
     body.querySelectorAll('.movie-results').forEach((row,i)=>row.scrollLeft=state.rows[i]||0);
   };
   restore();requestAnimationFrame(restore);
 };
 window.cinemaResume=()=>{
   const state=resume;resume=null;
   if(!state||state.session!==snapshot?.cast?.id&&activeCast())return;
   if(state.guide)guide=state.guide;
   if(state.screen==='subtitles'||state.screen==='player'&&!activeCast())return;
   return state;
 };
 const topBar=sheet.querySelector('.sheet-top');
 function chooseProfile(){
  if(viewerBusy||catalogUI.startBusy)return;
  underPlayer=null;castScreen='catalog';castSheetSignature='';
  catalogUI.mode='search';catalogUI.signature='';libraryUI.confirm=null;
  viewerReturn='browse';libraryUI.page='profiles';profileStep('choose');
 };
 const hint=$('#cinema-drag-tip');
 const hintKey='cinema-header-demo-v2';
 let learned=storage.get(hintKey)==='1',timer,drag=null;
 function finishDemo(){
  clearTimeout(timer);
  hint.hidden=true;
  sheetPanel.classList.remove('teaching-pull','pull-paused');
  if(!learned){learned=true;storage.set(hintKey,'1');}
 }
 function syncDemo(eligible){
  if(!eligible){
   if(!hint.hidden)finishDemo();
   return;
  }
  if(learned||!hint.hidden||drag||document.hidden||sheet.dataset.closing)return;
  hint.hidden=false;
  sheetPanel.classList.add('teaching-pull');
  timer=setTimeout(finishDemo,motionPreference.matches?4800:2700);
 }
 function takeOver(e){
  if(hint.hidden)return;
  if(e.type==='pointerdown'){
   // Freeze the hit target until the browser has dispatched the tap.
   if(topBar.contains(e.target)&&!e.target.closest('button,select,input'))return;
   sheetPanel.classList.add('pull-paused');
   return;
  }
  finishDemo();
 }
 sheet.addEventListener('pointerdown',takeOver,true);
 sheet.addEventListener('click',takeOver,true);
 sheet.addEventListener('pointercancel',takeOver,true);
 sheet.addEventListener('keydown',takeOver,true);
 sheet.addEventListener('wheel',takeOver,{passive:true});
 motionPreference.addEventListener('change',()=>{if(!hint.hidden)finishDemo();});
 topBar.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||sheetKind!=='cast'||!personalCinema()||e.target.closest('button,select,input')||sheet.dataset.closing)return;
  let offset=0;
  if(!hint.hidden){
   const transform=getComputedStyle(sheetPanel).transform;
   if(transform!=='none')offset=new DOMMatrixReadOnly(transform).m42;
   finishDemo();
   if(offset)sheetPanel.style.transform=transform;
  }
  drag={y:e.clientY,id:e.pointerId,offset};topBar.setPointerCapture(e.pointerId);
 });
 topBar.addEventListener('pointermove',e=>{
  if(e.pointerId!==drag?.id||motionPreference.matches)return;
  const d=Math.max(0,Math.min(100,drag.offset+(e.clientY-drag.y)*.45));
  sheetPanel.style.transform='translateY('+d+'px) scale('+(1-d/1600)+')';
 });
 function release(e){
  if(e.pointerId!==drag?.id)return;
  const distance=e.clientY-drag.y;drag=null;
  const previous=sheetPanel.style.transform;sheetPanel.style.transform='';
  if(e.type==='pointerup'&&distance>78){finishDemo();$('#close-sheet').click();}
  else if(previous&&!motionPreference.matches)sheetPanel.animate([{transform:previous},{transform:'none'}],{duration:180,easing:'ease-out'});
 }
 for(const event of ['pointerup','pointercancel','lostpointercapture'])topBar.addEventListener(event,release);
 window.foldCinema=()=>{
  if(!personalCinema()||motionPreference.matches||document.hidden||!sheetPanel.animate)return;
  const r=$('#play-on-tv').getBoundingClientRect(),p=sheetPanel.getBoundingClientRect();
  if(!r.height||r.top<p.top||r.bottom>p.bottom)return;
  const clip='inset('+(r.top-p.top)+'px '+Math.max(0,p.right-r.right)+'px '+(p.bottom-r.bottom)+'px '+Math.max(0,r.left-p.left)+'px round 20px)';
  return sheetPanel.animate([
   {clipPath:'inset(0px round 0px)',opacity:1},
   {clipPath:clip,opacity:0}
  ],{duration:330,easing:'cubic-bezier(.32,.05,.18,1)',fill:'forwards'});
 };
 sheet.addEventListener('close',()=>{if(!hint.hidden)finishDemo();drag=null;sheetPanel.style.transform='';});
 function syncHeader(page){
  const detail=page==='catalog'&&catalogUI.mode==='detail';
  const player=page==='player'&&!!$('.cast-playing');
  const replace=page==='catalog'&&catalogUI.mode==='replace';
  const episodePage=page==='episodes'||(page==='catalog'&&libraryUI.page==='entry'&&catalogUI.mode==='search'&&!libraryUI.confirm);
  const mode=personalCinema()&&(detail||player||episodePage||replace);
  sheet.classList.toggle('immersive',mode);
  if(!mode)return;
  if(replace||$('.cast-playing.is-opening')||$('#recovery-copy'))return;
  updateViewerButton(true);
  $('#viewer-picker').onclick=chooseProfile;
 }
 $('#close-sheet').addEventListener('click',()=>{
  if(sheetKind==='cast'){resume=remember();window.settleMovieTabs();}
 },true);
 sheet.addEventListener('close',()=>{
   mini.hidden=true;
   if(!sheet.open){
     sheet.classList.remove('personal','immersive');
     delete sheet.dataset.cinema;
   }
 });
 function showPlayer(){
   underPlayer=sheet.open?remember():null;
   if(!sheet.open){resume=null;openCast(true);return;}
   castScreen='player';castSheetSignature='';window.renderCast();body.scrollTop=0;
 }
 $('#remote-playing').onclick=showPlayer;
 $('#mini-open').onclick=showPlayer;
 $('#mini-toggle').onclick=event=>{
   if(!activeCast())return;
   void castCommand({action:snapshot.cast.state==='paused'?'play':'pause'},event.currentTarget);
 };
 function collapse(){
   const target=underPlayer;underPlayer=null;
   if(!target||target.session!==snapshot.cast.id){window.browseMovies();return;}
   castScreen=target.screen;castSheetSignature='';catalogUI.signature='';delete body.dataset.librarySignature;
   window.renderCast();window.restoreCinemaScroll(target);
 }
 // Both the header and swipe use the same destination and confirmation guards.
 function backAction(){
   const home=finding?'Search':'Browse';
   if(castScreen==='subtitles')return window.subtitleBackAction();
   if(castScreen==='episodes'&&guide){
     const to=guide.origin==='preview'?'title':guide.origin==='history'?'saved title':activeCast()?'Now playing':home;
     return {label:'Back to '+to,run:guideBack};
   }
   if(castScreen==='player'){
     if($('.cast-playing')?.classList.contains('is-opening'))return;
     return {label:'Back to '+(underPlayer?.title||home),run:collapse};
   }
   if(castScreen==='link')return {label:'Back to '+home,disabled:!!deviceTransfer,run:()=>{
     cancelTransfer();
     castScreen='catalog';castSheetSignature='';window.renderCast();
   }};
   if(catalogUI.mode==='replace')return {label:'Keep watching',run:()=>$('#movie-keep')?.click()};
   if(catalogUI.mode==='detail'){
     const to=libraryUI.page==='history'?'History':libraryUI.page==='entry'?'saved title':libraryUI.page==='discover'?'Services':libraryUI.page==='mine'?'My list':home;
     return {label:'Back to '+to,run:catalogBack};
   }
   if(libraryUI.page==='profiles'&&personalCinema()&&needsProfile()&&profileMode==='choose')return;
   if(libraryUI.page==='profiles')return personalCinema()?{label:'Back',disabled:viewerBusy,run:profileBack}:{label:'Back',disabled:viewerBusy,run:()=>switchLibraryView(viewerReturn,{focus:false})};
   if(libraryUI.confirm)return {label:'Cancel',disabled:libraryUI.manageBusy,run:()=>$('#library-cancel')?.click()};
   if(libraryUI.page==='entry'){
     const to=libraryUI.entryReturn?.page==='search'?home:libraryUI.entryReturn?.page==='mine'?'My list':'History';
     return {label:'Back to '+to,disabled:libraryUI.manageBusy,run:backFromSavedTitle};
   }
   if(personalCinema()&&libraryUI.page==='usage')return {label:'Back to profiles',run:()=>$('#viewer-picker').click()};
   if(personalCinema()&&finding&&libraryUI.page==='search')return {label:'Back to Cinema',run:()=>switchLibraryView('browse')};
   if(libraryUI.page==='discover'&&!personalCinema())return {label:'Back to Browse',run:()=>switchLibraryView('browse')};
 }
 function goBack(){
   const action=backAction();
   if(!action||action.disabled)return;
   action.run();
   if(sheet.open&&back.hidden&&document.activeElement===back)$('#sheet-title').focus({preventScroll:true});
 }
 back.onclick=goBack;
 body.addEventListener('touchstart',e=>{
   gesture=null;
   if(back.hidden||sheetKind!=='cast'||e.touches.length!==1||e.target.closest('input,select,textarea,button,[role="slider"],.movie-results,[contenteditable]'))return;
   const t=e.touches[0];
   if(t.clientX>innerWidth*.45||t.clientX<16)return;
   gesture={id:t.identifier,x:t.clientX,y:t.clientY,screen:castScreen,start:performance.now()};
 },{passive:true});
 body.addEventListener('touchmove',e=>{
   const g=gesture,t=e.touches[0];if(!g)return;
   if(e.touches.length!==1||Math.abs(t.clientY-g.y)>34||t.clientX<g.x-8){gesture=null;return;}
   if(t.clientX-g.x>14&&e.cancelable){e.preventDefault();e.stopPropagation();}
 },{passive:false});
 body.addEventListener('touchcancel',()=>gesture=null);
 body.addEventListener('touchend',e=>{
   const g=gesture;gesture=null;if(!g||back.hidden||g.screen!==castScreen)return;
   const t=e.changedTouches[0];
   if(g.id===t.identifier&&t.clientX-g.x>64&&Math.abs(t.clientY-g.y)<34&&performance.now()-g.start<900){
     if(e.cancelable)e.preventDefault();e.stopPropagation();goBack();
   }
 },{passive:false});
 function search(){
   if(finding||libraryUI.page!=='search')return;
   finding=true;window.renderCast();
 }
 body.addEventListener('focusin',e=>{if(e.target.id==='movie-search')search();});
 body.addEventListener('submit',e=>{if(e.target.id==='movie-search-form')search();},true);
 function renderMini(c){
   mini.hidden=libraryUI.page==='profiles'||!activeCast()||castScreen!=='catalog'||catalogUI.mode==='replace'||!!libraryUI.confirm;
   if(mini.hidden)return;
   const item=playingItem(c),paused=c.state==='paused',ready=paused||c.state==='playing';
   const key=item?.poster&&item.id&&item.source?catalogKey(item):'';
   const art=$('#mini-art');
   if(art.dataset.key!==key){
     art.dataset.key=key;
     art.innerHTML='<img class="poster-fallback" src="/icons/cinema-film.svg" alt="">';
     if(key){art.dataset.posterKey=key;window.loadCatalogPosters?.(art);}else delete art.dataset.posterKey;
   }
   $('#mini-open strong').textContent=item?.title||c.title||'Now playing';
   $('#mini-open small').textContent=!helperOnline?'Reconnecting':c.refill?'Buffering video…':!ready?c.message||'Preparing video…':
      (paused?'Paused':'Playing')+' at '+castTime(c.position);
   const toggle=$('#mini-toggle');
   toggle.disabled=!helperOnline||!ready||c.busy||!!castPendingAction;
   toggle.setAttribute('aria-label',paused?'Resume playback':'Pause playback');
   const icon=paused?'play':'pause';
   if(toggle.dataset.icon!==icon){toggle.dataset.icon=icon;toggle.firstElementChild.src='/icons/cinema-'+icon+'.svg';}
   mini.querySelector('progress').value=c.duration?c.position/c.duration:0;
 }
 $('#cinema-find').onclick=()=>switchLibraryView('search');
 const base=window.renderCast;
 window.renderCast=function(){
   base();
   if(!sheet.open||sheetKind!=='cast'){titleTrailer.dispose();return;}
   const root=castScreen==='catalog'&&catalogUI.mode==='search'&&!libraryUI.confirm&&libraryUI.page!=='entry';
   const page=root?cinemaPage():castScreen;
   const changed=sheet.dataset.cinema!==page||sheet.classList.contains('personal')!==personalCinema();
   sheet.dataset.cinema=page;
   const action=backAction();
   back.hidden=!action;
   back.disabled=!!action?.disabled;
   if(action)back.setAttribute('aria-label',action.label);
   const label=tvEnabled()?snapshot.profile?.name||'TV connected':'TV disconnected';
   const state=$('#cinema-status');
   if(state.textContent!==label)state.textContent=label;
   if(root&&libraryUI.page==='search'){
     const title=finding?'Search':personalCinema()?'Cinema':'Browse';
     if($('#sheet-title').textContent!==title)$('#sheet-title').textContent=title;
   }
   updateViewerButton(root&&libraryUI.page!=='profiles');
   const personal=personalCinema();
   sheet.classList.toggle('personal',personal);
   if(changed)syncBrowserTheme();
   $('#cinema-find').hidden=!personal||!root||['search','profiles','usage'].includes(page);
   if(personal&&root&&['browse','discover','mine','history'].includes(page)){
    const title={browse:'Cinema',discover:'Services',mine:'My list',history:'History'}[page];
    if($('#sheet-title').textContent!==title)$('#sheet-title').textContent=title;
   }
   syncDemo(personal&&page==='browse'&&root);
   syncHeader(page);
   if(personalCinema()&&page==='catalog'&&catalogUI.mode==='detail')titleTrailer.sync($('.movie-preview'),catalogUI.selected);
   else titleTrailer.dispose();
   renderMini(snapshot?.cast||{});
 };
})();
