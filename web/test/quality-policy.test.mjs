import test from 'node:test';
import assert from 'node:assert/strict';
import {QualityPolicy} from '../quality-policy.mjs';
import {CastManager} from '../cast.mjs';
import {setImmediate as tick} from 'node:timers/promises';

import {MovieSource} from '../cast-source.mjs';
test('only compatible 4K renditions are advertised',()=>{
 const source=new MovieSource();
 const master=codec=>'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,CODECS="avc1.64001f"\n720.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=18000000,RESOLUTION=3840x2160,CODECS="'+codec+'"\n2160.m3u8\n';
 for(const [codec,allowed] of [['hvc1.2',false],['av01.0.12M.10',false],['avc1.640034',true],['hvc1.2.4.L153.B0,mp4a.40.2',true],['hev1.1.6.L150.B0',true]]){
   source.rememberMaster({url:'https://video.example/master.m3u8',text:master(codec)});
   assert.deepEqual(source.qualities,allowed?[720,2160]:[720]);
 }
});
test('HD and 4K are opt-in and require sustained headroom at each step',()=>{
 const p=new QualityPolicy(),high={ahead:42,has1080:true};
 sample(p,0,high);assert.equal(sample(p,200000,high),null);
 for(const [quality,ceiling,target] of [[720,1080,1080],[720,2160,1080],[1080,2160,2160],[2160,2160,null]]){
  p.reset();const data={...high,quality,ceiling};
  sample(p,0,data);sample(p,170000,{...data,retries:1});
  data.retries=1;assert.equal(sample(p,183000,data),null);
  assert.equal(sample(p,362999,data),null);assert.equal(sample(p,363000,data),target);
 }
 for(const [quality,has1080,target] of [[2160,true,1080],[2160,false,720],[1080,true,720],[720,false,null]]){
  p.reset();const data={quality,has1080,lower:null};
  sample(p,0,data);assert.equal(sample(p,4000,{...data,retries:1}),target);
 }
});
test('auto quality controls preserve current playback and reject missing levels',async()=>{
 const c=new CastManager();Object.assign(c.data,{id:'movie',state:'playing',quality:720,autoOptions:[1080]});
 c.player={status:async()=>({})};c.source={qualities:[720,1080]};
 const choose=quality=>c.control({id:'movie',action:'quality',quality});
 await choose('auto1080');assert.equal(c.data.autoCeiling,1080);assert.equal(c.data.quality,720);
 await assert.rejects(choose('auto2160'),/available/);
 await choose(720);assert.equal(c.data.adaptive,false);
});
const sample=(p,now,data={})=>p.sample({now,playing:true,quality:720,remaining:350,ahead:5,retries:0,...data});
test('low buffer requires delivery trouble and a sustained shortage',()=>{
 const p=new QualityPolicy();assert.equal(sample(p,0),null);
 assert.equal(sample(p,2000,{retries:1}),null);
 assert.equal(sample(p,3500,{retries:1}),480);
 p.attempted(3500,480);
 assert.equal(sample(p,5000,{retries:2}),null);
 assert.equal(sample(p,10000,{retries:3}),null);
});
test('return to 720p waits for a healthy minute, reset by pauses and stalls',()=>{
 const p=new QualityPolicy(),high={quality:480,ahead:42};
 assert.equal(sample(p,0,high),null);assert.equal(sample(p,50000,{...high,playing:false}),null);
 assert.equal(sample(p,60000,high),null);assert.equal(sample(p,110000,high),null);
 assert.equal(sample(p,120000,high),720);
 assert.equal(sample(p,123000,{...high,remaining:12}),null);
});
test('adaptive switch uses latest TV time and leaves changed playback alone',async()=>{
 for(const uri of ['current','different']){
  const cast=new CastManager();cast.uri='current';cast.offset=50;cast.data={adaptive:true,quality:720,position:100,state:'playing',subtitle:'en',subtitleDelay:2,duration:300};
  cast.trace={fetches:{retries:1}};cast.policy={sample:()=>480,attempted(){}};
  cast.player={status:async()=>({uri,time:52,transport:'PLAYING'})};
  cast.source={aheadSeconds:2,prepareQuality:async()=>({playlist:{segments:[{start:0}]},prime:async()=>{}})};
  let args;cast.loadAt=async(...a)=>{args=a;};
  cast.considerQuality(cast.generation);await tick();
  if(uri==='current'){assert.deepEqual(args.slice(0,5),[102,'en',cast.generation,2,'adaptive']);assert.equal(cast.data.fellBack,true);}
  else assert.equal(args,undefined);
 }
});
test('360p is the last resort when 480p is absent, retaining the 720p ceiling',()=>{
 const p=new QualityPolicy();sample(p,0);
 assert.equal(sample(p,4000,{retries:1,lower:360}),360);
 p.attempted(4000,360);const low={quality:360,ahead:45,retries:1};
 assert.equal(sample(p,22000,low),null);assert.equal(sample(p,82000,low),720);
});
test('sustained slow receiver progress steps down despite a full source buffer',()=>{
 const p=new QualityPolicy(),data={quality:1080,ceiling:1080,ahead:42,position:60};
 assert.equal(sample(p,0,data),null);
 assert.equal(sample(p,18000,{...data,position:67}),720);
 p.attempted(18000,720);
 assert.equal(sample(p,35000,{...data,quality:720,position:82}),null);
 assert.equal(sample(p,220000,{...data,quality:720,position:267}),null);
 p.reset();sample(p,0,data);
 assert.equal(sample(p,18000,{...data,position:78}),null);
});

test('4K HEVC init accepts clear video with AAC and rejects protected tracks',async()=>{
 const source=new MovieSource();
 source.quality=2160;
 source.playlist={init:'init',duration:4,segments:[{url:'segment',start:0,duration:4}]};
 for(const header of ['hvc1 mp4a','hev1 mp4a','hvc1 mp4a pssh','hvc1 encv mp4a','hev1 enca','av01 mp4a']){
  source.read=async()=>Buffer.from(header);
  if(['hvc1 mp4a','hev1 mp4a'].includes(header))await source.prepareMedia(0,true);
  else await assert.rejects(source.prepareMedia(0,true),/unsupported codec or protected/);
 }
 await source.close();
});
