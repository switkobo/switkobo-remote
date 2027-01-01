import WebSocket from 'ws';
import {tvAgent} from './tv.mjs';
import {RemoteError,localAddress,shortcut} from './protocol.mjs';
import {sendWake} from './wake.mjs';
import {lgRegistration,lgSocketURL,lgKey,lgApps,lgAppID} from './lg-protocol.mjs';

export class LGTV{
 constructor(store,{socketFactory=(url,options)=>new WebSocket(url,options),wakeTransport=sendWake,
  pairingTimeout=30000,requestTimeout=6000,reconnectDelays=[1500,3000,5000,10000,20000,30000]}={}){
  Object.assign(this,{store,socketFactory,wakeTransport,pairingTimeout,requestTimeout,reconnectDelays});
  this.state='disconnected';this.message='';this.apps=[];this.appStatus='unknown';this.loadingApps=false;
  this.keyboardActive=false;this.generation=0;this.pending=new Map();this.nextId=0;this.retryCount=0;this.controlTail=Promise.resolve();this.controlQueue=0;
 }
 snapshot(){return {state:this.state,message:this.message,apps:this.apps,appStatus:this.appStatus,
  loadingApps:this.loadingApps,keyboardActive:this.keyboardActive,reconnectAt:this.reconnectAt||null};}
 saved(){const pair=this.store.data.pairing;return pair?.brand==='lg'&&pair.address===this.store.data.profile?.address?pair:null;}
 hasSavedPairing(){return Boolean(this.saved()?.token);}
 cancelRetry(){clearTimeout(this.retry);this.reconnectAt=null;}
 closeTransport(message=''){
  this.generation++;clearTimeout(this.deadline);clearInterval(this.heartbeat);clearTimeout(this.pongDeadline);
  this.inputOpening=null;this.pointer?.terminate();this.pointer=null;this.socket?.terminate();this.socket=null;
  this.agent?.destroy();this.agent=null;this.pointerAgent?.destroy();this.pointerAgent=null;
  for(const call of this.pending.values()){clearTimeout(call.timer);call.reject(new RemoteError('The TV connection changed. Try again after reconnecting.',409));}
  this.pending.clear();this.controlTail=Promise.resolve();this.controlQueue=0;this.state='disconnected';this.message=message;this.loadingApps=false;this.keyboardActive=false;
 }
 disconnect(message=''){this.pinMismatch=false;this.wanted=false;this.cancelRetry();this.closeTransport(message);}
 retryNow(){
  if(this.state!=='reconnecting'||!this.wanted||!this.hasSavedPairing()||this.store.data.autoReconnect===false)return;
  const now=Date.now();
  if(now<this.fastUntil)return;
  this.fastUntil=now+16000;
  this.connect({automatic:true});
 }
 resume(){if(this.store.data.autoReconnect!==false&&this.hasSavedPairing())this.connect({automatic:true});}
 configureReconnect(enabled){if(!enabled){this.cancelRetry();if(this.state==='reconnecting'||(this.state==='connecting'&&this.automatic))this.disconnect();}else if(!['connected','connecting'].includes(this.state))this.resume();}
 fail(message,retry=false){
  this.closeTransport(message);
  if(retry&&this.wanted&&this.hasSavedPairing()&&this.store.data.autoReconnect!==false){
   const delay=this.reconnectDelays[Math.min(this.retryCount++,this.reconnectDelays.length-1)];
   this.state='reconnecting';this.reconnectAt=Date.now()+delay;this.retry=setTimeout(()=>this.connect({automatic:true}),delay);
  }
 }
 connect({automatic=false}={}){
  const tv=this.store.data.profile;if(!tv)throw new RemoteError('Choose a TV first.');localAddress(tv.address);
  this.pinMismatch=false;this.cancelRetry();this.closeTransport();this.wanted=true;this.automatic=automatic;if(!automatic)this.retryCount=0;
  this.apps=[];this.appStatus='unknown';const saved=this.saved();this.open(saved?.port!==3000,saved);
 }
 open(secure,saved){
  const address=this.store.data.profile.address,generation=this.generation;this.secure=secure;this.state='connecting';
  this.message=saved?'Connecting to your LG TV…':'Select Yes or Allow on your LG TV.';
  let opened=false,fingerprint;const port=secure?3001:3000;
  this.agent=secure?tvAgent(address,saved?.certificate,value=>{fingerprint=value;},undefined,port):null;
  const socket=this.socketFactory(`${secure?'wss':'ws'}://${address}:${port}`,{
   ...(this.agent?{agent:this.agent}:{}),followRedirects:false,maxPayload:1048576,handshakeTimeout:6000});
  this.socket=socket;
  this.deadline=setTimeout(()=>{if(generation===this.generation)this.fail('LG pairing timed out. Turn on the TV, enable LG Connect Apps, and select Yes or Allow.',Boolean(saved));},this.pairingTimeout);
  socket.on('open',()=>{if(generation!==this.generation)return;opened=true;socket.send(JSON.stringify(lgRegistration(saved?.token)));});
  socket.on('message',raw=>{
   if(generation!==this.generation)return;let event;try{event=JSON.parse(raw.toString());}catch{return;}
   if(event.type==='registered'&&this.state==='connecting'){
    const key=event.payload?.['client-key'],certificate=fingerprint||socket.testCertificate;
    if(typeof key!=='string'||!key||key.length>4096||(secure&&!certificate)){this.fail('LG returned an invalid pairing. Connect again.');return;}
    try{this.store.update({pairing:{brand:'lg',address,token:key,port,certificate:secure?certificate:''}});}catch{this.fail('Couldn’t save the LG pairing on this PC.');return;}
    this.fingerprint=certificate;clearTimeout(this.deadline);this.retryCount=0;this.state='connected';this.message='';
    this.heartbeat=setInterval(()=>{
     if(this.pongDeadline)return;this.pongDeadline=setTimeout(()=>{if(generation===this.generation)this.fail('LG stopped responding.',true);},5000);
     try{socket.ping();}catch{this.fail('LG connection lost.',true);}
    },12000);
    void this.fetchApps().catch(()=>{});void this.input().catch(()=>{});
   }else if(event.id==='register'&&event.type==='error')this.fail('LG declined pairing. Enable LG Connect Apps, reconnect and approve this remote on the TV.');
   else{
    const call=this.pending.get(event.id);if(!call)return;
    this.pending.delete(event.id);clearTimeout(call.timer);
    if(event.type==='error'||event.payload?.returnValue===false)call.reject(new RemoteError('LG rejected this action. It may not be available on the current TV screen.',502));
    else if(event.type==='response')call.resolve(event.payload||{});
    else call.reject(new RemoteError('LG returned an unexpected response.',502));
   }
  });
  socket.on('pong',()=>{if(generation===this.generation){clearTimeout(this.pongDeadline);this.pongDeadline=null;}});
  socket.on('error',error=>{
   if(generation!==this.generation)return;
   // Legacy webOS may expose only port 3000. Never downgrade an established TLS pairing.
   if(secure&&!saved&&!opened&&['ECONNREFUSED','ETIMEDOUT'].includes(error.code)){
    this.closeTransport();this.open(false,null);return;
   }
   this.pinMismatch=error.code==='CERT_CHANGED';
   this.fail(error.code==='CERT_CHANGED'?'LG certificate changed. Verify the TV before forgetting its pairing.':'Couldn’t reach LG. Check power, Wi-Fi and LG Connect Apps.',error.code!=='CERT_CHANGED');
  });
  socket.on('close',()=>{if(generation===this.generation)this.fail('LG connection closed.',true);});
 }
 request(uri,payload){
  if(this.state!=='connected'||!this.socket)return Promise.reject(new RemoteError('Connect to LG before using its controls.',409));
  if(this.pending.size>=12||this.socket.bufferedAmount>16384)return Promise.reject(new RemoteError('The TV is busy. Try again shortly.',429));
  const id=String(++this.nextId),socket=this.socket;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{this.pending.delete(id);reject(new RemoteError('LG did not confirm the action. Check the TV before trying again.',504));},this.requestTimeout);
   this.pending.set(id,{resolve,reject,timer});
   socket.send(JSON.stringify({id,type:'request',uri,payload}),error=>{if(error&&this.pending.has(id)){this.pending.delete(id);clearTimeout(timer);reject(new RemoteError('Couldn’t send the LG command.',502));}});
  });
 }
 async input(){
  if(this.pointer?.readyState===WebSocket.OPEN)return this.pointer;if(this.inputOpening)return this.inputOpening;
  const generation=this.generation,address=this.store.data.profile.address;
  const opening=(async()=>{
   const response=await this.request('ssap://com.webos.service.networkinput/getPointerInputSocket');
   if(generation!==this.generation)throw new RemoteError('TV connection changed.',409);
   const url=lgSocketURL(response.socketPath,address,this.secure);
   this.pointerAgent=this.secure?tvAgent(address,this.fingerprint,()=>{},undefined,3001):null;
   return new Promise((resolve,reject)=>{
    const pointer=this.socketFactory(url,{...(this.pointerAgent?{agent:this.pointerAgent}:{}),followRedirects:false,maxPayload:65536,handshakeTimeout:6000});
    this.pointer=pointer;const timer=setTimeout(()=>{pointer.terminate();reject(new RemoteError('LG navigation did not connect. Try again.',504));},this.requestTimeout);
    const fail=()=>{clearTimeout(timer);if(this.pointer===pointer)this.pointer=null;reject(new RemoteError('LG navigation connection closed. Try again.',502));};
    pointer.once('open',()=>{clearTimeout(timer);if(generation!==this.generation){pointer.terminate();reject(new RemoteError('TV connection changed.',409));}else resolve(pointer);});
    pointer.on('error',fail);pointer.on('close',fail);
   });
  })();this.inputOpening=opening;
  try{return await opening;}finally{if(this.inputOpening===opening)this.inputOpening=null;}
 }
 async key(key){
  lgKey(key);
  if(this.state!=='connected')return Promise.reject(new RemoteError('Connect to LG before using its controls.',409));
  if(this.controlQueue>=8)return Promise.reject(new RemoteError('The TV is busy. Release the control and try again.',429));
  const generation=this.generation;this.controlQueue++;
  const task=this.controlTail.catch(()=>{}).then(()=>{
   if(generation!==this.generation)throw new RemoteError('The TV connection changed. Try again after reconnecting.',409);
   return this.keyCommand(key);
  }).finally(()=>{if(generation===this.generation)this.controlQueue--;});this.controlTail=task;return task;
 }
 async keyCommand(key){
  const command=lgKey(key);
  if(command.mute){const status=await this.request('ssap://audio/getMute');if(typeof status.mute!=='boolean')throw new RemoteError('LG did not return its mute state.',502);await this.request('ssap://audio/setMute',{mute:!status.mute});}
  else if(command.uri)await this.request(command.uri);
  else{const pointer=await this.input();await new Promise((resolve,reject)=>pointer.send(command.button,error=>error?reject(new RemoteError('LG navigation could not be sent.',502)):resolve()));}
 }
 async text(text){if(typeof text!=='string'||!text.trim()||text.length>2000)throw new RemoteError('Enter between 1 and 2,000 characters.');await this.request('ssap://com.webos.service.ime/insertText',{text,replace:0});}
 async launch(input){const app=shortcut(input),known=this.apps.find(item=>item.appID===app.appID)||this.apps.find(item=>item.name.toLowerCase()===app.name.toLowerCase()),id=known?.appID||lgAppID(app);await this.request('ssap://system.launcher/launch',{id});return {appID:id,verified:true,message:'LG confirmed the app launch request.'};}
 async fetchApps(){
  if(this.loadingApps)return;this.loadingApps=true;this.appStatus='loading';const generation=this.generation;
  try{const result=await this.request('ssap://com.webos.applicationManager/listApps');if(generation!==this.generation)return;this.apps=lgApps(result);this.appStatus=this.apps.length?'available':'unavailable';}
  catch(error){if(generation===this.generation)this.appStatus='unavailable';throw error;}
  finally{if(generation===this.generation)this.loadingApps=false;}
 }
 async wake(){await this.wakeTransport(this.store.data.profile);if(this.hasSavedPairing()&&this.state!=='connected')this.connect();}
}
