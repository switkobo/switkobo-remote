import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {ProviderHistory} from '../provider-history.mjs';
import {automaticOrder} from '../provider-race.mjs';
import {CastManager} from '../cast.mjs';
const DAY=86400000,movie={type:'movie',id:'157336',title:'Interstellar'},series={type:'tv',id:'249522',title:'Beast Games',season:3,episode:1};
test('independent screens share persistent provider performance but keep their own playback state',t=>{
 const {open}=setup(t);
 const tv=new CastManager({history:open()}),phone=tv.fork(),laptop=tv.fork();
 assert.notEqual(phone.data,laptop.data);
 assert.notEqual(tv.data,phone.data);
 phone.speeds.start('tv','shuttletv',9000);
 laptop.speeds.stall('tv','shuttletv');
 const saved=open().report().tv.shuttletv;
 assert.equal(saved.successes,1);
 assert.equal(saved.midPlaybackErrors,1);
 assert.deepEqual(tv.speeds.report().tv.shuttletv,saved);
});
function setup(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'tv-history-'));
 t.after(()=>{assert.equal(path.dirname(directory),os.tmpdir());fs.rmSync(directory,{recursive:true,force:true});});
 const clock={at:Date.UTC(2027,0,1)};
 return {directory,clock,file:path.join(directory,'provider-history.json'),open:()=>new ProviderHistory(directory,()=>clock.at)};
}
test('recorded starts and failures order Auto separately for movies and series',t=>{
 const {open}=setup(t),history=open();
 assert.deepEqual(automaticOrder(movie,history),['bikiniflix','movy','shuttletv']);
 assert.deepEqual(automaticOrder(series,history),['shuttletv','movy','bikiniflix']);
 history.start('movie','shuttletv',6000);history.start('movie','movy',15000);history.fail('movie','bikiniflix');
 assert.deepEqual(automaticOrder(movie,history),['shuttletv','movy','bikiniflix']);
 // Nothing was learned about series, and a series result leaves movies alone.
 assert.deepEqual(automaticOrder(series,history),['shuttletv','movy','bikiniflix']);
 history.fail('tv','shuttletv');history.start('tv','bikiniflix',9000);
 assert.deepEqual(automaticOrder(series,history),['bikiniflix','movy','shuttletv']);
 assert.deepEqual(automaticOrder(movie,history),['shuttletv','movy','bikiniflix']);
 // The provider last used for this title only breaks near ties.
 assert.deepEqual(automaticOrder(movie,history,'bikiniflix'),['shuttletv','movy','bikiniflix']);
 const row=history.report().movie.shuttletv;
 assert.equal(row.startMs,6000);assert.equal(row.successes,1);assert.equal(row.failures,0);assert.equal(row.midPlaybackErrors,0);
});
test('failures and mid-playback errors outweigh a fast start',t=>{
 const {open}=setup(t),history=open();
 for(const name of ['shuttletv','movy'])history.start('tv',name,name==='movy'?14000:5000);
 assert.equal(automaticOrder(series,history)[0],'shuttletv');
 history.stall('tv','shuttletv');
 assert.equal(automaticOrder(series,history)[0],'movy');
 assert.equal(history.report().tv.shuttletv.midPlaybackErrors,1);
 history.fail('tv','movy');history.fail('tv','movy');
 assert.deepEqual(automaticOrder(series,history),['bikiniflix','shuttletv','movy']);
});
test('recent results count for more than old ones and old results fade',t=>{
 const {open,clock}=setup(t),history=open();
 for(let i=0;i<4;i++)history.fail('movie','movy');
 const failed=history.get('movy','movie');assert.ok(failed>100000);
 // Fewer recent successes beat more, older failures.
 for(let i=0;i<3;i++)history.start('movie','movy',8000);
 assert.ok(history.get('movy','movie')<40000);
 const old=open();for(let i=0;i<4;i++)old.fail('movie','bikiniflix');
 const before=old.get('bikiniflix','movie');
 clock.at+=7*DAY;const week=old.get('bikiniflix','movie');
 clock.at+=60*DAY;const later=old.get('bikiniflix','movie');
 assert.ok(before>week&&week>later);assert.ok(later<41000);
 // A slow provider with nothing recent drifts back to the neutral cost too.
 old.start('tv','movy',120000);const slow=old.get('movy','tv');
 clock.at+=90*DAY;assert.ok(slow>100000&&old.get('movy','tv')<45000);
});
test('a demoted provider leads an occasional race and climbs back once it recovers',t=>{
 const {open,clock}=setup(t),history=open(),names=automaticOrder(series);
 history.fail('tv','bikiniflix');history.fail('tv','bikiniflix');
 // While it stays broken it leads only an occasional race and never two in a row.
 const broken=[];
 for(let race=0;race<30;race++){
  clock.at+=3600000;
  const trial=history.trial('tv',names),order=automaticOrder(series,history,undefined,trial);
  if(trial){if(trial==='bikiniflix')broken.push(race);assert.equal(order[0],trial);assert.equal(order.length,3);}
  if(order[0]==='bikiniflix'){history.fail('tv','bikiniflix');history.start('tv',order[1],9000);}
  else history.start('tv',order[0],order[0]==='shuttletv'?9000:12000);
 }
 assert.ok(broken.length>=2&&broken.length<=5,'occasional trials: '+broken);
 assert.ok(broken.every((race,i)=>!i||race-broken[i-1]>=6));
 assert.notEqual(automaticOrder(series,history)[0],'bikiniflix');
 // Once it works again it starts fastest whenever it is allowed to lead.
 let trials=0,races=0;
 while(automaticOrder(series,history)[0]!=='bikiniflix'&&races<60){
  clock.at+=3600000;races++;
  const trial=history.trial('tv',names),order=automaticOrder(series,history,undefined,trial);
  if(trial)trials++;
  history.start('tv',order[0],order[0]==='bikiniflix'?4000:order[0]==='shuttletv'?9000:12000);
 }
 assert.ok(races<40,'climbed back after '+races+' races');assert.ok(trials<=races/2+1);
 assert.equal(automaticOrder(series,history)[0],'bikiniflix');
 // A trial another provider wins ends without a result for the one on trial.
 const lost=open();for(let i=0;i<6;i++)lost.start('movie','movy',5000);
 const candidate=lost.trial('movie',automaticOrder(movie));assert.ok(candidate&&candidate!=='movy');
 lost.start('movie','movy',5000);assert.equal(lost.trial('movie',automaticOrder(movie)),null);
 assert.equal(lost.report().movie[candidate],undefined);
 // No trial before there is anything to compare, or with a single provider.
 const fresh=open();assert.equal(fresh.trial('movie',automaticOrder(movie)),null);
 for(let i=0;i<8;i++)fresh.start('movie','movy',5000);
 assert.equal(fresh.trial('movie',['movy']),null);
 assert.notEqual(fresh.trial('movie',automaticOrder(movie)),'movy');
});
test('history survives a restart in a small private file written through a temporary file',t=>{
 const {open,file,directory}=setup(t),first=open();
 first.start('movie','movy',7000);first.fail('movie','bikiniflix');first.stall('tv','shuttletv');
 for(let i=0;i<200;i++)first.start('tv','movy',9000+i);
 assert.deepEqual(fs.readdirSync(directory),['provider-history.json']);
 assert.ok(fs.statSync(file).size<2048);
 assert.doesNotMatch(fs.readFileSync(file,'utf8'),/Interstellar|https?:/);
 const restarted=open();
 assert.deepEqual(restarted.report(),first.report());
 assert.deepEqual(automaticOrder(movie,restarted),['movy','shuttletv','bikiniflix']);
 assert.deepEqual(automaticOrder(series,restarted),['movy','bikiniflix','shuttletv']);
 // The playback manager takes the same ranking from the helper directory.
 const cast=new CastManager({store:{data:{profile:{address:'tv'}}},history:open()});
 assert.equal(cast.speeds.get('movy','movie'),restarted.get('movy','movie'));
});
test('a missing, corrupt, oversized or hostile file starts a fresh ranking and is replaced on the next result',t=>{
 const {open,file}=setup(t);
 const fresh=['bikiniflix','movy','shuttletv'];
 assert.deepEqual(automaticOrder(movie,open()),fresh);
 for(const bytes of ['{"version":1,"types":{"movie":{"providers":{"movy":{"ok":','not json','[]','null','{"version":2}',
  JSON.stringify({version:1,types:{movie:{since:'x',providers:{'../movy':{ok:9,ms:1,at:1},movy:{ok:-5,fail:'many',stall:null,ms:1e99,at:-1},shuttletv:null}},tv:7}}),
  JSON.stringify({version:1,types:{movie:{providers:{movy:{ok:1,ms:1000,at:0,pad:'x'.repeat(20000)}}}}})]){
  fs.writeFileSync(file,bytes);
  const history=open();
  assert.deepEqual(automaticOrder(movie,history),fresh);assert.deepEqual(automaticOrder(series,history),['shuttletv','movy','bikiniflix']);
  assert.ok(Number.isFinite(history.get('movy','movie')));
  history.start('movie','shuttletv',5000);
  assert.equal(automaticOrder(movie,open())[0],'shuttletv');
 }
 const history=open();
 for(let i=0;i<40;i++)history.start('movie','provider'+i,1000);
 history.start('movie','Not A Provider',1);history.start('movie','movy',NaN);
 assert.ok(Object.keys(history.report().movie).length<=16);assert.ok(fs.statSync(file).size<=16384);
});
test('an unwritable directory never interrupts playback',t=>{
 const {directory,clock}=setup(t);
 const history=new ProviderHistory(path.join(directory,'missing','deeper'),()=>clock.at);
 history.start('movie','movy',5000);history.fail('movie','shuttletv');history.stall('movie','movy');
 assert.equal(automaticOrder(movie,history)[0],'bikiniflix');
});
test('Auto playback feeds the history and manual playback leaves it untouched',async t=>{
 const {open}=setup(t),history=open();
 const make=()=>{
  const cast=new CastManager({history,store:{data:{profile:{address:'tv'}}},adapter:()=> 'local',playerFactory:()=>({}),sourceFactory:()=>({
   subtitles:[],playlist:{duration:10144},title:movie.title,close:async()=>{},
   async open(page,options){if(page.includes('movy'))throw Error('unavailable');await options.acquireBuffer();}
  })});
  t.after(()=>cast.close());cast.loadAt=async()=>{cast.data.state='buffering';};
  return cast;
 };
 const manual=make();manual.start({media:movie,url:'https://www.movy.sc/movie/157336',quality:720,manual:true});await manual.job;
 assert.equal(manual.race,null);assert.deepEqual(history.report(),{movie:{},tv:{}});
 const cast=make();cast.start({media:movie,url:'https://bikiniflix.xyz/watch/movie/157336',quality:'auto'});await cast.job;
 assert.equal(cast.watch.provider,'bikiniflix');
 cast.race.started=Date.now()-9000;cast.race.recordStart();
 const saved=open().report();
 assert.equal(saved.movie.movy.failures,1);assert.equal(saved.movie.bikiniflix.successes,1);
 assert.ok(saved.movie.bikiniflix.startMs>=9000&&saved.movie.bikiniflix.startMs<12000);assert.deepEqual(saved.tv,{});
 // After sustained playback an error counts against the provider as a mid-playback error, once.
 cast.race.confirm();cast.race.markFailed();cast.race.markFailed();
 assert.equal(open().report().movie.bikiniflix.midPlaybackErrors,1);assert.equal(open().report().movie.bikiniflix.failures,0);
 assert.deepEqual(automaticOrder(movie,open()),['shuttletv','bikiniflix','movy']);
});
