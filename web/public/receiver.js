// Both the laptop and the in-app player use a per-screen credential.
function startReceiver(local=false){
 const root=document.createElement(local?'dialog':'main');
 root.id='receiver';
 root.innerHTML=`<video playsinline preload="auto"></video>
 <section><img src="/icons/cinema-cast.svg" alt=""><h1>Connect this screen</h1>
 <p></p><strong></strong><button type="button" hidden>Play video</button></section>
 <div class="screen-tools"><button type="button" class="screen-toggle">Pause</button>
 <span></span><button type="button" class="screen-full">Full screen</button>
 <button type="button" class="screen-close">${local?'Controls':'Disconnect'}</button></div>`;
 document.body.append(root);
 const find=s=>root.querySelector(s),video=find('video'),panel=find('section'),button=find('section button');
 let seekRev=-1,offset=0,credentials,url=null,rev=-1,hls,failed=false,paused=false,closed=false,sleep,blocked=false,starting=false;
 // Chromium advertises native HLS as "maybe" but can lose the demuxer on resume.
 const nativeHLS=!!video.canPlayType('application/vnd.apple.mpegurl')&&
   (!window.MediaSource||/Apple/.test(navigator.vendor));
 const post=async(path,data)=>{
   const res=await fetch('/api/screen/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(6000)});
   if(res.status===410)return null;
   if(!res.ok)throw Error('Connection unavailable');
   return res.json();
 };
 const show=(title,detail='',code='',play=false)=>{
   panel.hidden=false;find('h1').textContent=title;find('p').textContent=detail;
   find('strong').textContent=code;button.hidden=!play;
 };
 const wake=()=>{root.classList.add('awake');clearTimeout(sleep);sleep=setTimeout(()=>root.classList.remove('awake'),3000);};
 function clear(){
   video.onloadedmetadata=null;offset=0;hls?.destroy();hls=null;video.pause();video.removeAttribute('src');video.load();url=null;
   root.classList.remove('showing');if(local&&root.open)root.close();
 }
 async function play(){
   const current=url;
   if(!current||paused)return;
   try{await video.play();}catch(e){
     if(url!==current||paused||e.name==='AbortError')return;
     if(e.name==='NotAllowedError'){blocked=true;show('Ready to play',find('.screen-tools span').textContent,'',true);}
     else failed=true;
   }
 }
 function load(next){
   clear();url=next.url;failed=false;blocked=false;starting=true;
   if(!url)return;
   if(local&&!root.open)root.showModal();
   root.classList.add('showing');wake();
   find('.screen-tools span').textContent=next.title;
   show('Opening video',next.title);
   video.crossOrigin='anonymous';
   if(url.endsWith('/video.mp4')){
     offset=next.offset||0;seekRev=next.seek?.rev??-1;
     video.onloadedmetadata=()=>{if(offset||next.seek)video.currentTime=next.seek?.position??offset;play();};
     video.src=url;
   }else if(nativeHLS){
     video.src=url;play();
   }else if(window.Hls?.isSupported()){
     hls=new Hls({enableWorker:false,liveSyncDurationCount:5,liveMaxLatencyDurationCount:Infinity,initialLiveManifestSize:1,startPosition:0,backBufferLength:15,maxBufferLength:22});
     const current=hls;
     hls.on(Hls.Events.ERROR,(_,data)=>{if(hls===current&&data.fatal)failed=true;});
     hls.on(Hls.Events.MANIFEST_PARSED,play);hls.loadSource(url);hls.attachMedia(video);
   }else failed=true;
 }
 video.onplaying=()=>{starting=blocked=false;panel.hidden=true;find('.screen-toggle').textContent='Pause';};
 video.onpause=()=>{find('.screen-toggle').textContent='Play';};
 video.onerror=()=>{if(url&&video.error)failed=true;};
 button.onclick=()=>{paused=false;play();};
 find('.screen-toggle').onclick=()=>{if(video.paused){paused=false;play();}else video.pause();wake();};
 find('.screen-full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if(root.requestFullscreen)await root.requestFullscreen();else video.webkitEnterFullscreen();}catch{video.webkitEnterFullscreen?.();}};
 function stop(){closed=true;clear();root.remove();}
 find('.screen-close').onclick=()=>{if(local)root.close();else{sessionStorage.removeItem('receiver');stop();location.reload();}};
 root.onpointermove=root.onpointerdown=wake;
 root.onfocusin=wake;
 if(!local)document.onkeydown=e=>{if(e.code==='Space'&&url&&e.target===document.body){e.preventDefault();find('.screen-toggle').click();}};
 function state(){return failed?'error':video.ended?'ended':blocked?'paused':starting?'waiting':video.paused?'paused':video.readyState<2?'waiting':'playing';}
 async function sync(){
   if(closed)return;
   try{
     const next=await post('sync',{...credentials,direct:true,url,rev,time:Math.max(0,video.currentTime-offset),state:state()});
     if(closed)return;
     if(!next){
       if(local){stop();return;}
       sessionStorage.removeItem('receiver');clear();return register();
     }
     // Volume and mute are independent of transport revisions. A volume
     // update must never replay a command or wake a locally paused video.
     if(Number.isFinite(next.volume)&&Math.abs(video.volume-next.volume)>0.0001){
       try{video.volume=next.volume;}catch{}
     }
     if(typeof next.muted==='boolean'&&video.muted!==next.muted)video.muted=next.muted;
     if(next.rev!==rev||url!==next.url){
       rev=next.rev;paused=next.paused;
       if(next.url!==url)load(next);
       else if(url){
         if(next.seek&&next.seek.rev!==seekRev){
           seekRev=next.seek.rev;offset=0;video.currentTime=next.seek.position;
         }
         if(paused)video.pause();else if(video.paused)play();
       }
     }
     if(!url&&!local){
       if(next.paired)show('Ready to play','Choose a title in Cinema on your phone.');
       else show('Connect this screen','In TV Remote, tap the device name, then Connect a laptop.',credentials.code);
     }else if(failed)show('Video unavailable','Try a different quality in Cinema.');
   }catch{if(!url)show('Reconnecting','Keep both devices on the same Wi-Fi.');}
   if(!closed)setTimeout(sync,url?300:local?1400:1000);
 }
 async function register(){
   if(local){
     if(!window.Hls&&!nativeHLS)await new Promise((resolve,reject)=>{
       const script=document.createElement('script');script.src='/vendor/hls.light.min.js';script.onload=resolve;script.onerror=()=>reject(Error('Could not load the browser player.'));document.head.append(script);
     });
     credentials=await request('screen/local',{});
   }
   else{
     try{
       credentials=JSON.parse(sessionStorage.getItem('receiver'))||await post('register',{name:'Laptop '+(localStorage.screenName||=String(Math.floor(100+Math.random()*900)))});
       sessionStorage.setItem('receiver',JSON.stringify(credentials));
     }catch{show('Could not connect','Check your Wi-Fi. Retrying…');setTimeout(register,5000);return;}
   }
   void sync();return credentials;
 }
 return {ready:register(),stop,open:()=>{if(url&&!root.open)root.showModal();wake();},get closed(){return closed;}};
}
if(document.body.hasAttribute('data-receiver'))startReceiver();
