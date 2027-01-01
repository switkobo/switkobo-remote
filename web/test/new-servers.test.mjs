import test from 'node:test';
import assert from 'node:assert/strict';
import {movieURL} from '../cast-source.mjs';
import {watchMedia} from '../watch-library.mjs';
import {MovieCatalog} from '../catalog.mjs';
for(const [source,movie,tv] of [
 ['sweetfox','https://sweetfox.st/#title/movie/10378','https://sweetfox.st/#title/tv/1396?s=2&e=3'],
 ['cinelite','https://cinelite.st/watch/10378','https://cinelite.st/watch/1396/2/3'],
 ['shuttletv','https://shuttletv.pk/watch/10378','https://shuttletv.pk/watch/1396?s=2&e=3']
]){
 test(source+' retains its validated movie and episode routes in history',async()=>{
  for(const link of [movie,tv]){
   assert.equal(movieURL(link),link);
   const saved=watchMedia({source:'aether'},link);
   assert.equal(saved.page,link);
   assert.equal(saved.provider,source);
   assert.equal(saved.source,'aether');
   assert.equal(saved.key,link===tv?'tv:1396:2:3':'movie:10378');
   assert.throws(()=>movieURL(link+'x'));
  }
  const c=new MovieCatalog(),key=source+'-tv-1396';
  c.items.set(key,{key,source,type:'tv',id:'1396',seasons:[{number:2}]});
  c.seasonData.set(key+':2',[{number:3}]);
  assert.equal((await c.episodes('1396',2,{source,type:'tv'})).episodes[0].number,3);
 });
}
import {playbackPage} from '../cast-source.mjs';
import {routes} from '../provider-race.mjs';
test('manual providers open the same watch pages as the Season 3 episode cards',()=>{
 const episode=routes({type:'tv',id:'249522',season:3,episode:3});
 assert.equal(playbackPage(episode.sweetfox()),'https://sweetfox.st/#watch/tv/249522?s=3&e=3');
 assert.equal(playbackPage(episode.cinelite()),'https://cinelite.st/watch/249522/3/3');
 assert.equal(playbackPage(routes({type:'movie',id:'390043'}).sweetfox()),'https://sweetfox.st/#watch/movie/390043?s=1&e=1');
 assert.equal(playbackPage(routes({type:'tv',id:'42',season:0,episode:12}).sweetfox()),'https://sweetfox.st/#watch/tv/42?s=0&e=12');
 assert.throws(()=>playbackPage('https://sweetfox.st/#title/tv/249522?s=3&e=3&extra=x'));
});

for(const [provider,url] of [['dulo','https://dulo.foo/watch/movie/157336'],['fourmovie','https://4movie.in/movie/157336']]){
 test(provider+' supports manual movie routes and preserves the search catalog',()=>{
  assert.equal(routes({type:'movie',id:'157336'})[provider](),url);
  assert.equal(routes({type:'tv',id:'157336',season:1,episode:1})[provider],undefined);
  assert.equal(watchMedia({source:'movy'},url).source,'movy');
  assert.equal(watchMedia({},url).provider,provider);
  assert.equal(watchMedia({},url).source,'cinejoy');
  for(const bad of [url+'?s=1',url+'#x',url+'/1/1',url.replace('/movie/','/tv/')])assert.throws(()=>movieURL(bad));
 });
}

test('ShuttleTV opens its player with the exact movie or episode while history retains the provider page',()=>{
 for(const [media,path] of [
  [{type:'movie',id:'390043'},'movie/390043'],
  [{type:'tv',id:'249522',season:3,episode:3},'tv/249522?s=3&e=3'],
  [{type:'tv',id:'42',season:0,episode:1},'tv/42?s=0&e=1']
 ]){
  const page=routes(media).shuttletv();
  assert.equal(playbackPage(page),'https://cinesrc.st/embed/'+path);
  assert.equal(watchMedia({},page).page,page);
 }
 assert.throws(()=>playbackPage('https://shuttletv.pk/watch/42?s=3&e=3&redirect=x'));
});

test('BikiniFlix retains a specific episode and rejects incomplete or ambiguous links',()=>{
 const path='https://bikiniflix.xyz/watch/tv/1396';
 const saved=watchMedia({source:'tmdb'},path+'?season=2&episode=3');
 assert.equal(saved.key,'tv:1396:2:3');assert.equal(saved.provider,'bikiniflix');
 for(const suffix of ['','?season=2','?season=2&episode=0','?season=2&episode=3&episode=4'])assert.throws(()=>movieURL(path+suffix));
});
