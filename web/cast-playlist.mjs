import {RemoteError} from './protocol.mjs';
// AAC boundaries can trail the matching video boundary by a few milliseconds.
// Flooring the timestamp then starts the relay with a whole extra audio segment.
export function audioSegmentAt(track,position){
 const index=Math.max(0,track.segments.findLastIndex(s=>s.start<=position));
 const next=track.segments[index+1];
 return next&&next.start-position<=0.1&&next.start-position<position-track.segments[index].start?index+1:index;
}
export function mediaAddress(value,base){
 let u;try{u=new URL(value,base);}catch{throw new RemoteError('The video contains an invalid media address.');}
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>8192)throw new RemoteError('The video contains an unsupported media address.');return u.href;
}
export function attributes(line){
 const result={};const value=line.slice(line.indexOf(':')+1);let end=0;
 for(const m of value.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)(?:,|$)/g)){if(m.index!==end||m[1] in result)throw new RemoteError('The stream playlist is invalid.');result[m[1]]=m[2].replace(/^"|"$/g,'');end=m.index+m[0].length;}
 if(end!==value.length)throw new RemoteError('The stream playlist is invalid.');return result;
}
function safePlaylist(text){
 if(typeof text!=='string'||text.length>1000000||!text.replace(/^\uFEFF/,'').startsWith('#EXTM3U'))throw new RemoteError('This source is not a supported video stream.');
 for(const line of text.split(/\r?\n/))if(/^#EXT-X-(KEY|SESSION-KEY):/.test(line)&&attributes(line).METHOD!=='NONE')throw new RemoteError('Protected streams are not supported.');
}
export function parseMaster(text,base,quality=480){
 safePlaylist(text);const variants=[],media=[];let pending=null;
 for(const line of text.split(/\r?\n/).map(s=>s.trim())){
  if(line.startsWith('#EXT-X-MEDIA:'))media.push(attributes(line));
  else if(line.startsWith('#EXT-X-STREAM-INF:'))pending=attributes(line);
  else if(pending&&line&&!line.startsWith('#')){const height=Number(pending.RESOLUTION?.split('x')[1])||0;variants.push({...pending,height,url:mediaAddress(line,base)});pending=null;}
 }
 if(!variants.length||variants.length>100)throw new RemoteError('The video playlist has no usable quality.');
 // The relay can remux 4K HEVC Main/Main 10 into MPEG-TS without transcoding.
 const supported=variants.filter(v=>!v.CODECS||v.CODECS.split(',').some(c=>
   /^avc[13]\./i.test(c.trim())||v.height===2160&&/^(?:hvc1|hev1)\.[12]\./i.test(c.trim())));
 if(!supported.length)throw new RemoteError('This video uses an unsupported codec.');
 supported.sort((a,b)=>a.height-b.height||Number(a.BANDWIDTH||0)-Number(b.BANDWIDTH||0));
 const lowest=supported.find(v=>v.height)||supported[0];
 const video=quality==='saver'||quality===lowest.height?lowest:supported.filter(v=>!v.height||v.height<=quality).at(-1)||supported[0];
 const audio=media.filter(m=>m.TYPE==='AUDIO'&&m['GROUP-ID']===video.AUDIO&&m.URI);
 const english=audio.filter(m=>/^(?:en|eng)(?:-|$)/i.test(m.LANGUAGE||'')||(!m.LANGUAGE&&/^English\b/i.test(m.NAME||'')));
 const regular=english.filter(m=>!/describes-video/i.test(m.CHARACTERISTICS||'')&&!/commentary|audio description/i.test(m.NAME||''));
 const chosen=regular.find(m=>m.DEFAULT==='YES')||regular[0]||english[0]||audio.find(m=>m.DEFAULT==='YES')||audio[0];
 return {video:{...video,url:video.url},audio:chosen?{...chosen,url:mediaAddress(chosen.URI,base)}:null,qualities:[...new Set(supported.map(v=>v.height).filter(h=>Number.isInteger(h)&&h>0&&h<=2160))].sort((a,b)=>a-b)};
}
export function parsePlaylist(text,base){
 safePlaylist(text);
 if(!text.includes('#EXT-X-ENDLIST'))throw new RemoteError('Live streams are not supported yet. Use an on-demand video.');
 if(/#EXT-X-(BYTERANGE|DISCONTINUITY)(:|\r?\n)/.test(text))throw new RemoteError('This stream format cannot be relayed yet.');
 let init=null,length=null,time=0;const segments=[];
 for(const line of text.split(/\r?\n/).map(s=>s.trim())){
  if(line.startsWith('#EXT-X-MAP:')){const a=attributes(line);if(!a.URI||a.BYTERANGE)throw new RemoteError('This initialization format is unsupported.');const next=mediaAddress(a.URI,base);if(init&&init!==next)throw new RemoteError('Changing video formats are not supported.');init=next;}
  else if(line.startsWith('#EXTINF:')){length=Number(line.slice(8).split(',')[0]);if(!Number.isFinite(length)||length<=0||length>30)throw new RemoteError('The video playlist is invalid.');}
  else if(line&&!line.startsWith('#')){if(length===null||segments.length>=20000)throw new RemoteError('The video playlist is invalid.');segments.push({url:mediaAddress(line,base),start:time,duration:length});time+=length;length=null;}
 }
 if(!segments.length||time>28800||length!==null)throw new RemoteError('The video playlist is invalid.');return {init,segments,duration:time,format:init?'mp4':'mpegts'};
}
