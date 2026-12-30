// Keep Samsung handoffs infrequent. Select a lower rendition only on
// observed delivery trouble, and require sustained headroom to return.
export class QualityPolicy{
  constructor(){this.reset();}
  reset(){
    this.goodSince=null;
    this.lowSince=this.behindSince=null;
    this.lastRetries=null;
    this.cooldown=0;
    this.lastRetry=-Infinity;
    this.progress=null;
    this.slow=false;
    this.upgradeAfter=0;
  }
  sample({now,quality,behind=false,position,ahead,retries,playing,remaining,lower=480,ceiling=720,has1080=false}){
    if(!playing||!Number.isFinite(ahead)||remaining<45){
      this.progress=null;this.slow=false;this.goodSince=this.lowSince=this.behindSince=null;return null;
    }
    // The input queue can stay full while subtitle encoding or TV delivery stalls.
    if(Number.isFinite(position)){
      const prev=this.progress;
      if(!prev||prev.quality!==quality||position<prev.position||now-prev.now>30000){
        this.progress={now,position,quality};this.slow=false;
      }else if(now-prev.now>=18000){
        this.slow=position-prev.position<(now-prev.now)*0.00075;
        this.progress={now,position,quality};
        if(this.slow)this.upgradeAfter=now+300000;
      }
    }
    if(this.lastRetries!==null&&retries>this.lastRetries)this.lastRetry=now;
    this.lastRetries=retries;
    const trouble=now-this.lastRetry<12000;
    const higher=quality>=720;
    this.lowSince=ahead<(quality>720?18:10)?(this.lowSince??now):null;
    this.behindSince=behind&&this.lowSince!==null?(this.behindSince??now):null;
    this.goodSince=!behind&&!this.slow&&now>=this.upgradeAfter&&ahead>=(higher?36:30)&&!trouble?(this.goodSince??now):null;
    if(now<this.cooldown)return null;
    if(quality>=720&&(this.slow||(this.behindSince!==null&&now-this.behindSince>=4000)||(this.lowSince!==null&&trouble&&now-this.lowSince>=3000))){
      if(quality>1080&&has1080)return 1080;
      return quality>720?720:lower;
    }
    if(higher&&quality<ceiling&&this.goodSince!==null&&now-this.goodSince>=180000){
      return quality===720&&has1080?1080:ceiling;
    }
    if(quality<720&&this.goodSince!==null&&now-this.goodSince>=60000)return 720;
    return null;
  }
  attempted(now,target){
    this.progress=null;this.slow=false;
    this.goodSince=this.lowSince=this.behindSince=null;
    this.cooldown=now+(target<720?30000:15000);
  }
}