import test from 'node:test';
import assert from 'node:assert/strict';
import {DeliveryMeter,mediaRate} from '../delivery-meter.mjs';
import {MovieSource} from '../cast-source.mjs';
import {QualityPolicy} from '../quality-policy.mjs';

test('parallel reads share a clock and inactive transfers expire',()=>{
 let now=0;
 const meter=new DeliveryMeter(()=>now),source={},other={};
 meter.attach(source);meter.attach(other);
 const a=source.beginMediaRead(),b=source.beginMediaRead();
 now=1000;
 a({received:500000,used:500000});b({received:500000,used:500000});
 other.beginMediaRead()({received:200,used:0});
 meter.select(source);meter.select(source);
 assert.equal(meter.sample(source).mbps,8);
 assert.equal(meter.otherBytes,200);
 now=15000;
 assert.deepEqual(meter.sample(source),{});
 source.beginMediaRead();
 now+=7000;
 assert.equal(meter.sample(source).stalled,true);
});
test('retry counts discarded bytes, concurrent and cached reads cost nothing extra',async()=>{
 let n=0;
 const source=new MovieSource({fetchBytes:async()=>{
   if(!n++)throw Object.assign(Error('network'),{sourceBytesRead:18});
   return Buffer.alloc(40);
 }});
 const meter=new DeliveryMeter();
 meter.attach(source);meter.select(source);
 await Promise.all([source.read('a'),source.read('a')]);
 await source.read('a');
 assert.deepEqual(meter.usage(),{bytes:58,retries:1,retryBytes:40,discardedBytes:18,otherBytes:0});
});
test('Auto needs sustained shortfall with low buffer and actual segment sizes',()=>{
 const segments=[0,6,12].map(start=>({start,duration:6,url:String(start)}));
 const view={playlist:{segments},cache:new Map(segments.map(s=>[s.url,{length:1500000}]))};
 assert.equal(mediaRate(view,6),2);
 assert.equal(mediaRate({...view,audioPlaylist:{segments:[]}},6),null);
 const q=new QualityPolicy();
 const read=(now,ahead,behind)=>q.sample({now,playing:true,remaining:200,quality:720,position:now/1000,retries:0,ahead,behind});
 assert.equal(read(0,30,true),null);
 assert.equal(read(5000,8,true),null);
 assert.equal(read(8000,6,false),null);
 assert.equal(read(9000,6,true),null);
 assert.equal(read(13000,3,true),480);
});
