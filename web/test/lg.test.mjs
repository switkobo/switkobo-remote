import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {LGTV} from '../lg-tv.mjs';
import {TVRemote} from '../tv-router.mjs';
import {lgRegistration,lgKey,lgSocketURL,lgAppID} from '../lg-protocol.mjs';
import {profile} from '../protocol.mjs';
import {parseLGDescription,inspectLG,findLGRenderer,tvDescriptionURL} from '../renderer.mjs';
import {TVPlayer} from '../cast.mjs';

const address='192.168.0.40',certificate='a'.repeat(64);
const description=`<root><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><friendlyName>LG LM63 &amp; TV</friendlyName><manufacturer>LG Electronics</manufacturer><modelName>32LM6300</modelName><serviceList><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/upnp/control/AVTransport1</controlURL></service></serviceList></device></root>`;
const turn=()=>new Promise(resolve=>setTimeout(resolve,0));
function fixture(t,{saved=false,inputUrl,deniedUri}={}){
 const store={data:{profile:{brand:'lg',address,name:'LG LM63',mac:'02:00:00:00:00:01'},autoReconnect:false,
  pairing:saved?{brand:'lg',address,certificate,token:'fixture-client-key',port:3001}:null},update(value){Object.assign(this.data,value);}};
 const sockets=[];
 class Socket extends EventEmitter{
  constructor(url){super();this.url=String(url);this.sent=[];this.bufferedAmount=0;this.testCertificate=certificate;this.readyState=0;this.focus=0;this.selections=[];}
  send(raw,done=()=>{}){
   this.sent.push(raw);done();
   if(raw==='type:button\nname:RIGHT\n\n')this.focus++;
   if(raw==='type:button\nname:ENTER\n\n')this.selections.push(this.focus);
   if(raw==='type:click\n\n')this.selections.push(0);
   if(!raw.startsWith('{'))return;
   const message=JSON.parse(raw);if(message.type!=='request')return;
   let payload={returnValue:true};
   if(message.uri.endsWith('getPointerInputSocket'))payload.socketPath=inputUrl||`${this.url.startsWith('wss')?'wss':'ws'}://${address}:${this.url.startsWith('wss')?3001:3000}/resources/fixture`;
   if(message.uri.endsWith('listApps'))payload.apps=[{id:'youtube.leanback.v4',title:'YouTube'},{id:'netflix',title:'Netflix'}];
   if(message.uri.endsWith('getMute'))payload.mute=false;
   if(message.uri===deniedUri)payload.returnValue=false;
   queueMicrotask(()=>this.emit('message',JSON.stringify({id:message.id,type:'response',payload})));
  }
  open(){this.readyState=1;this.emit('open');}
  terminate(){this.readyState=3;this.emit('close');}
  ping(){this.emit('pong');}
  register(){this.emit('message',JSON.stringify({id:'register',type:'registered',payload:{'client-key':'fixture-client-key'}}));}
 }
 const tv=new LGTV(store,{socketFactory:url=>{const socket=new Socket(url);sockets.push(socket);if(socket.url.includes('/resources/'))queueMicrotask(()=>socket.open());return socket;},requestTimeout:200,pairingTimeout:1000});
 t.after(()=>tv.disconnect());return {store,tv,sockets};
}
async function paired(t,options){const result=fixture(t,options);result.tv.connect();result.sockets[0].open();result.sockets[0].register();await turn();return result;}

