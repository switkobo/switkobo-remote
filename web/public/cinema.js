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
 $('#cinema-remote').onclick=()=>{
   resume=remember();window.settleMovieTabs();requestClose();
 };
 sheet.addEventListener('close',()=>{
   mini.hidden=true;
 });
 function showPlayer(){
   underPlayer=sheet.open?remember():null;
   if(!sheet.open){resume=null;openCast();return;}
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
   if(castScreen==='link')return {label:'Back to '+home,run:()=>{
     castScreen='catalog';castSheetSignature='';window.renderCast();
   }};
   if(catalogUI.mode==='replace')return {label:'Keep watching',run:()=>$('#movie-keep')?.click()};
   if(catalogUI.mode==='detail'){
     const to=libraryUI.page==='entry'?'saved title':libraryUI.page==='discover'?'Discover':home;
     return {label:'Back to '+to,run:catalogBack};
   }
   if(libraryUI.confirm)return {label:'Cancel',disabled:libraryUI.manageBusy,run:()=>$('#library-cancel')?.click()};
   if(libraryUI.page==='entry'){
     const to=libraryUI.entryReturn?.page==='search'?home:'History';
     return {label:'Back to '+to,disabled:libraryUI.manageBusy,run:backFromSavedTitle};
   }
   if(libraryUI.page==='discover')return {label:'Back to Browse',run:()=>switchLibraryView('browse')};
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
   mini.hidden=!activeCast()||castScreen!=='catalog'||catalogUI.mode==='replace'||!!libraryUI.confirm;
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
 const base=window.renderCast;
 window.renderCast=function(){
   base();
   if(!sheet.open||sheetKind!=='cast')return;
   const root=castScreen==='catalog'&&catalogUI.mode==='search'&&!libraryUI.confirm&&libraryUI.page!=='entry';
   const page=root?cinemaPage():castScreen;
   sheet.dataset.cinema=page;
   const action=backAction();
   back.hidden=!action;
   back.disabled=!!action?.disabled;
   if(action)back.setAttribute('aria-label',action.label);
   const label=tvEnabled()?snapshot.profile?.name||'TV connected':'TV disconnected';
   const state=$('#cinema-status');
   state.classList.toggle('online',tvEnabled());
   state.title=label;state.lastElementChild.textContent=label;
   if(root&&libraryUI.page==='search'){
     const title=finding?'Search':'Browse';
     if($('#sheet-title').textContent!==title)$('#sheet-title').textContent=title;
   }
   renderMini(snapshot?.cast||{});
 };
})();
