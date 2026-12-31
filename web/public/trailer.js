'use strict';
// The embedded player is separate from TV playback and never receives a remote link.
const titleTrailer=(()=>{
 const origin='https://www.youtube-nocookie.com';
 let session;
 function dispose(){
  if(!session)return;
  session.stop();
  session.button.remove();
  session.observer.disconnect();
  session=null;
 }
 function sync(hero,item){
  const id=item?.source==='tmdb'&&item.trailer;
  if(!hero?.querySelector('.trailer-space')||typeof id!=='string'||!/^[-_a-zA-Z0-9]{11}$/.test(id)||hero.classList.contains('interrupted'))return dispose();
  if(session?.hero===hero&&session.id===id){
   if(catalogUI.resolveBusy||catalogUI.startBusy)session.stop();
   return;
  }
  dispose();
  const button=document.createElement('button');
  button.id='title-trailer';button.type='button';button.textContent='Watch trailer';
  $('#viewer-picker').before(button);
  let frame,timer,timeout,visible=false,attempted=false;
  function stop(){
   clearTimeout(timer);clearTimeout(timeout);
   frame?.remove();frame=null;
   hero.classList.remove('previewing');
   button.textContent='Watch trailer';
  }
  function play(manual){
   if(document.hidden||!sheet.open||!hero.isConnected||catalogUI.startBusy||catalogUI.resolveBusy)return;
   clearTimeout(timer);attempted=true;
   if(manual)$('#sheet-body').scrollTop=0;
   frame=document.createElement('iframe');
   frame.title=item.title+' trailer';
   frame.allow='autoplay; fullscreen; picture-in-picture';
   frame.referrerPolicy='origin';
   frame.className='trailer-player';
   const url=new URL('/embed/'+id,origin);
   url.search=new URLSearchParams({autoplay:1,mute:1,playsinline:1,enablejsapi:1,rel:0,origin:location.origin});
   frame.src=url.href;
   frame.onload=()=>{
    if(!frame)return;
    frame.contentWindow.postMessage(JSON.stringify({event:'listening',id:'trailer'}),origin);
    for(const name of ['onStateChange','onError','onAutoplayBlocked']){
     frame.contentWindow.postMessage(JSON.stringify({event:'command',func:'addEventListener',args:[name]}),origin);
    }
   };
   hero.classList.add('previewing');
   hero.querySelector('.trailer-space').append(frame);
   button.textContent='Close trailer';
   timeout=setTimeout(()=>{stop();button.textContent='Retry trailer';},15000);
  }
  function receive(data){
   if(!frame)return;
   if(data.event==='onError'){stop();button.textContent='Trailer unavailable';button.disabled=true;return;}
   if(data.event==='onReady'||data.event==='onAutoplayBlocked'||data.event==='initialDelivery'||data.event==='onStateChange')clearTimeout(timeout);
   if(data.info?.playerState===0||(data.event==='onStateChange'&&data.info===0))stop();
  }
  button.onclick=()=>frame?stop():play(true);
  const observer=new IntersectionObserver(entries=>{
   if(session?.hero!==hero)return;
   visible=entries.at(-1).intersectionRatio>=.65;
   if(!visible){stop();return;}
   if(attempted||document.hidden||navigator.connection?.saveData||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
   clearTimeout(timer);
   timer=setTimeout(()=>{if(visible&&!activeCast())play(false);},3000);
  },{root:$('#sheet-body'),threshold:[0,.65]});
  session={hero,id,button,observer,stop,receive,get source(){return frame?.contentWindow;}};
  observer.observe(hero);
 }
 window.addEventListener('message',event=>{
  if(!session||event.origin!==origin||!event.source||event.source!==session.source)return;
  let data;try{data=JSON.parse(event.data);}catch{return;}
  if(data?.event)session.receive(data);
 });
 document.addEventListener('visibilitychange',()=>{if(document.hidden)session?.stop();});
 window.addEventListener('pagehide',()=>session?.stop());
 sheet.addEventListener('close',dispose);
 return {sync,dispose};
})();
