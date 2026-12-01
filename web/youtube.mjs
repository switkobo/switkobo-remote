import {randomUUID} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
import {RemoteError,localAddress} from './protocol.mjs';

const base='https://www.youtube.com/api/lounge';
const endpoints=new Set(['/pairing/get_screen','/pairing/get_lounge_token_batch','/pairing/get_screen_availability','/bc/bind']);
const limit=1048576;
const failure=message=>new RemoteError(message,502);

export function youtubeSettings(value){
 if(!value||value.version!==1||typeof value.deviceId!=='string'||! /^[a-f0-9-]{36}$/i.test(value.deviceId)||
  !value.links||typeof value.links!=='object'||Array.isArray(value.links)||Object.keys(value.links).length>40)throw new Error('Invalid saved YouTube links.');
 const links={};
 for(const [address,link]of Object.entries(value.links)){
  if(localAddress(address)!==address||typeof link?.screenId!=='string'||!link.screenId||link.screenId.length>512||
   typeof link.name!=='string'||link.name.length>120)throw new Error('Invalid saved YouTube link.');
  links[address]={screenId:link.screenId,name:link.name};
 }
 return {version:1,deviceId:value.deviceId,links};
}

export function pairingCode(value){
 if(typeof value!=='string'||value.length>32)return null;
 const code=value.replace(/[\s-]/g,'');return /^\d{12}$/.test(code)?code:null;
}
export function searchCommands(value){
 if(typeof value!=='string'||!value.trim()||value.length>2000)throw new RemoteError('Enter a search of no more than 2,000 characters.');
 const text=value.trim();
 return [{status:'INITIATED'},{status:'UPDATED',text},{status:'COMPLETED',text}];
}
export function loungeEvents(body){
 if(typeof body!=='string'||body.length>limit)throw failure('YouTube returned an invalid connection. Try again.');
 const events=[];let offset=0;
 try{
  while(offset<body.length){
   while(offset<body.length&&/\s/.test(body[offset]))offset++;
   if(offset===body.length)break;
   const end=body.indexOf('\n',offset),prefix=body.slice(offset,end).trim();
   if(end<0||!/^\d+$/.test(prefix))throw Error();
   const length=Number(prefix);
   if(!Number.isSafeInteger(length)||length<1||length>body.length-end-1)throw Error();
   const frame=JSON.parse(body.slice(end+1,end+1+length));
   if(!Array.isArray(frame))throw Error();
   for(const event of frame){
    if(!Array.isArray(event)||!Number.isSafeInteger(event[0])||!Array.isArray(event[1])||typeof event[1][0]!=='string')throw Error();
    events.push({id:event[0],name:event[1][0],args:event[1].slice(1)});
   }
   offset=end+1+length;
  }
  return events;
 }catch{throw failure('YouTube returned an invalid connection. Open YouTube on the TV and try again.');}
}
export async function youtubeRequest(path,form,query={},signal){
 if(!endpoints.has(path))throw new Error('Unknown YouTube endpoint.');
 const url=new URL(base+path);url.search=new URLSearchParams(query).toString();
 const response=await fetch(url,{method:'POST',redirect:'error',body:new URLSearchParams(form),signal:AbortSignal.any([AbortSignal.timeout(12000),...(signal?[signal]:[])])});
 return readYoutubeReply(response);
}
async function readYoutubeReply(response){
 const chunks=[];let size=0;
 try{for await(const chunk of response.body){size+=chunk.length;if(size>limit)throw Error('Response too large');chunks.push(chunk);}}
 catch(error){await response.body?.cancel().catch(()=>{});throw error;}
 return {code:response.status,body:Buffer.concat(chunks).toString('utf8')};
}
export async function youtubePoll(query,signal){
 const url=new URL(base+'/bc/bind');url.search=new URLSearchParams({...query,RID:'rpc',CI:'1',TYPE:'xmlhttp'}).toString();
 return readYoutubeReply(await fetch(url,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(65000)])}));
}
function check(reply){
 if(reply.code<200||reply.code>=300)throw failure([400,401,403,410].includes(reply.code)?
  'YouTube’s connection expired. Open YouTube on the TV and try again.':'YouTube couldn’t complete the request. Try again shortly.');
 return reply.body;
}
function json(reply){try{return JSON.parse(check(reply));}catch(error){if(error instanceof RemoteError)throw error;throw failure('YouTube returned an unexpected response. Try again shortly.');}}

