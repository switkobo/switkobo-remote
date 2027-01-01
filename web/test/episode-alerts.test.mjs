import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createECDH,randomBytes} from 'node:crypto';
import {EpisodeAlerts,airedEpisode,latestAired,isNewer} from '../episode-alerts.mjs';import {UpdatePush} from '../push.mjs';import {Store,createHelper} from '../server.mjs';
const origin='https://192.168.0.2:48766',day=86400000,start=Date.parse('2026-03-10T12:00:00Z');
const row=(season,episode,date,name='')=>({season_number:season,episode_number:episode,air_date:date,name});
const show={id:'1396',source:'tmdb',type:'tv',title:'Breaking Bad'};
function sub(name='one'){const key=createECDH('prime256v1');key.generateKeys();return {endpoint:'https://fcm.googleapis.com/push/'+name,expirationTime:null,keys:{p256dh:key.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}};}
// One helper data folder with a fake TMDB and push service. open() stands in for a helper restart.
function fixture(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'tv-episodes-'));t.after(()=>{assert.equal(path.dirname(path.resolve(directory)),path.resolve(os.tmpdir()));assert.ok(path.basename(directory).startsWith('tv-episodes-'));fs.rmSync(directory,{recursive:true,force:true});});
 const world={directory,time:start,sent:[],asked:[],titles:[show],token:true,playing:false,fail:false,shows:{1396:{name:'Breaking Bad',last_episode_to_air:row(2,1,'2026-03-08','Seven Thirty-Seven')}}};
 world.open=()=>{
  world.push=new UpdatePush(directory,{build:()=>'111111111111',now:()=>world.time,send:async(s,payload)=>{if(world.fail)throw Error('push service outage');world.sent.push({to:s.endpoint.split('/').pop(),...payload});}});
  world.alerts=new EpisodeAlerts(directory,{push:world.push,titles:()=>world.titles,playing:()=>world.playing,now:()=>world.time,database:()=>world.token?{get:async route=>{world.asked.push(route);const data=world.shows[route.split('/')[1]];if(!data)throw Error('TMDB did not respond.');return data;}}:null});
  return world;
 };
 world.device=(name='one',episodes=true)=>{const id=world.push.subscribe(sub(name),origin).id;if(episodes)world.push.prefer(id,origin,{episodes:true});return id;};
 world.round=async()=>{world.time+=7*3600000;await world.alerts.check();};
 return world.open();
}

test('an episode counts as aired only after its air date has passed',()=>{
 const today='2026-03-10';
 assert.deepEqual(airedEpisode(row(2,3,'2026-03-09','Bit by a Dead Bee'),today),{season:2,episode:3,date:'2026-03-09',name:'Bit by a Dead Bee'});
 assert.equal(airedEpisode(row(2,3,'2026-03-10'),today),null);assert.equal(airedEpisode(row(2,3,'2026-03-11'),today),null);
 for(const bad of [null,{},row(0,1,'2026-03-01'),row(2,0,'2026-03-01'),row(2,1.5,'2026-03-01'),row(2,1,''),row(2,1,null),row(2,1,'2026-3-1'),row(2,1,'2026-13-40'),row('2',1,'2026-03-01')])assert.equal(airedEpisode(bad,today),null);
 assert.equal(airedEpisode(row(1,1,'2026-03-01','A\u0000B\n'+'x'.repeat(300)),today).name.length,120);
 assert.ok(isNewer({season:2,episode:1},{season:1,episode:13}));assert.ok(isNewer({season:2,episode:4},{season:2,episode:3}));assert.ok(isNewer({season:1,episode:1},undefined));
 assert.ok(!isNewer({season:2,episode:3},{season:2,episode:3}));assert.ok(!isNewer({season:1,episode:9},{season:2,episode:1}));
 assert.equal(latestAired({last_episode_to_air:row(2,3,'2026-03-02'),next_episode_to_air:row(2,4,'2026-03-16')},today).episode,3);
 assert.equal(latestAired({last_episode_to_air:row(2,3,'2026-03-02'),next_episode_to_air:row(2,4,'2026-03-09')},today).episode,4);
 assert.equal(latestAired({last_episode_to_air:null,next_episode_to_air:row(1,1,'2026-04-01')},today),null);assert.equal(latestAired(null,today),null);
});

