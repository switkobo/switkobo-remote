import fs from 'node:fs';import path from 'node:path';
// What Auto has observed per provider, kept apart for movies and series and
// saved across helper restarts. Only provider names, counts and timings are
// stored: never titles, URLs or errors.
// A record holds decayed weights, so a recent result counts for more than an
// old one and a provider with nothing recent drifts back to the neutral cost.
const PRIOR=40000,HALF_LIFE=7*86400000,RECENCY=.7,FAILED=90000,STALLED=60000,LIMIT=150000;
const START_PRIOR=.05,RELIABILITY_PRIOR=.5,EXPLORE_EVERY=6,MAX_PROVIDERS=16,MAX_BYTES=16384;
const kind=type=>type==='movie'?'movie':'tv';
const valid=name=>typeof name==='string'&&/^[a-z0-9]{1,24}$/.test(name);
const amount=(value,max)=>Number.isFinite(value)&&value>=0?Math.min(max,value):0;
const round=value=>Math.round(value*1000)/1000;
export class ProviderHistory{
 // Without a directory the ranking lives only as long as this object.
 constructor(directory=null,now=Date.now){
  this.file=directory?path.join(directory,'provider-history.json'):null;this.now=now;
  this.types={movie:{since:0,providers:{}},tv:{since:0,providers:{}}};this.trialing={};this.promising={};
  if(!this.file)return;
  try{
   if(fs.statSync(this.file).size>MAX_BYTES)return;
   const raw=JSON.parse(fs.readFileSync(this.file,'utf8'));
   if(raw?.version!==1)return;
   for(const type of ['movie','tv']){
    const saved=raw.types?.[type],target=this.types[type];
    if(!saved||typeof saved!=='object')continue;
    target.since=Math.floor(amount(saved.since,EXPLORE_EVERY));
    for(const [name,r] of Object.entries(saved.providers&&typeof saved.providers==='object'?saved.providers:{}).slice(0,MAX_PROVIDERS)){
     if(!valid(name)||!r||typeof r!=='object')continue;
     target.providers[name]={ok:amount(r.ok,50),fail:amount(r.fail,50),stall:amount(r.stall,50),ms:amount(r.ms,LIMIT),at:amount(r.at,Number.MAX_SAFE_INTEGER)};
    }
   }
  }catch{ /* A missing or damaged file starts a fresh ranking. */ }
 }
 // Weights as they count now. A clock set backwards never inflates them.
 current(type,name){
  const r=this.types[kind(type)].providers[name];
  if(!r)return null;
  const f=Math.pow(.5,Math.max(0,this.now()-r.at)/HALF_LIFE);
  return {ok:r.ok*f,fail:r.fail*f,stall:r.stall*f,ms:r.ms,at:r.at};
 }
 observe(type,name,change,started=false){
  if(!valid(name))return;
  const group=this.types[kind(type)],old=this.current(type,name)||{ok:0,fail:0,stall:0,ms:0};
  if(!group.providers[name]&&Object.keys(group.providers).length>=MAX_PROVIDERS)return;
  const r={ok:old.ok*RECENCY,fail:old.fail*RECENCY,stall:old.stall*RECENCY,ms:old.ms,at:this.now()};
  const before=this.get(name,type);
  change(r);group.providers[name]=r;
  // A trial ends when its provider has a result or another one starts. A
  // trial that played and clearly improved its standing earns a rematch after
  // the next playback, so a recovered provider does not wait a full round for
  // every step back up. A merely slower provider returns to occasional trials.
  const k=kind(type),trial=this.trialing[k];
  if(!trial)group.since=Math.min(EXPLORE_EVERY,group.since+1);
  else if(trial===name||started){
   const won=trial===name&&started&&this.get(name,type)<=before*.9;
   this.trialing[k]=null;this.promising[k]=won?name:null;group.since=won?EXPLORE_EVERY-1:0;
  }
  this.save();
 }
 // Time from pressing Play to the first playable video on the TV.
 start(type,name,ms){
  if(!Number.isFinite(ms)||ms<0)return;
  this.observe(type,name,r=>{r.ms=(r.ms*r.ok+Math.min(LIMIT,ms))/(r.ok+1);r.ok+=1;},true);
 }
 // The provider could not be opened, timed out or was rejected at startup.
 fail(type,name){this.observe(type,name,r=>{r.fail+=1;});}
 // Playback had started and then ran dry or ended in an error.
 stall(type,name){
  if(!valid(name))return;
  const group=this.types[kind(type)],old=this.current(type,name)||{ok:0,fail:0,stall:0,ms:0};
  if(!group.providers[name]&&Object.keys(group.providers).length>=MAX_PROVIDERS)return;
  group.providers[name]={...old,stall:old.stall+1,at:this.now()};this.save();
 }
 // Expected milliseconds to a working stream. Lower goes first. Shaped like
 // Map.get so automaticOrder accepts either; without a type both are averaged.
 get(name,type){
  const costs=(type?[type]:['movie','tv']).map(t=>this.current(t,name)).filter(Boolean).map(r=>{
   const tries=r.ok+r.fail+RELIABILITY_PRIOR;
   const started=(r.ok*r.ms+START_PRIOR*PRIOR)/(r.ok+START_PRIOR);
   return Math.min(LIMIT,started+FAILED*r.fail/tries+STALLED*r.stall/tries);
  });
  return costs.length?Math.round(costs.reduce((a,b)=>a+b,0)/costs.length):PRIOR;
 }
 // After enough playbacks, name the provider that has gone longest without a
 // result so it can lead one race. It only leads: the others still take part.
 trial(type,names){
  const group=this.types[kind(type)];
  if(group.since<EXPLORE_EVERY||names.length<2)return null;
  const best=[...names].sort((a,b)=>this.get(a,type)-this.get(b,type))[0];
  const others=names.filter(n=>n!==best);
  const name=others.includes(this.promising[kind(type)])?this.promising[kind(type)]:others.sort((a,b)=>(group.providers[a]?.at||0)-(group.providers[b]?.at||0))[0];
  this.trialing[kind(type)]=name;
  return name;
 }
 report(){
  const out={};
  for(const type of ['movie','tv'])out[type]=Object.fromEntries(Object.keys(this.types[type].providers).map(name=>{
   const r=this.current(type,name);
   return [name,{cost:this.get(name,type),startMs:r.ok?Math.round(r.ms):null,successes:round(r.ok),failures:round(r.fail),midPlaybackErrors:round(r.stall),at:r.at}];
  }));
  return out;
 }
 save(){
  if(!this.file)return;
  try{
   const types={};
   for(const type of ['movie','tv'])types[type]={since:this.types[type].since,providers:Object.fromEntries(Object.entries(this.types[type].providers).map(([name,r])=>
    [name,{ok:round(r.ok),fail:round(r.fail),stall:round(r.stall),ms:Math.round(r.ms),at:r.at}]))};
   const bytes=JSON.stringify({version:1,types});
   if(Buffer.byteLength(bytes)>MAX_BYTES)return;
   const temp=this.file+'.tmp';fs.writeFileSync(temp,bytes,{mode:0o600});fs.renameSync(temp,this.file);
  }catch{ /* Ranking is an optimisation. Playback never depends on the write. */ }
 }
}
