import test from 'node:test';
import assert from 'node:assert/strict';
import {MovieCatalog} from '../catalog.mjs';
import {CinemaDatabase} from '../cinema-db.mjs';
const ref={id:'42',type:'movie'};
function setup(routes){
 const db=new CinemaDatabase(new MovieCatalog(),{});
 db.get=async path=>{if(!routes[path])throw Error('unavailable');return routes[path];};
 return db;
}
test('movie credits and related titles are bounded, deduplicated and filtered',async()=>{
 const person={name:'Ada',id:2,character:'Beth',profile_path:'/ab-C.jpg'};
 const db=setup({'movie/42/credits':{cast:[person,person,{...person,id:3,profile_path:'/../a.jpg'},null]},
 'movie/42/recommendations':{results:[42,4,4,6].map(id=>({id,title:'Other',adult:id===6}))}});
 const {cast,titles}=await db.related(ref);
 assert.deepEqual(cast,[{name:'Ada',character:'Beth',photo:'ab-C.jpg'},{name:'Ada',character:'Beth',photo:null}]);
 assert.deepEqual(titles.map(i=>i.id),['4']);
 await assert.rejects(db.related({...ref,id:'../1'}));
});
test('series use aggregate roles and fall back to similar titles',async()=>{
 const db=setup({'tv/42/aggregate_credits':{cast:[{name:'John',id:3,roles:[{character:'Extra',episode_count:1},{character:'Sam',episode_count:5}]}]},
 'tv/42/recommendations':{results:[]},'tv/42/similar':{results:[{id:7,name:'Another series'}]}});
 const {cast,titles}=await db.related({...ref,type:'tv'});
 assert.equal(cast[0].character,'Sam');assert.equal(titles[0].type,'tv');
});
test('related title and cast failures are independent',async()=>{
 const db=setup({'movie/42/credits':{cast:[{id:7,name:'Jim'}]}});
 assert.equal((await db.related(ref)).cast[0].name,'Jim');
 await assert.rejects(db.related({...ref,id:'3'}));
});

test('one preview lookup includes the saved season, roles and recommendations',async()=>{
 const calls=[];
 const db=new CinemaDatabase(new MovieCatalog(),{});
 db.get=async (path,params)=>{
  calls.push({path,params});
  return {id:42,name:'Series',seasons:[{season_number:3,episode_count:1}],
   'season/3':{episodes:[{episode_number:5,season_number:3,id:999,name:'Return'}]},
   aggregate_credits:{cast:[{id:8,name:'Ada',roles:[{character:'Sam'}]}]},
   recommendations:{results:[{id:77,name:'Next'}]}};
 };
 const result=await db.details({type:'tv',id:'42',preview:true,season:3});
 assert.equal(calls.length,1);
 assert.match(calls[0].params.append_to_response,/aggregate_credits,season\/3,recommendations/);
 assert.equal(result.guide.episodes[0].number,5);
 assert.equal(result.related.cast[0].character,'Sam');
 assert.equal(result.related.titles[0].id,'77');
});
test('a missing bundle never prevents viewing a movie',async()=>{
 const db=new CinemaDatabase(new MovieCatalog(),{});
 db.get=async (path,params)=>{
  if(params.append_to_response.includes('credits'))throw Error('unavailable');
  return {id:42,title:'Movie',runtime:95};
 };
 const result=await db.details({...ref,preview:true});
 assert.equal(result.runtime,95);
 assert.equal(result.related,undefined);
});
