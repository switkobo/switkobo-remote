import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {Store,createHelper} from '../server.mjs';
import {household} from '../viewers.mjs';
import {WatchLibrary,watchMedia} from '../watch-library.mjs';
import {KidsGuard,certifications,kidsVerdict} from '../kids.mjs';
import {PinAttempts,hashPin,verifyPin} from '../profile-pins.mjs';
import {CinemaDatabase} from '../cinema-db.mjs';
import {MovieCatalog} from '../catalog.mjs';
import {UpdatePush} from '../push.mjs';

function folder(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cinema-locks-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}
// A pretend TMDB: one film for children, one that is not, one nobody rated, one series of each kind.
const titles={
 'movie/1':{title:'New horizons',release_dates:{results:[{iso_3166_1:'US',release_dates:[{certification:''},{certification:'G'}]}]}},
 'movie/157336':{title:'Interstellar',release_dates:{results:[{iso_3166_1:'US',release_dates:[{certification:'PG-13'}]},{iso_3166_1:'GB',release_dates:[{certification:'12A'}]}]}},
 'movie/3':{title:'No rating',release_dates:{results:[{iso_3166_1:'US',release_dates:[{certification:''}]},{iso_3166_1:'BR',release_dates:[{certification:'L'}]}]}},
 'movie/4':{title:'Two cuts',release_dates:{results:[{iso_3166_1:'US',release_dates:[{certification:'PG'},{certification:'R'}]}]}},
 'movie/5':{title:'Grown ups only',adult:true,release_dates:{results:[{iso_3166_1:'US',release_dates:[{certification:'G'}]}]}},
 'tv/1396':{name:'Breaking Bad',content_ratings:{results:[{iso_3166_1:'US',rating:'TV-MA'}]}},
 'tv/82728':{name:'Bluey',content_ratings:{results:[{iso_3166_1:'US',rating:'TV-Y'},{iso_3166_1:'DE',rating:'12'}]}}
};
function pretend(calls=[]){
 return {region:'NG',get:async(name,params)=>{calls.push(name);if(!titles[name])throw Error('missing');assert.match(params.append_to_response,/release_dates|content_ratings/);return titles[name];}};
}
const device=letter=>letter.repeat(64);

test('a kids profile sees PG and below, and nothing that lacks a usable rating',async t=>{
 assert.deepEqual(certifications(titles['movie/1'],'movie'),{US:['G']});
 assert.deepEqual(certifications(titles['movie/3'],'movie'),{});
 assert.equal(kidsVerdict({adult:false,certs:{US:['PG']}},'NG'),true);
 assert.equal(kidsVerdict({adult:false,certs:{US:['PG-13']}},'NG'),false);
 assert.equal(kidsVerdict({adult:false,certs:{}},'NG'),false);
 // The profile's own region wins when it rated the title.
 assert.equal(kidsVerdict({adult:false,certs:{US:['TV-Y'],DE:['12']}},'DE'),false);
 assert.equal(kidsVerdict({adult:false,certs:{US:['TV-Y'],DE:['12']}},'GB'),true);
 const dir=folder(t),calls=[],guard=new KidsGuard(dir,{database:()=>pretend(calls)});
 const list=[['1','movie'],['157336','movie'],['3','movie'],['4','movie'],['5','movie'],['1396','tv'],['82728','tv'],['999','movie']].map(([id,type])=>({id,type,source:'tmdb'}));
 assert.deepEqual((await guard.filter(list,'NG')).map(i=>i.id),['1','82728']);
 // Another catalogue's number only counts when its title is the one TMDB rated.
 assert.equal(await guard.allows({id:'1',type:'movie',source:'cinejoy',title:'New Horizons!'},'NG'),true);
 assert.equal(await guard.allows({id:'1',type:'movie',source:'cinejoy',title:'A different film'},'NG'),false);
 assert.equal(await guard.allows({id:'1',type:'movie',source:'cinejoy'},'NG'),false);
 await assert.rejects(guard.require({id:'157336',type:'movie',source:'tmdb'},'NG'),{status:403});
 // Ratings are kept on the helper, so a second look costs TMDB nothing.
 const asked=calls.length;
 guard.close();
 const again=new KidsGuard(dir,{database:()=>pretend(calls)});
 assert.equal(await again.allows({id:'1',type:'movie',source:'tmdb'},'NG'),true);
 assert.equal(calls.length,asked);
 assert.equal(await new KidsGuard(null,{database:()=>null}).allows({id:'1',type:'movie',source:'tmdb'},'NG'),false);
});

