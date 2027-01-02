const CACHE='switkobo-shell-6f01f8be0c55';
const ASSETS=["/","/index.html","/style.css","/screens.css","/screens.js","/receiver.js","/receiver.html","/vendor/hls.light.min.js","/app.js","/pwa.js","/updates.js","/cast.js","/movies.js","/library.js","/usage.js","/cinema.js","/trailer.js","/pickers.js","/subtitles.js","/icon.svg","/manifest.webmanifest","/qr-reader.js","/qr-worker.js","/vendor/jsQR.js","/app-version.json","/icons/arrow-left.svg","/icons/bell.svg","/icons/camera.svg","/icons/check.svg","/icons/chevron-down.svg","/icons/chevron-left.svg","/icons/chevron-right.svg","/icons/chevron-up.svg","/icons/cinema-arrow-left.svg","/icons/cinema-arrow-right.svg","/icons/cinema-arrow-up.svg","/icons/cinema-back-ten.svg","/icons/cinema-bookmark-active.svg","/icons/cinema-bookmark.svg","/icons/cinema-captions.svg","/icons/cinema-cast.svg","/icons/cinema-check.svg","/icons/cinema-chevron-down.svg","/icons/cinema-chevron-left.svg","/icons/cinema-chevron-right.svg","/icons/cinema-discover-active.svg","/icons/cinema-discover.svg","/icons/cinema-external-link.svg","/icons/cinema-film.svg","/icons/cinema-forward-ten.svg","/icons/cinema-history-active.svg","/icons/cinema-history.svg","/icons/cinema-horizon.svg","/icons/cinema-list.svg","/icons/cinema-minus.svg","/icons/cinema-moon.svg","/icons/cinema-next.svg","/icons/cinema-pause.svg","/icons/cinema-play.svg","/icons/cinema-plus.svg","/icons/cinema-quality.svg","/icons/cinema-refresh-cw.svg","/icons/cinema-remote.svg","/icons/cinema-rotate-ccw.svg","/icons/cinema-save.svg","/icons/cinema-saved.svg","/icons/cinema-search-active.svg","/icons/cinema-search.svg","/icons/cinema-series.svg","/icons/cinema-server.svg","/icons/cinema-services-active.svg","/icons/cinema-services.svg","/icons/cinema-skip.svg","/icons/cinema-star.svg","/icons/cinema-stop.svg","/icons/cinema-trash.svg","/icons/cinema-tv.svg","/icons/cinema-upload.svg","/icons/cinema-usage-active.svg","/icons/cinema-usage.svg","/icons/cinema-volume-x.svg","/icons/cinema-x.svg","/icons/corner-up-left.svg","/icons/external-link.svg","/icons/film.svg","/icons/grid-2x2.svg","/icons/hand.svg","/icons/house.svg","/icons/image.svg","/icons/joystick.svg","/icons/keyboard.svg","/icons/mic.svg","/icons/minus.svg","/icons/panels-top-left.svg","/icons/pause.svg","/icons/phone.svg","/icons/play.svg","/icons/plus.svg","/icons/power.svg","/icons/refresh-cw.svg","/icons/rewind.svg","/icons/rotate-ccw.svg","/icons/rotate-cw.svg","/icons/scan-qr-code.svg","/icons/search.svg","/icons/settings.svg","/icons/sliders-horizontal.svg","/icons/star.svg","/icons/tv.svg","/icons/volume-x.svg","/icons/wifi-off.svg","/icons/wifi.svg","/icons/x.svg","/brands/disneyplus.svg","/brands/netflix.svg","/brands/primevideo.svg","/brands/tmdb.svg","/brands/youtube-dark.svg","/brands/youtube.svg","/app-icons/tv-remote-192.png","/app-icons/tv-remote-512.png","/app-icons/tv-remote-apple-180.png","/app-icons/tv-remote-favicon-32.png","/app-icons/tv-remote-maskable-192.png","/app-icons/tv-remote-maskable-512.png","/fonts/barlow-condensed.woff2","/fonts/dm-sans.woff2","/fonts/manrope.woff2","/stick.js","/stick-controller.js","/volume.js","/notifications.js","/youtube.js"];
const ALLOWED=new Set(ASSETS);
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)));
});
self.addEventListener('message',event=>{
 if(event.data?.type==='APPLY_UPDATE')event.waitUntil(self.skipWaiting());
 if(event.data?.type==='GET_BUILD')event.ports[0]?.postMessage({version:CACHE.replace('switkobo-shell-','')});
});
self.addEventListener('activate',event=>{
 event.waitUntil(caches.keys().then(names=>Promise.all(names.filter(name=>name.startsWith('switkobo-shell-')&&name!==CACHE).map(name=>caches.delete(name)))).then(()=>self.clients.claim()));
});
const titleID=/^[1-9]\d{0,9}$/,titleSource=/^[a-z]{2,16}$/;
const plainText=(value,max)=>typeof value==='string'?value.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,max):'';
const part=(n,max)=>Number.isInteger(n)&&n>0&&n<=max;
self.addEventListener('push',event=>{
 let data=null;try{data=event.data?.json();}catch{}
 const update=data?.kind==='update'&&/^[a-f0-9]{12}$/.test(data.version||'');
 // Only the series name and episode come from the payload, as bounded plain text. Links are built here.
 const series=data?.kind==='episode'&&titleID.test(data.id||'')&&titleSource.test(data.source||'')&&part(data.season,999)&&part(data.episode,9999)?plainText(data.title,120):'';
 if(series){
  const name=plainText(data.name,120);
  event.waitUntil(self.registration.showNotification(series,{
   body:'New episode: season '+data.season+', episode '+data.episode+(name?', '+name:''),
   icon:'/app-icons/tv-remote-192.png',tag:'tv-remote-episode-'+data.id,renotify:false,
   data:{kind:'episode',id:data.id,source:data.source}
  }));
  return;
 }
 event.waitUntil(self.registration.showNotification(update?'TV Remote update available':'TV Remote',{
  body:update?'Open the app on your home network to download and install the update.':data?.kind==='test'?'Notifications are working on this device.':'Open TV Remote to see what is new.',
  icon:'/app-icons/tv-remote-192.png',tag:update?'tv-remote-update':'tv-remote-test',renotify:false,
  data:{kind:update?'update':'test',...(update?{version:data.version}:{})}
 }));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const data=event.notification.data,title=data?.kind==='episode'&&titleID.test(data.id||'')&&titleSource.test(data.source||'')?{id:data.id,source:data.source}:null;
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const existing=windows.find(client=>{const u=new URL(client.url);return u.origin===self.location.origin&&['/','/index.html'].includes(u.pathname);});
  if(existing){await existing.focus();existing.postMessage(title?{type:'OPEN_CINEMA_TITLE',...title}:{type:'CHECK_APP_UPDATE'});return;}
  await self.clients.openWindow(new URL(title?'/#title='+title.source+'-tv-'+title.id:'/',self.location.origin).href);
 })());
});
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 // Control requests and credentials must always reach the helper, never the cache.
 if(request.method!=='GET'||url.origin!==self.location.origin||(url.pathname.startsWith('/api/')||url.pathname==='/app-version.json')||request.headers.has('Authorization'))return;
 const navigation=request.mode==='navigate';
 if(navigation&&!['/','/index.html'].includes(url.pathname))return;
 if(url.search||(!navigation&&!ALLOWED.has(url.pathname)))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE),key=navigation?'/index.html':url.pathname;
  const cached=await cache.match(key);if(cached)return cached;
  try{const response=await fetch(request);if(response.ok&&response.type==='basic')await cache.put(key,response.clone());return response;}catch{return Response.error();}
 })());
});