/** The shared HTTP/HTTPS helper owns pairing secrets, never the browser. */
export class YoutubeRemote{
 constructor(store,{request=youtubeRequest,wait=pause,poll=youtubePoll}={}){this.store=store;this.request=request;this.wait=wait;this.poll=poll;this.job=null;this.session=null;}
 status(){
  const address=this.store.data.profile?.address,link=this.store.data.youtube?.links?.[address];
  return {version:1,linked:typeof link?.screenId==='string'&&Boolean(link.screenId),busy:Boolean(this.job),name:link?.name||'',connected:Boolean(this.session&&this.session.address===address&&!this.session.controller.signal.aborted)};
 }
 cancel(){this.job?.abort();this.dropSession();}
 dropSession(session=this.session){if(!session)return;session.controller.abort();if(this.session===session)this.session=null;}
 sessionQuery(session){return {...session.query,AID:String(session.aid)};}
 follow(session){
  const signal=session.controller.signal;
  session.following=(async()=>{
   let failures=0;
   while(!signal.aborted&&this.session===session){
    try{
     const reply=await this.poll(this.sessionQuery(session),signal);
     if(signal.aborted)return;
     if([400,401,403,410].includes(reply.code)){this.dropSession(session);return;}
     const events=loungeEvents(check(reply));failures=0;
     for(const event of events){
      session.aid=Math.max(session.aid,event.id);
      if(['loungeScreenDisconnected','stop','error'].includes(event.name)){this.dropSession(session);return;}
     }
     await pause(1000,undefined,{signal});
    }catch{
     if(signal.aborted)return;
     // Retry the same channel, never a new account/session in the background.
     if(++failures>=3){this.dropSession(session);return;}
     await pause(failures*1000,undefined,{signal});
    }
   }
  })().catch(()=>{if(!signal.aborted)this.dropSession(session);});
 }
 forget(){
  this.cancel();const address=this.store.data.profile?.address,data=this.store.data.youtube;
  if(data?.links?.[address]){const links={...data.links};delete links[address];this.store.update({youtube:{...data,links}});}
 }
 async exclusive(operation){
  if(this.job)throw new RemoteError('A YouTube request is already running. Wait a moment.',409);
  const address=this.store.data.profile?.address;
  if(!address)throw new RemoteError('Choose your TV before linking YouTube.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);this.job=controller;
  const ensure=()=>{if(controller.signal.aborted||this.store.data.profile?.address!==address)throw new RemoteError('The YouTube request was canceled. Check the TV before trying again.',409);};
  try{return await operation({address,signal:controller.signal,ensure});}
  catch(error){if(error instanceof RemoteError)throw error;throw failure('Couldn’t reach YouTube. Check your internet connection and the TV before trying again.');}
  finally{clearTimeout(timer);if(this.job===controller)this.job=null;}
 }
 async pair(value){
  const code=pairingCode(value);if(!code)throw new RemoteError('Enter the 12-digit TV code shown in YouTube’s settings.');
  return this.exclusive(async({address,signal,ensure})=>{
   // The TV registers a code; the phone redeems it with get_screen.
   const reply=await this.request('/pairing/get_screen',{pairing_code:code},{},signal);ensure();
   if([400,404].includes(reply.code))throw new RemoteError('That TV code wasn’t accepted. Check YouTube’s TV code and try again.');
   const screen=json(reply)?.screen;
   if(typeof screen?.screenId!=='string'||!screen.screenId||screen.screenId.length>512)throw failure('YouTube didn’t return a TV connection. Try a new TV code.');
   const saved=this.store.data.youtube||{};
   this.dropSession();
   this.store.update({youtube:youtubeSettings({version:1,deviceId:saved.deviceId||randomUUID(),links:{...saved.links,[address]:{screenId:screen.screenId,name:typeof screen.name==='string'?screen.name.slice(0,120):'YouTube on TV'}}})});
   return {message:'YouTube linked. Type or dictate a search below.'};
  });
 }
 async search(value){
  const commands=searchCommands(value);
  return this.exclusive(async({address,signal,ensure})=>{
   const saved=this.store.data.youtube,screenId=saved?.links?.[address]?.screenId;
   if(!screenId)throw new RemoteError('Link YouTube with its TV code before searching.');
   const post=async(path,form,query={})=>{ensure();const reply=await this.request(path,form,query,signal);ensure();return reply;};
   let session=this.session;
   if(session&&(session.address!==address||session.screenId!==screenId||session.controller.signal.aborted)){this.dropSession(session);session=null;}
   if(!session){
   const screens=json(await post('/pairing/get_lounge_token_batch',{screen_ids:screenId}))?.screens;
   const token=Array.isArray(screens)?screens.find(s=>s.screenId===screenId)?.loungeToken:null;
   if(typeof token!=='string'||!token)throw failure('YouTube’s link expired. Forget the link here, then link YouTube with a new TV code.');
   const availability=json(await post('/pairing/get_screen_availability',{lounge_token:token}))?.screens;
   if(!Array.isArray(availability)||!availability.some(s=>s.status==='online'))throw new RemoteError('Open YouTube on the TV, then try searching again.',409);
   const events=loungeEvents(check(await post('/bc/bind',{app:'web','mdx-version':'3',name:'TV Remote',id:saved.deviceId,device:'REMOTE_CONTROL',capabilities:'que,dsdtr,atp,vsp',magnaKey:'cloudPairedDevice',ui:'false',theme:'cl',loungeIdToken:token},{RID:'1',VER:'8',CVER:'1'})));
   const sid=events.find(e=>e.name==='c')?.args[0],gsession=events.find(e=>e.name==='S')?.args[0];
   if(typeof sid!=='string'||!sid||typeof gsession!=='string'||!gsession)throw failure('YouTube couldn’t open a remote connection. Try linking it again.');
   const query={name:'TV Remote',loungeIdToken:token,SID:sid,gsessionid:gsession,device:'REMOTE_CONTROL',app:'youtube-desktop',VER:'8',v:'2'};
   // Keep this remote identity connected across searches and sheet dismissals.
   const live={address,screenId,query,aid:events.at(-1).id,offset:1,rid:2,controller:new AbortController()};
   this.session=live;session=live;this.follow(live);
   }
   let initiated=false;
   try{
    for(const [index,values]of commands.entries()){
     ensure();if(this.session!==session||session.controller.signal.aborted)throw failure('YouTube’s connection closed. Check the TV and try searching again.');
     const form={count:'1',ofs:String(session.offset++),req0__sc:'voiceCommand',...Object.fromEntries(Object.entries(values).map(([key,value])=>['req0_'+key,value]))};
     const reply=await post('/bc/bind',form,{...this.sessionQuery(session),RID:String(session.rid++)});
     if([400,401,403,410].includes(reply.code))this.dropSession(session);
     check(reply);initiated=true;
     if(index<2)await this.wait(index===0?900:400,undefined,{signal});
    }
    return {message:'Search sent to YouTube. Check the results on your TV.'};
   }catch(error){
    // Delivery can precede a timeout. Do not replay a partial search automatically.
    if(initiated)throw failure('Search was interrupted. Check YouTube on the TV before trying again.');
    throw error;
   }
  });
 }
}
