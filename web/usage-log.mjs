import fs from 'node:fs';
import path from 'node:path';

const providers=new Set(['movy','shuttletv','cinejoy','sweetfox','cinelite','aether','dulo','fourmovie','bikiniflix','other']);
const empty=()=>({bytes:0,discarded:0,retries:0,retryBytes:0,reads:0,failed:0,ms:0});
const valid=row=>row&&Object.keys(empty()).every(k=>Number.isFinite(row[k])&&row[k]>=0);
const dateKey=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
function add(row,delta){
  for(const k of Object.keys(row))row[k]+=delta[k];
}

// Date is the server's local day when each transfer finishes. Only small,
// aggregate counters survive a restart. Never save titles, links or tokens.
export class UsageLog{
  constructor(directory,now=()=>new Date()){
    this.now=now;
    this.file=path.join(directory,'stream-usage.json');
    this.days={};
    this.since=dateKey(now());
    try{
      const raw=JSON.parse(fs.readFileSync(this.file,'utf8'));
      if(raw.version!==1||!/^\d{4}-\d\d-\d\d$/.test(raw.since)||!raw.days)throw Error();
      for(const [date,rows] of Object.entries(raw.days)){
        if(!/^\d{4}-\d\d-\d\d$/.test(date))throw Error();
        for(const [provider,row] of Object.entries(rows)){
          if(!providers.has(provider)||!valid(row))throw Error();
        }
      }
      this.days=raw.days;
      this.since=raw.since;
    }catch(e){
      if(e.code==='ENOENT')this.flush();
      else this.disabled=true;
    }
  }
  record(provider,{received,used,retries,retryBytes,ms}){
    const day=dateKey(this.now());
    const rows=this.days[day]??={};
    const name=providers.has(provider)?provider:'other';
    const delta={bytes:received,discarded:Math.max(0,received-used),retries,retryBytes,ms,reads:1,failed:used?0:1};
    if(!valid(delta))return;
    add(rows[name]??=empty(),delta);
    if(!this.timer&&!this.disabled){
      this.timer=setTimeout(()=>this.flush(),5000);
      this.timer.unref();
    }
  }
  flush(){
    clearTimeout(this.timer);this.timer=null;
    if(this.disabled)return;
    const cutoff=new Date(this.now());
    cutoff.setDate(cutoff.getDate()-399);
    for(const d of Object.keys(this.days))if(d<dateKey(cutoff))delete this.days[d];
    try{
      const tmp=this.file+'.tmp';
      fs.writeFileSync(tmp,JSON.stringify({version:1,since:this.since,days:this.days}),{mode:0o600});
      fs.renameSync(tmp,this.file);
      this.unsaved=false;
    }catch{this.unsaved=true;}
  }
  report(period,requested){
    const now=this.now(),today=dateKey(now);
    const monthly=period==='month';
    const key=d=>d.slice(0,monthly?7:10);
    const periods=[];
    const date=new Date(now.getFullYear(),now.getMonth(),monthly?1:now.getDate(),12);
    for(let i=0;i<(monthly?13:366);i++){
      const id=key(dateKey(date));
      if(i&&id<key(this.since))break;
      periods.push({id,bytes:0});
      if(monthly)date.setMonth(date.getMonth()-1);
      else date.setDate(date.getDate()-1);
    }
    const index=new Map(periods.map(p=>[p.id,p]));
    const selected=index.has(requested)?requested:key(today);
    const servers={},total=empty();
    for(const [day,rows] of Object.entries(this.days)){
      const p=index.get(key(day));
      if(!p)continue;
      for(const [name,row] of Object.entries(rows)){
        p.bytes+=row.bytes;
        if(p.id!==selected)continue;
        add(total,row);
        add(servers[name]??=empty(),row);
      }
    }
    return {today,since:this.since,selected,periods,servers,total,
      warning:this.disabled?'Saved totals could not be read. Showing this server run only.':this.unsaved?'The latest totals could not be saved.':''};
  }
}
