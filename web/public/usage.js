'use strict';
customElements.define('stream-usage',class extends HTMLElement{
  connectedCallback(){
    if(this.closest('[inert]'))return;
    this.period='day';
    this.innerHTML=`<details class="usage-log">
      <summary><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2" aria-hidden="true"><path d="M4 19v-5m5 5V5m5 14V9m5 10V3"/></svg>
      Data usage<img src="/icons/cinema-chevron-right.svg" alt=""></summary>
      <div class="usage-body">
        <div class="usage-scale"><button data-period="day">Daily</button><button data-period="month">Monthly</button></div>
        <div class="usage-date"><button data-step="1" aria-label="Previous period"><img src="/icons/cinema-chevron-right.svg" alt=""></button>
          <strong></strong><button data-step="-1" aria-label="Next period"><img src="/icons/cinema-chevron-right.svg" alt=""></button>
        </div>
        <div class="usage-status" role="status"></div>
        <div class="usage-results"></div>
      </div>
    </details>`;
    this.panel=this.querySelector('.usage-log');
    this.panel.ontoggle=()=>{
      if(this.panel.open)this.load();
      else this.stop();
    };
    if(this.hasAttribute('standalone'))this.panel.open=true;
    this.onclick=event=>{
      const btn=event.target.closest('button');
      if(!btn)return;
      const {period,step,date}=btn.dataset;
      if(period)this.period=period;
      this.load(step?this.periods[this.index+Number(step)]?.id:date);
    };
  }
  stop(){clearTimeout(this.timer);this.job?.abort();}
  disconnectedCallback(){this.stop();}
  label(key,short=false){
    const month=key.length===7;
    const date=new Date((month?key+'-01':key)+'T12:00:00');
    return date.toLocaleDateString('en-GB',short?(month?{month:'short'}:{day:'numeric',month:'short'}):
      {day:month?undefined:'numeric',month:'long',year:'numeric'});
  }
  async load(date,quiet=false){
    this.stop();
    const job=this.job=new AbortController();
    const status=this.querySelector('.usage-status'),content=this.querySelector('.usage-results');
    for(const b of this.querySelectorAll('[data-period]'))b.setAttribute('aria-pressed',String(b.dataset.period===this.period));
    if(!quiet){
      status.textContent='';
      this.querySelector('.usage-date strong').textContent='';
      for(const b of this.querySelectorAll('[data-step]'))b.disabled=true;
      content.innerHTML=cinemaSkeleton('usage','Loading usage');
    }
    try{
      const info=await request('usage?period='+this.period+(date?'&date='+encodeURIComponent(date):''),undefined,job);
      if(this.job!==job||!this.isConnected||!this.panel.open)return;
      status.textContent=info.warning;
      content.classList.toggle('refreshing',quiet);
      this.draw(info);
      if(!this.index)this.timer=setTimeout(()=>{
        if(this.closest('dialog[open]')&&this.getClientRects().length)this.load(null,true);
      },15000);
    }catch{
      if(job!==this.job||!this.isConnected||!this.panel.open)return;
      if(!quiet)content.replaceChildren();
      status.innerHTML='Couldn’t refresh usage. <button>Try again</button>';
      status.querySelector('button').dataset.date=date||'';
    }
  }
  draw({periods,selected,total,servers,since}){
    this.periods=periods;
    this.index=periods.findIndex(p=>p.id===selected);
    const buttons=this.querySelectorAll('[data-step]');
    buttons[0].disabled=this.index===periods.length-1;buttons[1].disabled=this.index===0;
    this.querySelector('.usage-date strong').textContent=this.label(selected);
    const content=this.querySelector('.usage-results');
    const focused=content.contains(document.activeElement)?document.activeElement:null;
    const current=focused?.dataset.date,server=focused?.closest('.usage-server')?.dataset.server;
    const more=content.querySelector('.usage-more');
    const expanded=new Set([...content.querySelectorAll('details[open]')].map(el=>el.dataset.server));
    const count=Math.min(6,periods.length),start=Math.min(Math.max(0,this.index-2),periods.length-count);
    const range=periods.slice(start,start+count).reverse();
    const max=Math.max(1,...range.map(p=>p.bytes));
    const chart=range.length>1?`<div class="usage-chart">${range.map(p=>`<button data-date="${esc(p.id)}" aria-pressed="${p.id===selected}" aria-label="${this.label(p.id)}, ${videoData(p.bytes)}">
      <svg viewBox="0 0 24 60" width="24" height="60" aria-hidden="true"><rect width="24" y="${60-Math.max(2,p.bytes/max*60)}" height="${Math.max(2,p.bytes/max*60)}" rx="6" fill="currentColor"/></svg>${this.label(p.id,true)}</button>`).join('')}</div>`:'';
    const rows=Object.entries(servers).sort((a,b)=>b[1].bytes-a[1].bytes);
    const speed=r=>r.ms>0&&r.bytes>r.discarded?((r.bytes-r.discarded)*.008/r.ms).toFixed(1)+' Mbps':'N/A';
    const line=(label,value)=>`<div><span>${label}</span><strong>${value}</strong></div>`;
    const breakdown=r=>line('Discarded data',videoData(r.discarded))+line('Retry traffic',videoData(r.retryBytes))+line('Retries',r.retries.toLocaleString());
    content.innerHTML=`<div class="usage-total"><span>Streamed data</span><strong>${videoData(total.bytes)}</strong></div>${chart}`+
      (rows.length?`<div class="usage-head"><span>Server</span><span>Avg. speed</span><span>Data</span></div>
      ${rows.map(([name,row])=>`<details class="usage-server" data-server="${esc(name)}" ${expanded.has(name)?'open':''}>
        <summary><strong>${esc(moviePlaybackLabels[name]||'Other')}</strong><span>${speed(row)}</span><span>${videoData(row.bytes)}</span><img src="/icons/cinema-chevron-right.svg" alt=""></summary>
        <div class="usage-figures">${breakdown(row)}${line('Failed requests',row.failed+' of '+row.reads)}</div>
      </details>`).join('')}`:'<p>No streaming activity this period.</p>')+
      `<details class="usage-more" ${more?.open?'open':''}>
        <summary>Usage details<img src="/icons/cinema-chevron-right.svg" alt=""></summary>
        ${total.reads?'<div class="usage-figures">'+breakdown(total)+'</div>':''}
        <p>Audio and video since ${this.label(since)}, in the server’s local time.</p>
        ${total.reads?'<p>Totals include retries and unusable downloads. Speed counts usable data during active downloads.</p>':''}
      </details>`;
    if(more?.contains(focused))content.querySelector('.usage-more summary').focus({preventScroll:true});
    if(server)content.querySelector('[data-server="'+CSS.escape(server)+'"] summary')?.focus({preventScroll:true});
    if(current)content.querySelector('[data-date="'+CSS.escape(current)+'"]')?.focus({preventScroll:true});
  }
});