test('a saved series is announced once per new episode and never again after a restart',async t=>{
 const w=fixture(t);w.device();
 await w.round();assert.deepEqual(w.sent,[]);assert.deepEqual(w.asked,['tv/1396']);
 w.shows[1396].next_episode_to_air=row(2,2,'2026-03-15','Grilled');
 await w.round();assert.deepEqual(w.sent,[]);
 w.time=Date.parse('2026-03-15T20:00:00Z');await w.alerts.check();assert.deepEqual(w.sent,[]);
 w.time=Date.parse('2026-03-16T02:00:00Z');await w.alerts.check();
 assert.deepEqual(w.sent,[{to:'one',kind:'episode',id:'1396',source:'tmdb',title:'Breaking Bad',season:2,episode:2,name:'Grilled'}]);
 await w.round();await w.round();assert.equal(w.sent.length,1);
 w.open();await w.round();w.open();await w.alerts.check({force:true});assert.equal(w.sent.length,1);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.directory,'episode-alerts.json'),'utf8')).series,{1396:{season:2,episode:2,date:'2026-03-15'}});
 w.shows[1396].last_episode_to_air=row(2,3,'2026-03-22');w.time=Date.parse('2026-03-23T09:00:00Z');await w.alerts.check();assert.equal(w.sent.length,2);assert.equal(w.sent[1].episode,3);assert.ok(!('name' in w.sent[1]));
});

test('checks run a few times a day, pause during playback and skip series nobody can be told about',async t=>{
 const w=fixture(t);w.device();
 await w.round();w.time+=3600000;await w.alerts.check();w.time+=3600000;await w.alerts.check();assert.equal(w.asked.length,1);
 w.playing=true;await w.round();await w.alerts.check({force:true});assert.equal(w.asked.length,1);
 w.playing=false;await w.alerts.check();assert.equal(w.asked.length,2);
 const quiet=fixture(t);quiet.device('muted',false);await quiet.round();await quiet.round();assert.deepEqual(quiet.asked,[]);assert.deepEqual(quiet.sent,[]);
});

test('the per-device switch is kept by the helper and decides who is alerted',async t=>{
 const w=fixture(t),on=w.device('on'),off=w.device('off',false);
 assert.equal(w.push.subscribe(sub('fresh'),origin).episodes,false);assert.equal(w.push.episodeDevices(),1);
 assert.throws(()=>w.push.prefer(on,'https://other.example',{episodes:false}),e=>e.status===404);assert.throws(()=>w.push.prefer(on,origin,{episodes:'yes'}),/Choose/);assert.throws(()=>w.push.prefer(on,origin,{}),/Choose/);
 await w.round();w.shows[1396].last_episode_to_air=row(2,2,'2026-03-10');w.time+=2*day;await w.round();
 assert.deepEqual(w.sent.map(e=>e.to),['on']);
 w.open();assert.equal(w.push.record(on,origin).episodes,true);assert.notEqual(w.push.record(off,origin).episodes,true);
 assert.deepEqual(w.push.prefer(on,origin,{episodes:false}),{episodes:false});assert.deepEqual(w.push.prefer(off,origin,{episodes:true}),{episodes:true});
 w.shows[1396].last_episode_to_air=row(2,3,'2026-03-17');w.time+=7*day;await w.round();assert.deepEqual(w.sent.map(e=>e.to),['on','off']);
 w.push.prefer(off,origin,{episodes:false});w.shows[1396].last_episode_to_air=row(2,4,'2026-03-24');w.time+=7*day;await w.round();assert.equal(w.sent.length,2);
 // Turning the switch back on later does not replay what aired while it was off.
 w.push.prefer(off,origin,{episodes:true});await w.round();assert.equal(w.sent.length,2);assert.equal(w.alerts.data.series[1396].episode,4);
 w.shows[1396].last_episode_to_air=row(2,5,'2026-03-31');w.time+=7*day;await w.round();assert.deepEqual(w.sent.map(e=>e.to+' '+e.episode),['on 2','off 3','off 5']);
});

test('nothing is asked or sent without a TMDB token',async t=>{
 const w=fixture(t);w.token=false;w.device();
 assert.equal(w.alerts.available(),false);await w.round();await w.alerts.check({force:true});assert.deepEqual(w.asked,[]);assert.deepEqual(w.sent,[]);assert.ok(!fs.existsSync(path.join(w.directory,'episode-alerts.json')));assert.equal(w.push.data.subscriptions.length,1);
 w.token=true;assert.equal(w.alerts.available(),true);
});

