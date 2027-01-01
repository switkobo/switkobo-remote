import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {RemoteError} from './protocol.mjs';
import {inspectFile} from './cast-relay.mjs';

const chunk=2*1024*1024,limit=2*1024**3;
export class VideoUploads {
 constructor(directory){
  this.dir=path.resolve(directory,'temporary-video');
  fs.mkdirSync(this.dir,{recursive:true,mode:0o700});
  for(const name of fs.readdirSync(this.dir))if(/^[a-f0-9]{48}\.mov$/.test(name))this.remove(path.join(this.dir,name));
 }
 forScreen(screen){
  if(!screen)return this;
  return screen.uploads??=Object.assign(Object.create(VideoUploads.prototype),{dir:this.dir});
 }
 remove(file){fs.unlink(file,err=>{if(err&&err.code!=='ENOENT')setTimeout(()=>fs.unlink(file,()=>{}),2000).unref();});}
 expire(entry){
  clearTimeout(entry.timer);
  entry.timer=setTimeout(()=>this.cancel(entry.id),300000);entry.timer.unref();
 }
 begin({size}){
  if(this.pending)throw new RemoteError('Another video is transferring. Cancel it or wait five minutes.',409);
  if(!Number.isSafeInteger(size)||size<16||size>limit)throw new RemoteError('Choose a video up to 2 GB.',413);
  const {bavail,bsize}=fs.statfsSync(this.dir);
  if(bavail*bsize<size+512*1024**2)throw new RemoteError('The Pixel needs more free space for this video.',507);
  const id=randomBytes(24).toString('hex'),file=path.join(this.dir,id+'.mov');
  fs.closeSync(fs.openSync(file,'wx',0o600));
  this.pending={id,file,size,offset:0};this.expire(this.pending);
  return {id,chunk};
 }
 find(id){
  if(!id||this.pending?.id!==id)throw new RemoteError('Transfer expired. Choose your video again.',409);
  return this.pending;
 }
 async append(req,id,offset){
  const entry=this.find(id),expected=Math.min(chunk,entry.size-entry.offset);
  if(entry.busy||!expected||entry.offset!==offset||Number(req.headers['content-length'])!==expected)throw new RemoteError('Unexpected video chunk.',409);
  entry.busy=true;
  try{
   let n=0;const buffers=[];
   for await(const buf of req){n+=buf.length;if(n>expected)throw new RemoteError('Chunk too large.',413);buffers.push(buf);}
   if(n!==expected||entry!==this.pending)throw new RemoteError('Transfer interrupted.',409);
   const data=Buffer.concat(buffers);
   if(!offset&&!['ftyp','moov','mdat','wide','free'].includes(data.toString('ascii',4,8)))throw new RemoteError('Choose an MP4 or MOV video.',415);
   const handle=await fs.promises.open(entry.file,'r+');
   try{const {bytesWritten}=await handle.write(data,0,n,offset);if(bytesWritten!==n)throw new RemoteError('Could not save video.',507);}finally{await handle.close();}
   entry.offset+=n;this.expire(entry);return {offset:entry.offset};
  }finally{entry.busy=false;}
 }
 cancel(id){if(id&&this.pending?.id===id){clearTimeout(this.pending.timer);this.remove(this.pending.file);this.pending=null;}}
 take(id){
  const entry=this.find(id);
  if(entry.busy||entry.offset!==entry.size)throw new RemoteError('Wait for the video to finish transferring.',409);
  this.pending=null;clearTimeout(entry.timer);
  const remove=()=>this.remove(entry.file);
  return {title:'Device video',localFile:entry.file,subtitles:[],async buffer(){},close:remove,
   async open(_,options){
    const {duration,height,avc}=await inspectFile(entry.file,options.signal);
    this.quality=height;this.avc=avc;this.fileSize=entry.size;
    this.playlist={duration,segments:Array.from({length:Math.ceil(duration/2)},(_,i)=>({start:i*2}))};
   }};
 }
}