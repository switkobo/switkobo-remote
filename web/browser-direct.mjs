import {createReadStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';

// Only a known public CDN can receive anonymous requests from the receiver.
// Keep signed, split-audio and unfamiliar playlists behind the helper.
export const mediaOrigin='https://cdn.4movie.sbs';
export function canHandoff(source){
 const list=source.playlist;
 const safe=url=>typeof url==='string'&&url.startsWith(mediaOrigin+'/')&&/^https:\/\/cdn\.4movie\.sbs\/[\w.\/-]+$/.test(url)&&!url.includes('..');
 return source.directCandidate===true&&!source.audioPlaylist&&list?.format==='mp4'&&safe(list.init)&&
   list.segments.length>0&&list.segments.every(item=>safe(item.url));
}

export function directBrowserStream(source,index,handoff=false){
 const upstream=handoff&&canHandoff(source);
 const {playlist,localFile,fileSize}=source;
 const file=localFile&&fileSize&&source.avc;
 if(!file&&(source.audioPlaylist||!source.read||!['mp4','mpegts'].includes(playlist.format)))return null;
 const responses=new Set();
 const resources=new Map();
 let manifest,closed=false;
 if(!file){
   const {init,segments}=playlist;
   const items=segments.slice(index);
   const lines=['#EXTM3U','#EXT-X-VERSION:'+(init?7:3),'#EXT-X-PLAYLIST-TYPE:VOD',
     '#EXT-X-TARGETDURATION:'+Math.ceil(Math.max(...items.map(s=>s.duration))),'#EXT-X-MEDIA-SEQUENCE:0'];
   if(init){
     lines.push('#EXT-X-MAP:URI="'+(upstream?init:'init.mp4')+'"');
     if(!upstream)resources.set('init.mp4',init);
   }
   for(const [i,item] of items.entries()){
     const name=i+(init?'.m4s':'.ts');
     if(!upstream)resources.set(name,item.url);
     lines.push('#EXTINF:'+item.duration+',',upstream?item.url:name);
   }
   manifest=Buffer.from([...lines,'#EXT-X-ENDLIST',''].join('\n'));
 }
 return {
   upstream,mediaBytes:0,direct:true,file:Boolean(file),get closed(){return closed;},
   close(){closed=true;for(const res of responses)res.destroy();responses.clear();},
   async serve(name,res,req){
     if(closed)return res.writeHead(410).end();
     res.setHeader('Cache-Control','private, no-store');
     res.setHeader('X-Content-Type-Options','nosniff');
     responses.add(res);
     res.once('close',()=>responses.delete(res));
     try{
       if(file){
         if(name!=='video.mp4')return res.writeHead(404).end();
         const range=req.headers.range;
         let start=0,end=fileSize-1;
         if(range){
           const m=/^bytes=(\d*)-(\d*)$/.exec(range);
           if(m){
             start=m[1]?Number(m[1]):Math.max(0,fileSize-Number(m[2]));
             if(m[1]&&m[2])end=Math.min(end,Number(m[2]));
           }
           if(!m||start>end)return res.writeHead(416,{'Content-Range':'bytes */'+fileSize}).end();
           res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+fileSize);
         }
         res.writeHead(range?206:200,{'Accept-Ranges':'bytes','Content-Length':end-start+1,'Content-Type':'video/mp4'});
         if(req.method==='HEAD')return res.end();
         return await pipeline(createReadStream(localFile,{start,end}),res);
       }
       const list=name===(upstream?'direct.m3u8':'index.m3u8');
       if(!list&&!resources.has(name))return res.writeHead(404).end();
       const body=list?manifest:await source.read(resources.get(name));
       if(closed||res.destroyed)return;
       if(!list&&req.method==='GET')this.mediaBytes+=body.length;
       res.writeHead(200,{'Content-Length':body.length,'Content-Type':list?'application/vnd.apple.mpegurl':playlist.init?'video/mp4':'video/mp2t'});
       res.end(req.method==='HEAD'?undefined:body);
     }catch{
       if(res.destroyed)return;
       if(res.headersSent)res.destroy();else res.writeHead(502).end();
     }
   }
 };
}
