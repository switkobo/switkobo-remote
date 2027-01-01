import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {household} from '../viewers.mjs';
import {WatchLibrary,watchMedia} from '../watch-library.mjs';
import {CinemaDatabase,activateDatabase,databaseOptions} from '../cinema-db.mjs';
import {MovieCatalog,normalizeEpisodes} from '../catalog.mjs';
import {CastManager} from '../cast.mjs';

function setup(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cinema-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}
const item={source:'cinejoy',id:'157336',title:'Interstellar',type:'movie'};
const url='https://cinejoy.pk/watch/movie/157336';
test('old checkpoints survive, playback stays with the starting profile and watchlists persist',t=>{
 const dir=setup(t),root=new WatchLibrary(dir);
 root.record(watchMedia(item,url),{position:67,duration:2000,quality:720});
 const users=household(root);
 const {viewer}=users.change('main',{action:'create',name:'Guest'});
 const guest=users.select(viewer.id);
 assert.equal(guest.entries.size,0);
 const cast=new CastManager({library:root,store:{data:{profile:{address:'192.168.0.2'}}},adapter:()=> '192.168.0.1',sourceFactory:()=>({}),playerFactory:()=>({})});
 cast.prepare=async()=>{};
 cast.start({url,media:item,manual:true},{library:guest});
 assert.equal(cast.resume,null);
 users.select('main');
 cast.confirmed={position:100,duration:2000,quality:720};cast.saveProgress(true);
 const show={...item,type:'tv'};
 for(const episode of [1,2])users.change(viewer.id,{action:'save',item:{...show,episode}});
 users.change(viewer.id,{action:'region',region:'GB'});
 const restored=household(new WatchLibrary(dir));
 assert.equal(restored.snapshot('main').entries[0].position,67);
 assert.equal(restored.snapshot('main').watchlist.length,0);
 assert.equal(restored.snapshot(viewer.id).entries[0].position,100);
 assert.equal(restored.snapshot(viewer.id).viewer.region,'GB');
 assert.equal(restored.snapshot('main').viewer.region,undefined);
 restored.select(viewer.id).manage({action:'clear',confirm:true});
 assert.equal(restored.snapshot(viewer.id).watchlist.length,1);
 assert.equal(restored.snapshot('main').entries.length,1);
 assert.equal(restored.change(viewer.id,{action:'unsave',item:show}).watchlist.length,0);
 assert.throws(()=>users.select('../untrusted'));
 assert.throws(()=>users.change('main',{action:'create',name:' guest '}));
});
test('bad profile data is preserved and cannot rewrite the original library',t=>{
 const dir=setup(t),file=path.join(dir,'cinema-profiles.json');
 fs.writeFileSync(file,'bad data');
 const users=household(new WatchLibrary(dir));
 assert.throws(()=>users.change('main',{action:'create',name:'Guest'}));
 assert.equal(fs.readFileSync(file,'utf8'),'bad data');
});
test('database filters by region, separates network from availability and caches only public catalogue data',async()=>{
 const urls=[];
 const db=new CinemaDatabase(new MovieCatalog(),{token:'test-only',fetcher:async(url,opts)=>{
  urls.push(new URL(url));assert.equal(opts.headers.Authorization,'Bearer test-only');
  return {ok:true,json:async()=>({results:[{id:1,name:'A show',genre_ids:[2]}],total_pages:4})};
 }});
 const input={service:'netflix',type:'tv'};
 const page=await db.browse(input,[],'GB');
 assert.equal(page.popular[0].source,'tmdb');assert.equal(page.more,true);
 assert.equal(urls[0].searchParams.get('watch_region'),'GB');
 assert.equal(urls[0].searchParams.get('with_watch_providers'),'8');
 const personal=await db.browse(input,[{position:80,media:{type:'tv',id:'5',genres:[2]}}],'GB');
 assert.equal(personal.recommended.length,1);assert.equal(urls.length,1);
 await db.browse({...input,network:true},[],'NG');
 assert.equal(urls[1].searchParams.get('with_networks'),'213');
 assert.equal(urls[1].searchParams.has('watch_region'),false);
 await assert.rejects(db.browse({page:501},[]));
});
test('studio credits are distinct from subscription availability',async()=>{
 const db=new CinemaDatabase(new MovieCatalog(),{token:'test-only',fetcher:async url=>{
  const u=new URL(url);
  if(u.pathname.endsWith('/search/company'))return {ok:true,json:async()=>({results:[{id:123,name:'Walt Disney Pictures'}]})};
  assert.equal(u.searchParams.get('with_companies'),'123');
  assert.equal(u.searchParams.has('with_watch_providers'),false);
  return {ok:true,json:async()=>({results:[],total_pages:0})};
 }});
 await db.browse({type:'movie',service:'disney',network:true},[]);
});

