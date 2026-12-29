import test from 'node:test';
import assert from 'node:assert/strict';
import {MovieSource,parsePlaylist} from '../cast-source.mjs';
import {WatchLibrary,watchMedia} from '../watch-library.mjs';
import {MovieCatalog} from '../catalog.mjs';
test('a missing poster during a checkpoint or catalog refresh keeps saved artwork',()=>{
 const media=watchMedia({title:'Episode',posterURL:'https://image.tmdb.org/t/p/w342/test.jpg'},'https://cinejoy.pk/watch/tv/249522/3/1');
 const lib=Object.assign(Object.create(WatchLibrary.prototype),{entries:new Map(),suppressed:new Set(),now:Date.now,save(){}});
 lib.record(media,{position:100,duration:500});
 lib.record({...media,posterURL:null},{position:110,duration:500});
 const catalog=new MovieCatalog();
 catalog.remember({...media,posterURL:null});
 catalog.remember(lib.get(media.key).media);
 assert.equal(catalog.item(media.id,media).posterURL,media.posterURL);
 assert.equal(lib.snapshot().entries[0].media.poster,true);
});
test('an English timeout retries without replacing earlier track IDs',async()=>{
 const tracks=['en','fr'].map(lang=>({lang,url:'https://fixture.example/'+lang,label:lang}));
 const calls=[],updates=[];
 const src=new MovieSource({fetchBytes:async(frame,url,limit,timeout)=>{
   if(url.endsWith('en')){calls.push(timeout);if(calls.length===1)throw Error('timeout');}
   return Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nTesting\n');
 }});
 src.page={frames:()=>[{locator:()=>({evaluateAll:async()=>tracks})}]};
 await src.discoverSubtitles(new Map(),new Set(),()=>updates.push(src.subtitles.map(t=>t.id)));
 assert.deepEqual(calls,[20000,15000]);
 assert.equal(src.subtitles[0].label,'English');
 assert.equal(src.subtitles[1].id,updates[0][0]);
});
test('quality playlist retries a transient failure and keeps the active resolution',async()=>{
 const list='#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\n1.m4s\n#EXT-X-ENDLIST';
 let attempts=0;
 const src=new MovieSource({fetchBytes:async(frame,url,limit)=>{
   if(url.endsWith('index.m3u8')){
     assert.equal(limit,1000000);
     if(!attempts++)throw Error('Source HTTP 503');
     return Buffer.from(list);
   }
   return Buffer.from('avc1 mp4a');
 }});
 src.playlist=parsePlaylist(list,'https://fixture.example/360/index.m3u8');src.quality=360;
 src.renditions=new Map([[720,{video:'https://fixture.example/720/index.m3u8'}]]);
 const next=await src.prepareQuality(720,0);
 assert.equal(attempts,2);assert.equal(next.quality,720);assert.equal(src.quality,360);
});