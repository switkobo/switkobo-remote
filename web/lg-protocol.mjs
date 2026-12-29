import {RemoteError,localAddress,KEYS,shortcut} from './protocol.mjs';

// SSAP protocol references: LG's Apache-2.0 Connect SDK WebOSTVService.
export const lgPermissions=['LAUNCH','CONTROL_AUDIO','CONTROL_INPUT_MEDIA_PLAYBACK','CONTROL_POWER',
 'READ_INSTALLED_APPS',
 'CONTROL_INPUT_TV','CONTROL_INPUT_JOYSTICK','CONTROL_INPUT_TEXT','CONTROL_MOUSE_AND_KEYBOARD'];
export function lgRegistration(clientKey=''){
 return {type:'register',id:'register',payload:{pairingType:'PROMPT',forcePairing:false,
  manifest:{manifestVersion:1,appVersion:'1.0',permissions:lgPermissions},...(clientKey?{'client-key':clientKey}:{})}};
}
export function lgSocketURL(value,address,secure){
 localAddress(address);let url;try{url=new URL(value);}catch{throw new RemoteError('LG returned an invalid input connection.',502);}
 if(url.hostname!==address||url.username||url.password||url.hash||url.search||
  url.protocol!==(secure?'wss:':'ws:')||url.port!==(secure?'3001':'3000')||!url.pathname.startsWith('/resources/')||url.href.length>2048)
  throw new RemoteError('LG returned an input connection outside the selected TV.',502);
 return url;
}
export function lgKey(key){
 if(!KEYS.has(key))throw new RemoteError('That remote button is not supported.');
 const name=key.slice(4),requests={VOLUP:'audio/volumeUp',VOLDOWN:'audio/volumeDown',POWEROFF:'system/turnOff',
  CHUP:'tv/channelUp',CHDOWN:'tv/channelDown',PLAY:'media.controls/play',PAUSE:'media.controls/pause',
  STOP:'media.controls/stop',REWIND:'media.controls/rewind',FF:'media.controls/fastForward'};
 if(requests[name])return {uri:'ssap://'+requests[name]};
 if(name==='MUTE')return {mute:true};
 if(name==='ENTER')return {button:'type:button\nname:ENTER\n\n'};
 const button={RETURN:'BACK',SOURCE:'INPUT',MENU:'MENU'}[name]||name;
 return {button:'type:button\nname:'+button+'\n\n'};
}
export function lgApps(payload){
 return (Array.isArray(payload?.apps)?payload.apps:[]).slice(0,300).flatMap(row=>{
  try{return [shortcut({name:String(row.title||row.name||'').slice(0,60),appID:row.id,deepLink:false})];}catch{return [];}
 });
}
export function lgAppID(app){
 const name=app.name.toLowerCase().replace(/[^a-z0-9]/g,'');
 return ({youtube:'youtube.leanback.v4',netflix:'netflix',primevideo:'amazon',amazonprimevideo:'amazon',disney:'com.disney.disneyplus-prod',disneyplus:'com.disney.disneyplus-prod'})[name]||app.appID;
}