test('private setup verifies before saving, never overwrites and survives restart',async t=>{
 const file=path.join(setup(t),'.env.tmdb'),token='mock.read.token';
 const fetcher=async()=>Response.json({results:[{iso_3166_1:'NG',english_name:'Nigeria'}]});
 await assert.rejects(activateDatabase(file,{}, {token:token+'\nBAD=1',fetcher}));
 await assert.rejects(activateDatabase(file,{}, {token,fetcher:async()=>new Response(null,{status:401})}));
 assert.equal(fs.existsSync(file),false);
 const db=await activateDatabase(file,{}, {token,fetcher});
 assert.equal((await db.regions())[0].code,'NG');
 await assert.rejects(activateDatabase(file,{}, {token:'other.read.token',fetcher}));
 assert.equal(databaseOptions(file,{}).token,token);
});

test('Cinema keeps film runtimes separate from series and individual episode lengths',async()=>{
 const db=new CinemaDatabase(new MovieCatalog(),{token:'test',fetcher:async url=>{
  const data=url.includes('season/')?{episodes:[{id:9123,episode_number:1,runtime:53},{id:9124,episode_number:2,runtime:0}]}:
   url.includes('movie/')?{id:1,title:'Movie',runtime:166,genres:[{id:878}]}:
    {id:2,name:'Show',runtime:130,episode_run_time:[49,41,0,49,null],number_of_seasons:3,last_episode_to_air:{runtime:56}};
  return Response.json(data);
 }});
 const film=await db.details({type:'movie',id:'1'});
 assert.equal(film.runtime,166);
 assert.deepEqual(film.genres,[878]);
 const show=await db.details({type:'tv',id:'2'});
 assert.equal(show.runtime,undefined);
 assert.deepEqual(show.episodeLengths,[41,49]);
 assert.equal(show.seasonCount,3);
 assert.equal(show.latestMinutes,56);
 const {episodes}=await db.episodes({type:'tv',id:'2',season:1});
 assert.equal(episodes[0].runtime,53);
 assert.equal(episodes[1].runtime,undefined);
});

test('profile identity and catalogue region persist together and invalid edits leave them intact',t=>{
 const dir=setup(t),users=household(new WatchLibrary(dir));
 const {viewer}=users.change('main',{action:'create',name:'Ada',region:'NG',avatar:2});
 assert.equal(viewer.region,'NG');
 const read=()=>household(new WatchLibrary(dir)).info(viewer.id).profiles.find(p=>p.id===viewer.id);
 assert.deepEqual(read(),{id:viewer.id,name:'Ada',region:'NG',avatar:2});
 for(const invalid of [{region:'bad'},{avatar:-1},{avatar:4},{avatar:'2'}]){
  assert.throws(()=>users.change(viewer.id,{action:'rename',name:'Changed',...invalid}));
  assert.equal(read().name,'Ada');
 }
 users.change(viewer.id,{action:'rename',name:'Kai',avatar:0,region:'GB'});
 assert.deepEqual(read(),{id:viewer.id,name:'Kai',region:'GB',avatar:0});
});

test('episode thumbnails stay on the fixed image service',async()=>{
 const catalog=new MovieCatalog({fetchPoster:async path=>({image:path})});
 const [episode]=normalizeEpisodes([{id:1,episode_number:1,still_path:'/test.jpg'}],1);
 assert.equal(episode.still,'test.jpg');
 assert.throws(()=>catalog.still('../test.jpg'));
 assert.equal((await catalog.still(episode.still)).image,'/t/p/w780/test.jpg');
});

test('Cinema selects an official YouTube trailer with title details and rejects invalid keys',async()=>{
 const db=new CinemaDatabase(new MovieCatalog(),{token:'test',fetcher:async url=>{
  assert.equal(new URL(url).searchParams.get('append_to_response'),url.includes('/movie/')?'videos,release_dates':'videos');
  const clip={site:'YouTube',type:'Trailer',official:true,key:'abcdefghij1'};
  const results=[{...clip,key:'../bad?path'},{...clip,type:'Clip'},{...clip,site:'Other'}];
  if(url.includes('/movie/'))results.push({...clip,official:false,key:'abcdefghij2'},clip);
  return new Response(JSON.stringify({id:1,title:'Film',name:'Series',videos:{results}}));
 }});
 assert.equal((await db.details({type:'movie',id:'1'})).trailer,'abcdefghij1');
 const series=await db.details({type:'tv',id:'1'});
 assert.equal(series.trailer,undefined);

});
