import test from 'node:test';
import assert from 'node:assert/strict';
import {MovieSource,previewRequest} from '../cast-source.mjs';
import {parseMaster} from '../cast-playlist.mjs';
import {CastManager} from '../cast.mjs';

test('prepared player restricts requests to the shell and title metadata',()=>{
 const allowed=(kind,url)=>previewRequest({url:()=>url,resourceType:()=>kind});
 assert.equal(allowed('document','https://cinesrc.st/embed/movie/42'),true);
 assert.equal(allowed('fetch','https://api.themoviedb.org/3/tv/42'),true);
 for(const kind of ['fetch','xhr','media']){
  for(const url of ['https://cdn.example/a.jpg','https://cinesrc.st/hls/01.ts','https://cdn.example/list.m3u8','https://cinesrc.st/api/chunk.mp4','http://cinesrc.st/api/c','https://user@cinesrc.st/api/c'])assert.equal(allowed(kind,url),false);
 }
});
test('English main audio beats a foreign default or English commentary',()=>{
 const master=['#EXTM3U',...['hi','en','en-GB'].map((lang,i)=>'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="'+['Hindi','Commentary','English'][i]+'",LANGUAGE="'+lang+'",DEFAULT='+(i?'NO':'YES')+',URI="'+i+'.m3u8"'),'#EXT-X-STREAM-INF:BANDWIDTH=500,AUDIO="a",RESOLUTION=1280x720','v.m3u8'].join('\n');
 assert.equal(parseMaster(master,'https://example.org/video.m3u8',720).audio.url,'https://example.org/2.m3u8');
});
const track=prefix=>({duration:36,segments:Array.from({length:6},(_,i)=>({url:prefix+i,start:i*6,duration:6}))});
test('startup requires continuous audio, video and good speed at the resume point',()=>{
 const s=new MovieSource();s.playlist=track('v');s.audioPlaylist=track('a');
 for(const k of ['v1','v2','a1','a3'])s.cache.set(k,Buffer.alloc(1));
 assert.equal(s.fastStartReady(1,2500),false);
 s.cache.set('a2',Buffer.alloc(1));
 assert.equal(s.fastStartReady(1,2500),true);
 assert.equal(s.fastStartReady(1,5600),false);
 s.hadStartupRetry=true;assert.equal(s.fastStartReady(1,2500),false);
});
test('fast playback releases at 12s and continues filling to 22s without duplicate reads',async()=>{
 const s=new MovieSource();s.playlist=track('v');const seen=[];
 let done;const gate=new Promise(resolve=>{done=resolve;});
 s.fetchSegment=async url=>{seen.push(url);if(url==='v2'||url==='v3')await gate;return Buffer.alloc(1);};
 await s.prime(0,22,performance.now());
 assert.equal(s.earlyIndex,0);assert.equal(s.cache.size,2);
 done();await s.prime(0);assert.equal(s.cache.size,4);
 assert.deepEqual(seen.sort(),['v0','v1','v2','v3']);await s.close();
});
test('a preview is unique per episode and cancelled on changes without starting a TV session',async()=>{
 const browser={close:async()=>{}};
 const cast=new CastManager({catalog:{takePlaybackBrowser:()=>({browser,egress:{close(){}}})},sourceFactory:()=>({open:async(url,{preview})=>{await preview.gate;},close:async()=>{}})});
 const a={type:'tv',id:'42',season:2,episode:4};
 cast.preparePreview(a);const first=cast.preview;
 cast.preparePreview(a);assert.equal(first,cast.preview);
 cast.preparePreview({...a,episode:5});assert.equal(first.closed,true);
 assert.equal(cast.preview.key,'tv:42:2:5');
 assert.equal(cast.active(),false);
 assert.throws(()=>cast.preparePreview({...a,id:'42?redirect=1'}));
 const next=cast.preview;cast.preparePreview(null);assert.equal(next.closed,true);
 assert.equal(await next.gate,null);
});

test('only the matching Auto start claims the prepared source with the final quality',async t=>{
 const browser={close:async()=>{}};
 let chosen,release;
 const cast=new CastManager({catalog:{takePlaybackBrowser:()=>({browser,egress:{close(){}}})},
  store:{data:{profile:{address:'tv'}}},adapter:()=> 'local',playerFactory:()=>({}),
  sourceFactory:()=>({title:'Example',playlist:{duration:3600},subtitles:[],
    open:async(url,opts)=>{
      if(!opts.preview)return new Promise(r=>{release=r;});
      chosen=await opts.preview.gate;
    },close:async()=>{release?.();}})});
 t.after(()=>cast.close());
 const media={type:'tv',id:'42',season:2,episode:4,title:'Example'};
 cast.preparePreview(media);
 const prepared=cast.preview.source;
 cast.loadAt=async()=>{};
 cast.start({url:'https://cinejoy.pk/watch/tv/42/2/4',media,quality:1080});
 await cast.job;
 assert.equal(cast.source,prepared);
 assert.equal(chosen.quality,1080);
 assert.equal(cast.watch.provider,'shuttletv');
 assert.equal(cast.preview,null);
});

test('steady medium speed needs a longer verified buffer, never shortened after retries',()=>{
 const s=new MovieSource();s.playlist=track('v');s.audioPlaylist=track('a');
 for(const k of ['v0','v1','v2','a0','a1'])s.cache.set(k,Buffer.alloc(1));
 assert.equal(s.fastStartReady(0,8800),false);
 s.cache.set('a2',Buffer.alloc(1));
 assert.equal(s.fastStartReady(0,8800),true);
 assert.equal(s.fastStartReady(0,10000),false);
 s.hadStartupRetry=true;assert.equal(s.fastStartReady(0,8800),false);
});
