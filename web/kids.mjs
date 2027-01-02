import fs from 'node:fs';
import path from 'node:path';
import {RemoteError} from './protocol.mjs';

// Ratings a kids profile may see: the parental-guidance level and below in each system.
// A title rated above this, or with no rating in any of these countries, stays hidden.
export const kidsRatings={
 US:['G','PG','TV-Y','TV-Y7','TV-Y7-FV','TV-G','TV-PG'],
 GB:['U','PG'],
 CA:['G','PG','C','C8'],
 AU:['G','PG','P','C'],
 IE:['G','PG'],
 NZ:['G','PG'],
 DE:['0','6']
};
const unrated=new Set(['','NR','UNRATED','NOT RATED','EXEMPT','E']);
const idPattern=/^[1-9]\d{0,9}$/;
const plain=s=>String(s||'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const label=value=>typeof value==='string'?value.trim().toUpperCase().slice(0,12):'';

// Reads the certifications TMDB returns with release_dates (films) or content_ratings (series).
export function certifications(data,type){
 const found={};
 const rows=type==='movie'?data?.release_dates?.results:data?.content_ratings?.results;
 for(const row of Array.isArray(rows)?rows:[]){
  const country=row?.iso_3166_1;
  if(!Object.hasOwn(kidsRatings,country))continue;
  const values=type==='movie'?(Array.isArray(row.release_dates)?row.release_dates.map(r=>r?.certification):[]):[row.rating];
  const usable=[...new Set(values.map(label).filter(v=>!unrated.has(v)))].slice(0,8);
  if(usable.length)found[country]=[...(found[country]||[]),...usable];
 }
 return found;
}
// The profile's own region decides when it has a rating. Otherwise the first listed country that rated the title does.
// Every rating that country gave must be within the limit, so an unrated cut cannot carry a film through.
export function kidsVerdict(record,region){
 if(!record||record.adult||!record.certs)return false;
 for(const country of [...new Set([region,...Object.keys(kidsRatings)])]){
  const given=record.certs[country];
  if(!Object.hasOwn(kidsRatings,country)||!Array.isArray(given)||!given.length)continue;
  return given.every(value=>kidsRatings[country].includes(value));
 }
 return false;
}
const sameTitle=(item,record)=>{const wanted=plain(item.title);return Boolean(wanted)&&record.titles.includes(wanted);};

export class KidsGuard{
 constructor(directory,{database=()=>null,now=Date.now}={}){
  this.file=directory?path.join(directory,'kids-ratings.json'):null;this.database=database;this.now=now;this.titles=new Map();this.jobs=new Map();this.timer=null;
  try{
   if(fs.statSync(this.file).size>2097152)throw Error();
   const data=JSON.parse(fs.readFileSync(this.file,'utf8'));
   if(data.version!==1)throw Error();
   for(const [key,r] of Object.entries(data.titles)){
    if(/^(movie|tv):[1-9]\d{0,9}$/.test(key)&&Number.isFinite(r.at)&&typeof r.adult==='boolean'&&Array.isArray(r.titles)&&r.certs&&typeof r.certs==='object')this.titles.set(key,r);
   }
  }catch{}
 }
 save(){
  if(!this.file||this.timer)return;
  // Ratings arrive in bursts while a page of titles is checked, so one write covers them.
  this.timer=setTimeout(()=>{this.timer=null;this.flush();},1500);this.timer.unref?.();
 }
 flush(){
  if(!this.file)return;
  try{fs.writeFileSync(this.file+'.tmp',JSON.stringify({version:1,titles:Object.fromEntries(this.titles)}),{mode:0o600});fs.renameSync(this.file+'.tmp',this.file);}catch{}
 }
 close(){clearTimeout(this.timer);if(this.timer){this.timer=null;this.flush();}}
 async record(type,id){
  const key=type+':'+id,known=this.titles.get(key);
  // A rated title is trusted for a month. An unrated one is asked about again the next day.
  if(known&&this.now()-known.at<(Object.keys(known.certs).length?30:1)*86400000)return known;
  if(this.jobs.has(key))return this.jobs.get(key);
  const database=this.database();
  if(!database)return null;
  const job=(async()=>{
   try{
    const data=await database.get(type+'/'+id,{append_to_response:type==='movie'?'release_dates':'content_ratings'});
    const record={at:this.now(),adult:data?.adult===true,titles:[...new Set([data?.title,data?.name,data?.original_title,data?.original_name].map(plain).filter(Boolean))],certs:certifications(data,type)};
    this.titles.delete(key);this.titles.set(key,record);
    while(this.titles.size>4000)this.titles.delete(this.titles.keys().next().value);
    this.save();
    return record;
   }catch{return known||null;}
   finally{this.jobs.delete(key);}
  })();
  this.jobs.set(key,job);
  return job;
 }
 async allows(item,region){
  if(!item||!['movie','tv'].includes(item.type)||!idPattern.test(String(item.id||'')))return false;
  const record=await this.record(item.type,String(item.id));
  if(!record)return false;
  // Other catalogues reuse TMDB numbers only by convention, so the rating counts only when the title matches too.
  if(item.source!=='tmdb'&&!sameTitle(item,record))return false;
  return kidsVerdict(record,region);
 }
 async filter(items,region,read=item=>item){
  const list=Array.isArray(items)?items:[],keep=new Array(list.length).fill(false);
  let next=0;
  const worker=async()=>{while(next<list.length){const index=next++;keep[index]=await this.allows(read(list[index]),region);}};
  await Promise.all(Array.from({length:Math.min(6,list.length)},worker));
  return list.filter((_,index)=>keep[index]);
 }
 async require(item,region){
  if(!(await this.allows(item,region)))throw new RemoteError('This title is not available on a kids profile.',403);
 }
}
// A kids profile on a helper without ratings sees nothing.
export const closedGuard={allows:async()=>false,filter:async()=>[],require:async()=>{throw new RemoteError('This title is not available on a kids profile.',403);}};