test('LG registration requests navigation and text permissions without embedded credentials',()=>{
 const register=lgRegistration();assert.equal(register.type,'register');assert.equal(register.payload.pairingType,'PROMPT');
 assert.ok(register.payload.manifest.permissions.includes('CONTROL_INPUT_TEXT'));assert.ok(register.payload.manifest.permissions.includes('CONTROL_MOUSE_AND_KEYBOARD'));
 assert.equal(register.payload['client-key'],undefined);assert.equal(lgRegistration('fixture-client-key').payload['client-key'],'fixture-client-key');
});
test('LG pairing saves its key only after approval and never exposes it in state',async t=>{
 const {store,tv,sockets}=fixture(t);tv.connect();sockets[0].open();assert.equal(store.data.pairing,null);
 await assert.rejects(tv.key('KEY_UP'),/Connect/);sockets[0].register();await turn();
 assert.equal(tv.state,'connected');assert.equal(store.data.pairing.brand,'lg');assert.equal(store.data.pairing.certificate,certificate);
 assert.doesNotMatch(JSON.stringify(tv.snapshot()),/fixture-client-key|aaaaaaaaaaaaaaaa/);
});
test('saved LG pairing reuses its client key and secure transport',async t=>{
 const {tv,sockets}=fixture(t,{saved:true});tv.connect();sockets[0].open();
 assert.match(sockets[0].url,/^wss:/);assert.equal(JSON.parse(sockets[0].sent[0]).payload['client-key'],'fixture-client-key');
});
test('LG navigation, selection, volume, mute and text use LG commands',async t=>{
 const {tv,sockets}=await paired(t);
 await tv.key('KEY_RIGHT');await tv.key('KEY_ENTER');await tv.key('KEY_RETURN');await tv.key('KEY_VOLUP');await tv.key('KEY_MUTE');await tv.text('Beyoncé & jazz');
 const pointer=sockets.find(s=>s.url.includes('/resources/'));assert.deepEqual(pointer.sent,['type:button\nname:RIGHT\n\n','type:button\nname:ENTER\n\n','type:button\nname:BACK\n\n']);assert.deepEqual(pointer.selections,[1]);
 const requests=sockets[0].sent.map(raw=>JSON.parse(raw));assert.ok(requests.some(r=>r.uri==='ssap://audio/volumeUp'));
 assert.equal(Object.hasOwn(requests.find(r=>r.uri==='ssap://audio/volumeUp'),'payload'),false);
 assert.equal(requests.find(r=>r.uri==='ssap://audio/setMute').payload.mute,true);
 assert.equal(requests.find(r=>r.uri?.endsWith('/insertText')).payload.text,'Beyoncé & jazz');
});
test('LG app discovery and featured shortcuts use LG IDs',async t=>{
 const {tv,sockets}=await paired(t);assert.equal(tv.apps[0].appID,'youtube.leanback.v4');
 await tv.launch({name:'YouTube',appID:'111299001912',deepLink:true});
 assert.equal(JSON.parse(sockets[0].sent.at(-1)).payload.id,'youtube.leanback.v4');assert.equal(lgAppID({name:'Prime Video',appID:'samsung'}),'amazon');
});
test('LG rejects unsupported buttons and reported command failures',async t=>{
 const {tv}=await paired(t,{deniedUri:'ssap://audio/volumeUp'});await assert.rejects(tv.key('KEY_VOLUP'),/rejected/);await assert.rejects(tv.key('KEY_UNKNOWN'),/supported/);
});
test('LG input sockets cannot leave the selected TV or downgrade TLS',()=>{
 assert.match(String(lgSocketURL(`wss://${address}:3001/resources/test`,address,true)),/resources/);
 for(const url of [`wss://192.168.0.41:3001/resources/test`,`ws://${address}:3000/resources/test`,`wss://${address}:8002/resources/test`,`wss://user:pass@${address}:3001/resources/test`,`wss://${address}:3001/other`,`wss://${address}:3001/resources/test?token=x`])assert.throws(()=>lgSocketURL(url,address,true));
 assert.throws(()=>lgKey('KEY_UNKNOWN'));
});
test('a forged LG input endpoint is never opened',async t=>{
 const {tv,sockets}=await paired(t,{inputUrl:'wss://example.com:3001/resources/test'});
 await assert.rejects(tv.key('KEY_UP'),/outside/);assert.equal(sockets.length,1);
});
test('fresh LG falls back only on an unavailable TLS port, never on a changed certificate',async t=>{
 const a=fixture(t);a.tv.connect();a.sockets[0].emit('error',Object.assign(new Error('unavailable'),{code:'ECONNREFUSED'}));
 assert.equal(a.sockets.length,2);assert.match(a.sockets[1].url,/^ws:/);assert.equal(a.store.data.pairing,null);
 const b=fixture(t,{saved:true});b.tv.connect();b.sockets[0].emit('error',Object.assign(new Error('changed'),{code:'CERT_CHANGED'}));
 assert.equal(b.sockets.length,1);assert.match(b.tv.message,/certificate changed/);
});
test('denied LG approval does not save a key or automatically retry',t=>{
 const {tv,store,sockets}=fixture(t);tv.connect();sockets[0].emit('message',JSON.stringify({id:'register',type:'error',error:'denied'}));
 assert.equal(store.data.pairing,null);assert.equal(tv.state,'disconnected');assert.match(tv.message,/declined/);
});
test('reconnect preference changes leave an established LG connection intact',async t=>{
 const {tv,sockets}=await paired(t,{saved:true});
 tv.automatic=true;tv.configureReconnect(false);assert.equal(tv.state,'connected');
 tv.configureReconnect(true);assert.equal(sockets.length,2);assert.equal(tv.state,'connected');
});
test('overlapping LG mute taps observe the result of the preceding command',async t=>{
 const {tv,sockets}=await paired(t);
 await Promise.all([tv.key('KEY_MUTE'),tv.key('KEY_MUTE')]);
 const commands=sockets[0].sent.map(raw=>JSON.parse(raw)).filter(r=>r.uri?.startsWith('ssap://audio/'));
 assert.deepEqual(commands.map(r=>r.uri),['ssap://audio/getMute','ssap://audio/setMute','ssap://audio/getMute','ssap://audio/setMute']);
});
test('LG profile routing preserves old Samsung defaults and separates brands',()=>{
 const old=profile({name:'Samsung',address,mac:''});assert.equal(old.brand,undefined);
 const lg=profile({name:'LG',address,mac:'',brand:'lg'});assert.equal(lg.brand,'lg');assert.throws(()=>profile({...lg,brand:'other'}));
 const store={data:{profile:old}},remote=new TVRemote(store);assert.equal(remote.adapter().constructor.name,'SamsungTV');
 store.data.profile=lg;assert.equal(remote.adapter().constructor.name,'LGTV');remote.disconnect();
});
test('LG description parsing binds playback to the responder and rejects entities',()=>{
 const location=`http://${address}:1234/root.xml`,info=parseLGDescription(description,address,location);
 assert.equal(info.profile,undefined);assert.equal(info.brand,'lg');assert.equal(info.name,'LG LM63 & TV');assert.equal(info.renderer,`http://${address}:1234/upnp/control/AVTransport1`);
 assert.equal(parseLGDescription(description.replace('/upnp/control/AVTransport1','http://example.com/steal'),address,location).renderer,'');
 assert.equal(parseLGDescription('<!DOCTYPE root>'+description,address,location),null);
 assert.equal(parseLGDescription(description.replace('LG Electronics','Other'),address,location),null);
 assert.equal(tvDescriptionURL('http://127.0.0.1/root.xml',address),null);
});
test('LG device inspection never fetches arbitrary LOCATION URLs',async()=>{
 let count=0;const fetcher=async()=>{count++;return new Response(description);};
 assert.equal(await inspectLG(address,'https://example.com/root.xml',{fetcher}),null);assert.equal(count,0);
 assert.equal((await inspectLG(address,`http://${address}:1234/root.xml`,{fetcher})).brand,'lg');assert.equal(count,1);
});
test('LG playback resolves one TV-specific DLNA endpoint and reuses it',async()=>{
 let discoveries=0;const targets=[];const endpoint=`http://${address}:1234/upnp/control/AVTransport1`;
 const player=new TVPlayer(address,{brand:'lg',rendererDiscovery:async()=>{discoveries++;return endpoint;},fetcher:async url=>{targets.push(url);return new Response('<response/>');}});
 await player.soap('Play',{Speed:1});await player.soap('Pause');assert.deepEqual(targets,[endpoint,endpoint]);assert.equal(discoveries,1);
 const forged=new TVPlayer(address,{brand:'lg',rendererDiscovery:async()=> 'http://example.com/steal'});await assert.rejects(forged.soap('Play'),/invalid video receiver/);
});
test('LG renderer discovery accepts only the selected TV’s SSDP response',async()=>{
 class Socket extends EventEmitter {bind(_port,ready){queueMicrotask(ready);}setMulticastTTL(){}close(){this.closed=true;}send(){queueMicrotask(()=>{
  this.emit('message',Buffer.from(`HTTP/1.1 200 OK\r\nLOCATION: http://${address}:1234/root.xml\r\n`),{address:'192.168.0.41'});
  this.emit('message',Buffer.from(`HTTP/1.1 200 OK\r\nLOCATION: http://${address}:1234/root.xml\r\n`),{address});
 });}}
 let reads=0;const socket=new Socket();const endpoint=await findLGRenderer(address,{socketFactory:()=>socket,probe:async()=>{reads++;return {renderer:`http://${address}:1234/control`};}});
 assert.equal(reads,1);assert.equal(endpoint,`http://${address}:1234/control`);assert.ok(socket.closed);
});

for(const brand of ['samsung','lg'])test(brand+' foreground retry respects reconnect settings and throttles repeated returns',()=>{
 const store={data:{profile:{brand,address},pairing:{brand,address,certificate,token:'fixture-client-key'},autoReconnect:false}};
 const remote=new TVRemote(store),tv=remote.adapter(),attempts=[];
 tv.connect=options=>attempts.push(options);
 tv[brand==='lg'?'wanted':'connectionWanted']=true;
 tv.state='reconnecting';remote.retryNow();
 store.data.autoReconnect=true;
 tv.state='connected';remote.retryNow();
 assert.deepEqual(attempts,[]);
 tv.state='reconnecting';remote.retryNow();remote.retryNow();
 assert.deepEqual(attempts,[{automatic:true}]);
});
