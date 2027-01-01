import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHelper,Store} from '../server.mjs';
import {CastManager} from '../cast.mjs';
import {VideoUploads} from '../video-uploads.mjs';
import {directBrowserStream} from '../browser-direct.mjs';
import {createServer} from 'node:http';

async function listen(t,server){
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 return 'http://127.0.0.1:'+server.address().port;
}

test('TV, laptop and phone have independent controls and uploads with one deployment guard',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'remote-sessions-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const store=new Store(dir),cast=new CastManager({store});
 const uploads=new VideoUploads(dir);
 const helper=createHelper({store,cast,uploads,addresses:[],tv:{snapshot:()=>({state:'connected'})}});
 const url=await listen(t,helper.server);
 helper.hosts.add(new URL(url).host);
 const client={'X-Playback-Client':'a'.repeat(32)};
 async function api(route,headers={},data,status=200){
   const response=await fetch(url+'/api/'+route,{headers:{Authorization:'Bearer '+store.data.accessKey,'Content-Type':'application/json',...headers},
     method:data?'POST':'GET',body:JSON.stringify(data)});
   const result=await response.json();
   assert.equal(response.status,status,result.error);return result;
 }
 const laptop=cast.screens.register('127.0.0.1');
 const paired=await api('screen/pair',client,{code:laptop.code});
 const local=await api('screen/local',client,{});
 const a={...client,'X-Playback-Screen':paired.id};
 const b={'X-Playback-Screen':local.id,'X-Screen-Secret':local.secret};
 assert.deepEqual((await api('state',client)).screens,[paired]);
 assert.deepEqual((await api('state')).screens,[]);
 await api('state',{'X-Playback-Screen':paired.id},undefined,409);
 await api('state',{...b,'X-Screen-Secret':'wrong'},undefined,409);
 for(const [name,headers] of [['TV',{}],['laptop',a],['phone',b]]){
   await api('state',headers);
   const id=headers['X-Playback-Screen'];
   const manager=cast.sessions.players.get(id||'tv');
   manager.player=cast.screens.entries.get(id);
   Object.assign(manager.data,{state:'playing',title:name,id:name});
   manager.token='test-'+name;
   assert.equal(cast.sessions.media(manager.token),manager);
 }
 await api('screen/move',a,{id:'laptop'},409);
 await api('cast/control',b,{id:'TV',action:'stop'},409);
 await api('screen/volume',a,{id:'laptop',key:'MUTE'});
 assert.equal(cast.screens.entries.get(paired.id).muted,true);
 assert.equal(cast.screens.entries.get(local.id).muted,false);
 for(const [name,headers] of [['TV',{}],['phone',b],['laptop',a]]){
   const result=await api('state',headers);
   if(name==='phone'){
     assert.equal((await api('state')).cast.busy,true);
     assert.ok(!(await api('state',{'X-Playback-Screen':'tv'})).cast.busy);
   }
   assert.equal(result.cast.title,name);
   assert.equal(result.playbackActive,true);
   assert.equal(result.cast.state,'playing');
   await api('cast/control',headers,{id:name,action:'stop'});
 }
 assert.equal((await api('state')).playbackActive,false);
 const files=await Promise.all([a,b].map(h=>api('video/begin',h,{size:100000})));
 assert.notEqual(files[0].id,files[1].id);
 await api('video/cancel',a,{id:files[0].id});
 await api('video/cancel',b,{id:files[1].id});
 cast.screens.entries.get(local.id).seen-=91000;
 await api('state');
 assert.equal(cast.sessions.players.has(local.id),false);
});

