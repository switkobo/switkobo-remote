import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {MovieCatalog,catalogItems} from '../catalog.mjs';
import {catalogSnapshot} from '../catalog-cache.mjs';

const items=catalogItems(Array.from({length:12},(_,i)=>({
  url:'https://aether.st/media/tmdb-'+(i<6?'movie':'tv')+'-'+(i+1),
  alt:'Title '+i,text:'2026',poster:'https://image.tmdb.org/t/p/w185/abc.jpg'
})),'aether').map(i=>({...i,genres:[12],privateData:'secret'}));

function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'catalog-'));
  t.after(()=>fs.rmSync(directory,{force:true,recursive:true}));
  return ()=>new MovieCatalog({directory,fetchPoster:async()=>({image:'data:image/jpeg;base64,YQ=='})});
}

test('titles, category filters and posters survive restart without network',async t=>{
  const create=setup(t), first=create();
  first.disk.save('aether','all',items);
  assert.ok(!fs.readFileSync(first.disk.file('aether','all'),'utf8').includes('secret'));
  await first.browse();
  const poster=await first.poster('1','small',{source:'aether',type:'movie'});
  const next=create();
  next.session=next.fetchPoster=()=>{throw Error('offline')};
  assert.equal((await next.browse({type:'tv'})).popular.length,6);
  const result=await next.browse({history:[{media:items[0],position:80}]});
  assert.equal(result.popular.length,12);
  assert.equal(result.recommended.length,8);
  assert.equal(result.popular[0].year,'2026');
  assert.deepEqual(await next.poster('1','small',{source:'aether',type:'movie'}),poster);
  assert.equal(next.disk.load('cinejoy','all'),undefined);
});

test('concurrent loads share a job and a failed manual refresh preserves titles',async t=>{
  const c=setup(t)();
  let calls=0;
  const load=()=>catalogSnapshot(c,'aether','all',false,async()=>{calls++;return items});
  await Promise.all([load(),load()]);
  assert.equal(calls,1);
  await assert.rejects(catalogSnapshot(c,'aether','all',true,async()=>{throw Error('offline')}));
  assert.equal((await load()).items.length,12);
  assert.equal(calls,1);
});

test('stale titles return immediately and refresh only when idle',async t=>{
  const c=setup(t)();
  c.disk.save('aether','all',items);
  const file=c.disk.file('aether','all'), data=JSON.parse(fs.readFileSync(file));
  data.at-=7*3600000;
  fs.writeFileSync(file,JSON.stringify(data));
  const load=()=>catalogSnapshot(c,'aether','all',false,async()=>items.slice(0,8));
  c.playing=()=>true;
  assert.equal((await load()).items.length,12);
  assert.equal(c.loading.size,0);
  c.playing=()=>false;
  assert.equal((await load()).items.length,12);
  await Promise.all(c.loading.values());
  assert.equal((await load()).items.length,8);
  fs.writeFileSync(file,'{');
  assert.equal(c.disk.load('aether','all'),undefined);
});test('new discovery lists retain their own cache and reuse supported detail IDs',async t=>{
 const create=setup(t);
 for(const source of ['shuttletv','sweetfox','cinelite']){
  const c=create();
  let observe;
  c.session=async()=>({
   on:(_,fn)=>{observe=fn},off:()=>{},context:()=>({close:async()=>{}}),
   goto:async url=>{
    const base=source==='sweetfox'?'https://sweetfox.st/tmdb':'https://api.themoviedb.org/3';
    assert.ok(url.includes(source));
    await observe({url:()=>base+'/trending/all/day',ok:()=>true,headers:()=>({}),json:async()=>({results:items.map((i,index)=>({id:index+1,title:i.title,media_type:i.type}))})});
   }
  });
  const result=await c.browse({source});
  assert.equal(result.popular.length,12);
  assert.equal(result.popular[0].source,source);
  assert.equal(create().disk.load(source,'all').items.length,12);
 }
});
test('home only reads saved titles and never starts a browser even with a stale snapshot',async t=>{
 const c=setup(t)();
 c.session=()=>{throw Error('Unexpected network access')};
 assert.equal((await c.browse({cachedOnly:true})).popular.length,0);
 c.discovery.set('aether:all',{items,expires:Date.now()-100});
 assert.equal((await c.browse({cachedOnly:true})).popular.length,12);
 assert.equal(c.loading.size,0);
});