test('only verified, recent episodes from My list are announced',async t=>{
 const w=fixture(t);w.device();
 w.titles=[show,{...show,source:'aether'},{id:'100',source:'movy',type:'tv',title:'Severance'},{id:'200',source:'aether',type:'tv',title:'The Bear'},{id:'300',source:'tmdb',type:'movie',title:'Interstellar'},{id:'bad',source:'tmdb',type:'tv',title:'Broken'},{id:'400',source:'tmdb',type:'tv',title:'Offline'}];
 w.shows[100]={name:'Another Show',last_episode_to_air:row(1,1,'2026-03-01')};w.shows[200]={name:'The Bear',last_episode_to_air:row(3,1,'2026-01-01')};
 await w.round();assert.deepEqual(w.asked,['tv/1396','tv/100','tv/200','tv/400']);
 w.shows[100].last_episode_to_air=row(1,2,'2026-03-10');w.shows[200].last_episode_to_air=row(3,2,'2026-01-08');w.shows[1396].last_episode_to_air=row(2,2,'2026-03-10','Grilled');
 w.time+=2*day;await w.round();assert.deepEqual(w.sent.map(e=>e.id+' '+e.source),['1396 tmdb']);
 // A series removed from every list is forgotten, so saving it again starts from a quiet baseline.
 w.titles=[];await w.round();assert.deepEqual(w.alerts.data.series,{});w.titles=[show];w.shows[1396].last_episode_to_air=row(2,3,'2026-03-12');await w.round();assert.equal(w.sent.length,1);
});

test('an alert nobody received is retried a bounded number of times and a damaged record stays quiet',async t=>{
 const w=fixture(t);w.device();await w.round();
 w.shows[1396].last_episode_to_air=row(2,2,'2026-03-10');w.time+=2*day;w.fail=true;await w.round();assert.deepEqual(w.sent,[]);assert.deepEqual(w.alerts.data.series[1396].failed,{season:2,episode:2,count:1});
 w.open();w.fail=false;w.time+=1800000;await w.alerts.check();assert.equal(w.sent.length,1);await w.round();assert.equal(w.sent.length,1);
 w.shows[1396].last_episode_to_air=row(2,3,'2026-03-12');w.fail=true;for(let i=0;i<6;i++)await w.round();w.fail=false;await w.round();assert.equal(w.sent.length,1);assert.equal(w.alerts.data.series[1396].episode,3);
 fs.writeFileSync(path.join(w.directory,'episode-alerts.json'),'{"version":1,"series":');w.open();await w.round();await w.round();assert.equal(w.sent.length,1);
});

test('the preference API needs the private key, stays on its own origin and reports availability',async t=>{
 const w=fixture(t),store=new Store(w.directory),tv={snapshot:()=>({state:'connected'}),disconnect(){}};
 const helper=createHelper({store,tv,push:w.push,episodes:w.alerts,addresses:[]});await new Promise(r=>helper.server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>helper.server.close(r)));const base='http://127.0.0.1:'+helper.server.address().port;helper.hosts.add(new URL(base).host);
 const headers={Authorization:'Bearer '+store.data.accessKey,'Content-Type':'application/json'},post=(route,data,extra=headers)=>fetch(base+'/api/push/'+route,{method:'POST',headers:extra,body:JSON.stringify(data)});
 const saved=await(await post('subscribe',{subscription:sub('api')})).json();assert.equal(saved.episodes,false);
 assert.equal((await post('preferences',{id:saved.id,episodes:true},{'Content-Type':'application/json'})).status,401);assert.equal((await post('preferences',{id:saved.id,episodes:true},{...headers,Origin:'https://evil.test'})).status,403);
 assert.equal((await post('preferences',{id:'f'.repeat(64),episodes:true})).status,404);assert.equal((await post('preferences',{id:saved.id,episodes:1})).status,400);assert.equal(w.push.episodeDevices(),0);
 assert.deepEqual(await(await post('preferences',{id:saved.id,episodes:true})).json(),{episodes:true});assert.equal((await(await post('subscribe',{subscription:sub('api')})).json()).episodes,true);
 const state=async()=>(await(await fetch(base+'/api/state',{headers})).json()).notifications;assert.deepEqual(await state(),{version:1,episodes:true});w.token=false;assert.deepEqual(await state(),{version:1});
});
