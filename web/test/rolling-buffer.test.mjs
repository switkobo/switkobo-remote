import test from 'node:test';
import assert from 'node:assert/strict';
import {MovieSource} from '../cast-source.mjs';
import {setImmediate as tick} from 'node:timers/promises';
function fixture(){
 const source=new MovieSource();
 source.playlist={segments:Array.from({length:40},(_,i)=>({url:String(i),start:i*6,duration:6}))};
 return source;
}
test('rolling buffer fills a minute independently of the slowest read and preserves order',async()=>{
 const s=fixture(),calls=[];let release,active=0,peak=0;
 s.read=async url=>{
   calls.push(url);peak=Math.max(peak,++active);
   if(url==='2')await new Promise(r=>release=r);
   await tick();active--;return Buffer.from(url);
 };
 const stream=s.trackStream(s.playlist,0);
 assert.equal((await stream.next()).value.toString(),'0');
 for(let n=0;n<15;n++)await tick();
 assert.equal(peak,3);assert.equal(calls.length,11);
 assert.equal(s.aheadSeconds,6);
 release();await tick();await tick();assert.equal(s.aheadSeconds,60);
 for(let i=1;i<40;i++)assert.equal((await stream.next()).value.toString(),String(i));
 assert.equal((await stream.next()).done,true);
 assert.equal(new Set(calls).size,calls.length);await s.close();
});
test('transient speculative failures recover before consumption, permanent failures surface',async()=>{
 for(const status of [503,403]){
  const s=fixture();let count=0;
  s.read=async url=>{if(url==='1'&&++count===1)throw Object.assign(Error('unavailable'),{sourceStatus:status,retryable:true});return Buffer.from(url);};
  const stream=s.trackStream(s.playlist,0);await stream.next();await tick();assert.equal(count,status===503?2:1);
  if(status===503)assert.equal((await stream.next()).value.toString(),'1');
  else await assert.rejects(stream.next(),/unavailable/);
  await stream.return();await s.close();
 }
});
test('ending a relay stops replenishment while reads are in flight',async()=>{
 const s=fixture();let calls=0;const releases=[];
 s.read=async url=>{calls++;if(url!=='0')await new Promise(r=>releases.push(r));return Buffer.from(url);};
 const stream=s.trackStream(s.playlist,0);await stream.next();await stream.return();
 const before=calls;for(const release of releases)release();await tick();assert.equal(calls,before);await s.close();
});
test('startup waits for the missing chunk on both tracks and starts from the saved point',async()=>{
 const s=fixture(),calls=[];let release,done=false;
 s.audioPlaylist={segments:s.playlist.segments.map(x=>({...x,url:'audio'+x.url}))};
 s.read=async url=>{calls.push(url);if(url==='audio5')await new Promise(r=>release=r);return Buffer.alloc(1);};
 const ready=s.prime(3).then(()=>{done=true;});
 await tick();assert.equal(done,false);
 assert.deepEqual(calls.sort(),['3','4','5','6','audio3','audio4','audio5','audio6']);
 release();await ready;assert.equal(done,true);await s.close();
});
test('automatic 720p startup can retry at 480p without changing the resume point',async()=>{
 const s=fixture();s.quality=720;s.renditions=new Map([[480,{}]]);
 s.prepareMedia=async()=>{throw Object.assign(Error('timeout'),{retryable:true});};
 s.prepareQuality=async(height,pos)=>{assert.equal(height,480);assert.equal(pos,62);return {playlist:s.playlist,prime:s.prime};};
 s.prime=async index=>assert.equal(index,10);
 let fallback=false;
 await assert.rejects(s.prepareStartup(62,false,()=>{}),/timeout/);
 await s.prepareStartup(62,true,()=>{fallback=true;});
 assert.equal(fallback,true);assert.equal(s.quality,480);assert.equal(s.fellBack,true);
 await s.close();
});
test('format errors never trigger retry at a different resolution',async()=>{
 const s=fixture();s.quality=720;s.renditions=new Map([[480,{}]]);
 s.prepareMedia=async()=>{throw Error('protected');};
 await assert.rejects(s.prepareStartup(0,true,()=>assert.fail()),/protected/);
 await s.close();
});
test('automatic fixed quality starts need a continuous buffer before selection',async()=>{
 for(const quality of [480,1080]){
  const s=new MovieSource();s.quality=quality;s.playlist={segments:[{start:0},{start:5}]};
  s.prepareMedia=async()=>{};let index;s.prime=async i=>{index=i;throw Error('short stream')};
  await assert.rejects(s.prepareStartup(6,false,()=>{},true),/short stream/);assert.equal(index,1);
 }
});

test('a stalled relay rejoins a repaired segment in order without ending the stream',async()=>{
 const s=fixture();let requests=0;
 s.refilling=true;
 s.read=async url=>{
   if(url==='1'&&++requests<=3)throw Object.assign(Error('partial timeout'),{retryable:true});
   return Buffer.from(url);
 };
 const stream=s.trackStream(s.playlist,0);
 for(const value of ['0','1','2'])assert.equal((await stream.next()).value.toString(),value);
 assert.equal(requests,4);
 await stream.return();await s.close();
});

test('an active relay protects queued output before pause and cancels on replacement',async()=>{
 for(const replaced of [false,true]){
  const s=fixture();let count=0,alive=true;
  const repair={pending:0,active:()=>alive};
  s.read=async url=>{
    if(url==='1'&&++count<=3){
      if(count===3){assert.equal(repair.pending,1);alive=!replaced;}
      throw Object.assign(Error('network timeout'),{retryable:true});
    }
    return Buffer.from(url);
  };
  const stream=s.trackStream(s.playlist,0,repair);
  await stream.next();
  const next=await stream.next();
  assert.equal(next.done,replaced);
  if(!replaced)assert.equal(next.value.toString(),'1');
  assert.equal(count,replaced?3:4);
  assert.equal(repair.pending,0);
  await stream.return();await s.close();
 }
});
