import {catalogSnapshot} from './catalog-cache.mjs';
import {catalogItems,metadataItems} from './catalog.mjs';import {RemoteError} from './protocol.mjs';
export function recommend(items,history){const watched=new Set(),weights=new Map();let basis=0;for(const entry of history.slice().sort((a,b)=>b.updatedAt-a.updatedAt)){const m=entry.media,k=m.type+':'+m.id;if(watched.has(k))continue;watched.add(k);if(entry.position<30&&!entry.completed)continue;if(m.genres?.length){basis++;for(const g of m.genres)weights.set(g,(weights.get(g)||0)+1/(1+basis*.15));}}return {basis,items:items.filter(i=>!watched.has(i.type+':'+i.id)).map((item,index)=>({item,index,score:(item.genres||[]).reduce((n,g)=>n+(weights.get(g)||0),0)})).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||a.index-b.index).slice(0,8).map(r=>r.item)};}
export async function searchFeed(p,source,query,type){
 const input=p.locator('input:visible').first();
 if(!p.searchReady||!await input.isVisible()){
  await p.goto(feeds[source]+(source==='shuttletv'?'search':source==='cinelite'?'search':''),{waitUntil:'domcontentloaded',timeout:25000});
  if(source==='sweetfox'){
   await p.locator('a[href^="#title/"]').first().waitFor({state:'attached',timeout:18000});
   await p.keyboard.press('Control+k');
  }
 }
 p.searchReady=false;p.catalogKey=null;
 await input.waitFor({timeout:16000});
 await input.fill('');
 const kinds=source==='cinelite'?(type==='all'?['movie','tv']:[type]):['multi'];
 const pending=kinds.map(kind=>p.waitForResponse(r=>{
  const u=new URL(r.url());
  return (u.origin==='https://api.themoviedb.org'||u.origin===feeds[source].slice(0,-1))&&
   u.pathname.endsWith('/search/'+kind)&&u.searchParams.get('query')?.toLowerCase()===query.toLowerCase();
 },{timeout:16000}).then(async r=>{
  if(!r.ok()||Number(r.headers()['content-length'])>2000000)return null;
  const data=await r.json();
  if(!Array.isArray(data.results))return null;
  return metadataItems(data.results.map(x=>({...x,media_type:x.media_type||kind})),source,type);
 }).catch(()=>null));
 await input.fill(query);

 const lists=(await Promise.all(pending)).filter(Boolean);
 if(!lists.length)throw new RemoteError('This source did not return search results. Try again.',503);
 p.searchReady=true;
 return Array.from({length:12},(_,i)=>lists.map(list=>list[i])).flat().filter(Boolean).slice(0,12);
}
export const feeds={shuttletv:'https://shuttletv.pk/',sweetfox:'https://sweetfox.st/',cinelite:'https://cinelite.st/'};

