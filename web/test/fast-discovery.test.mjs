import test from 'node:test';
import assert from 'node:assert/strict';
import {ManifestReads} from '../cast-discovery.mjs';
import {MovieSource} from '../cast-source.mjs';

const frame={url:()=> 'https://player.example/title'};
const url='https://media.example/playlist.m3u8';
const good=Buffer.from('#EXTM3U\n#EXTINF:3,\nintro.ts');
function response(headers={},body=async()=>good){
 return {url:()=>url,frame:()=>frame,status:()=>200,body,headers:()=>({'access-control-allow-origin':'*','content-length':String(good.length),...headers})};
}
test('reuses a public playlist only within its original frame',async()=>{
 let requests=0;
 const reads=new ManifestReads(async()=>{requests++;return good;});
 reads.observe(response());
 assert.equal(await reads.read(frame,url),good);assert.equal(requests,0);
 await reads.read({...frame},url);assert.equal(requests,1);
});
test('unknown length, oversized, compressed or private playlists stay on the bounded page reader',async()=>{
 for(const headers of [{'content-length':''},{'content-length':'1000001'},{'content-encoding':'gzip'},{'access-control-allow-origin':'https://other.example'}]){
   let requests=0,bodies=0;
   const reads=new ManifestReads(async()=>{requests++;return good;});
   reads.observe(response(headers,async()=>{bodies++;return good;}));
   await Promise.all([reads.read(frame,url),reads.read(frame,url)]);
   assert.equal(requests,1);assert.equal(bodies,0);
 }
});
test('a lost browser response gets a fresh request, failed requests can retry',async()=>{
 let calls=0;
 const reads=new ManifestReads(async()=>{if(++calls===1)throw Error('unavailable');return good;});
 reads.observe(response({},async()=>{throw Error('expired');}));
 await assert.rejects(reads.read(frame,url));
 assert.equal(await reads.read(frame,url),good);
});
test('TS startup overlaps the first two reads at the resume point without downloading twice',async()=>{
 const s=new MovieSource(),calls=[];
 s.playlist={duration:30,segments:[0,10,20].map(start=>({start,url:String(start)}))};
 let resolve;
 const bytes=Buffer.alloc(376);bytes[0]=bytes[188]=0x47;
 s.fetchSegment=async u=>{calls.push(u);if(u==='10')await new Promise(r=>resolve=r);return bytes;};
 const job=s.prepareMedia(12);
 assert.deepEqual(calls,['10','20']);resolve();await job;
 assert.deepEqual(calls,['10','20']);await s.close();
});
import {MovieCatalog} from '../catalog.mjs';
test('only idle catalog browsers transfer once, with fresh playback contexts',async()=>{
 const catalog=new MovieCatalog();let contexts=0,closed=0;
 const browser={isConnected:()=>true,contexts:()=>[{close:async()=>{contexts++;}}],close:async()=>{closed++;}};
 const egress={close:()=>{closed++;}};
 Object.assign(catalog,{browser,egress,pending:1});
 catalog.pages.set('movy',{});
 assert.equal(catalog.takePlaybackBrowser(),null);
 catalog.pending=0;
 assert.deepEqual(catalog.takePlaybackBrowser(),{browser,egress});
 assert.equal(contexts,1);assert.equal(catalog.pages.size,0);
 assert.equal(catalog.takePlaybackBrowser(),null);
 await catalog.close();assert.equal(closed,0);
});
test('Auto overlaps three TS reads and still waits for a continuous startup buffer',async()=>{
 const s=new MovieSource(),calls=[];let release;
 const ts=Buffer.alloc(376);ts[0]=ts[188]=0x47;
 s.playlist={duration:42,segments:[0,7,14,21,28,35].map(start=>({start,url:String(start)}))};
 s.fetchSegment=async u=>{calls.push(u);if(u==='7')await new Promise(r=>release=r);return ts;};
 const job=s.prepareStartup(8,false,()=>{},true);
 assert.deepEqual(calls,['7','14','21']);
 release();await job;assert.deepEqual(calls,['7','14','21','28']);await s.close();
});
test('unsupported fragmented media never starts parallel segment requests',async()=>{
 const s=new MovieSource(),calls=[];
 s.playlist={duration:40,init:'init',segments:[0,10,20,30].map(start=>({start,url:String(start)}))};
 s.fetchSegment=async u=>{calls.push(u);return Buffer.from('pssh');};
 await assert.rejects(s.prepareStartup(0,false,()=>{},true),/protected/);
 assert.deepEqual(calls,['init']);await s.close();
});

test('Cno can change masters after a child playlist fails without retrying the stale master in a loop',async()=>{
 const {PlaylistBackoff}=await import('../cast-discovery.mjs');
 const policy=new PlaylistBackoff();
 const stale={url:'https://example.org/first.m3u8'},next={url:'https://example.org/next.m3u8'};
 policy.fail(stale.url,0);
 assert.deepEqual(policy.available([stale],1499),[]);
 assert.deepEqual(policy.available([stale],1500),[stale]);
 assert.deepEqual(policy.available([stale,next],1600),[next]);
 policy.fail(stale.url,2000);
 assert.deepEqual(policy.available([stale],4999),[]);
 assert.deepEqual(policy.available([stale],5000),[stale]);
 assert.deepEqual(new PlaylistBackoff().available([stale],2001),[stale]);
});
