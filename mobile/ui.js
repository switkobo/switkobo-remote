'use strict';
const $=id=>document.getElementById(id);
const text=(id,value)=>$(id).textContent=value;
const hash=location.hash.slice(1);
if(hash)history.replaceState(null,'','/');
if(/^[0-9a-f]{64}$/.test(hash))localStorage.setItem('admin',hash);
const token=localStorage.getItem('admin');
let running=false,busy=false,session=0,url,down;
function notice(message){text('notice',message);$('notice').hidden=!message;}
async function api(name,data){
  const res=await fetch('/api/'+name,{method:'POST',headers:{Authorization:'Bearer '+token},body:data&&JSON.stringify(data),signal:AbortSignal.timeout(name==='frame'?5500:36000)});
  if(res.status===401)throw Error('Scan the private dashboard QR code to sign in.');
  if(!res.ok)throw Error('Pixel unavailable. Check the connection and retry.');
  return name==='frame'?res.blob():res.json();
}
function elapsed(s){
  if(s==null)return '—';
  return s>=3600?Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m':Math.floor(s/60)+'m '+s%60+'s';
}
function title(s){return s?s[0].toUpperCase()+s.slice(1).toLowerCase():'Unknown';}
function display(d){
  $('overview').hidden=false;
  running=d.service!=='Stopped';
  text('state',d.service);$('state').classList.toggle('on',d.service==='Running');
  text('tv',(d.tv||'Samsung TV')+' · '+title(d.connection||'offline'));
  text('battery',d.battery!=null?d.battery+'%':'—');
  text('temp',d.temp!=null?d.temp+' °C':'—');
  text('charge',title(d.power));text('health','Health · '+title(d.health));
  text('clock',elapsed(d.age));text('boot','Pixel up '+elapsed(d.uptime));
  text('memory',d.rss?d.rss+' MB':'—');text('free',(d.free??'—')+' MB free');
  $('warning').hidden=d.health==='GOOD';
  text('warning',d.health==='DEAD'?'Battery fault reported. Unplug the Pixel and have the battery inspected before unattended use.':'Check battery health · '+title(d.health));
  text('toggleText',running?'Stop':'Start');
  text('last','Updated '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}));
}
async function refresh(action='status'){
  if(!token)return notice('Scan the private dashboard QR code to sign in.');
  if(busy)return;
  if(action!=='status'&&!confirm(title(action)+' the TV server?'))return;
  busy=true;
  const enable=state=>['toggle','restart','refresh'].forEach(id=>$(id).disabled=!state);
  enable(false);
  if(action!=='status')notice('Updating TV server…');
  try{
    if($('overview').hidden){
      await api('session');
      text('state','Updating…');text('tv','Checking TV connection…');
      text('toggleText','…');text('last','Reading device status…');
      $('overview').hidden=false;notice('');
    }
    display(await api(action));notice('');
  }
  catch(e){notice(e.message);}
  finally{busy=false;enable(true);$('restart').disabled=!running;$('toggle').disabled=$('state').textContent==='Updating…';}
}
$('refresh').onclick=()=>refresh();
$('toggle').onclick=()=>refresh(running?'stop':'start');
$('restart').onclick=()=>refresh('restart');
$('forget').onclick=()=>{if(confirm('Remove dashboard access from this browser?')){localStorage.removeItem('admin');location.reload();}};
$('logs').onclick=async()=>{
  const pre=document.querySelector('pre');
  pre.textContent='Loading…';$('history').showModal();
  try{pre.textContent=(await api('logs')).logs;pre.scrollTop=pre.scrollHeight;}
  catch(e){pre.textContent=e.message;}
};
$('close').onclick=()=>$('history').close();
const frame=$('frame');
function hint(message){text('hint',message);$('hint').hidden=!message;}
const canvas=$('video'),live=$('live');
let flight,decoder,shown=false;
function stopVideo(message=''){
  if(!flight)return;
  const controller=flight;flight=null;controller.abort();
  if(decoder&&decoder.state!=='closed')decoder.close();
  decoder=null;
  canvas.hidden=true;canvas.width=0;
  live.setAttribute('aria-pressed','false');live.textContent='Live video';
  $('hint').classList.remove('prompt');
  hint(message);
  if(shown){shown=false;if(!$('mirror').hidden)setTimeout(()=>stream(session),100);}
}
function codecName(data){
  for(let i=2;i<data.length-4;i++){
    if(data[i-2]===0&&data[i-1]===0&&data[i]===1&&(data[i+1]&31)===7){
      return 'avc1.'+Array.from(data.slice(i+2,i+5),b=>b.toString(16).padStart(2,'0')).join('');
    }
  }
  throw Error('Missing AVC parameters');
}
async function startVideo(){
  if(flight){stopVideo();return;}
  if(!window.VideoDecoder||!window.EncodedVideoChunk){
    hint('Live video needs Safari with WebCodecs support.');return;
  }
  const controller=flight=new AbortController();
  live.textContent='Cancel live';
  live.setAttribute('aria-pressed','true');
  $('hint').classList.add('prompt');
  hint('Tap Start now on the Pixel to share its screen.');
  let needsKey=true;
  const fail=()=>{
    if(controller!==flight)return;
    stopVideo('Live video ended. Using basic view.');
    live.textContent='Retry live';
  };
  try{
    const response=await fetch('/api/video',{method:'POST',headers:{Authorization:'Bearer '+token},signal:controller.signal});
    if(!response.ok||!response.body)throw Error('Video unavailable');
    if(controller!==flight)return;
    const reader=response.body.getReader();
    const ctx=canvas.getContext('2d',{alpha:false});
    decoder=new VideoDecoder({error:fail,output:image=>{
      try{
        if(controller!==flight)return;
        if(canvas.width!==image.displayWidth||canvas.height!==image.displayHeight){
          canvas.width=image.displayWidth;canvas.height=image.displayHeight;
        }
        ctx.drawImage(image,0,0);
        if(!shown){
          shown=true;canvas.hidden=false;frame.hidden=true;hint('');
          live.textContent='Stop live';
        }
      }finally{image.close();}
    }});
    let pending=new Uint8Array(0);
    while(controller===flight){
      const {done,value}=await reader.read();
      if(done)break;
      const bytes=new Uint8Array(pending.length+value.length);
      bytes.set(pending);bytes.set(value,pending.length);
      let p=0;
      const view=new DataView(bytes.buffer);
      while(p+4<=bytes.length){
        const length=view.getUint32(p);
        if(length<2||length>2000000)throw Error('Bad video frame');
        if(p+4+length>bytes.length)break;
        const key=bytes[p+4]===1,data=bytes.subarray(p+5,p+4+length);
        p+=length+4;
        if(controller!==flight)return;
        if(decoder.decodeQueueSize>4)needsKey=true;
        if(needsKey&&!key)continue;
        if(needsKey){
          decoder.configure({codec:codecName(data),optimizeForLatency:true});
          needsKey=false;
        }
        decoder.decode(new EncodedVideoChunk({type:key?'key':'delta',timestamp:Math.round(performance.now()*1000),data}));
      }
      pending=bytes.slice(p);
    }
  }catch{}finally{fail();}
}
live.onclick=startVideo;
function exit(){
  session++;stopVideo();down=null;$('mirror').hidden=true;document.querySelector('main').hidden=false;
  if(url)URL.revokeObjectURL(url);url=null;frame.hidden=true;frame.removeAttribute('src');
}
async function stream(id){
  if(id!==session||document.hidden||shown||$('mirror').hidden)return;
  const started=performance.now();
  let delay=400;
  try{
    const blob=await api('frame');
    if(id!==session||shown)return;
    const last=url;frame.src=url=URL.createObjectURL(blob);
    if(last)URL.revokeObjectURL(last);
    frame.hidden=false;if(!flight)hint('');
  }catch{
    if(id!==session||shown)return;
    if(flight){setTimeout(()=>stream(id),450);return;}
    frame.hidden=true;hint('Screen unavailable. Try the power button above or check Pixel access.');delay=2200;
  }
  if(id===session&&!shown)setTimeout(()=>stream(id),Math.max(25,delay-(performance.now()-started)));
}
async function send(action,data){
  try{await api(action,data);}catch{hint('Control unavailable. Check Pixel access.');}
}
$('control').onclick=async()=>{
  const id=++session;
  $('mirror').hidden=false;document.querySelector('main').hidden=true;
  hint('Waking Pixel…');await send('wake');setTimeout(()=>stream(id),350);
};
$('exit').onclick=exit;
for(const name of ['back','home','recents','wake'])$(name).onclick=()=>send(name);
function point(e){
  const r=e.currentTarget.getBoundingClientRect();
  const norm=x=>Math.round(Math.max(0,Math.min(1,x))*10000);
  return [norm((e.clientX-r.x)/r.width),norm((e.clientY-r.y)/r.height)];
}
for(const target of [frame,canvas]){
target.onpointerdown=e=>{
  if(!e.isPrimary)return;
  e.preventDefault();target.setPointerCapture(e.pointerId);
  down={start:point(e),time:performance.now(),id:e.pointerId};
};
target.onpointercancel=()=>down=null;
target.onpointerup=e=>{
  if(down?.id!==e.pointerId)return;
  const end=point(e),duration=Math.round(performance.now()-down.time);
  const moved=Math.hypot(end[0]-down.start[0],end[1]-down.start[1])>100;
  send('gesture',[...down.start,...(moved?end:down.start),moved?Math.min(340,Math.max(70,duration*0.65|0)):Math.min(1200,Math.max(55,duration))]);
  down=null;
};
}
document.onvisibilitychange=()=>{if(document.hidden)exit();else refresh();};
window.onpagehide=exit;
refresh();setInterval(()=>{if(!document.hidden&&$('mirror').hidden)refresh();},45000);
