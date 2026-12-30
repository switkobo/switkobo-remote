// Measure media payloads only. Parallel downloads share one clock and a
// full buffer with no outstanding reads contributes no idle time.
export class DeliveryMeter {
  constructor(clock=()=>performance.now(),log=null){
    this.log=log;
    this.clock=clock;
    this.sources=new WeakMap();
    this.bytes=this.otherBytes=this.discardedBytes=this.retries=this.retryBytes=0;
  }
  attach(source,provider){
    if(!source||this.sources.has(source))return;
    const track={pending:0,bytes:0,selected:false,samples:[],elapsed:0};
    this.sources.set(source,track);
    source.beginMediaRead=()=>{
      const start=this.clock();
      if(!track.pending++){
        if(start-track.last>10000){track.samples=[];track.elapsed=0;}
        track.start=start;
      }
      return ({received=0,used=0,retries=0,retryBytes=0})=>{
        const now=this.clock();
        this.bytes+=received;
        track.bytes+=received;
        if(!track.selected)this.otherBytes+=received;
        this.discardedBytes+=Math.max(0,received-used);
        this.retries+=retries;
        this.retryBytes+=retryBytes;
        // Attribute overlapping reads to the same active interval only once.
        const ms=now-Math.max(track.start,track.last??track.start);
        this.log?.record(provider,{received,used,retries,retryBytes,ms});
        track.last=now;
        const end=track.elapsed+now-track.start;
        track.samples.push({start:track.elapsed+start-track.start,end,used,now});
        if(track.samples.length>96)track.samples.shift();
        if(!--track.pending)track.elapsed=end;
      };
    };
  }
  select(source){
    const t=this.sources.get(source);
    if(t&&!t.selected){this.otherBytes-=t.bytes;t.selected=true;}
  }
  usage(){
    const {bytes,otherBytes,discardedBytes,retries,retryBytes}=this;
    return {bytes,otherBytes,discardedBytes,retries,retryBytes};
  }
  sample(source){
    const t=this.sources.get(source),now=this.clock();
    if(!t||(!t.pending&&!(now-t.last<10000)))return {};
    const end=t.elapsed+(t.pending?now-t.start:0);
    const recent=t.samples.filter(s=>end-s.end<=12000&&now-s.now<25000);
    if(!recent.length)return t.pending&&now-t.start>5000?{stalled:true}:{};
    const ms=end-Math.min(...recent.map(s=>s.start));
    if(ms<1)return {};
    const mbps=recent.reduce((n,s)=>n+s.used,0)*.008/ms;
    return {mbps,measured:ms>=6000&&recent.length>=3,stalled:!!t.pending&&now-Math.max(t.start,t.last)>6000};
  }
}

// Estimate the actual bitrate of nearby chunks, including separate audio.
// Don't infer it from resolution or use an incomplete audio sample.
export function mediaRate(view,position){
  if(!view?.playlist?.segments||!view.cache||!Number.isFinite(position))return null;
  let rate=0;
  for(const track of [view.playlist,view.audioPlaylist].filter(Boolean)){
    const at=track.segments.findLastIndex(s=>s.start<=position);
    let bytes=0,seconds=0;
    for(const s of track.segments.slice(Math.max(0,at-5),at+6)){
      const chunk=view.cache.get(s.url);
      if(chunk?.length&&s.duration>0){bytes+=chunk.length;seconds+=s.duration;}
    }
    if(seconds<12)return null;
    rate+=bytes*8/seconds/1e6;
  }
  return rate;
}
