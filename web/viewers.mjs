import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {WatchLibrary} from './watch-library.mjs';
import {catalogRef,normalizeRating,posterPath} from './catalog.mjs';
import {RemoteError} from './protocol.mjs';
import {PinAttempts,hashPin,verifyPin,validPin,validPinRecord} from './profile-pins.mjs';

const digest=/^[a-f0-9]{64}$/;
const locked=(message,detail)=>Object.assign(new RemoteError(message,423),{detail});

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
  this.attempts=new PinAttempts();
  try{
   const data=JSON.parse(fs.readFileSync(this.file,'utf8'));
   if(!Number.isSafeInteger(data.revision)||data.profiles[0].id!=='main'||!data.profiles.every(p=>/^(main|[a-f0-9-]{36})$/.test(p.id)&&typeof p.name==='string'&&Array.isArray(p.list)
    &&(p.kids===undefined||typeof p.kids==='boolean')&&(p.pin===undefined||(validPinRecord(p.pin)&&!p.kids))
    &&(p.devices===undefined||(Array.isArray(p.devices)&&p.devices.every(d=>digest.test(d)))))
    ||(data.kidsDevices!==undefined&&(!data.kidsDevices||typeof data.kidsDevices!=='object'||!Object.entries(data.kidsDevices).every(([d,id])=>digest.test(d)&&typeof id==='string'))))throw Error();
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
 person(id='main'){return this.data.profiles.find(p=>p.id===id);}
 // The profile list never carries a PIN's salt or hash, only whether one is set and whether this device has entered it.
 info(id='main',device=null){
  const current=this.person(id),access=current?this.access(id,device):null;
  return {id,...(current?.hideUnreleased?{hideUnreleased:true}:{}),...(current?.kids?{kids:true}:{}),...(access?{access}:{}),...(this.kidsLock(device)?{kidsLock:true}:{}),region:current?.region,revision:this.data.revision,
   profiles:this.data.profiles.map(({id,name,avatar,region,hideUnreleased,kids,pin,devices})=>({id,name,...(hideUnreleased?{hideUnreleased:true}:{}),...(kids?{kids:true}:{}),...(pin?{locked:true}:{}),...(pin&&device&&devices?.includes(device)?{open:true}:{}),...(avatar!=null?{avatar}:{}),...(region?{region}:{})}))};
 }
 // The kids profile this device last entered, while that profile is still a kids profile.
 kidsLock(device){
  const id=device?this.data.kidsDevices?.[device]:null;
  return id&&this.person(id)?.kids?id:null;
 }
 // Why this device may not use the profile yet: its PIN has not been entered here, or the device is still in a kids profile.
 access(id,device){
  const person=this.person(id);
  if(!person)return null;
  if(person.pin&&!(device&&person.devices?.includes(device)))return 'pin';
  if(!person.kids&&this.kidsLock(device))return 'kids';
  return null;
 }
 require(id,device){
  const access=this.access(id,device);
  if(access==='pin')throw locked('Enter the PIN for this profile.',{locked:'pin'});
  if(access==='kids')throw locked('Enter a PIN to leave the kids profile.',{locked:'kids'});
 }
 write(data){
  if(this.damaged)throw new RemoteError('Profiles could not be read. The original file has been kept.',503);
  atomic(this.file,data);this.data=data;
 }
 // Entering a kids profile forgets every PIN this device had entered, so leaving always asks again.
 enterKids(id,device){
  if(!device||!this.person(id)?.kids||this.data.kidsDevices?.[device]===id)return;
  const data=structuredClone(this.data);
  data.kidsDevices={...data.kidsDevices};delete data.kidsDevices[device];data.kidsDevices[device]=id;
  for(const key of Object.keys(data.kidsDevices).slice(0,-60))delete data.kidsDevices[key];
  for(const p of data.profiles)if(p.devices)p.devices=p.devices.filter(d=>d!==device);
  this.write(data);
 }
 async check(key,pin,records){
  if(!validPin(pin))throw new RemoteError('Enter a 4 digit PIN.');
  this.attempts.begin(key);
  let match=false;
  for(const record of records)if(await verifyPin(pin,record))match=true;
  if(!match)throw this.attempts.wrong(key);
  this.attempts.succeed(key);
 }
 // Choosing a profile on a device. A PIN is asked for a protected profile this device has not opened,
 // and for any other profile while the device is in a kids profile and the household has a PIN.
 async open(id='main',device=null,pin){
  const person=this.person(id);
  if(!person)throw new RemoteError('Choose a profile on this server.',409);
  if(person.kids){this.enterKids(id,device);return this.snapshot(id,device);}
  const leaving=this.kidsLock(device);
  const own=Boolean(person.pin)&&!(device&&person.devices?.includes(device));
  const others=this.data.profiles.filter(p=>p.pin);
  const any=!person.pin&&Boolean(leaving)&&others.length>0;
  if(own||any){
   if(!device)throw locked('Reload the app on this device to open a profile with a PIN.',{locked:'pin'});
   const wait=this.attempts.waiting(own?id:'household');
   if(pin===undefined)throw locked(own?'Enter the PIN for '+person.name+'.':'Enter the PIN of any profile to leave the kids profile.',{locked:own?'pin':'kids',...(wait?{wait}:{})});
   await this.check(own?id:'household',pin,own?[person.pin]:others.map(p=>p.pin));
  }
  if(own||leaving){
   const data=structuredClone(this.data),target=data.profiles.find(p=>p.id===id);
   if(data.kidsDevices)delete data.kidsDevices[device];
   if(target.pin)target.devices=[...(target.devices||[]).filter(d=>d!==device),device].slice(-30);
   this.write(data);
  }
  return this.snapshot(id,device);
 }
 // Setting, changing and removing a PIN. A profile that already has one always asks for it first.
 async setPin(id='main',device=null,input={}){
  const person=this.person(id);
  if(!person)throw new RemoteError('Choose a profile on this server.',409);
  if(this.damaged)throw new RemoteError('Profiles could not be read. The original file has been kept.',503);
  if(person.kids)throw new RemoteError('A kids profile cannot have a PIN.');
  const remove=input.remove===true;
  if(!remove&&!validPin(input.pin))throw new RemoteError('Enter a 4 digit PIN.');
  if(remove&&!person.pin)throw new RemoteError('This profile has no PIN.');
  if(person.pin)await this.check(id,input.current,[person.pin]);
  const pin=remove?null:await hashPin(input.pin);
  const data=structuredClone(this.data),target=data.profiles.find(p=>p.id===id);
  if(pin){target.pin=pin;target.devices=device?[device]:[];}
  else{delete target.pin;delete target.devices;}
  data.revision++;
  this.write(data);
  return this.snapshot(id,device);
 }
 // Recovery on the helper itself: takes a profile's id or name and removes its PIN without asking for it.
 clearPin(name){
  const wanted=String(name||'').trim().toLowerCase();
  const person=this.data.profiles.find(p=>p.id===name)||this.data.profiles.find(p=>p.name.toLowerCase()===wanted);
  if(!person)throw new RemoteError('No profile has that name.',404);
  const had=Boolean(person.pin);
  if(had){
   const data=structuredClone(this.data),target=data.profiles.find(p=>p.id===person.id);
   delete target.pin;delete target.devices;data.revision++;
   this.write(data);
  }
  this.attempts.clear(person.id);this.attempts.clear('household');
  return {name:person.name,cleared:had};
 }
 pins(){return this.data.profiles.map(p=>({name:p.name,pin:Boolean(p.pin),kids:Boolean(p.kids)}));}
 saved(id,input){
  return this.data.profiles.find(p=>p.id===id)?.list.find(m=>m.id===input.id&&m.type===input.type&&m.source===input.source);
 }
 snapshot(id='main',device=null){
  const library=this.select(id),person=this.data.profiles.find(p=>p.id===id);
  const watchlist=person.list.map(({posterURL,...item})=>item);
  return {...library.snapshot(),viewer:this.info(id,device),watchlist,...(this.damaged?{warning:'Cinema profiles could not be read. Your file has been kept.'}:{})};
 }
 change(id='main',input,catalog,device=null){
  if(this.damaged)throw new RemoteError('Profiles could not be read. The original file has been kept.',503);
  this.select(id);
  // A device in a kids profile can keep its own list and nothing else.
  if(this.kidsLock(device)&&!['save','unsave'].includes(input.action))throw locked('Switch to another profile to manage profiles.',{locked:'kids'});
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
   if(input.kids!==undefined){
    if(typeof input.kids!=='boolean')throw new RemoteError('Choose whether this is a kids profile.');
    if(input.kids&&target.pin)throw new RemoteError('Remove the PIN before making this a kids profile.');
    if(input.kids)target.kids=true;else delete target.kids;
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
  return this.snapshot(id,device);
 }
}
