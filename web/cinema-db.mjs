import fs from 'node:fs';
import {parseEnv} from 'node:util';
import {RemoteError} from './protocol.mjs';
import {catalogRef,metadataItems,normalizeEpisodes,normalizeSeasons,searchQuery,seasonNumber} from './catalog.mjs';
import {recommend} from './catalog-discovery.mjs';

export function databaseOptions(file,environment=process.env){
 let local={};
 try{if(fs.statSync(file).size<65536)local=parseEnv(fs.readFileSync(file,'utf8'));}catch{}
 const token=(environment.TMDB_READ_TOKEN||local.TMDB_READ_TOKEN||'').trim();
 const region=(environment.TMDB_REGION||local.TMDB_REGION||'NG').trim().toUpperCase();
 return {token,region:/^[A-Z]{2}$/.test(region)?region:'NG'};
}
const services=new Map([['netflix','8'],['prime','9|119'],['disney','337'],['apple','350'],['max','1899']]);
const networks=new Map([['netflix','213'],['prime','1024'],['disney','2739'],['apple','2552']]);
const studios=new Map([['netflix','Netflix'],['prime','Amazon MGM Studios'],['disney','Walt Disney Pictures'],['apple','Apple Studios']]);
const kinds=['tv','movie'];
export class CinemaDatabase{
 constructor(catalog,{token,region='NG',fetcher=fetch}){
  this.catalog=catalog;this.token=token;this.region=region;this.fetcher=fetcher;this.cache=new Map();
 }
 async get(path,params={}){
  const url='https://api.themoviedb.org/3/'+path+'?'+new URLSearchParams(params);
  const found=this.cache.get(url);
  if(found?.expires>Date.now())return found.job;
  const job=(async()=>{
   try{
    const response=await this.fetcher(url,{headers:{Authorization:'Bearer '+this.token},signal:AbortSignal.timeout(9000),redirect:'error'});
    if(response.status===401)throw new RemoteError('Check the TMDB read token on the server.',503);
    if(!response.ok)throw Error();
    return await response.json();
   }catch(e){
    this.cache.delete(url);
    if(e instanceof RemoteError)throw e;
    throw new RemoteError('TMDB did not respond. Try again or choose another catalogue.',503);
   }
  })();
  this.cache.set(url,{job,expires:Date.now()+600000});
  if(this.cache.size>90)this.cache.delete(this.cache.keys().next().value);
  return job;
 }
 items(rows,type){
  const result=[];
  for(const row of rows||[]){
   if(row?.adult)continue;
   const item=metadataItems([{...row,media_type:type||row?.media_type}],'tmdb')[0];
   if(!item)continue;
   const cache=this.catalog.items;
   cache.delete(item.key);cache.set(item.key,item);
   if(cache.size>160)cache.delete(cache.keys().next().value);
   result.push(this.catalog.publicItem(item));
  }
  return result;
 }
 async regions(){
  const data=await this.get('watch/providers/regions');
  return (data.results||[]).filter(r=>/^[A-Z]{2}$/.test(r.iso_3166_1)&&r.english_name).map(r=>({code:r.iso_3166_1,name:r.english_name})).sort((a,b)=>a.name.localeCompare(b.name));
 }
 async search({query,type='all'}){
  if(type!=='all'&&!kinds.includes(type))throw new RemoteError('Choose movies or series.');
  query=searchQuery(query);
  const data=await this.get('search/'+(type==='all'?'multi':type),{query,include_adult:false});
  return {query,type,source:'tmdb',results:this.items(data.results,type==='all'?null:type)};
 }
 async browse({type='all',service='all',page=1,network=false,genre=0},history,region=this.region){
  if(!Number.isInteger(page)||page<1||page>500||!['all',...kinds].includes(type))throw new RemoteError('Choose a valid page and title type.');
  if(service!=='all'&&!services.has(service))throw new RemoteError('Choose a streaming service.');
  if(network&&!networks.has(service))throw new RemoteError('Choose a series network.');
  let credits;
  if(network&&type==='movie'){
   const name=studios.get(service);
   const result=await this.get('search/company',{query:name});
   const studio=result.results?.find(r=>r.name===name&&Number.isSafeInteger(r.id));
   if(!studio)throw new RemoteError('No matching production company found. Try availability instead.');
   credits={with_companies:studio.id};
  }else if(network)credits={with_networks:networks.get(service)};
  const filters=credits|| (service==='all'?{}:{
   watch_region:region,with_watch_providers:services.get(service),with_watch_monetization_types:'flatrate'
  });
  if(!Number.isSafeInteger(genre)||genre<0||genre>99999)throw new RemoteError('Choose a valid genre.');
  if(genre)filters.with_genres=genre;
  const pages=await Promise.all((network&&type!=='movie'?['tv']:type==='all'?kinds:[type]).map(async kind=>{
   const data=await this.get('discover/'+kind,{...filters,sort_by:'popularity.desc',include_adult:false,page});
   return {items:this.items(data.results,kind),more:page<Math.min(500,data.total_pages)};
  }));
  const popular=pages.length===1?pages[0].items:Array.from({length:20},(_,i)=>pages.map(p=>p.items[i]).filter(Boolean)).flat();
  const picks=page===1?recommend(popular,history):{items:[],basis:0};
  return {page,more:pages.some(p=>p.more),popular,recent:[],recommended:picks.items,recommendationBasis:picks.basis};
 }
 async details(input){
  const ref=catalogRef(input.id,{source:'tmdb',type:input.type});
  const data=await this.get(ref.type+'/'+ref.id,{append_to_response:'videos'});
  const videos=Array.isArray(data.videos?.results)?data.videos.results:[];
  const trailers=videos.filter(v=>v?.site==='YouTube'&&v.type==='Trailer'&&typeof v.key==='string'&&/^[a-zA-Z0-9_-]{11}$/.test(v.key));
  const trailer=(trailers.find(v=>v.official===true)||trailers[0])?.key;
  const item=this.items([{...data,genre_ids:data.genres?.map(g=>g.id)}],ref.type)[0];
  if(!item)throw new RemoteError('Title unavailable.');
  const valid=n=>Number.isSafeInteger(n)&&n>0&&n<1440;
  const lengths=Array.isArray(data.episode_run_time)?data.episode_run_time.filter(valid):[];
  const facts=ref.type==='movie'
   ? (valid(data.runtime)?{runtime:data.runtime}:{})
   : {episodeLengths:[...new Set(lengths)].sort((a,b)=>a-b),
      seasonCount:Number.isSafeInteger(data.number_of_seasons)&&data.number_of_seasons>0?data.number_of_seasons:0,
      latestMinutes:valid(data.last_episode_to_air?.runtime)?data.last_episode_to_air.runtime:null};
  return {...item,...facts,...(trailer?{trailer}:{}),seasons:normalizeSeasons(data.seasons)};
 }
 async episodes(input){
  const ref=catalogRef(input.id,{source:'tmdb',type:'tv'}),season=seasonNumber(input.season);
  const data=await this.get('tv/'+ref.id+'/season/'+season);
  return {season,episodes:normalizeEpisodes(data.episodes,season)};
 }
}

export async function activateDatabase(file,catalog,options){
 const {token}=options;
 if(typeof token!=='string'||token.length>4096||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token))
  throw new RemoteError('Enter the TMDB API Read Access Token.',400);
 const db=new CinemaDatabase(catalog,options);
 if(!(await db.regions()).length)throw new RemoteError('Could not verify the TMDB catalogue.',503);
 // A separate, exclusive file preserves other settings and prevents replacement.
 fs.writeFileSync(file,'TMDB_READ_TOKEN='+token+'\n',{mode:0o600,flag:'wx'});
 return db;
}
