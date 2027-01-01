import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {catalogItems,normalizeRating} from './catalog.mjs';

const hour=3600000;
const fresh=6*hour, maxAge=7*24*hour;
function read(file,limit){
  if(fs.statSync(file).size>limit)throw Error('Oversized cache');
  return JSON.parse(fs.readFileSync(file,'utf8'));
}
function write(file,value){
  const tmp=file+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify(value),{mode:0o600});
  fs.renameSync(tmp,file);
}

// Only normalized, public discovery data survives a restart. Never cache
// browser sessions, signed streams, search queries or personalized rows here.
export class CatalogCache {
  constructor(directory){
    this.dir=path.join(directory,'catalog-v1');
    try{fs.mkdirSync(this.dir,{recursive:true,mode:0o700});}catch{}
  }
  file(source,type){
    if(!/^(aether|cinejoy|movy|sweetfox|cinelite|shuttletv)$/.test(source)||!/^(all|movie|tv)$/.test(type))throw Error('Invalid catalog');
    return path.join(this.dir,source+'-'+type+'.json');
  }
  load(source,type){
    try{
      const {items,at}=read(this.file(source,type),512000);
      if(!Number.isFinite(at)||at>Date.now()||Date.now()-at>maxAge||!Array.isArray(items))return;
      const accepted=[];
      for(const i of items.slice(0,100)){
        const [ref]=catalogItems([{url:i.page,alt:i.title,text:i.year,poster:i.posterURL}],['sweetfox','cinelite','shuttletv'].includes(source)?'cinejoy':source);
        if(ref&&ref.source!==source){
          if(i.key!==ref.key&&i.key!==source+'-'+ref.type+'-'+ref.id)continue;
          ref.source=source;ref.key=source+'-'+ref.type+'-'+ref.id;
        }
        if(!ref||(!['sweetfox','cinelite','shuttletv'].includes(source)&&ref.key!==i.key)||ref.key!==source+'-'+ref.type+'-'+ref.id||type!=='all'&&type!==ref.type)continue;
        accepted.push({...ref,synopsis:String(i.synopsis||'').slice(0,1800),
          genres:Array.isArray(i.genres)?i.genres.filter(Number.isInteger).slice(0,12):[],
          releaseDate:String(i.releaseDate||'').slice(0,10),rating:normalizeRating(i.rating)});
      }
      if(accepted.length)return {items:accepted,expires:at+fresh};
    }catch{}
  }
  save(source,type,items){
    try{
      const rows=items.map(({key,title,year,page,posterURL,synopsis,genres,releaseDate,rating})=>
        ({key,title,year,page,posterURL,synopsis,genres,releaseDate,rating:normalizeRating(rating)}));
      write(this.file(source,type),{at:Date.now(),items:rows});
    }catch{}
  }
  async poster(url,fetchPoster){
    const file=path.join(this.dir,createHash('sha256').update(url).digest('hex')+'.poster');
    try{
      const {image}=read(file,2100000);
      if(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image))return {image};
    }catch{}
    const result=await fetchPoster(url);
    try{
      write(file,{image:result.image});
      const files=fs.readdirSync(this.dir).filter(n=>/^[a-f0-9]{64}\.poster$/.test(n));
      if(files.length>128){
        const paths=files.map(n=>path.join(this.dir,n)).map(f=>({f,time:fs.statSync(f).mtimeMs}));
        for(const {f} of paths.sort((a,b)=>a.time-b.time).slice(0,16))fs.unlinkSync(f);
      }
    }catch{}
    return result;
  }
}

export async function catalogSnapshot(c,source,type,refresh,collect,cachedOnly=false){
  c.discovery??=new Map();
  c.loading??=new Map();
  const key=source+':'+type;
  const get=t=>{
    const k=source+':'+t;
    if(!c.discovery.has(k)){
      const saved=c.disk?.load(source,t);
      if(saved)c.discovery.set(k,saved);
    }
    return c.discovery.get(k);
  };
  let previous=get(type), owner=previous;
  if(type!=='all'&&!refresh){
    const all=get('all');
    if(all&&(!previous||all.expires>previous.expires)){
      const items=all.items.filter(i=>i.type===type);
      if(items.length>=6){owner=all;previous={items,expires:all.expires};}
    }
  }
  if(cachedOnly)return previous&&previous.expires+maxAge-fresh>=Date.now()?previous:{items:[]};
  const load=()=>{
    if(!c.loading.has(key)){
      const job=c.run(collect).then(items=>{
        const result={items,expires:Date.now()+fresh};
        c.discovery.set(key,result);
        c.disk?.save(source,type,items);
        return result;
      }).finally(()=>c.loading.delete(key));
      c.loading.set(key,job);
    }
    return c.loading.get(key);
  };
  if(refresh||!previous||previous.expires+maxAge-fresh<Date.now())return load();
  if(previous.expires<Date.now()&&!c.pending&&!c.closed&&!c.playing?.()&&
     Date.now()>(owner.retryAt||0)){
    owner.retryAt=Date.now()+300000;
    void load().catch(()=>{});
  }
  return previous;
}