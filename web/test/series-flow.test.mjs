import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {CastManager} from '../cast.mjs';
import {nextEpisode,sleepChoice} from '../up-next.mjs';

const show={source:'cinejoy',id:'1396',title:'Example Series',type:'tv'};
const page=(season,episode)=>'https://cinejoy.pk/watch/tv/1396/'+season+'/'+episode;
const seasons={1:[{number:1,title:'One'},{number:2,title:'Two'}],2:[{number:1,title:'Return'}],0:[{number:1},{number:2}]};
const guide={
 seasons:async()=>[{number:0},{number:1},{number:2}],
 episodes:async(_,season)=>seasons[season]||[]};

function manager(t,{delay=20,screen=null}={}){
 const keys=[],store={data:{profile:{address:'192.168.0.2'}},update(patch){Object.assign(this.data,patch);}};
 const cast=new CastManager({store,adapter:()=> '192.168.0.1',episodeGuide:guide,nextDelay:delay,
  sourceFactory:()=>({subtitles:[],close:async()=>{}}),playerFactory:()=>({}),mediaKey:async key=>{keys.push(key);}});
 cast.prepare=async()=>{};
 cast.preparePreview=()=>{};
 t.after(()=>{cast.clearNext();cast.setSleep(null);});
 const play=async(season=1,episode=1)=>{
  cast.start({url:page(season,episode),media:{...show,season,episode},manual:true},{screen});
  cast.data.state='playing';
  await wait(5);
  return cast.data.id;
 };
 return {cast,keys,store,play};
}

test('the next episode follows in the season, rolls into the next season and stops at the end',async()=>{
 assert.deepEqual(await nextEpisode({...show,season:1,episode:1},guide),{season:1,episode:2,title:'Two'});
 assert.deepEqual(await nextEpisode({...show,season:1,episode:2},guide),{season:2,episode:1,title:'Return'});
 assert.equal(await nextEpisode({...show,season:2,episode:1},guide),null);
 assert.deepEqual(await nextEpisode({...show,season:0,episode:1},guide),{season:0,episode:2,title:''});
 assert.equal(await nextEpisode({...show,season:0,episode:2},guide),null);
 assert.equal(await nextEpisode({...show,type:'movie'},guide),null);
});

test('only listed sleep timers are accepted',()=>{
 assert.equal(sleepChoice('off'),null);
 assert.deepEqual(sleepChoice('end'),{mode:'end'});
 assert.deepEqual(sleepChoice(30),{mode:'time',minutes:30});
 for(const bad of [1,-15,'30',600,null,undefined,{}])assert.equal(sleepChoice(bad),undefined);
});

test('a finished episode counts down and starts the next one without the phone',async t=>{
 const {cast,play}=manager(t);
 const first=await play();
 await cast.finish('ended','Movie finished.',false);
 const waiting=cast.snapshot();
 assert.equal(waiting.state,'ended');
 assert.deepEqual({season:waiting.upNext.season,episode:waiting.upNext.episode,title:waiting.upNext.title},{season:1,episode:2,title:'Two'});
 await wait(60);
 assert.equal(cast.watch.key,'tv:1396:1:2');
 assert.equal(cast.watch.episodeTitle,'Two');
 assert.equal(cast.data.follows,first);
 assert.equal(cast.data.state,'loading');
 assert.equal(cast.snapshot().upNext,undefined);
});

test('cancelling, stopping or turning the setting off keeps the next episode from starting',async t=>{
 const {cast,play,store}=manager(t);
 let id=await play();
 await cast.finish('ended','',false);
 await cast.control({id,action:'cancelNext'});
 await wait(50);
 assert.equal(cast.data.state,'ended');

 id=await play();
 await cast.control({id,action:'stop'});
 await wait(50);
 assert.equal(cast.data.state,'stopped');

 id=await play();
 await cast.finish('ended','',false);
 assert.ok(cast.snapshot().upNext);
 await cast.control({id,action:'autoNext',enabled:false});
 assert.equal(store.data.autoNext,false);
 assert.equal(cast.snapshot().autoNext,false);
 await wait(50);
 assert.equal(cast.data.state,'ended');
 await assert.rejects(cast.control({id,action:'autoNext',enabled:'yes'}),/automatically/);
 await assert.rejects(cast.control({id,action:'next'}),/no longer queued/);
});

test('Play now skips the countdown',async t=>{
 const {cast,play}=manager(t,{delay:60000});
 const id=await play();
 await cast.finish('ended','',false);
 await cast.control({id,action:'next'},{actor:'phone'});
 assert.equal(cast.watch.key,'tv:1396:1:2');
 assert.equal(cast.chain,0);
});

test('unattended playback stops advancing after three episodes',async t=>{
 const {cast,play}=manager(t,{delay:5});
 seasons[9]=[1,2,3,4,5,6].map(number=>({number}));
 t.after(()=>{delete seasons[9];});
 await play(9,1);
 for(let i=0;i<3;i++){
  await cast.finish('ended','',false);
  await wait(30);
  assert.equal(cast.watch.key,'tv:1396:9:'+(i+2));
  cast.data.state='playing';
 }
 await cast.finish('ended','',false);
 await wait(30);
 assert.equal(cast.data.state,'ended');
 assert.equal(cast.snapshot().upNext,undefined);
 assert.equal(cast.watch.key,'tv:1396:9:4');
});

test('a sleep timer stops the video and turns the TV off',async t=>{
 const {cast,keys,play}=manager(t);
 const id=await play();
 await cast.control({id,action:'sleep',sleep:30});
 const {sleep}=cast.snapshot();
 assert.equal(sleep.mode,'time');
 assert.ok(sleep.seconds>1790&&sleep.seconds<=1800);
 await assert.rejects(cast.control({id,action:'sleep',sleep:7}),/listed sleep timer/);
 await cast.fireSleep();
 assert.equal(cast.data.state,'stopped');
 assert.equal(cast.data.message,'Sleep timer stopped playback.');
 assert.deepEqual(keys,['KEY_POWEROFF']);
 assert.equal(cast.snapshot().sleep,undefined);
 await assert.rejects(cast.control({id,action:'sleep',sleep:15}),/Start a video/);
});

test('End of episode sleeps instead of advancing, and Stop cancels the timer',async t=>{
 const {cast,keys,play}=manager(t);
 let id=await play();
 await cast.control({id,action:'sleep',sleep:'end'});
 await cast.finish('ended','',false);
 await wait(50);
 assert.equal(cast.snapshot().upNext,undefined);
 assert.equal(cast.data.state,'ended');
 assert.deepEqual(keys,['KEY_POWEROFF']);

 id=await play();
 await cast.control({id,action:'sleep',sleep:45});
 await cast.control({id,action:'stop'});
 assert.equal(cast.snapshot().sleep,undefined);
 assert.equal(keys.length,1);
});

test('a timed sleep survives into the next episode and a browser screen never powers off the TV',async t=>{
 const {cast,play}=manager(t);
 const id=await play();
 await cast.control({id,action:'sleep',sleep:60});
 await cast.finish('ended','',false);
 await wait(60);
 assert.equal(cast.watch.key,'tv:1396:1:2');
 assert.equal(cast.snapshot().sleep.mode,'time');

 const screen={browser:true,id:'laptop',name:'Laptop',ip:'192.168.0.9',stopTransport(){}};
 const other=manager(t,{screen});
 const second=await other.play();
 await other.cast.control({id:second,action:'sleep',sleep:15});
 await other.cast.fireSleep();
 assert.equal(other.cast.data.state,'stopped');
 assert.deepEqual(other.keys,[]);
});
