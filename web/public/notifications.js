'use strict';
(()=>{
 const row=$('#update-notifications');if(!row)return;
 const intentKey='remote-update-notifications',pendingKey='remote-push-cleanup';
 let registration=null,config=null,subscription=null,id=null,busy=false,loading=false,error='',feedback='',episodes=false,wanted=null,opening=false;
 const ios=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 const installed=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
 function limitation(){
  if(!isSecureContext)return 'Use the secure app address from your PC’s connection page to enable notifications.';
  if(ios()&&!installed())return 'On iPhone, open TV Remote from your Home Screen to enable notifications. In Safari, use Share → Add to Home Screen first.';
  if(!('Notification'in window)||!('PushManager'in window)||!navigator.serviceWorker)return 'This browser does not support app update notifications. The in-app Update prompt still works.';
  return '';
 }
 const open=()=>sheet.open&&sheetKind==='update-settings';
 function paint(){
  row.hidden=!(Number(snapshot?.notifications?.version)>=1);
  void openTitle();
  if(!open())return;
  const blocked=limitation(),denied=window.Notification?.permission==='denied',enabled=Boolean(subscription&&id);
  $('#update-notification-state').textContent=blocked?'Unavailable':denied?'Blocked':enabled?'On':loading?'Checking…':'Off';
  $('#update-notification-help').textContent=blocked||(denied?'Allow notifications for TV Remote in your device’s notification settings, then reopen the app.':!helperOnline?'Keep your PC awake and on the same network to change notification settings.':!(Number(snapshot?.notifications?.version)>=1)?'Restart the PC helper after watching to enable update notifications.':enabled?'You will receive an alert when a new app version is available.':'Notifications are optional. Updates will still appear inside the app.');
  const toggle=$('#toggle-update-notifications');toggle.textContent=busy?'Working…':enabled?'Turn off notifications':'Enable notifications';toggle.disabled=busy||loading||Boolean(blocked)||denied||!registration||!config||!helperOnline;
  const alerts=$('#toggle-episode-alerts');$('#episode-alerts-row').hidden=snapshot?.notifications?.episodes!==true;alerts.checked=enabled&&episodes;alerts.disabled=!enabled||busy||loading||!helperOnline;
  $('#test-update-notification').hidden=!enabled;$('#test-update-notification').disabled=busy||!helperOnline;
  const status=$('#update-notification-status');status.textContent=error||feedback;status.classList.toggle('is-error',Boolean(error));status.hidden=!status.textContent;
  $('#retry-update-notifications').hidden=!error||busy||Boolean(blocked);$('#retry-update-notifications').disabled=loading;
 }
 function publicKey(value){return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}
 function sameKey(sub,key){const saved=sub.options?.applicationServerKey,wanted=publicKey(key);return saved&&saved.byteLength===wanted.length&&new Uint8Array(saved).every((n,i)=>n===wanted[i]);}
 async function cleanup(){const pending=storage.get(pendingKey);if(!pending)return;await request('push/unsubscribe',{id:pending});storage.remove(pendingKey);}
 async function refresh(){
  if(loading||busy)return;error='';loading=true;paint();
  try{
   if(limitation())return;
   registration=await Promise.resolve(window.remoteUpdateRegistration);if(!registration)throw Error('Offline app support is not ready. Reopen the secure app and try again.');
   if(!registration.active){let timer;try{registration=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Offline app support is still loading. Try again shortly.')),8000);})]);}finally{clearTimeout(timer);}}
   subscription=await registration.pushManager.getSubscription();id=null;episodes=false;
   config=await request('push/config');await cleanup();
   if(subscription&&storage.get(intentKey)==='off'){if(!await subscription.unsubscribe())throw Error('Notifications could not be turned off. Try again.');subscription=null;}
   if(subscription&&Notification.permission==='granted'){
    if(!sameKey(subscription,config.publicKey))throw Error('The PC notification key changed. Turn notifications on again to reconnect this device.');
    const saved=await request('push/subscribe',{subscription:subscription.toJSON()});id=saved.id;episodes=saved.episodes===true;storage.set(intentKey,'on');
   }
  }catch(e){error=e.message;}finally{loading=false;paint();}
 }
 async function toggle(){
  if(busy||loading||limitation()||!config||!registration)return;
  busy=true;error='';feedback='';inFlight++;paint();
  try{
   if(subscription&&id){
    const oldId=id;storage.set(intentKey,'off');storage.set(pendingKey,oldId);
    if(!await subscription.unsubscribe())throw Error('Notifications could not be turned off. Try again.');
    subscription=null;id=null;episodes=false;
    try{await cleanup();feedback='Notifications are off on this device.';}catch{feedback='Notifications are off on this device. PC cleanup will finish when you reconnect.';}
   }else{
    // Request directly inside this trusted button action, before any network work.
    const permission=Notification.permission==='granted'?'granted':await Notification.requestPermission();
    if(permission!=='granted'){feedback=permission==='denied'?'Notifications were not allowed. You can change this in your device’s notification settings.':'Notifications were not enabled.';return;}
    const existing=await registration.pushManager.getSubscription();
    if(existing&&!sameKey(existing,config.publicKey)){if(!await existing.unsubscribe())throw Error('The old notification connection could not be removed. Try again.');subscription=null;}else subscription=existing;
    subscription??=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey(config.publicKey)});
    try{const result=await request('push/subscribe',{subscription:subscription.toJSON()});id=result.id;episodes=result.episodes===true;storage.set(intentKey,'on');feedback='Notifications are on for this device.';}
    catch(e){await subscription.unsubscribe().catch(()=>{});subscription=null;throw e;}
   }
  }catch(e){error=e.name==='NotAllowedError'?'Your device did not allow notifications. Check its notification settings and try again.':e.name==='AbortError'?'The browser could not connect to its push service. Check your internet connection and trusted certificate, then try again.':e.message;}
  finally{inFlight--;busy=false;paint();}
 }
 async function test(){
  if(busy||!id)return;busy=true;error='';feedback='';inFlight++;paint();
  try{await request('push/test',{id});feedback='Test accepted by the push service. Check your device’s notifications.';}
  catch(e){error=e.message;}finally{inFlight--;busy=false;paint();}
 }
 // The PC keeps this choice for each device and only sends new episode alerts to devices that turned it on.
 async function setEpisodes(){
  const wantedState=$('#toggle-episode-alerts').checked;if(busy||!id){paint();return;}
  busy=true;error='';feedback='';inFlight++;paint();
  try{episodes=(await request('push/preferences',{id,episodes:wantedState})).episodes===true;feedback=episodes?'New episode alerts are on for this device.':'New episode alerts are off for this device.';}
  catch(e){error=e.message;}finally{inFlight--;busy=false;paint();}
 }
 // A tapped new episode alert opens that series in Cinema.
 const titleLink=location.hash.match(/^#title=([a-z]{2,16})-tv-([1-9]\d{0,9})$/);
 if(titleLink){wanted={source:titleLink[1],id:titleLink[2]};history.replaceState(null,'',location.pathname);}
 async function openTitle(){
  if(!wanted||opening||!snapshot||!helperOnline)return;
  const target=wanted;wanted=null;
  if(!snapshot.catalog)return;
  if(sheet.open&&sheetKind!=='cast'){notify('A new episode is out. Open Cinema to find the series in My list.');return;}
  opening=true;
  try{
   if(!sheet.open)openCast();
   // A profile choice or a video that is playing stays in front.
   if(!sheet.open||sheetKind!=='cast'||needsProfile())return;
   if(castScreen!=='catalog'){notify('A new episode is out. Find the series in My list.');return;}
   let item=null;try{item=(await request('library')).watchlist?.find(m=>m.id===target.id&&m.type==='tv');}catch{}
   item??=await request('catalog/details',{id:target.id,source:target.source,type:'tv'});
   if(!sheet.open||sheetKind!=='cast'||castScreen!=='catalog')return;
   openPick({...item,source:item.source||target.source,type:'tv'});
  }catch(e){notify(e.message,{error:true});}finally{opening=false;}
 }
 navigator.serviceWorker?.addEventListener('message',event=>{
  const data=event.data;if(data?.type!=='OPEN_CINEMA_TITLE'||event.source?.scriptURL!==new URL('/service-worker.js',location.href).href||!/^[a-z]{2,16}$/.test(data.source||'')||!/^[1-9]\d{0,9}$/.test(data.id||''))return;
  wanted={source:data.source,id:data.id};void openTitle();
 });
 row.onclick=()=>{
  openSheet('update-settings','Notifications','<p class="sheet-intro">Get a notification when a new app version is available, even when TV Remote is closed.</p><div class="notification-device"><span>This device</span><strong id="update-notification-state">Checking…</strong></div><p id="update-notification-help" class="help"></p><div class="sheet-actions"><button id="toggle-update-notifications" class="primary wide" disabled>Enable notifications</button><button id="test-update-notification" class="secondary-action wide" hidden>Send test notification</button></div><label id="episode-alerts-row" class="switch-row notification-option" for="toggle-episode-alerts" hidden><span><strong>New episodes</strong><small>Get an alert when a series in My list has a new episode.</small></span><input id="toggle-episode-alerts" type="checkbox" role="switch" disabled></label><p id="update-notification-status" class="notification-status" role="status" hidden></p><button id="retry-update-notifications" class="catalog-back wide" hidden>Check again</button><p class="notification-offline-note">The app can open offline. TV control, search and streaming need your PC and network. Push notifications need internet, and the PC helper must be awake to send them.</p>');
  $('#toggle-update-notifications').onclick=toggle;$('#toggle-episode-alerts').onchange=setEpisodes;$('#test-update-notification').onclick=test;$('#retry-update-notifications').onclick=refresh;paint();void refresh();
 };
 window.renderUpdateNotifications=paint;
 paint();
 window.addEventListener('pageshow',()=>{if(open())void refresh();});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&(open()||storage.get(intentKey)==='on'||storage.get(pendingKey)))void refresh();});
 if(storage.get(intentKey)==='on'||storage.get(pendingKey))Promise.resolve(window.remoteUpdateRegistration).then(()=>void refresh());
})();