export async function collectFeed(c,source,type){
 const p=await c.session(source), rows=new Map();
 const observe=async r=>{
  try{
   const u=new URL(r.url());
   if(!r.ok()||Number(r.headers()['content-length'])>2000000)return;
   if(u.origin!=='https://api.themoviedb.org'&&!(source==='sweetfox'&&u.origin==='https://sweetfox.st'))return;
   const match=u.pathname.match(/^\/(?:3|tmdb)\/(?:trending\/(all|movie|tv)\/(?:day|week)|discover\/(movie|tv)|(movie|tv)\/(?:popular|top_rated|now_playing|upcoming|on_the_air|airing_today))\/?$/);
   if(!match)return;
   const data=await r.json(),kind=match[1]||match[2]||match[3];
   if(!Array.isArray(data.results))return;
   for(const item of metadataItems(data.results.map(i=>({...i,media_type:i.media_type||kind})),source,type)){
    if(rows.size<72&&!rows.has(item.key))rows.set(item.key,{...item,page:'https://cinejoy.pk/'+(item.type==='tv'?'series':'movie')+'/'+item.id});
   }
  }catch{}
 };
 p.on('response',observe);
 try{
  await p.goto(feeds[source],{waitUntil:'domcontentloaded',timeout:30000});
  for(let i=0;i<80;i++){
   const list=[...rows.values()];
   if(list.length>=12&&(type!=='all'||['movie','tv'].every(t=>list.filter(x=>x.type===t).length>=6)))break;
   await p.waitForTimeout(200);
  }
  if(!rows.size)throw new RemoteError('This list is unavailable. Try another Discover source.',503);
  return [...rows.values()];
 }finally{
  p.off('response',observe);
  c.pages.delete(source);
  await p.context().close().catch(()=>{});
 }
}
export async function discoverCatalog(c,{source='aether',type='all',history=[],refresh=false,cachedOnly=false}={}){
 if(!['cinejoy','movy','aether',...Object.keys(feeds)].includes(source)||!['all','movie','tv'].includes(type))throw new RemoteError('Choose a supported discovery source and title type.');
 const cached=await catalogSnapshot(c,source,type,refresh,async()=>{
  if(Object.hasOwn(feeds,source))return collectFeed(c,source,type);
  const p=await c.session(source),metadata=new Map(),observed=new Map();
  const response=async r=>{try{const u=new URL(r.url());if(!r.ok()||!['api.themoviedb.org','db.wecollege.net'].includes(u.hostname)||Number(r.headers()['content-length'])>2000000)return;const data=await r.json();if(!Array.isArray(data.results))return;const guessed=/\/(tv)(?:\/|$)/.test(u.pathname)?'tv':/\/(movie)(?:\/|$)/.test(u.pathname)?'movie':null;for(const i of metadataItems(data.results.map(i=>({...i,media_type:i.media_type||guessed})),source,type))metadata.set(i.key,i);}catch{}};
  p.on('response',response);
  const collect=async(wanted=type)=>{await p.locator(source==='aether'?(wanted==='tv'?'a[href*="/media/tmdb-tv-"]':'a[href*="/media/tmdb-"]'):source==='movy'?(wanted==='tv'?'a[href*="/tv/"]':'a[href*="/movie/"],a[href*="/tv/"]'):(wanted==='tv'?'a[href*="/series/"]':'a[href*="/movie/"],a[href*="/series/"]')).first().waitFor({state:'attached',timeout:22000});await p.waitForTimeout(900);const links=await p.locator('a[href]').evaluateAll(as=>as.slice(0,600).map(a=>({url:a.href,text:a.innerText,poster:a.querySelector('img')?.src,alt:a.querySelector('img')?.alt})));for(const i of catalogItems(links,source))if(type==='all'||i.type===type)observed.set(i.key,i);};
  try{await p.goto(source==='aether'?'https://aether.st/':source==='movy'?'https://www.movy.sc/'+(type==='all'?'':'browse/'+type):'https://cinejoy.pk/'+(type==='all'?'':type==='tv'?'series':'movies'),{waitUntil:'domcontentloaded',timeout:30000});p.catalogKey=null;p.searchReady=false;
   if(source==='aether'&&type==='tv')await p.getByRole('button',{name:'TV Shows',exact:true}).click();await collect();
   if(source==='aether'&&type==='all'){await p.getByRole('button',{name:'TV Shows',exact:true}).click();await collect('tv');}
   const items=[...observed.values()].map(i=>({...i,...metadata.get(i.key),page:i.page}));if(!items.length)throw new RemoteError('This source did not provide discovery titles. Try another source.',503);
   return items;
  }finally{p.off('response',response);}
 },cachedOnly);
 for(const i of cached.items){const old=c.items.get(i.key);c.items.delete(i.key);c.items.set(i.key,{...old,...i});}while(c.items.size>160)c.items.delete(c.items.keys().next().value);
 const suggested=recommend(cached.items,history),year=new Date().getFullYear(),initial=type==='all'?[...cached.items.filter(i=>i.type==='movie').slice(0,6),...cached.items.filter(i=>i.type==='tv').slice(0,6)]:cached.items,balanced=[...new Map([...initial,...cached.items].map(i=>[i.key,i])).values()].slice(0,12);return {source,type,popular:balanced.map(i=>c.publicItem(i)),recent:cached.items.filter(i=>Number(i.year)>=year-1&&Number(i.year)<=year).sort((a,b)=>(b.releaseDate||b.year).localeCompare(a.releaseDate||a.year)).slice(0,12).map(i=>c.publicItem(i)),recommended:suggested.items.map(i=>c.publicItem(i)),recommendationBasis:suggested.basis};
}
