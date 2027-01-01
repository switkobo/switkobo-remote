import test from 'node:test';
import assert from 'node:assert/strict';
import {MovieSource} from '../cast-source.mjs';
import {ProviderRace} from '../provider-race.mjs';

test('a slow third chunk does not gate two validated six-second chunks',async t=>{
 const s=new MovieSource(),seen=[];
 const {promise,resolve}=Promise.withResolvers();
 t.after(async()=>{resolve();await s.close();});
 s.playlist={duration:30,segments:[0,6,12,18,24].map(start=>({start,duration:6,url:String(start)}))};
 s.fetchSegment=async url=>{
  seen.push(url);
  if(url==='18')await promise;
  const ts=Buffer.alloc(376);ts[0]=ts[188]=0x47;return ts;
 };
 await s.prepareStartup(6,false,()=>{},true);
 assert.equal(s.earlyIndex,1);
 assert.equal(s.jobs.has('18'),true);
 resolve();await s.prime(1);
 assert.deepEqual(seen.sort(),['12','18','24','6']);
});

test('a validated alternative can buffer while the last server is still opening',()=>{
 const race=new ProviderRace({abort:new AbortController(),data:{}},{},720);
 race.started=Date.now()-1500;
 const next={grant(){},source:{}};
 race.pending.add({previous:true});race.pending.add(next);
 race.schedule();clearTimeout(race.grace);
 assert.equal(race.active,next);
});

const track={url:'https://example.org/en.vtt',label:'English',lang:'en'};
const body=Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nTest\n');
for(const mode of ['hit','failed','late','changed frame'])test('saved subtitle prefetch: '+mode,async()=>{
 let calls=0;
 const s=new MovieSource({fetchBytes:async()=>{
   calls++;if(mode==='failed'&&calls===1)throw Error('timeout');return body;
 }});
 const makeFrame=()=>({locator:()=>({evaluateAll:async()=>[track]})});
 let frame=makeFrame();
 s.page={frames:()=>frame?[frame]:[]};
 if(mode==='late')frame=null;
 await s.warmCaption('English',new Map());
 assert.equal(calls,mode==='late'?0:1);
 if(!frame||mode==='changed frame')frame=makeFrame();
 await s.discoverSubtitles(new Map(),new Set());
 assert.equal(calls,['hit','late'].includes(mode)?1:2);
 assert.equal(s.subtitles[0].label,'English');await s.close();
});

test('missing quality skips further retries only for a populated menu',async()=>{
 const {chooseMovieQuality}=await import('../cast-source.mjs');
 let labels=[],opens=0,failed=false;
 const page={getByRole:(_, {name})=>{
   const matches=()=>labels.filter(l=>name.test(l));
   return {count:async()=>matches().length,first:()=>({isVisible:async()=>!!matches().length}),
    click:async()=>{
     if(name.test('Quality')){opens++;return;}
     if(!matches().length||failed)throw Object.assign(Error('click timeout'),{name:'TimeoutError'});
    }};
 }};
 await assert.rejects(chooseMovieQuality(page,720),/timeout/);
 labels=['480p','1080p'];
 assert.equal(await chooseMovieQuality(page,720),false);
 assert.equal(await chooseMovieQuality(page,1080),true);
 assert.equal(opens,1);
 failed=true;await assert.rejects(chooseMovieQuality(page,1080),/timeout/);
});
