let localPlayer=null;
const localName=/iPhone|Android.*Mobile/.test(navigator.userAgent)?'This phone':'This device';
function playbackEnabled(){return destination?helperOnline:tvEnabled();}
function screenName(){return destination?.name||snapshot?.profile?.name||'TV';}
function screenAction(){return destination?destination.secret?'Play here':'Play on laptop':'Play on TV';}
function localVideo(){return localPlayer&&!localPlayer.closed&&snapshot?.cast?.screen?.id===destination?.id&&destination?.secret&&activeCast();}
function screenError(error){
 const msg=$('#screen-error');
 if(msg)msg.textContent=error.message;else notify(error.message,{error:true});
}
async function selectScreen(next,dismiss=true){
 const state=await request('state',undefined,new AbortController(),cinemaViewer,next);
 if(polling){polling.abort();polling=false;}
 destination=next;
 $('#send-video').textContent=screenAction();
 if(dismiss&&sheet.open&&sheetKind==='connection')sheet.close();
 saveSnapshot(state);
 if(dismiss)notify('Selected '+screenName());
}
function screenRow(name,detail,id,icon){
 const node=document.createElement('div');
 node.innerHTML=tvChoice({name},detail,id);
 const b=node.firstElementChild;
 b.querySelector('img').src='/icons/'+icon+'.svg';
 return b;
}
function addScreens(){
 const list=$('#other-screens');
 const current=activeCast()?snapshot.cast.screen?.id:destination?.id;
 const prompt='Play here';
 const row=(name,label,id,icon,click)=>{
   const b=screenRow(name,label,id,icon);
   b.onclick=async()=>{
     if(list.inert)return;
     list.inert=true;
     try{await click();}catch(err){screenError(err);}finally{list.inert=false;}
   };
   list.append(b);
 };
 row(localName,localVideo()?'Return to video':destination?.secret?'Selected':prompt,'play-here','phone',async()=>{
   if(localVideo()){sheet.close();localPlayer.open();return;}
   await selectScreen(await thisDevice());
 });
 for(const s of snapshot?.screens||[])row(s.name,s.id===current?'Selected':prompt,'laptop-'+s.id,'cinema-tv',()=>selectScreen(s));
 row('Connect a laptop','Use a pairing code','link-laptop','cinema-cast',pairLaptop);
}
function pairLaptop(){
 connectionContent('Connect a laptop',`<form id="pair-form">
 <p>Open this address in your laptop browser on the same Wi-Fi.</p>
 <strong></strong>
 <label for="pair-code">Code shown on the laptop</label>
 <input id="pair-code" inputmode="numeric" autocomplete="off" placeholder="6-digit code" pattern="[0-9]{6}" required maxlength="6">
 <p role="status" id="screen-error"></p><button class="primary wide">Connect laptop</button>
 <button type="button" class="text-action wide" id="pair-back">Back to devices</button></form>`,'connection',2);
 const receiver=new URL('/receiver',location.origin);
 // Keep a numeric fallback for networks where local names are blocked.
 if(snapshot?.installation?.localName==='switkobo.local'&&receiver.protocol==='http:'){
   receiver.hostname='switkobo.local';
   if(receiver.origin!==location.origin){
     const fallback=document.createElement('p');
     fallback.className='help';
     fallback.textContent='If that doesn’t open, try '+location.origin+'/receiver';
     $('#pair-form strong').after(fallback);
   }
 }
 $('#pair-form strong').textContent=receiver.href;
 $('#pair-back').onclick=showTVPicker;
 $('#pair-form').onsubmit=async event=>{
   event.preventDefault();const b=$('#pair-form button');b.disabled=true;
   try{const s=await request('screen/pair',{code:$('#pair-code').value.trim()});if(b.isConnected)await selectScreen(s);}
   catch(err){screenError(err);}finally{b.disabled=false;}
 };
}
async function screenPayload(data){
 if(!destination)return data;
 if(destination.secret&&localPlayer?.closed){
   localPlayer=startReceiver(true);destination={...await localPlayer.ready,name:localName};
 }
 return {...data,screen:destination.id,screenSecret:destination.secret};
}
const welcomeCinema=document.createElement('button');
welcomeCinema.type='button';welcomeCinema.id='welcome-cinema';welcomeCinema.textContent='Open Cinema';
welcomeCinema.onclick=()=>openCast();
$('#welcome').append(welcomeCinema);

async function thisDevice(){
 if(!localPlayer||localPlayer.closed)localPlayer=startReceiver(true);
 const player=localPlayer;
 try{return {...await player.ready,name:localName};}
 catch(err){player.stop();throw err;}
}

let switchingScreen=false;
function cinemaScreenPicker(row,cast){
 if(nativePlayback||!row||!snapshot)return;
 let box=row.querySelector('.cinema-output');
 if(!box){
   box=document.createElement('span');
   box.className='cinema-output';
   const select=document.createElement('select');
   select.setAttribute('aria-label','Playback screen');
   box.append(select);
   row.insertBefore(box,row.querySelector('#cast-stop'));
   select.onchange=async()=>{
     if(switchingScreen||select.disabled)return;
     const key=select.value,id=snapshot.cast.id,source=destination;
     switchingScreen=true;
     inFlight++;
     select.disabled=true;
     try{
       const next=key==='here'?await thisDevice():key==='tv'?null:snapshot.screens?.find(s=>s.id===key);
       if(next===undefined)throw Error('That screen is no longer available.');
       if(source!==destination||snapshot.cast.id!==id)throw Error('Playback changed. Choose a screen again.');
       await request('screen/move',{id,screen:next?.id,screenSecret:next?.secret});
       await selectScreen(next);
     }catch(err){screenError(err);}
     finally{switchingScreen=false;inFlight--;window.renderCast();}

   };
 }
 const select=box.querySelector('select');
 const selected=destination?.secret?'here':destination?.id||'tv';
 const choices=[[snapshot.profile?.name||'TV','tv',!tvEnabled()],[localName,'here']];
 for(const s of snapshot.screens||[])choices.push([s.name,s.id]);
 if(!choices.some(([,id])=>id===selected))choices.push([screenName(),selected,true]);
 const signature=JSON.stringify(choices);
 if(box.dataset.options!==signature){
   box.dataset.options=signature;
   select.replaceChildren(...choices.map(([name,id,offline])=>{
     const option=new Option(name+(offline?' (offline)':''),id);
     option.disabled=!!offline;
     return option;
   }));
 }
 select.value=selected;
 select.disabled=switchingScreen||!helperOnline||cast.busy||!!castPendingAction||!['playing','paused'].includes(cast.state);
 box.title='Playback screen · '+screenName();
 window.refreshPickers?.();
}