test('the catalogue asks TMDB for young titles and still checks each one',async()=>{
 const urls=[];
 const db=new CinemaDatabase(new MovieCatalog(),{token:'test-only',fetcher:async url=>{
  urls.push(new URL(url));
  return {ok:true,json:async()=>({results:[{id:1,title:'New horizons'},{id:157336,title:'Interstellar'}],total_pages:1})};
 }});
 const guard=items=>items.filter(i=>i.id==='1');
 const page=await db.browse({type:'movie'},[],'NG',false,guard);
 assert.deepEqual(page.popular.map(i=>i.id),['1']);
 assert.equal(urls[0].searchParams.get('certification.lte'),'PG');
 assert.deepEqual((await db.search({query:'new',type:'movie'},'NG',false,guard)).results.map(i=>i.id),['1']);
 assert.equal((await db.browse({type:'movie',page:2},[],'NG')).popular.length,2);
});

test('a PIN is stored only as a salted scrypt hash',async t=>{
 const record=await hashPin('4821');
 assert.match(record.salt,/^[a-f0-9]{32}$/);assert.match(record.hash,/^[a-f0-9]{64}$/);
 assert.notEqual((await hashPin('4821')).hash,record.hash);
 assert.equal(await verifyPin('4821',record),true);
 assert.equal(await verifyPin('4822',record),false);
 assert.equal(await verifyPin('48210',record),false);
 await assert.rejects(hashPin('12a4'));await assert.rejects(hashPin(1234));
 const dir=folder(t),users=household(new WatchLibrary(dir));
 const snapshot=await users.setPin('main',device('a'),{pin:'4821'});
 const saved=fs.readFileSync(path.join(dir,'cinema-profiles.json'),'utf8');
 assert.equal(saved.includes('4821'),false);assert.equal(saved.includes(device('a')),true);
 assert.equal(JSON.stringify(snapshot).includes(JSON.parse(saved).profiles[0].pin.hash),false);
 assert.equal(JSON.stringify(users.info('main',device('b'))).includes('salt'),false);
 assert.deepEqual(snapshot.viewer.profiles[0],{id:'main',name:'Home',locked:true,open:true});
 // A restart keeps the PIN and the devices that entered it.
 const restored=household(new WatchLibrary(dir));
 assert.equal(restored.access('main',device('a')),null);
 assert.equal(restored.access('main',device('b')),'pin');
 assert.equal(restored.access('main',null),'pin');
});

test('wrong PINs earn a growing wait and a right PIN clears it',async t=>{
 let now=1000000;
 const attempts=new PinAttempts({now:()=>now});
 for(let i=1;i<=4;i++){attempts.begin('p');assert.deepEqual(attempts.wrong('p').detail,{left:5-i});}
 attempts.begin('p');
 assert.deepEqual(attempts.wrong('p').detail,{wait:30});
 assert.throws(()=>attempts.begin('p'),{status:429,message:'Too many wrong PINs. Try again in 30 seconds.'});
 now+=30000;attempts.begin('p');assert.equal(attempts.waiting('p'),60);
 now+=60000;attempts.begin('p');assert.equal(attempts.waiting('p'),120);
 assert.equal(attempts.waiting('other'),0);
 for(let i=0;i<10;i++){now+=3600000;attempts.begin('p');}
 assert.equal(attempts.waiting('p'),3600);
 assert.throws(()=>attempts.begin('p'),/Try again in 60 minutes/);
 attempts.succeed('p');attempts.begin('p');assert.equal(attempts.waiting('p'),0);

 const users=household(new WatchLibrary(folder(t)));
 users.attempts=new PinAttempts({now:()=>now});
 await users.setPin('main',device('a'),{pin:'4821'});
 for(let i=0;i<4;i++)await assert.rejects(users.open('main',device('b'),'0000'),{status:403});
 await assert.rejects(users.open('main',device('b'),'0000'),{status:403,message:'Wrong PIN. Try again in 30 seconds.'});
 // Even the right PIN waits, and the helper says for how long.
 await assert.rejects(users.open('main',device('b'),'4821'),{status:429});
 await assert.rejects(users.open('main',device('b')),e=>e.status===423&&e.detail.wait===30);
 assert.equal(users.access('main',device('b')),'pin');
 now+=30000;
 assert.equal((await users.open('main',device('b'),'4821')).viewer.id,'main');
 assert.equal(users.access('main',device('b')),null);
 // Changing and removing both ask for the current PIN.
 await assert.rejects(users.setPin('main',device('b'),{pin:'1111'}),/4 digit PIN/);
 await assert.rejects(users.setPin('main',device('b'),{pin:'1111',current:'9999'}),{status:403});
 await users.setPin('main',device('b'),{pin:'1111',current:'4821'});
 assert.equal(users.access('main',device('a')),'pin');
 await assert.rejects(users.setPin('main',device('b'),{remove:true,current:'4821'}),{status:403});
 await users.setPin('main',device('b'),{remove:true,current:'1111'});
 assert.equal(users.access('main',device('a')),null);
});

