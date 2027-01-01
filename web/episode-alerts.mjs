import fs from 'node:fs';
import path from 'node:path';

const idPattern=/^[1-9]\d{0,9}$/,dayPattern=/^\d{4}-\d\d-\d\d$/;
const count=(n,max)=>Number.isSafeInteger(n)&&n>=1&&n<=max;
const plain=s=>String(s||'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const clean=(s,max)=>typeof s==='string'?s.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,max):'';
const mark=e=>count(e?.season,999)&&count(e.episode,9999)&&dayPattern.test(e.date||'');
// An episode counts as aired only once its whole air date is behind us (UTC), and specials never count.
export function airedEpisode(row,today){
 if(!row||!count(row.season_number,999)||!count(row.episode_number,9999)||typeof row.air_date!=='string'||!dayPattern.test(row.air_date)||!Number.isFinite(Date.parse(row.air_date))||row.air_date>=today)return null;
 return {season:row.season_number,episode:row.episode_number,date:row.air_date,name:clean(row.name,120)};
}
export const isNewer=(next,known)=>!known||next.season>known.season||(next.season===known.season&&next.episode>known.episode);
// TMDB can keep an episode under "next" for a while after it airs, so both are read.
export function latestAired(data,today){
 return [data?.last_episode_to_air,data?.next_episode_to_air].map(row=>airedEpisode(row,today)).filter(Boolean).reduce((best,e)=>isNewer(e,best)?e:best,null);
}
export class EpisodeAlerts{
 constructor(directory,{push=null,titles=()=>[],database=()=>null,playing=()=>false,now=Date.now,interval=6*3600000,recent=14}={}){
  this.file=path.join(directory,'episode-alerts.json');this.push=push;this.titles=titles;this.database=database;this.playing=playing;this.now=now;this.interval=interval;this.recent=recent;this.checking=false;this.timer=null;
  this.data={version:1,checkedAt:0,series:{}};
  // A damaged file starts again from a silent baseline, so it can never cause a repeat alert.
  try{
   if(fs.statSync(this.file).size>262144)throw Error();
   const data=JSON.parse(fs.readFileSync(this.file,'utf8')),rows=Object.entries(data.series);
   if(data.version!==1||!Number.isFinite(data.checkedAt)||(data.quiet!==undefined&&data.quiet!==true)||rows.length>400||!rows.every(([id,e])=>idPattern.test(id)&&mark(e)&&(e.failed===undefined||(count(e.failed.season,999)&&count(e.failed.episode,9999)&&count(e.failed.count,3)))))throw Error();
   this.data=data;
  }catch{}
 }
 save(){
  try{fs.writeFileSync(this.file+'.tmp',JSON.stringify(this.data),{mode:0o600});fs.renameSync(this.file+'.tmp',this.file);return true;}catch{return false;}
 }
 available(){return Boolean(this.push&&this.database());}
 // One entry per series across every profile. A TMDB entry wins over another source's copy.
 series(){
  const found=new Map();
  for(const item of this.titles()){
   if(item?.type!=='tv'||!idPattern.test(item.id||'')||!clean(item.title,180)||!/^[a-z]{2,16}$/.test(item.source||''))continue;
   const known=found.get(item.id);
   if(!known||(known.source!=='tmdb'&&item.source==='tmdb'))found.set(item.id,item);
  }
  return [...found.values()].slice(0,120);
 }
 async check({force=false}={}){
  const database=this.database();
  if(this.checking||!database||!this.push||this.playing())return;
  if(!force&&this.now()-this.data.checkedAt<this.interval)return;
  this.checking=true;
  try{
   const saved=this.series();
   let pruned=false;
   for(const id of Object.keys(this.data.series))if(!saved.some(item=>item.id===id)){delete this.data.series[id];pruned=true;}
   // With nobody to tell there is nothing to ask TMDB. The next round with a device only catches up, so opting in never replays what aired before.
   if(!this.push.episodeDevices()){if(pruned||!this.data.quiet){this.data.quiet=true;this.save();}return;}
   const quiet=this.data.quiet===true;
   const today=new Date(this.now()).toISOString().slice(0,10);
   let complete=true;
   for(const item of saved){
    if(this.playing()){complete=false;break;}
    let data;try{data=await database.get('tv/'+item.id);}catch{complete=false;continue;}
    // Other sources reuse TMDB numbers only by convention, so their title must match before it is trusted.
    if(item.source!=='tmdb'&&plain(data?.name)!==plain(item.title))continue;
    const latest=latestAired(data,today),known=this.data.series[item.id];
    if(!latest||!isNewer(latest,known))continue;
    // Recorded before sending: a crash or restart mid-send can lose an alert but never repeat one.
    this.data.series[item.id]={season:latest.season,episode:latest.episode,date:latest.date};
    if(!this.save()){this.data.series[item.id]=known;if(!known)delete this.data.series[item.id];complete=false;continue;}
    // First sight of a series is its baseline, and an old episode is not news.
    if(quiet||!known||Date.parse(today)-Date.parse(latest.date)>this.recent*86400000)continue;
    const result=await this.push.announce({kind:'episode',id:item.id,source:item.source,title:clean(item.title,120),season:latest.season,episode:latest.episode,...(latest.name?{name:latest.name}:{})});
    // Nobody received it, so it has not been announced. Try on a later round, three times at most.
    const same=known.failed?.season===latest.season&&known.failed.episode===latest.episode,tries=same?known.failed.count:0;
    if(result.recipients&&!result.sent&&tries<3){this.data.series[item.id]={season:known.season,episode:known.episode,date:known.date,failed:{season:latest.season,episode:latest.episode,count:tries+1}};this.save();complete=false;}
   }
   // An interrupted round resumes in half an hour instead of waiting a full interval.
   if(complete)delete this.data.quiet;
   this.data.checkedAt=complete?this.now():this.now()-this.interval+Math.min(this.interval,1800000);this.save();
  }finally{this.checking=false;}
 }
 start(){
  if(this.timer)return;
  const run=()=>void this.check().catch(()=>{});
  this.first=setTimeout(run,60000);this.first.unref?.();
  this.timer=setInterval(run,600000);this.timer.unref?.();
 }
 close(){clearTimeout(this.first);clearInterval(this.timer);this.timer=null;}
}
