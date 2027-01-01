import test from 'node:test';
import assert from 'node:assert/strict';
import {CastManager} from '../cast.mjs';
import {setTimeout as delay} from 'node:timers/promises';
const input={url:'https://cinejoy.pk/watch/tv/249522/3/1',quality:720,media:{id:'249522',type:'tv',title:'Beast Games',season:3,episode:1}};
function setup(t,open,manual=false,url=input.url,library=null){
 const calls=[],closed=new Set(),loaded=[];
 const catalog={search:async()=>({results:[input.media]}),details:async()=>({page:'https://aether.st/media/tmdb-tv-249522-beast-games',seasons:[{number:3,id:123}]}),episodes:async()=>({episodes:[{number:1,id:555}]})};
 const cast=new CastManager({catalog,library,store:{data:{profile:{address:'tv'}}},adapter:()=> 'local',playerFactory:()=>({}),sourceFactory:()=>({
   subtitles:[],playlist:{duration:600},title:'Example',
   open(url,options){calls.push(url);return open(url,options);},
   close(){closed.add(this);}
 })});
 cast.loadAt=async()=>{loaded.push(cast.watch.provider);cast.data.state='buffering'};
 cast.start({...input,manual,url});
 t.after(()=>cast.close());
 return {cast,calls,closed,loaded};
}
test('only the supported automatic servers race the same episode and only the first ready stream reaches the TV',async t=>{
 const {cast,calls,closed,loaded}=setup(t,async(url,o)=>{
   assert.equal(o.quality,720);
   if(!url.includes('shuttletv'))await new Promise(()=>{});
 });
 await cast.job;
 assert.deepEqual(calls.sort(),['https://bikiniflix.xyz/watch/tv/249522?season=3&episode=1','https://shuttletv.pk/watch/249522?s=3&e=1','https://www.movy.sc/tv/249522/3/1']);
 assert.deepEqual(Object.keys(cast.snapshot().servers).sort(),['bikiniflix','movy','shuttletv']);
 assert.equal(cast.watch.key,'tv:249522:3:1');assert.deepEqual(loaded,['shuttletv']);
 assert.equal(closed.size,1);cast.race.confirm();assert.equal(closed.size,2);
});
test('cancel during discovery closes every candidate',async t=>{
 const {cast,calls,closed,loaded}=setup(t,()=>new Promise(()=>{}));
 await delay(5);await cast.close();await cast.job;
 assert.equal(calls.length,3);assert.equal(closed.size,3);assert.equal(cast.snapshot().state,'stopped');assert.equal(loaded.length,0);
});
test('exhaustion tries each provider once',async t=>{
 const {cast,calls,closed}=setup(t,()=>{throw Error('unavailable')});
 await cast.job;
 assert.equal(new Set(calls).size,3);assert.equal(closed.size,3);assert.match(cast.snapshot().message,/automatic servers/);
});
test('manual-only providers remain selectable and never join Auto from history',async t=>{
 for(const url of [input.url,'https://aether.st/media/tmdb-tv-249522-beast-games/123/555','https://cinelite.st/watch/249522/3/1','https://sweetfox.st/#title/tv/249522?s=3&e=1']){
  const manual=setup(t,()=>{},true,url);await manual.cast.job;
  assert.deepEqual(manual.calls,[url]);assert.equal(manual.cast.snapshot().automatic,false);
  const automatic=setup(t,()=>{},false,url);await automatic.cast.job;
  assert.deepEqual(Object.keys(automatic.cast.snapshot().servers).sort(),['bikiniflix','movy','shuttletv']);
 }
});
test('manual choice uses one source',async t=>{
 const {cast,calls}=setup(t,()=>{},true);
 await cast.job;assert.deepEqual(calls,[input.url]);
});
test('only one stream fills its initial buffer at a time',async t=>{
 let active=0,peak=0;
 const {cast}=setup(t,async(url,o)=>{
   await o.acquireBuffer();peak=Math.max(peak,++active);
   await delay(5);active--;throw Error('unavailable');
 });
 await cast.job;assert.equal(peak,1);
});
test('backup replaces the first provider on a rejected initial handoff',async t=>{
 const {cast,loaded}=setup(t,async()=>{await delay(4)});
 cast.loadAt=async()=>{loaded.push(cast.watch.provider);if(loaded.length===1)throw Error('rejected')};
 await cast.job;assert.equal(loaded.length,2);assert.notEqual(loaded[0],loaded[1]);
});
test('startup backup survives initial PLAYING and resumes an early stream failure once',async t=>{
 const {cast,loaded}=setup(t,async()=>{});await cast.job;
 cast.offset=90;let transport='PLAYING';cast.player.status=async()=>({transport,time:6});
 await cast.refresh();assert.ok(cast.race.backup);assert.equal(cast.data.position,96);
 cast.trace.event({event:'source-pipe-failed'});transport='STOPPED';
 let resumed;cast.loadAt=async p=>{resumed=p;loaded.push(cast.watch.provider);cast.data.state='buffering'};
 await cast.refresh();assert.equal(resumed,96);assert.equal(new Set(loaded).size,2);
 assert.equal(cast.race.backup,null);
});
test('Auto releases the spare on sustained playback and avoids restarting a normal stop',async t=>{
 for(const time of [3,26]){
  const {cast,loaded}=setup(t,async()=>{});await cast.job;
  cast.offset=0;cast.player.status=async()=>({transport:'PLAYING',time});await cast.refresh();
  assert.equal(Boolean(cast.race.backup),time<25);
  cast.player.status=async()=>({transport:'STOPPED',time});await cast.refresh();
  assert.equal(loaded.length,1);assert.equal(cast.active(),false);
 }
});