test('leaving a kids profile asks for a PIN and the helper can clear a forgotten one',async t=>{
 const dir=folder(t),users=household(new WatchLibrary(dir)),phone=device('c');
 const kid=users.change('main',{action:'create',name:'Ada',kids:true}).viewer.id;
 const mum=users.change('main',{action:'create',name:'Mum'}).viewer.id;
 assert.equal(users.info('main').profiles.find(p=>p.id===kid).kids,true);
 await assert.rejects(users.setPin(kid,phone,{pin:'1234'}),/kids profile cannot have a PIN/);
 // With no PIN in the household nothing can hold the door.
 await users.open(kid,phone);assert.equal(users.kidsLock(phone),kid);
 await users.open('main',phone);assert.equal(users.kidsLock(phone),null);
 await users.setPin(mum,phone,{pin:'2468'});
 assert.throws(()=>users.change(mum,{action:'rename',name:'Mum',kids:true}),/Remove the PIN/);
 await users.open(kid,phone);
 // Entering the kids profile forgot the PIN this phone had entered for Mum.
 assert.equal(users.access(mum,phone),'pin');
 assert.equal(users.access('main',phone),'kids');
 assert.throws(()=>users.require('main',phone),{status:423});
 assert.throws(()=>users.change(kid,{action:'rename',name:'Ada',kids:false},null,phone),{status:423});
 assert.throws(()=>users.change(kid,{action:'create',name:'Escape'},null,phone),{status:423});
 await assert.rejects(users.open('main',phone),e=>e.status===423&&e.detail.locked==='kids');
 await assert.rejects(users.open('main',phone,'0000'),{status:403});
 await users.open('main',phone,'2468');
 assert.equal(users.access('main',phone),null);assert.equal(users.kidsLock(phone),null);
 assert.equal(users.access(mum,phone),'pin');
 // Another phone that never entered the kids profile is not held.
 assert.equal(users.access('main',device('d')),null);
 assert.deepEqual(users.clearPin('mum'),{name:'Mum',cleared:true});
 assert.equal(users.access(mum,device('d')),null);
 assert.deepEqual(users.clearPin(mum),{name:'Mum',cleared:false});
 assert.throws(()=>users.clearPin('Nobody'),{status:404});
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'cinema-profiles.json'),'utf8')).profiles.some(p=>p.pin),false);
});

async function freePort(){
 return new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const {port}=s.address();s.close(()=>resolve(port));});});
}
async function api(t){
 const dir=folder(t),port=await freePort(),store=new Store(dir),library=new WatchLibrary(dir),starts=[];
 const found=[{id:'1',type:'movie',source:'cinejoy',title:'New horizons'},{id:'157336',type:'movie',source:'cinejoy',title:'Interstellar'},{id:'1396',type:'tv',source:'cinejoy',title:'Breaking Bad'}];
 const catalog={search:async()=>({results:found}),browse:async()=>({popular:found,recent:found.slice(0,2),recommended:[]}),details:async id=>({...found.find(i=>i.id===id),seasons:[]}),episodes:async()=>({episodes:[]}),poster:async()=>({image:''})};
 const cast={snapshot:()=>({state:'idle'}),active:()=>false,start:input=>starts.push(input),preparePreview:input=>starts.push({preview:input}),fork(){return this;},close:async()=>{}};
 const tv={snapshot:()=>({state:'connected'}),key:async()=>{},disconnect(){},connect(){}};
 const push=new UpdatePush(dir,{build:()=>'a'.repeat(12),send:async()=>{}});
 const helper=createHelper({store,tv,cast,catalog,library,push,kids:new KidsGuard(dir,{database:()=>pretend()}),youtube:{status:()=>null},port,addresses:[]});
 await new Promise(resolve=>helper.server.listen(port,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{helper.server.closeAllConnections();helper.server.close(resolve);}));
 const call=async(name,data,{profile,phone}={})=>{
  const response=await fetch('http://127.0.0.1:'+port+'/api/'+name,{method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+store.data.accessKey,...(profile?{'X-Cinema-Profile':profile}:{}),...(phone?{'X-Cinema-Device':phone}:{}),...(data===undefined?{}:{'Content-Type':'application/json'})},body:data===undefined?undefined:JSON.stringify(data)});
  return {status:response.status,body:await response.json()};
 };
 return {call,starts,library,users:household(library),push,dir};
}