test('direct HLS only serves indexed segments, omits upstream credentials and skips separate audio',async t=>{
 const source={playlist:{format:'mp4',init:'private-init',segments:[{url:'skip',duration:4},{url:'private-url',duration:4.1}]},read:async key=>Buffer.from(key)};
 const stream=directBrowserStream(source,1);
 const base=await listen(t,createServer((req,res)=>stream.serve(req.url.slice(1),res,req)));
 const manifest=await (await fetch(base+'/index.m3u8')).text();
 assert.doesNotMatch(manifest,/private|skip/);
 assert.match(manifest,/#EXT-X-TARGETDURATION:5/);
 assert.equal(await (await fetch(base+'/init.mp4')).text(),'private-init');
 assert.equal(await (await fetch(base+'/0.m4s')).text(),'private-url');
 assert.equal((await fetch(base+'/1.m4s')).status,404);
 assert.equal(directBrowserStream({...source,audioPlaylist:{}},0),null);
 stream.close();
 assert.equal((await fetch(base+'/0.m4s')).status,410);
});

test('browser decode failure retries once through the converter at the current position',async()=>{
 const manager=new CastManager();
 manager.player={browser:true,status:async()=>({transport:'ERROR'})};
 manager.browserStream={direct:true};
 Object.assign(manager.data,{state:'playing',position:37,subtitle:'off'});
 let attempts=0,failures=0;
 manager.loadAt=async position=>{attempts++;assert.equal(position,37);assert.equal(manager.forceRemux,true);};
 manager.finish=async()=>{failures++;};
 await manager.refresh();
 assert.equal(attempts,1);assert.equal(failures,0);
 await manager.refresh();
 assert.equal(attempts,1);assert.equal(failures,1);
});

test('browser MP4 requests support partial reads without leaking paths',async t=>{
 const file=new URL(import.meta.url);
 const stream=directBrowserStream({localFile:file,fileSize:20,avc:true},0);
 const base=await listen(t,createServer((req,res)=>stream.serve(req.url.slice(1),res,req)));
 const response=await fetch(base+'/video.mp4',{headers:{Range:'bytes=0-5'}});
 assert.equal(response.status,206);
 assert.equal(response.headers.get('content-range'),'bytes 0-5/20');
 assert.equal(await response.text(),'import');
 assert.equal((await fetch(base+'/video.mp4',{headers:{Range:'bytes=25-'}})).status,416);
 assert.equal((await fetch(base+'/other.mp4')).status,404);
 stream.close();
});

test('only opted-in receivers get allowlisted, unsigned media paths',async t=>{
 const origin='https://cdn.4movie.sbs';
 const source={directCandidate:true,read:async()=>{throw Error('unexpected relay')},
   playlist:{format:'mp4',init:origin+'/init.mp4',segments:[{url:origin+'/a.m4s',duration:6}]}};
 const stream=directBrowserStream(source,0,true);
 assert.equal(stream.upstream,true);
 const url=await listen(t,createServer((req,res)=>stream.serve(req.url.slice(1),res,req)));
 const text=await (await fetch(url+'/direct.m3u8')).text();
 assert.ok(text.includes(origin+'/a.m4s')&&text.includes(origin+'/init.mp4'));
 assert.equal((await fetch(url+'/0.m4s')).status,404);
 assert.equal(stream.mediaBytes,0);
 assert.equal(directBrowserStream(source,0).upstream,false);
 for(const unsafe of [origin+'.example/a',origin+'/a?token=private',origin+'/../a',origin+'/a#key',origin+'/a\n#EXT-X-KEY', 'http://127.0.0.1/path']){
   source.playlist.segments[0].url=unsafe;
   assert.equal(directBrowserStream(source,0,true).upstream,false);
 }
 stream.close();
});
test('direct error or stall retries locally before conversion and preserves the position',async()=>{
 for(const transport of ['ERROR','TRANSITIONING']){
   const m=new CastManager();
   m.player={browser:true,status:async()=>({transport})};
   m.browserStream={direct:true,upstream:true};
   m.directWaiting=Date.now()-14000;
   Object.assign(m.data,{state:'playing',position:21,subtitle:'off'});
   const attempts=[];
   m.loadAt=async position=>attempts.push([position,m.forceRelay,!!m.forceRemux]);
   await m.refresh();
   m.player.status=async()=>({transport:'ERROR'});
   m.browserStream.upstream=false;
   await m.refresh();
   assert.deepEqual(attempts,[[21,true,false],[21,true,true]]);
 }
});