test('mid-play server change keeps title, latest position and subtitles and rejects mismatched cuts',async t=>{
 for(const duration of [600,300]){
  const {cast}=setup(t,async()=>{});await cast.job;
  const original=cast.source,provider=cast.watch.provider,target=provider==='movy'?'cinejoy':'movy';
  const track={id:'0',label:'English',text:'cue'};original.subtitles.push(track);
  Object.assign(cast.data,{state:'playing',position:32,subtitle:'0',quality:720});
  cast.offset=30;cast.uri='old';let time=2;
  cast.player.status=async()=>({uri:'old',transport:'PLAYING',time:time++});
  const next={open:async()=>{},subtitles:[],quality:720,playlist:{duration,segments:[{start:0}]},prime:async()=>{},close:async()=>{}};
  cast.sourceFactory=()=>next;
  let args;cast.loadAt=async(...a)=>{args=a;cast.uri='new'};
  const choose=provider=>cast.control({id:cast.data.id,action:'server',provider});
  await assert.rejects(choose('unknown'),/listed/);
  await choose(target);await cast.job;
  if(duration===600){
    assert.equal(args[0],30+time-1);assert.equal(args[1],'ext-current');assert.equal(next.subtitles[0].text,'cue');
    assert.equal(cast.snapshot().provider,target);assert.equal(cast.snapshot().automatic,false);
    assert.equal(cast.watch.key,'tv:249522:3:1');
  }else{
    assert.equal(cast.source,original);assert.equal(cast.uri,'old');assert.equal(cast.data.state,'playing');
    assert.match(cast.data.transitionError,/switch/);
  }
 }
});

test('Auto gives the saved provider the first download and leaves backups on standby',async t=>{
 const downloads=[];
 const library={entries:new Map([['previous',{media:{...input.media,provider:'movy'},updatedAt:2}]]),begin(){}};
 const {cast}=setup(t,async(url,o)=>{
   if(url.includes('movy'))await delay(20);
   await o.acquireBuffer();
   downloads.push(url);
 },false,input.url,library);
 await cast.job;
 assert.equal(downloads.length,1);assert.match(downloads[0],/movy/);
 assert.equal(cast.race.results[cast.race.backup.name].state,'standby');
 assert.ok(await cast.race.replace(600));assert.equal(downloads.length,2);
 cast.race.confirm();
});
test('Auto advances past a failed primary without downloading from a third server',async t=>{
 const downloads=[];
 const {cast}=setup(t,async(url,o)=>{
   await o.acquireBuffer();
   downloads.push(url);
   if(downloads.length===1)throw Error('failed');
 });
 await cast.job;assert.equal(downloads.length,2);assert.equal(cast.data.state,'buffering');
});

test('Auto 4K prefers a discovered UHD variant but releases an HD fallback',async t=>{
 const {ProviderRace}=await import('../provider-race.mjs');
 const abort=new AbortController();t.after(()=>abort.abort());
 const race=new ProviderRace({abort,preferredCeiling:2160,data:{qualityMode:'auto'}},{},720);
 const selected=[];
 const hd={source:{renditions:new Map([[1080,{}]])},grant:()=>selected.push('HD')};
 const uhd={source:{renditions:new Map([[2160,{}]])}};
 race.pending.add(hd);race.pending.add(uhd);
 race.schedule();assert.deepEqual(selected,[]);
 uhd.grant=()=>selected.push('4K');race.schedule();assert.deepEqual(selected,['4K']);
 race.active=null;delete uhd.grant;race.uhdDeadline=Date.now()-1;
 race.schedule();assert.deepEqual(selected,['4K','HD']);race.pending.clear();
});

test('movie Auto races BikiniFlix, Movy and ShuttleTV and never uses Cinejoy for recovery',async t=>{
 const {routes,automaticOrder}=await import('../provider-race.mjs');
 const {watchMedia}=await import('../watch-library.mjs');
 const media={type:'movie',id:'157336',title:'Interstellar',source:'tmdb'};
 const url=routes(media).bikiniflix();
 assert.equal(url,'https://bikiniflix.xyz/watch/movie/157336');
 assert.equal(watchMedia(media,url).provider,'bikiniflix');
 assert.throws(()=>watchMedia(media,url+'?redirect=1'));
 assert.throws(()=>watchMedia(media,url+'1'));
 const calls=[];
 const cast=new CastManager({store:{data:{profile:{address:'tv'}}},adapter:()=> 'local',playerFactory:()=>({}),sourceFactory:()=>({
  subtitles:[],playlist:{duration:10144},title:media.title,close:async()=>{},
  async open(page,options){calls.push(page);await options.acquireBuffer();}
 })});
 t.after(()=>cast.close());
 cast.loadAt=async()=>{cast.data.state='buffering';};
 cast.start({media,url,quality:'auto'});await cast.job;
 assert.deepEqual(Object.keys(cast.snapshot().servers).sort(),['bikiniflix','movy','shuttletv']);
 assert.equal(cast.watch.provider,'bikiniflix');
 assert.ok(cast.fallbackRoutes().every(u=>!u.includes('cinejoy')));
 cast.race.started=Date.now()-13000;
 cast.race.recordStart();
 assert.ok(cast.speeds.get('bikiniflix')<15000);
 assert.ok(await cast.race.replace(10144));
 assert.notEqual(automaticOrder(media,cast.speeds,'bikiniflix')[0],'bikiniflix');
 assert.deepEqual(automaticOrder(media,new Map([['movy',10000],['shuttletv',50000]])),['movy','bikiniflix','shuttletv']);
});
