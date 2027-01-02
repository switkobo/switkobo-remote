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
const screen=(guard,items)=>guard?guard(items):items;
const day=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\d(?:T|$)/.test(value)&&Number.isFinite(Date.parse(value))?value.slice(0,10):'';
export function releaseInfo(data,region,listed=false,today=new Date().toISOString().slice(0,10)){
 const dates=data?.results?.find?.(row=>row?.iso_3166_1===region)?.release_dates;
 const first=(...types)=>(Array.isArray(dates)?dates:[]).filter(d=>types.includes(d?.type)).map(d=>day(d.release_date)).filter(Boolean).sort()[0];
 const digital=first(4),theatre=first(2,3);
 const status=digital<=today?'Digital available':listed?'In cinemas':theatre>today||digital>today?'Coming soon':'';
 return status||digital?{status,region,digital}:undefined;
}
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
   result.push({...this.catalog.publicItem(item),releaseDate:item.releaseDate});
  }
  return result;
 }
 async regions(){
  const data=await this.get('watch/providers/regions');
  return (data.results||[]).filter(r=>/^[A-Z]{2}$/.test(r.iso_3166_1)&&r.english_name).map(r=>({code:r.iso_3166_1,name:r.english_name})).sort((a,b)=>a.name.localeCompare(b.name));
 }
 async nowPlaying(region){
  try{
   const data=await this.get('movie/now_playing',{region});
   return new Set(data.results.map(i=>String(i.id)));
  }catch{return new Set();}
 }
 async releases(items,region=this.region,hide=false,budget=850){
  const today=new Date().toISOString().slice(0,10);
  const recent=items.filter(i=>i.type==='movie'&&day(i.releaseDate)&&Date.parse(i.releaseDate)>=Date.now()-120*86400000);
  if(!recent.length)return items;
  const showing=this.nowPlaying(region);
  const queue=recent.slice();
  let done=false,timer;
  const worker=async()=>{
   while(queue.length&&!done){
    const item=queue.shift();
    const [data,playing]=await Promise.all([this.get('movie/'+item.id+'/release_dates').catch(()=>null),showing]);
    if(done)return;
    const info=releaseInfo(data,region,playing.has(item.id),today);
    if(info)item.release=info;
   }
  };
  await Promise.race([Promise.all(Array.from({length:4},worker)),new Promise(resolve=>{timer=setTimeout(resolve,budget);})]);
  clearTimeout(timer);done=true;
  return hide?items.filter(i=>!i.release||i.release.status==='Digital available'):items;
 }
 // guard, when given, is a kids profile's filter: it keeps only the titles that profile may see.
 async search({query,type='all'},region=this.region,hide=false,guard=null){
  if(type!=='all'&&!kinds.includes(type))throw new RemoteError('Choose movies or series.');
  query=searchQuery(query);
  const data=await this.get('search/'+(type==='all'?'multi':type),{query,include_adult:false});
  return {query,type,source:'tmdb',results:await this.releases(await screen(guard,this.items(data.results,type==='all'?null:type)),region,hide)};
 }
 async browse({type='all',service='all',page=1,network=false,genre=0},history,region=this.region,hide=false,guard=null){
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
   // A kids profile asks TMDB for likely matches first, so a page is not mostly hidden. Each title is still checked by the guard.
   const young=!guard?{}:kind==='movie'?{certification_country:'US','certification.lte':'PG'}:genre?{}:{with_genres:'10762|10751|16'};
   const data=await this.get('discover/'+kind,{...filters,...young,sort_by:'popularity.desc',include_adult:false,page});
   return {items:this.items(data.results,kind),more:page<Math.min(500,data.total_pages)};
  }));
  let popular=pages.length===1?pages[0].items:Array.from({length:20},(_,i)=>pages.map(p=>p.items[i]).filter(Boolean)).flat();
  popular=await this.releases(await screen(guard,popular),region,hide);
  const picks=page===1?recommend(popular,history):{items:[],basis:0};
  return {page,more:pages.some(p=>p.more),popular,recent:[],recommended:picks.items,recommendationBasis:picks.basis};
 }
 async related(input,region=this.region,hide=false,bundle=null,guard=null){
  const ref=catalogRef(input.id,{source:'tmdb',type:input.type});
  const base=ref.type+'/'+ref.id+'/';
  const people=async()=>{
   const path=ref.type==='tv'?'aggregate_credits':'credits';
   const data=Array.isArray(bundle?.[path]?.cast)?bundle[path]:await this.get(base+path);
   const seen=new Set(),cast=[];
   const clean=value=>typeof value==='string'?value.trim().slice(0,100):'';
   for(const actor of Array.isArray(data?.cast)?data.cast:[]){
    const name=clean(actor?.name);
    if(!name||actor.adult||!Number.isSafeInteger(actor.id)||actor.id<1||seen.has(actor.id))continue;
    seen.add(actor.id);
    const roles=Array.isArray(actor.roles)?actor.roles:[];
    const role=roles.filter(r=>clean(r?.character)).sort((a,b)=>(b.episode_count||0)-(a.episode_count||0))[0];
    const photo=typeof actor.profile_path==='string'&&/^\/[a-zA-Z0-9_-]{1,120}\.(?:jpg|png|webp)$/i.test(actor.profile_path)?actor.profile_path.slice(1):null;
    cast.push({name,character:clean(actor.character)||clean(role?.character),photo});
    if(cast.length===12)break;
   }
   return cast;
  };
  const suggestions=async()=>{
   for(const path of ['recommendations','similar']){
    const data=Array.isArray(bundle?.[path]?.results)?bundle[path]:await this.get(base+path);
    const seen=new Set([ref.id]);
    const items=this.items((Array.isArray(data?.results)?data.results:[]).filter(row=>row&&(!row.media_type||row.media_type===ref.type)),ref.type)
     .filter(item=>{if(seen.has(item.id))return false;seen.add(item.id);return true;}).slice(0,12);
    if(items.length)return items;
   }
   return [];
  };
  const [cast,titles]=await Promise.allSettled([people(),suggestions()]);
  if(cast.status==='rejected'&&titles.status==='rejected')throw cast.reason;
  return {cast:cast.value||[],titles:await this.releases(await screen(guard,titles.value||[]),region,hide,bundle&&!hide?120:850)};
 }
 async details(input,region=this.region,hide=false,guard=null){
  const ref=catalogRef(input.id,{source:'tmdb',type:input.type});
  const path=ref.type+'/'+ref.id;
  const base=ref.type==='movie'?'videos,release_dates':'videos';
  const full=input.preview===true;
  const season=full&&ref.type==='tv'?seasonNumber(input.season??1):null;
  const extra=season===null?'credits':'aggregate_credits,season/'+season;
  const basic=()=>this.get(path,{append_to_response:base});
  const data=full?await this.get(path,{append_to_response:base+','+extra+',recommendations,similar'}).catch(basic):await basic();
  const videos=Array.isArray(data.videos?.results)?data.videos.results:[];
  const trailers=videos.filter(v=>v?.site==='YouTube'&&v.type==='Trailer'&&typeof v.key==='string'&&/^[a-zA-Z0-9_-]{11}$/.test(v.key));
  const trailer=(trailers.find(v=>v.official===true)||trailers[0])?.key;
  const item=this.items([{...data,genre_ids:data.genres?.map(g=>g.id)}],ref.type)[0];
  if(!item)throw new RemoteError('Title unavailable.');
  const extras={};
  if(full){
   const rows=data['season/'+season]?.episodes;
   if(season!==null&&Array.isArray(rows))extras.guide={season,episodes:normalizeEpisodes(rows,season)};
   // Never hold the title open for missing extras or slow regional release checks.
   if(data.credits||data.aggregate_credits||data.recommendations){
    let timer;
    const related=await Promise.race([this.related(input,region,hide,data,guard).catch(()=>null),
     new Promise(resolve=>{timer=setTimeout(resolve,150,null);})]);
    clearTimeout(timer);
    if(related)extras.related=related;
   }
  }
  const valid=n=>Number.isSafeInteger(n)&&n>0&&n<1440;
  const lengths=Array.isArray(data.episode_run_time)?data.episode_run_time.filter(valid):[];
  const facts=ref.type==='movie'
   ? (valid(data.runtime)?{runtime:data.runtime}:{})
   : {episodeLengths:[...new Set(lengths)].sort((a,b)=>a-b),
      seasonCount:Number.isSafeInteger(data.number_of_seasons)&&data.number_of_seasons>0?data.number_of_seasons:0,
      latestMinutes:valid(data.last_episode_to_air?.runtime)?data.last_episode_to_air.runtime:null};
  if(ref.type==='movie'){
   const recent=day(item.releaseDate)&&Date.parse(item.releaseDate)>=Date.now()-120*86400000;
   const playing=recent&&await Promise.race([this.nowPlaying(region).then(ids=>ids.has(ref.id)),new Promise(resolve=>setTimeout(resolve,250,false))]);
   const info=releaseInfo(data.release_dates,region,playing);
   if(info)item.release=info;
  }
  return {...item,...extras,...facts,...(trailer?{trailer}:{}),seasons:normalizeSeasons(data.seasons)};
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
