import {randomBytes,randomInt} from 'node:crypto';
import {RemoteError,localAddress} from './protocol.mjs';

const key=()=>randomBytes(24).toString('hex');
// Keep an already paired laptop through a router reboot. The tab still needs
// its secret, and the controller must reselect it after a prolonged outage.
const expired=s=>Date.now()-s.seen>(s.paired&&!s.personal?15*60000:90000)||
  (!s.paired&&Date.now()>s.expires);
export class Screens{
  entries=new Map();
  attempts=new Map();
  list(controller){
    const result=[];
    for(const [id,s] of this.entries){
      if(expired(s)){this.entries.delete(id);continue;}
      if(s.paired&&!s.personal&&s.online&&s.controller===controller)result.push({id,name:s.name});
    }
    return result;
  }
  register(ip,personal=false,name=''){
    this.list();
    if(this.entries.size>=64||[...this.entries.values()].filter(s=>s.ip===ip).length>=12)throw new RemoteError('Too many screens. Wait a minute and try again.',429);
    const id=key(),secret=key();
    let code;
    do{code=String(randomInt(100000,1000000));}while([...this.entries.values()].some(s=>s.code===code));
    const s=new Screen();
    Object.assign(s,{id,secret,ip,personal,paired:personal,code:personal?null:code,seen:Date.now(),expires:Date.now()+300000,name:personal?'This device':(/^Laptop [0-9]{3}$/.test(name)?name:'Laptop')});
    this.entries.set(id,s);
    return {id,secret,code:s.code};
  }
  pair(ip,code,controller){
    this.list();
    const now=Date.now();
    for(const [k,a] of this.attempts)if(now>a.end)this.attempts.delete(k);
    const a=this.attempts.get(ip)||{end:now+60000,count:0};
    this.attempts.set(ip,a);
    if(++a.count>10)throw new RemoteError('Wait a minute before trying another code.',429);
    const s=[...this.entries.values()].find(s=>s.code&&s.code===code&&s.online);
    if(!s)throw new RemoteError('Check the six digits on your laptop and try again.');
    s.controller=controller;s.paired=true;s.code=null;
    return {id:s.id,name:s.name};
  }
  get(id,ip,secret,controller){
    const s=this.entries.get(id);
    if(!s?.paired||Date.now()-s.seen>90000||(!s.personal&&s.controller!==controller)||(s.personal&&secret!==s.secret))throw new RemoteError('Reopen the receiver or choose another screen.',409);
    if(!s.online||s.personal&&ip!==s.ip)throw new RemoteError('Waiting for the playback screen to reconnect.',503);
    return s;
  }
  sync(ip,input){
    const s=this.entries.get(input.id);
    if(!s||s.secret!==input.secret||(!s.paired&&s.ip!==ip)||expired(s))throw new RemoteError('Screen expired.',410);
    // Only the receiver itself can move its media endpoint. Never displace
    // a live receiver, even when an old tab has the same session credentials.
    if(s.ip!==ip){
      if(s.online)throw new RemoteError('Waiting for the previous connection to close.',503);
      s.ip=localAddress(ip);
    }
    s.seen=Date.now();s.acceptsDirect=input.direct===true;
    if(s.url&&input.url===s.url&&input.rev===s.rev){
      if(Number.isFinite(input.time))s.time=Math.max(0,Math.min(s.duration,input.time));
      if(['playing','paused','ended','error','waiting'].includes(input.state))s.state=input.state;
      if(s.state==='paused'||s.state==='playing')s.paused=s.state==='paused';
    }
    return {paired:s.paired,url:s.url,offset:s.fileOffset||0,seek:s.seek,title:s.title,rev:s.rev,paused:s.paused,volume:s.volume,muted:s.muted};
  }
}
class Screen{
  browser=true;rev=0;volume=1;muted=false;url=null;
  get online(){return Date.now()-this.seen<15000;}
  get reconnecting(){return !this.online&&Date.now()-this.seen<60000;}
  async load({uri,title,duration,onReady,isCurrent,upstream=false,fileOffset=null}){
    if(!this.online||!isCurrent())throw new RemoteError('The playback screen disconnected.');
    onReady();
    Object.assign(this,{uri,title,duration,seek:null,time:0,paused:false,state:'waiting',fileOffset,url:new URL(uri).pathname.replace('video.ts',upstream?'direct.m3u8':fileOffset===null?'index.m3u8':'video.mp4')});
    this.rev++;
  }
  seekFile(position){
    this.duration+=this.fileOffset;
    this.fileOffset=0;this.time=position;this.rev++;
    this.seek={position,rev:this.rev};
  }
  async status(){
    return {uri:this.uri,time:this.time,transport:!this.online?'OFFLINE':({playing:'PLAYING',paused:'PAUSED_PLAYBACK',ended:'ENDED',error:'ERROR',waiting:'TRANSITIONING'})[this.state]||'STOPPED'};
  }
  async soap(action){this.paused=action==='Pause';this.rev++;}
  volumeKey(key){
    if(key==='MUTE')this.muted=!this.muted;
    else if(['VOLUP','VOLDOWN'].includes(key)){this.volume=Math.min(1,Math.max(0,this.volume+(key==='VOLUP' ? .05 : -.05)));this.muted=false;}
  }
  stopTransport(){this.url=null;this.state=null;this.title='';this.rev++;}
}