test('the helper refuses a locked profile to a device that has not entered its PIN',async t=>{
 const {call,users}=await api(t),mine=device('a'),other=device('b');
 assert.equal((await call('library/pin',{pin:'4821'},{phone:mine})).status,200);
 assert.equal((await call('library',undefined,{phone:mine})).status,200);
 const shut=await call('library',undefined,{phone:other});
 assert.equal(shut.status,423);assert.deepEqual(shut.body,{error:'Enter the PIN for this profile.',locked:'pin'});
 for(const [name,data] of [['library',undefined],['library/manage',{action:'clear',confirm:true}],['library/profile',{action:'rename',name:'Taken'}],['library/pin',{remove:true,current:'4821'}],['catalog/search',{query:'new'}],['catalog/browse',{}],['catalog/details',{id:'1',type:'movie'}],['cast/start',{url:'https://cinejoy.pk/movie/1'}]]){
  assert.equal((await call(name,data,{phone:other})).status,423,name);
  assert.equal((await call(name,data)).status,423,name+' without a device key');
 }
 assert.equal(users.person('main').name,'Home');
 // The TV remote and the shared state stay open, and the state says why Cinema is shut.
 const state=await call('state',undefined,{phone:other});
 assert.equal(state.status,200);assert.equal(state.body.viewer.access,'pin');
 assert.equal(JSON.stringify(state.body).includes('hash'),false);
 assert.equal((await call('key',{key:'KEY_VOLUP'},{phone:other})).status,200);
 assert.equal((await call('library/unlock',{},{phone:other})).status,423);
 const wrong=await call('library/unlock',{pin:'0000'},{phone:other});
 assert.equal(wrong.status,403);assert.equal(wrong.body.left,4);
 assert.equal((await call('library/unlock',{pin:'12'},{phone:other})).status,400);
 assert.equal((await call('library/unlock',{pin:'4821'},{phone:other})).status,200);
 assert.equal((await call('catalog/search',{query:'new'},{phone:other})).status,200);
 assert.equal((await call('library',undefined,{phone:'not-a-key'})).status,400);
 // Recovery is open to this machine only, and loopback is where this test calls from.
 assert.deepEqual((await call('library/pin-reset',{})).body.profiles,[{name:'Home',pin:true,kids:false}]);
 assert.deepEqual((await call('library/pin-reset',{profile:'Home'})).body,{name:'Home',cleared:true});
 assert.equal((await call('library',undefined)).status,200);
});

