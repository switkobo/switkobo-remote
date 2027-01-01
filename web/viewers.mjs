import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {WatchLibrary} from './watch-library.mjs';
import {catalogRef,normalizeRating,posterPath} from './catalog.mjs';
import {RemoteError} from './protocol.mjs';

const pools=new WeakMap();
export function household(root){
 if(!root?.file)return null;
 if(!pools.has(root))pools.set(root,new Viewers(root));
 return pools.get(root);
}
function atomic(file,data){
 try{
  fs.writeFileSync(file+'.tmp',JSON.stringify(data),{mode:0o600});
  fs.renameSync(file+'.tmp',file);
 }catch{throw new RemoteError('Could not save Cinema changes. Check server storage.',503);}
}
function title(input,catalog){
 const ref=catalogRef(input?.id,{source:input?.source,type:input?.type});
 const item=catalog?.items?.get(ref.key)||input;
 if(typeof item.title!=='string'||!item.title.trim())throw new RemoteError('Select a title first.');
 return {...ref,title:item.title.trim().slice(0,180),year:/^\d{4}$/.test(item.year)?String(item.year):'',
  synopsis:String(item.synopsis||'').slice(0,1800),genres:Array.isArray(item.genres)?item.genres.filter(Number.isSafeInteger).slice(0,12):[],
  rating:normalizeRating(item.rating),posterURL:posterPath(item.posterURL)?item.posterURL:null,
  poster:Boolean(item.posterURL||item.poster)};
}
class Viewers{
 constructor(root){
  this.dir=path.dirname(root.file);
  this.file=path.join(this.dir,'cinema-profiles.json');
  this.libraries=new Map([['main',root]]);
  this.data={revision:0,profiles:[{id:'main',name:'Home',list:[]}]};
  try{
   const data=JSON.parse(fs.readFileSync(this.file,'utf8'));
   if(!Number.isSafeInteger(data.revision)||data.profiles[0].id!=='main'||!data.profiles.every(p=>/^(main|[a-f0-9-]{36})$/.test(p.id)&&typeof p.name==='string'&&Array.isArray(p.list)))throw Error();
   this.data=data;
  }catch(e){if(e.code!=='ENOENT')this.damaged=true;}
 }
 select(id='main'){
  const person=this.data.profiles.find(p=>p.id===id);
  if(!person)throw new RemoteError('Choose a profile on this server.',409);
  if(!this.libraries.has(id)){
   const dir=path.join(this.dir,'viewers',id);
   fs.mkdirSync(dir,{recursive:true,mode:0o700});
   this.libraries.set(id,new WatchLibrary(dir));
  }
  return this.libraries.get(id);
 }
 info(id='main'){
  const current=this.data.profiles.find(p=>p.id===id);
  return {id,...(current?.hideUnreleased?{hideUnreleased:true}:{}),region:this.data.profiles.find(p=>p.id===id)?.region,revision:this.data.revision,profiles:this.data.profiles.map(({id,name,avatar,region,hideUnreleased})=>({id,name,...(hideUnreleased?{hideUnreleased:true}:{}),...(avatar!=null?{avatar}:{}),...(region?{region}:{})}))};
 }
 saved(id,input){
  return this.data.profiles.find(p=>p.id===id)?.list.find(m=>m.id===input.id&&m.type===input.type&&m.source===input.source);
 }
 snapshot(id='main'){
  const library=this.select(id),person=this.data.profiles.find(p=>p.id===id);
  const watchlist=person.list.map(({posterURL,...item})=>item);
  return {...library.snapshot(),viewer:this.info(id),watchlist,...(this.damaged?{warning:'Cinema profiles could not be read. Your file has been kept.'}:{})};
 }
 change(id='main',input,catalog){
  if(this.damaged)throw new RemoteError('Profiles could not be read. The original file has been kept.',503);
  this.select(id);
  const data=structuredClone(this.data),person=data.profiles.find(p=>p.id===id);
  if(input.action==='region'){
   if(typeof input.region!=='string'||!/^[A-Z]{2}$/.test(input.region))throw new RemoteError('Choose a region.');
   person.region=input.region;
  }else if(input.action==='create'||input.action==='rename'){
   const name=typeof input.name==='string'?input.name.trim().replace(/\s+/g,' '):'';
   if(!name||name.length>24||/[\x00-\x1f]/.test(name))throw new RemoteError('Use a name with 1 to 24 characters.');
   if(data.profiles.some(p=>p.name.toLowerCase()===name.toLowerCase()&&(input.action==='create'||p!==person)))throw new RemoteError('That profile name is taken.');
   if(input.action==='rename')person.name=name;
   else{
    if(data.profiles.length>=10)throw new RemoteError('You already have 10 profiles.');
    id=randomUUID();data.profiles.push({id,name,list:[]});
   }
   const target=data.profiles.find(p=>p.id===id);
   if(input.hideUnreleased!==undefined){
    if(typeof input.hideUnreleased!=='boolean')throw new RemoteError('Choose a valid release preference.');
    target.hideUnreleased=input.hideUnreleased;
   }
   if(input.region!==undefined){
    if(typeof input.region!=='string'||!/^[A-Z]{2}$/.test(input.region))throw new RemoteError('Choose a region.');
    target.region=input.region;
   }
   if(input.avatar!==undefined){
    if(!Number.isInteger(input.avatar)||input.avatar<0||input.avatar>3)throw new RemoteError('Choose an avatar.');
    target.avatar=input.avatar;
   }
  }else if(input.action==='save'||input.action==='unsave'){
   const item=title(input.item,catalog);
   person.list=person.list.filter(m=>m.id!==item.id||m.type!==item.type);
   if(input.action==='save'){
    if(person.list.length>=300)throw new RemoteError('Remove a title before adding another.');
    person.list.unshift(item);
   }
  }else throw new RemoteError('Unknown profile action.');
  data.revision++;
  atomic(this.file,data);
  this.data=data;
  return this.snapshot(id);
 }
}
