import {spawn} from 'node:child_process';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import ffmpeg from 'ffmpeg-static';
import {RemoteError} from './protocol.mjs';
import {audioSegmentAt} from './cast-playlist.mjs';

export function inspectFile(file,signal){
 return new Promise((resolve,reject)=>{
  const proc=spawn(ffmpeg,['-nostdin','-hide_banner','-protocol_whitelist','file','-f','mov','-enable_drefs','0','-i',file],{windowsHide:true,timeout:12000,signal,stdio:['ignore','ignore','pipe']});
  const fail=()=>reject(new RemoteError('Use an MP4 or MOV with H.264 or HEVC video and AAC audio.',415));
  let text='';
  proc.stderr.on('data',buf=>{if(text.length<64000)text+=buf.toString();});
  proc.on('error',fail);
  proc.on('close',()=>{
   const time=text.match(/Duration: (\d+):(\d+):([\d.]+)/);
   const video=text.match(/Stream #0:\d+[^\n]*Video: (?:h264|hevc)\b[^\n]*?\b\d{2,5}x(\d{2,5})\b/);
   const duration=time&&Number(time[1])*3600+Number(time[2])*60+Number(time[3]);
   if(!video||!(duration>0&&duration<=86400)||/Audio: (?!aac\b)/.test(text))return fail();
   resolve({height:Number(video[1]),duration});
  });
 });
}

// FFmpeg muxes 188-byte transport packets. Read the program clock (90 kHz)
// so variable bitrate streams are bounded by playable time as well as bytes.
export function processedBuffer(input,{burst=12,seconds=30,maxBytes=32*1024*1024}={}){
 let partial=Buffer.alloc(0),lastPCR,encoded=0,sent=0,bytes=0;
 let ended=false,blocked=false,timer,start,head=0;
 const queue=[];
 function timestamp(chunk){
   const data=partial.length?Buffer.concat([partial,chunk]):chunk;
   let i=0;
   for(;i+188<=data.length;i+=188){
     if(data[i]!==0x47||!(data[i+3]&32)||data[i+4]<7||!(data[i+5]&16))continue;
     const pcr=data.readUInt32BE(i+6)*2+(data[i+10]>>7);
     if(lastPCR!==undefined){
       const delta=(pcr-lastPCR+2**33)%(2**33);
       if(delta<90000*10)encoded+=delta/90000;
     }
     lastPCR=pcr;
   }
   partial=i===data.length?Buffer.alloc(0):Buffer.from(data.subarray(i));
   return encoded;
 }
 const full=()=>bytes>=maxBytes||encoded-sent>=seconds||queue.length-head>=16384;
 const output=new Readable({
   read(){blocked=false;drain();},
   destroy(error,done){
     clearTimeout(timer);queue.length=0;bytes=0;head=0;
     input.destroy();done(error);
   }
 });
 // Keep the initial TV burst, then pace by the output clock. Input can
 // continue while the receiver waits or pauses, only until the reserve fills.
 function drain(){
   if(blocked||timer||output.destroyed)return;
   while(head<queue.length){
     const item=queue[head];
     const now=performance.now();
     start??=now;
     const wait=(item.time-burst)*1000-(now-start);
     if(wait>1){
       timer=setTimeout(()=>{timer=null;drain();},Math.ceil(wait));
       return;
     }
     queue[head++]=null;bytes-=item.chunk.length;sent=item.time;
     if(head>=512){queue.splice(0,head);head=0;}
     blocked=!output.push(item.chunk);
     if(input.isPaused()&&!full()&&!ended)input.resume();
     if(blocked)return;
   }
   if(ended)output.push(null);
 }
 input.on('data',chunk=>{
   if(output.destroyed)return;
   queue.push({chunk,time:timestamp(chunk)});bytes+=chunk.length;
   if(full())input.pause();
   drain();
 });
 input.on('end',()=>{ended=true;drain();});
 input.on('error',error=>output.destroy(error));
 return {output,get seconds(){return Math.round((encoded-sent)*10)/10;},get bytes(){return bytes;}};
}

// Only pad FFmpeg's 188-byte transport stream between complete packets.
// PID 0x1fff carries no media or timestamps. Never queue padding behind
// a slow receiver, pad startup, or conceal an indefinite source outage.
export function transportGuard({now=Date.now,refilling=()=>false}={}){
 const padding=Buffer.alloc(188,0xff);padding.set([0x47,0x1f,0xff,0x10]);
 let last=null,offset=0,valid=true,timer;
 const guard=new Transform({
   transform(chunk,encoding,done){
     for(let i=(188-offset)%188;i<chunk.length;i+=188)if(chunk[i]!==0x47){valid=false;break;}
     offset=(offset+chunk.length)%188;last=now();done(null,chunk);
   },
   flush(done){clearInterval(timer);done();},
   destroy(error,done){clearInterval(timer);done(error);}
 });
 guard.pad=()=>{
   if(!valid||offset||last===null||guard.destroyed||guard.writableEnded||guard.readableLength||!guard.readableFlowing)return;
   const gap=now()-last;
   if(gap>=2000&&(gap<=60000||gap<=95000&&refilling()))guard.push(padding);
 };
 timer=setInterval(guard.pad,1000);timer.unref();
 return guard;
}
// Start the converter while the current TV stream is still healthy. Its paused
// stdout and OS pipes provide bounded backpressure until the TV requests it.
export function createMediaRelay({source,index,offset,subtitleDirectory,spawnProcess=spawn,timeout=20000,initialBurst=12,onDiagnostic=()=>{}}){
 // Allow the receiver to fill its startup buffer without waiting for the
 // real-time input clock. Backpressure still bounds memory while it connects.
 // Let subtitle processing get ahead gradually without running flat out.
 const rate=subtitleDirectory?['-readrate','1.5']:['-re'];
 const inputOptions=playlist=>['-probesize','2000000','-analyzeduration','1000000',...rate,'-readrate_initial_burst',String(initialBurst),'-f',playlist.init?'mov':'mpegts'];
 const audio=source.audioPlaylist,audioIndex=audio?audioSegmentAt(audio,offset):0;
 const encoding=subtitleDirectory?['-vf','subtitles=captions.srt','-c:v','libx264','-preset','ultrafast','-tune','zerolatency','-crf','23','-c:a','copy']:['-c','copy'];
 const child=spawnProcess(ffmpeg,['-hide_banner','-loglevel','error',...(source.localFile?['-nostdin','-protocol_whitelist','file','-f','mov','-enable_drefs','0',...rate,'-readrate_initial_burst',String(initialBurst),'-ss',String(offset),'-i',source.localFile]:['-protocol_whitelist','pipe',...inputOptions(source.playlist),'-i','pipe:0']),...(audio?['-isync','0',...inputOptions(audio),'-i','pipe:3']:[]),'-map','0:v:0','-map',audio?'1:a:0':source.localFile?'0:a:0?':'0:a:0',...encoding,'-avoid_negative_ts','make_zero','-muxdelay','0','-flush_packets','1','-f','mpegts','pipe:1'],{windowsHide:true,cwd:subtitleDirectory||undefined,stdio:audio?['pipe','pipe','pipe','pipe']:['pipe','pipe','pipe']});
 const reserve=subtitleDirectory?processedBuffer(child.stdout,{burst:initialBurst}):null;
 const output=reserve?.output||child.stdout,inputs=[];
 const repair={pending:0,active:()=>!closed};let closed=false,settled=false,resolveReady,rejectReady,reason='converter-failed',stderrTail='';
 const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
 const failure=()=>new RemoteError('The replacement video could not be prepared. Try again or choose a lower video quality.');
 const diagnostic=event=>{try{onDiagnostic(event);}catch{}};
 const timer=setTimeout(()=>{reason='converter-timeout';close(failure());},timeout);timer.unref?.();
 function settle(error){if(settled)return;settled=true;clearTimeout(timer);output.off('readable',available);output.off('end',ended);if(error)rejectReady(error);else resolveReady();}
 function available(){if(output.readableLength>0)settle();}
 function ended(){if(!settled)close(failure());}
 function close(error){if(closed)return;closed=true;if(error)diagnostic({event:reason});settle(error||failure());for(const stream of inputs)stream.destroy();child.kill();output.destroy();stderrTail='';}
 // Keep only a bounded, transient classifier input. Never expose raw stderr:
 // it can contain signed upstream URLs, paths and subtitle dialogue.
 child.stderr.on('data',bytes=>{stderrTail=(stderrTail+bytes.toString()).slice(-8192);if(/invalid data|corrupt|decode_slice|error while decoding/i.test(stderrTail))reason='invalid-media';else if(/subtitles|libass|filter.*failed/i.test(stderrTail))reason='subtitle-converter-failed';else if(/non.monoton|timestamp|dts.*out of order/i.test(stderrTail))reason='invalid-timestamps';else if(/out of memory|cannot allocate/i.test(stderrTail))reason='converter-memory';});
 child.on('error',()=>{reason='converter-unavailable';close(new RemoteError(process.platform==='android'?'FFmpeg is unavailable in Termux on the Pixel.':'The playback converter is unavailable. Run Setup Playback.cmd on your PC.'));});
 child.on('exit',code=>{if(!closed&&(code!==0||!settled)){diagnostic({event:'converter-exit',code:Number.isInteger(code)?code:null});close(failure());}});
 output.on('error',()=>close(failure()));output.on('readable',available);output.on('end',ended);
 const feed=(playlist,start,destination)=>{const stream=Readable.from(source.trackStream(playlist,start,repair));inputs.push(stream);void pipeline(stream,destination).catch(error=>{if(!closed){reason=error.sourceStatus?'source-http-failed':'source-pipe-failed';diagnostic({event:reason,status:error.sourceStatus});close(failure());}});};
 if(!source.localFile)feed(source.playlist,index,child.stdin);else child.stdin.end();if(audio)feed(audio,audioIndex,child.stdio[3]);
 return {child,output,ready,close,reserve,get repairing(){return repair.pending>0;},get closed(){return closed;}};
}