test('the helper filters a kids profile everywhere and refuses to start a blocked title',async t=>{
 const {call,starts,users,library,push}=await api(t),tablet=device('e');
 const kid=(await call('library/profile',{action:'create',name:'Ada',kids:true})).body.viewer.profiles.find(p=>p.kids).id;
 const as={profile:kid,phone:tablet};
 // History and a list saved before the profile became a kids profile are filtered too.
 const kidLibrary=users.select(kid);
 for(const [id,title] of [['1','New horizons'],['157336','Interstellar']])kidLibrary.record(watchMedia({id,type:'movie',source:'cinejoy',title},'https://cinejoy.pk/movie/'+id),{position:90,duration:6000,quality:720});
 users.person(kid).list.push({id:'1396',type:'tv',source:'cinejoy',title:'Breaking Bad',key:'cinejoy-tv-1396'});
 const opened=await call('library/unlock',{},as);
 assert.deepEqual(opened.body.entries.map(e=>e.media.title),['New horizons']);
 assert.deepEqual(opened.body.watchlist,[]);assert.equal(opened.body.viewer.kids,true);
 assert.deepEqual((await call('library',undefined,as)).body.entries.map(e=>e.media.id),['1']);
 assert.deepEqual((await call('catalog/search',{query:'anything'},as)).body.results.map(i=>i.title),['New horizons']);
 const browse=(await call('catalog/browse',{source:'cinejoy'},as)).body;
 assert.deepEqual([browse.popular.length,browse.recent.length],[1,1]);
 assert.deepEqual((await call('catalog/home',{source:'cinejoy'},as)).body.popular.map(i=>i.id),['1']);
 assert.equal((await call('catalog/details',{id:'1',type:'movie'},as)).status,200);
 assert.equal((await call('catalog/details',{id:'157336',type:'movie'},as)).status,403);
 assert.equal((await call('catalog/episodes',{id:'1396',type:'tv',season:1},as)).status,403);
 assert.equal((await call('library/profile',{action:'save',item:{id:'157336',type:'movie',source:'cinejoy',title:'Interstellar'}},as)).status,403);
 assert.equal((await call('library/profile',{action:'save',item:{id:'1',type:'movie',source:'cinejoy',title:'New horizons'}},as)).status,200);
 // Playback: by title, from history, by a pasted link and under a borrowed title.
 const blocked=await call('cast/start',{url:'https://cinejoy.pk/movie/157336',media:{id:'157336',type:'movie',source:'cinejoy',title:'Interstellar'}},as);
 assert.equal(blocked.status,403);assert.equal(blocked.body.error,'This title is not available on a kids profile.');
 assert.equal((await call('cast/start',{libraryKey:'movie:157336'},as)).status,403);
 assert.equal((await call('cast/start',{url:'https://example.com/video'},as)).status,403);
 assert.equal((await call('cast/start',{url:'https://cinejoy.pk/movie/157336',media:{id:'157336',type:'movie',source:'cinejoy',title:'New horizons'}},as)).status,403);
 assert.equal((await call('cast/start',{url:'https://cinejoy.pk/movie/157336',media:{id:'1',type:'movie',source:'cinejoy',title:'New horizons'}},as)).status,403);
 await call('cast/preview',{url:'https://cinejoy.pk/movie/157336'},as);
 assert.deepEqual(starts,[]);
 assert.equal((await call('cast/start',{url:'https://cinejoy.pk/movie/1',media:{id:'1',type:'movie',source:'cinejoy',title:'New horizons'}},as)).status,200);
 assert.equal((await call('cast/start',{libraryKey:'movie:1'},as)).status,200);
 assert.equal(starts.length,2);
 // The same titles stay open to the other profiles.
 assert.equal((await call('catalog/search',{query:'anything'})).body.results.length,3);
 assert.equal((await call('cast/start',{url:'https://cinejoy.pk/movie/157336',media:{id:'157336',type:'movie',source:'cinejoy',title:'Interstellar'}})).status,200);
 // The tablet is now in the kids profile: it cannot manage profiles, and with a PIN in the house it cannot leave.
 assert.equal((await call('library/profile',{action:'rename',name:'Ada',kids:false},as)).status,423);
 const parent=device('f');
 assert.equal((await call('library/pin',{pin:'2468'},{phone:parent})).status,200);
 assert.equal((await call('library',undefined,{phone:tablet})).status,423);
 assert.equal((await call('library/pin',{remove:true,current:'2468'},{phone:tablet})).status,423);
 assert.equal((await call('library/unlock',{pin:'2468'},{phone:tablet})).status,200);
 assert.equal((await call('library',undefined,{phone:tablet})).status,200);
 // New episode alerts: a device in the kids profile is told only about series that profile may see.
 assert.equal(await push.audience({device:undefined},{kind:'episode',id:'1396',source:'tmdb',title:'Breaking Bad'}),true);
 await call('library/unlock',{},as);
 const {createHash}=await import('node:crypto'),digest=createHash('sha256').update(tablet).digest('hex');
 assert.equal(await push.audience({device:digest},{kind:'episode',id:'1396',source:'tmdb',title:'Breaking Bad'}),false);
 assert.equal(await push.audience({device:digest},{kind:'episode',id:'82728',source:'tmdb',title:'Bluey'}),true);
 assert.equal(library.entries.size,0);
});
