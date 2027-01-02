import {mediaOrigin} from './browser-direct.mjs';
import {VideoUploads} from './video-uploads.mjs';
import http from 'node:http';
import https from 'node:https';
import {loadHTTPS,phoneSetupPage,appleCertificateProfile} from './https-config.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {networkAddresses} from './network-addresses.mjs';
import {advertise,localName} from './local-name.mjs';
export {networkAddresses} from './network-addresses.mjs';
import {writeConnectionPage,buildConnectionPage} from './connection-page.mjs';
import {discoverTVs} from './discovery.mjs';
import {wakeTargets} from './wake.mjs';
import {PlaybackSessions} from './playback-sessions.mjs';
import {Screens} from './screens.mjs';
import {CastManager} from './cast.mjs';
import {MovieCatalog} from './catalog.mjs';
import {CinemaDatabase,databaseOptions,activateDatabase} from './cinema-db.mjs';
import {household} from './viewers.mjs';
import {WatchLibrary,watchMedia} from './watch-library.mjs';
import {KidsGuard,closedGuard} from './kids.mjs';
import {deviceDigest} from './profile-pins.mjs';
import {SubtitleStore,SubtitleService} from './subtitles.mjs';
import {UpdatePush} from './push.mjs';
import {EpisodeAlerts} from './episode-alerts.mjs';
import {UsageLog} from './usage-log.mjs';
import {PlaybackJournal} from './playback-journal.mjs';import {ProviderHistory} from './provider-history.mjs';
import {TVRemote} from './tv-router.mjs';
import {YoutubeRemote,youtubeSettings} from './youtube.mjs';
import { RemoteError, profile, shortcut } from './protocol.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export class Store {
  constructor(directory) {
    this.directory = directory; fs.mkdirSync(directory,{recursive:true,mode:0o700});
    this.file = path.join(directory,'settings.json');
    try {
      this.data = JSON.parse(fs.readFileSync(this.file,'utf8'));
      if (this.data.version !== 1 || !/^[a-f0-9]{64}$/.test(this.data.accessKey)) throw new Error('Invalid saved settings.');
      if (this.data.autoReconnect !== undefined && typeof this.data.autoReconnect !== 'boolean') throw new Error('Invalid reconnect setting.');
      if (this.data.autoNext !== undefined && typeof this.data.autoNext !== 'boolean') throw new Error('Invalid next episode setting.');
      if (this.data.profile) this.data.profile = profile(this.data.profile);
      if (!Array.isArray(this.data.shortcuts) || this.data.shortcuts.length > 40) throw new Error('Invalid saved shortcuts.');
      this.data.shortcuts = this.data.shortcuts.map(shortcut);
      if(this.data.youtube!=null)this.data.youtube=youtubeSettings(this.data.youtube);
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Cannot read helper settings. Back up and check '+this.file+'. '+error.message);
      this.data = {version:1,accessKey:randomBytes(32).toString('hex'),profile:null,pairing:null,shortcuts:[]};
      this.update({});
    }
  }
  update(patch) {
    const next = {...this.data,...patch};
    const temporary = this.file+'.tmp';
    fs.writeFileSync(temporary,JSON.stringify(next,null,2),{mode:0o600});
    fs.renameSync(temporary,this.file);
    this.data = next;
  }
}
function safeEqual(left,right) {
  const a=Buffer.from(left),b=Buffer.from(right); return a.length === b.length && timingSafeEqual(a,b);
}
async function body(request,limit=16384) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new RemoteError('Use JSON for this request.',415);
  let length = 0; const chunks = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw new RemoteError('The request is too large.',413);
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try { const data=JSON.parse(text); if(!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(); return data; }
  catch { throw new RemoteError('The request must contain a JSON object.'); }
}
const contentTypes = {'.woff2':'font/woff2','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.json':'application/json','.webmanifest':'application/manifest+json'};
export function createHelper({store,uploads=null,tv = new TVRemote(store),port = 48765,addresses = networkAddresses(),addressProvider=networkAddresses, discover = discoverTVs,cast=null,catalog=null,database=null,cinema={database},library=null,subtitles=null,push=null,episodes=null,kids=null,youtube=new YoutubeRemote(store),tlsOptions=null,secureConfig=null,onShutdown=null,isReady=()=>true,allowLocalName=false} = {}) {
  const hosts = new Set(['localhost','127.0.0.1',...addresses].map(host => host+':'+port));
  if(allowLocalName&&!tlsOptions)hosts.add(localName+':'+port);
  const rates = new Map();
  let discoveryJob=null,discoveryAt=0;
  const send = (res,status,value) => {
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
    res.end(JSON.stringify(value));
  };
  const viewers=household(library),screens=cast?(cast.screens??=new Screens()):new Screens();
  const sessions=cast?(cast.sessions??=new PlaybackSessions(cast,screens)):null;
  // The playback manager asks which episode follows the one on screen.
  if(cast&&!cast.episodeGuide){
    const tmdb=m=>m.source==='tmdb'&&cinema.database;
    const series=async m=>{catalog.remember?.(m);return catalog.details(m.id,{source:m.source,type:'tv'});};
    cast.episodeGuide={
      seasons:async m=>(tmdb(m)?await cinema.database.details({id:m.id,type:'tv',source:'tmdb'}):await series(m)).seasons,
      episodes:async(m,season)=>{
        if(tmdb(m))return (await cinema.database.episodes({id:m.id,type:'tv',source:'tmdb',season})).episodes;
        await series(m);
        return (await catalog.episodes(m.id,season,{source:m.source,type:'tv'})).episodes;
      }};
  }
  const transfers=uploads;
  // A device in a kids profile only gets alerts for series that profile may see.
  if(push&&viewers&&!push.audience)push.audience=async(record,payload)=>{
    const id=payload.kind==='episode'?viewers.kidsLock(record.device):null;
    return !id||(kids??closedGuard).allows({id:payload.id,type:'tv',source:payload.source,title:payload.title},viewers.person(id).region||cinema.database?.region);
  };
  const state = (selected=library,id='main',player=sessions?.tv,controller,device=null) => ({...(viewers?{viewer:viewers.info(id,device)}:{}),screens:screens.list(controller),playbackActive:sessions?.active()||false,youtube:youtube.status(),notifications:push?{version:1,...(episodes?.available()?{episodes:true}:{})}:null,subtitles:subtitles?.status()||null,installation:{secure:Boolean(tlsOptions),httpsPort:secureConfig?.port||null,...(allowLocalName&&!tlsOptions?{localName}:{})},profile:store.data.profile,shortcuts:store.data.shortcuts,paired:Boolean(store.data.pairing),autoReconnect:store.data.autoReconnect !== false,cast:player?.snapshot()||{state:'idle'},catalog:catalog?{version:3,...(cinema.database?{tmdb:{region:cinema.database.region}}:{})}:null,library:selected?.status()||null,...tv.snapshot()});
  const protocol=tlsOptions?'https:':'http:';
  const handler=async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' "+mediaOrigin+"; media-src 'self' blob: "+mediaOrigin+"; frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const host = req.headers.host;
      // Wi-Fi/DHCP can finish after startup. Accept newly assigned private
      // interface addresses without accepting arbitrary Host names or ports.
      // HTTPS additions must also be covered by this helper's certificate.
      if (!hosts.has(host)&&!addressProvider().some(address=>host===address+':'+port&&(!tlsOptions||secureConfig?.addresses?.includes(address)))) throw new RemoteError('Use the local address shown by the helper.',403);
      if (req.headers.origin && req.headers.origin !== protocol+'//'+host) throw new RemoteError('Requests from another website are not allowed.',403);
      if (req.headers['sec-fetch-site'] === 'cross-site' && req.url?.startsWith('/api/')) throw new RemoteError('Open the remote directly from its private link.',403);
      const url = new URL(req.url,protocol+'//'+host);
      if(url.pathname==='/connect/'||url.pathname==='/connect'){
        // The QR embeds the private remote key. Serve it only to this PC via
        // loopback, never through a LAN Host, proxy Host or remote socket.
        if(tlsOptions||!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress)||!['127.0.0.1:'+port,'localhost:'+port].includes(host))throw new RemoteError('Not found.',404);
        if(req.method!=='GET'&&req.method!=='HEAD')throw new RemoteError('Open this page in your PC browser.',405);
        if(req.headers['sec-fetch-site']==='cross-site'&&(req.headers['sec-fetch-mode']!=='navigate'||req.headers['sec-fetch-dest']!=='document'))throw new RemoteError('Open this page directly in your PC browser.',403);
        const nonce=randomBytes(18).toString('base64');
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; img-src data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'none'");
        res.setHeader('Cross-Origin-Opener-Policy','same-origin');
        res.setHeader('Content-Type','text/html; charset=utf-8');
        if(req.method==='HEAD'){res.writeHead(200).end();return;}
        const current=addressProvider();if(store.data.profile){const preferred=wakeTargets(store.data.profile.address).map(t=>t.local);current.sort((a,b)=>(preferred.includes(b)?1:0)-(preferred.includes(a)?1:0));}
        const {html}=await buildConnectionPage({addresses:current,port,accessKey:store.data.accessKey,secure:secureConfig});
        res.writeHead(200);res.end(html.replace('<style>','<style nonce="'+nonce+'">').replace('<script>','<script nonce="'+nonce+'">'));return;
      }
      const ip=req.socket.remoteAddress?.replace(/^::ffff:/,'');
      if(req.method==='POST'&&['/api/screen/register','/api/screen/sync'].includes(url.pathname)){
        if(req.headers.origin!==protocol+'//'+host||req.headers['content-type']!=='application/json')throw new RemoteError('Open the receiver directly.',403);
        const input=await body(req,2048);
        return send(res,200,url.pathname.endsWith('/sync')?screens.sync(ip,input):screens.register(ip,false,input.name));
      }
      if(url.pathname.startsWith('/media/')){const player=sessions?.media(url.pathname.split('/')[2]);if(player)return await player.handle(req,res,url);throw new RemoteError('Not found.',404);}
      if (url.pathname.startsWith('/api/')) {
        const supplied = req.headers.authorization ?? '';
        if (!safeEqual(supplied,'Bearer '+store.data.accessKey)) throw new RemoteError('Open the private link shown on your PC to unlock this remote.',401);
        const database=cinema.database;
        const viewer=req.headers['x-cinema-profile']||'main';
        const personal=viewers?.select(viewer)??library;
        const deviceKey=req.headers['x-cinema-device'];
        if(deviceKey!==undefined&&!/^[a-f0-9]{64}$/.test(deviceKey))throw new RemoteError('Invalid device.');
        const device=deviceKey?deviceDigest(deviceKey):null;
        // Cinema data belongs to a profile. The TV remote and playback controls stay shared and are never gated.
        const cinemaPath=/^\/api\/(?:library(?:\/manage|\/profile)?$|catalog\/(?!setup$|regions$)|cast\/(?:start|preview)$)/.test(url.pathname);
        const child=Boolean(viewers?.person(viewer)?.kids),guard=kids??closedGuard;
        const ratingRegion=viewers?.info(viewer).region||database?.region;
        const screenTitles=child?items=>guard.filter(items,ratingRegion):null;
        const screened=items=>screenTitles?screenTitles(items):items;
        const gate=(managing=false)=>{
          if(!viewers)return;
          viewers.require(viewer,device);
          if(child&&!managing)viewers.enterKids(viewer,device);
        };
        const forChild=async data=>!child||!data?data:{...data,...(data.entries?{entries:await guard.filter(data.entries,ratingRegion,e=>e.media)}:{}),...(data.watchlist?{watchlist:await guard.filter(data.watchlist,ratingRegion)}:{})};
        const controller=req.headers['x-playback-client'];
        if(controller!==undefined&&!/^[a-f0-9]{32}$/.test(controller))throw new RemoteError('Invalid controller.');
        const target=req.headers['x-playback-screen']||'tv';
        screens.list();sessions?.prune();
        const screen=target==='tv'?null:screens.get(target,ip,req.headers['x-screen-secret'],controller);
        const cast=sessions?.get(screen),uploads=transfers?.forScreen?.(screen)??transfers;
        const currentState=()=>{
          const result=state(personal,viewer,cast,controller,device);
          // Earlier Pixel managers only check cast.busy before replacing a release.
          if(ip==='127.0.0.1'&&!req.headers['x-playback-screen']&&result.playbackActive&&!cast?.active?.())
            result.cast={...result.cast,busy:true};
          return result;
        };
        if(req.method==='GET'&&url.pathname==='/api/playback/metrics'){
          // Anonymous totals only. Never expose another screen's title or token.
          const totals={direct:0,relay:0,conversion:0,file:0,directPlaying:0,mediaBytes:0};
          for(const p of sessions?.players.values()||[]){
            const stream=p.browserStream;
            if(!stream||!p.active())continue;
            const mode=stream.upstream?'direct':stream.file?'file':stream.direct?'relay':'conversion';
            totals[mode]++;
            if(stream.upstream&&p.data.state==='playing')totals.directPlaying++;
            totals.mediaBytes+=stream.mediaBytes||0;
          }
          return send(res,200,{...totals,helperCPU:process.cpuUsage()});
        }
        if (req.method === 'GET' && url.pathname === '/api/state') return isReady()?send(res,200,{...currentState(),installation:{secure:Boolean(tlsOptions),httpsPort:secureConfig?.port||null,...(allowLocalName&&!tlsOptions?{localName}:{})}}):send(res,503,{error:'The helper is finishing startup. Try again in a moment.'});
        if(req.method==='GET'&&url.pathname==='/api/push/config'){if(!push)throw new RemoteError('Restart the PC helper after watching to enable update notifications.',503);return send(res,200,push.config());}
        if(req.method==='GET'&&url.pathname==='/api/playback-report'){
          return send(res,200,{sessions:cast?.journal?.report()??[]});
        }
        if(req.method==='GET'&&url.pathname==='/api/usage'){
          if(!cast?.usage)throw new RemoteError('Usage tracking is unavailable on this server.',503);
          return send(res,200,cast.usage.report(url.searchParams.get('period'),url.searchParams.get('date')));
        }
        if(req.method==='GET'&&url.pathname==='/api/library'){if(!library)throw new RemoteError('Restart the PC helper to enable viewing history.',503);gate();for(const e of personal.entries.values())catalog?.remember?.(e.media);return send(res,200,await forChild(viewers?.snapshot(viewer,device)??personal.snapshot()));}
        if (req.method !== 'POST') throw new RemoteError('This request method is not supported.',405);
        const now=Date.now(), address=req.socket.remoteAddress;
        let rate=rates.get(address);
        if (!rate || now-rate.start > 1000) {
          rate={start:now,count:0,posters:0}; rates.set(address,rate);
          if (rates.size > 512) for(const [key,val] of rates) if(now-val.start>1000) rates.delete(key);
        }
         // Cached posters can arrive in bursts. Keep TV commands responsive during a gallery load.
        const overLimit=url.pathname==='/api/catalog/poster'?++rate.posters>48:++rate.count>25;
        if (overLimit) throw new RemoteError('Too many requests. Wait a moment.',429);
        if(url.pathname==='/api/video/chunk'&&uploads){
          return send(res,200,await uploads.append(req,req.headers['x-transfer'],Number(req.headers['x-offset'])));
        }
        const input = await body(req,url.pathname==='/api/subtitles/import'?4100000:16384);
        if(cinemaPath)gate(url.pathname==='/api/library/profile'&&!['save','unsave'].includes(input.action));
        const playbackActor=/iPhone|iPad|Android|Mobile/i.test(req.headers['user-agent']||'')?'phone':/^(?:node|undici)/i.test(req.headers['user-agent']||'')?'pc-client':'browser';
        if(url.pathname.startsWith('/api/push/')){
          if(!push)throw new RemoteError('Restart the PC helper after watching to enable update notifications.',503);
          if(!tlsOptions&&!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress))throw new RemoteError('Open the secure app address to manage notifications.',403);
          const origin=protocol+'//'+host;
          if(url.pathname==='/api/push/subscribe')return send(res,200,push.subscribe(input.subscription,origin,device));
          if(url.pathname==='/api/push/unsubscribe')return send(res,200,push.remove(input.id,origin));
          if(url.pathname==='/api/push/preferences')return send(res,200,push.prefer(input.id,origin,input));
          if(url.pathname==='/api/push/test')return send(res,200,await push.test(input.id,origin));
          throw new RemoteError('This notification action does not exist.',404);
        }
        switch(url.pathname) {
          case '/api/youtube/link': {
            const youtubeResult=await youtube.pair(input.code);return send(res,200,{...currentState(),youtubeResult});
          }
          case '/api/youtube/search': {
            const youtubeResult=await youtube.search(input.text);return send(res,200,{...currentState(),youtubeResult});
          }
          case '/api/youtube/unlink':
            if(input.confirm!==true)throw new RemoteError('Confirm forgetting the YouTube link.');
            youtube.forget();return send(res,200,{...currentState(),youtubeResult:{message:'YouTube link removed from this helper.'}});
          case '/api/subtitles/settings':
            if(!subtitles)throw new RemoteError('Subtitle tools need a PC helper update after watching.',503);
            if(input.key&&!tlsOptions&&!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))throw new RemoteError('Open the secure app address or use this PC to save your API key.',403);
            if(input.key!==undefined||input.removeKey!==undefined||input.language!==undefined)return send(res,200,subtitles.configure(input));
            return send(res,200,subtitles.status());
          case '/api/subtitles/search':
            if(!subtitles||!cast)throw new RemoteError('Subtitle tools need a PC helper update after watching.',503);
            cast.requireSession(input.id);return send(res,200,await subtitles.search(cast.watch,input.id,input.language));
          case '/api/subtitles/download':{
            if(!subtitles||!cast)throw new RemoteError('Subtitle search is unavailable.',503);cast.requireSession(input.id);
            const track=await subtitles.download(input.result,input.id);const added=cast.addSubtitle(input.id,track);return send(res,200,{...currentState(),added});}
          case '/api/subtitles/import':
            if(!cast)throw new RemoteError('Subtitle tools are unavailable.',503);cast.requireSession(input.id);
            if(typeof input.name!=='string'||! /\.(srt|vtt)$/i.test(input.name))throw new RemoteError('Choose an SRT or VTT subtitle file.');
            {const added=cast.addSubtitle(input.id,{text:input.text,label:input.name,origin:'import'});return send(res,200,{...currentState(),added});}
          case '/api/library/profile':
            if(!viewers)throw new RemoteError('Profiles are unavailable.',503);
            if(child&&input.action==='save'){
              const ref=input.item||{},cached=catalog?.items?.get((ref.source||'cinejoy')+'-'+(ref.type||'movie')+'-'+ref.id);
              await guard.require({...ref,title:cached?.title||ref.title},ratingRegion);
            }
            return send(res,200,await forChild(viewers.change(viewer,input,catalog,device)));
          case '/api/library/unlock':
            if(!viewers)throw new RemoteError('Profiles are unavailable.',503);
            return send(res,200,await forChild(await viewers.open(viewer,device,input.pin)));
          case '/api/library/pin':
            if(!viewers)throw new RemoteError('Profiles are unavailable.',503);
            viewers.require(viewer,device);
            if(viewers.kidsLock(device))throw Object.assign(new RemoteError('Switch to another profile to manage profiles.',423),{detail:{locked:'kids'}});
            return send(res,200,await viewers.setPin(viewer,device,input));
          case '/api/library/pin-reset':
            // Recovery for a forgotten PIN. Only a program on the helper's own machine can ask.
            if(!viewers)throw new RemoteError('Profiles are unavailable.',503);
            if(!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress))throw new RemoteError('Clear a PIN from the computer or phone that runs the helper.',403);
            return send(res,200,input.profile===undefined?{profiles:viewers.pins()}:viewers.clearPin(input.profile));
          case '/api/library/manage':
            if(!library)throw new RemoteError('Viewing history is unavailable.',503);return send(res,200,await forChild(personal.manage(input)));
          case '/api/video/begin':
            if(!uploads||!cast)throw new RemoteError('Device video is unavailable.',503);
            if(cast.active())throw new RemoteError('Stop the current video first.',409);
            return send(res,200,uploads.begin(input));
          case '/api/video/cancel':
            uploads?.cancel(input.id);return send(res,200,{ok:true});
          case '/api/catalog/setup':
            if(!cinema.activate || database || !['::1','127.0.0.1','::ffff:127.0.0.1'].includes(address) || host!=='127.0.0.1:'+port)
              throw new RemoteError('Local setup unavailable.',403);
            cinema.database=await cinema.activate(input.token);
            return send(res,200,{configured:true});
          case '/api/catalog/regions':
            if(!database)throw new RemoteError('TMDB is not configured.',503);
            return send(res,200,{regions:await database.regions()});
          case '/api/catalog/home': {
            if(input.source==='tmdb'&&database)return send(res,200,await database.browse({},personal?[...personal.entries.values()]:[],viewers?.info(viewer).region,viewers?.info(viewer).hideUnreleased,screenTitles));
            if(!catalog)return send(res,200,{popular:[]});
            for(const source of new Set([input.source||'aether','aether','cinejoy'])){
              const {popular}=await catalog.browse({source,type:'all',cachedOnly:true});
              if(popular.length)return send(res,200,{popular:await screened(popular)});
            }
            return send(res,200,{popular:[]});
          }
          case '/api/catalog/browse':
            if(input.source==='tmdb'&&database)return send(res,200,await database.browse(input,personal?[...personal.entries.values()]:[],viewers?.info(viewer).region,viewers?.info(viewer).hideUnreleased,screenTitles));
            if(!catalog)throw new RemoteError('Discovery is unavailable.',503);
            {
              const found=await catalog.browse({source:input.source,type:input.type,refresh:input.refresh===true,history:personal?[...personal.entries.values()]:[]});
              if(!child)return send(res,200,found);
              return send(res,200,{...found,popular:await screened(found.popular),...(found.recent?{recent:await screened(found.recent)}:{}),...(found.recommended?{recommended:await screened(found.recommended)}:{})});
            }
          case '/api/catalog/search':
            if(input.source==='tmdb'&&database)return send(res,200,await database.search(input,viewers?.info(viewer).region,viewers?.info(viewer).hideUnreleased,screenTitles));
            if(!catalog)throw new RemoteError('Restart the PC helper to enable movie search.',503);
            {
              const found=await catalog.search(input.query,{source:input.source,type:input.type});
              return send(res,200,child?{...found,results:await screened(found.results)}:found);
            }
          case '/api/catalog/qualities':
            if(!cast?.availableQualities)throw new RemoteError('Restart the PC helper to check video quality.',503);
            return send(res,200,await cast.availableQualities(input));
          case '/api/catalog/related':
            if(!database||input.source!=='tmdb')throw new RemoteError('Title suggestions unavailable.',503);
            return send(res,200,await database.related(input,viewers?.info(viewer).region,viewers?.info(viewer).hideUnreleased,null,screenTitles));
          case '/api/catalog/details':
            if(input.source==='tmdb'&&database){
              if(child)await guard.require({id:input.id,type:input.type,source:'tmdb'},ratingRegion);
              return send(res,200,await database.details(input,viewers?.info(viewer).region,viewers?.info(viewer).hideUnreleased,screenTitles));
            }
            if(!catalog)throw new RemoteError('Movie details are unavailable.',503);
            const savedTitle=viewers?.saved(viewer,input);
            if(savedTitle)catalog.remember?.(savedTitle);
            if(cast?.watch?.id===input.id&&cast.watch.type===input.type&&cast.watch.source===input.source)catalog.remember?.(cast.watch);
            {
              const found=await catalog.details(input.id,{source:input.source,type:input.type});
              if(child)await guard.require(found,ratingRegion);
              return send(res,200,found);
            }
          case '/api/catalog/episodes':
            if(child)await guard.require({id:input.id,type:'tv',source:input.source,title:catalog?.items?.get((input.source||'cinejoy')+'-tv-'+input.id)?.title},ratingRegion);
            if(input.source==='tmdb'&&database)return send(res,200,await database.episodes(input));
            if(!catalog)throw new RemoteError('Episodes are unavailable.',503);
            return send(res,200,await catalog.episodes(input.id,input.season,{source:input.source,type:input.type}));
          case '/api/catalog/poster':
          case '/api/catalog/artwork':
            if(!catalog)throw new RemoteError('Posters are unavailable.',503);
            if(input.portrait!==undefined){
              if(!database||typeof input.portrait!=='string'||!/^[-_a-zA-Z0-9]{1,120}\.(?:jpg|png|webp)$/i.test(input.portrait))throw new RemoteError('Portrait unavailable.',404);
              return send(res,200,await catalog.cachedImage('/t/p/w342/'+input.portrait,'portrait:'+input.portrait));
            }
            if(input.still!==undefined)return send(res,200,await catalog.still(input.still));
            if(catalog.items&&!catalog.items.get((input.source||'cinejoy')+'-'+(input.type||'movie')+'-'+input.id)?.posterURL){
              const matches=m=>m?.posterURL&&m.id===input.id&&m.source===(input.source||'cinejoy')&&m.type===(input.type||'movie');
              const media=matches(cast?.watch)?cast.watch:[...(personal?.entries.values()||[])].find(e=>matches(e.media))?.media||viewers?.saved(viewer,input);
              if(media)catalog.remember(media);
              else if(database&&input.source==='tmdb')await database.details(input);
            }
            if(url.pathname==='/api/catalog/artwork'){
              // Wide art comes from TMDB only when its title matches the saved one, so a source's own ID never shows another film.
              if(database&&catalog.backdrop)try{
                const item=catalog.item(input.id,{source:input.source,type:input.type}),data=await database.get(item.type+'/'+item.id);
                const plain=s=>String(s||'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
                if(plain(item.title)&&plain(data.title||data.name)===plain(item.title))return send(res,200,{...(await catalog.backdrop(data.backdrop_path)),wide:true});
              }catch{}
              return send(res,200,await catalog.poster(input.id,'large',{source:input.source,type:input.type}));
            }
            return send(res,200,await catalog.poster(input.id,input.size||'small',{source:input.source,type:input.type}));
          case '/api/cast/preview':
            if(child)return send(res,200,{ok:true});
            if(input.cancel===true||tv.snapshot().state==='connected')cast?.preparePreview?.(input.cancel===true?null:input);
            return send(res,200,{ok:true});
          case '/api/screen/local':return send(res,200,screens.register(ip,true));
          case '/api/screen/pair':return send(res,200,screens.pair(ip,input.code,controller));
          case '/api/screen/move':{
            if(!input.screen&&tv.snapshot().state!=='connected')throw new RemoteError('Connect to the TV first.');
            await sessions.move(screen,input.screen?screens.get(input.screen,ip,input.screenSecret,controller):null,input.id);
            break;
          }
          case '/api/screen/volume':
            if(!cast?.active()||cast.data.id!==input.id||!cast.player.browser)throw new RemoteError('Playback ended.',409);
            cast.player.volumeKey(input.key);break;
          case '/api/cast/start':
            if(!cast)throw new RemoteError('Restart the PC helper to enable playback.',503);
            {
              sessions.check(target,cast);
              if((input.screen||null)!==(screen?.id||null))throw new RemoteError('Select the playback screen again.',409);
              if(!screen&&tv.snapshot().state!=='connected')throw new RemoteError('Connect to your TV before playing a movie.');
              if(input.uploadId){
                if(!uploads)throw new RemoteError('Device video is unavailable.',503);
                const localSource=uploads.take(input.uploadId);
                try{cast.start({},{actor:playbackActor,localSource,screen});}catch(error){localSource.close();throw error;}
                break;
              }
              let start=input;
              if(input.libraryKey!==undefined){if(!library)throw new RemoteError('Viewing history is unavailable.',503);const entry=personal.get(input.libraryKey);start={url:entry.media.page,quality:input.quality??'auto',resumeLead:input.resumeLead,media:entry.media,restart:input.restart===true};}
              if(start.media&&catalog){const cached=catalog.items?.get((start.media.source||'cinejoy')+'-'+start.media.type+'-'+start.media.id);if(cached)start={...start,media:{...start.media,title:cached.title,year:cached.year,synopsis:cached.synopsis,genres:cached.genres,rating:cached.rating,posterURL:cached.posterURL||start.media.posterURL}};}
              if(child){
                // The helper decides what a kids profile may start. Hiding a title in the app is not enough.
                let media=null;try{media=watchMedia(start.media,start.url);}catch{}
                if(!media)throw new RemoteError('Pasted links cannot be played on a kids profile.',403);
                await guard.require(media,ratingRegion);
              }
              cast.start(start,{actor:playbackActor,library:personal,screen,viewer});break;
            }
          case '/api/cast/control':
            if(!cast)throw new RemoteError('Playback is unavailable.',503);
            await cast.control(input,{actor:playbackActor});break;
          case '/api/discover': {
            if(!discoveryJob || Date.now()-discoveryAt>10000){
              discoveryAt=Date.now();
              discoveryJob=discover({addresses,savedAddress:store.data.profile?.address}).then(devices=>({devices})).catch(error=>{discoveryJob=null;throw error;});
            }
            return send(res,200,await discoveryJob);
          }
          case '/api/profile': {
            const next=profile(input);
            const changed=store.data.profile?.address!==next.address||(store.data.profile?.brand||'samsung')!==(next.brand||'samsung');
            if(changed){
              if(store.data.profile?.address===next.address)youtube.forget();else youtube.cancel();
              await sessions?.tv.close();
            }
            store.update({profile:next,...(changed?{pairing:null,shortcuts:[]}:{})});
            tv.disconnect();
            if(input.connect === true) tv.connect();
            break;
          }
          case '/api/shutdown':
            if (!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress)) throw new RemoteError('Stop the helper from your PC.',403);
            tv.disconnect(); setImmediate(() => onShutdown?onShutdown():server.close()); break;
          case '/api/preferences':
            if (typeof input.autoReconnect !== 'boolean') throw new RemoteError('Choose whether to reconnect automatically.');
            store.update({autoReconnect:input.autoReconnect}); tv.configureReconnect(input.autoReconnect); break;
          case '/api/retry': tv.retryNow(); break;
          case '/api/connect': tv.connect(); break;
          case '/api/disconnect': tv.disconnect(); break;
          case '/api/forget':
            if(input.confirm !== true) throw new RemoteError('Confirm forgetting the TV pairing.');
            youtube.forget();
            await sessions?.tv.close();store.update({pairing:null}); tv.disconnect('Pairing forgotten. Connect again and approve on the TV.'); break;
          case '/api/key':
            if(input.key === 'KEY_POWEROFF' && input.confirm !== true) throw new RemoteError('Confirm turning off the TV.');
            if(input.key==='KEY_POWEROFF')await sessions?.tv.close();
            await tv.key(input.key); break;
          case '/api/text': await tv.text(input.text); break;
          case '/api/apps': await tv.fetchApps(); break;
          case '/api/launch': { const launchResult=await tv.launch(input); return send(res,200,{...currentState(),launchResult}); }
          case '/api/wake': await tv.wake(); break;
          case '/api/shortcuts': {
            if(!Array.isArray(input.shortcuts) || input.shortcuts.length>40) throw new RemoteError('Save no more than 40 shortcuts.');
            const shortcuts=input.shortcuts.map(shortcut);
            if(new Set(shortcuts.map(a=>a.appID)).size!==shortcuts.length) throw new RemoteError('Each app ID must be unique.');
            store.update({shortcuts}); break;
          }
          default: throw new RemoteError('This action does not exist.',404);
        }
        return send(res,200,currentState());
      }
      if(req.method !== 'GET' && req.method !== 'HEAD') throw new RemoteError('This request method is not supported.',405);
      if(secureConfig&&['/setup/','/setup/root.cer','/setup/iphone.mobileconfig'].includes(url.pathname)){
        if(url.pathname.endsWith('.mobileconfig')){
          res.writeHead(200,{'Content-Type':'application/x-apple-aspen-config','Content-Disposition':'attachment; filename="TV-Remote.mobileconfig"'});
          res.end(req.method==='HEAD'?undefined:appleCertificateProfile(secureConfig));
        }else if(url.pathname.endsWith('.cer')){
          res.writeHead(200,{'Content-Type':'application/x-x509-ca-cert','Content-Disposition':'attachment; filename="TV-Remote-CA.cer"'});
          res.end(req.method==='HEAD'?undefined:secureConfig.certificate);
        }else{
          const nonce=randomBytes(18).toString('base64');
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; img-src data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'none'"});
          const page=phoneSetupPage(secureConfig,url.hostname,{checked:Boolean(tlsOptions)&&url.searchParams.get('check')==='1'});
          res.end(req.method==='HEAD'?undefined:page.replace('<style>','<style nonce="'+nonce+'">').replace('<script>','<script nonce="'+nonce+'">'));
        }
        return;
      }
      const name=url.pathname==='/receiver'?'receiver.html':url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if(!/^[a-zA-Z0-9._/-]+$/.test(name) || name.split('/').some(p=>p==='..' || p.startsWith('.'))) throw new RemoteError('Not found.',404);
      const file=path.join(here,'public',name);
      let bytes; try { bytes=fs.readFileSync(file); } catch { throw new RemoteError('Not found.',404); }
      res.writeHead(200,{'Content-Type':contentTypes[path.extname(file)]??'application/octet-stream'});
      res.end(req.method === 'HEAD'?undefined:bytes);
    } catch(error) {
      if (!res.headersSent) send(res,error instanceof RemoteError?error.status:500,{error:error instanceof RemoteError?error.message:'The helper could not complete this action. Check the PC and try again.',...(error instanceof RemoteError?error.detail:null)});
      else res.end();
      if(!(error instanceof RemoteError)) console.error('Helper action failed:',error.code ?? error.name);
    }
  };
  const server=tlsOptions?https.createServer(tlsOptions,handler):http.createServer(handler);
  server.requestTimeout=10000; server.headersTimeout=10000;
  return {server,tv,hosts,state,cast,library,youtube};
}
export async function start() {
  const directory=process.env.SWITKOBO_DATA_DIR || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(),'.local','share'),'SwitkoboRemote');
  const port=Number(process.env.PORT || 48765);
  if(!Number.isInteger(port)||port<1024||port>65535) throw new Error('PORT must be between 1024 and 65535.');
  const store=new Store(directory),addresses=networkAddresses(),secure=loadHTTPS(directory);
  if(store.data.profile){
    const preferred=wakeTargets(store.data.profile.address).map(target=>target.local);
    addresses.sort((a,b)=>(preferred.includes(b)?1:0)-(preferred.includes(a)?1:0));
  }
  if(secure){
    secure.port=Number(process.env.HTTPS_PORT||port+1);
    if(!Number.isInteger(secure.port)||secure.port<1024||secure.port>65535||secure.port===port)throw new Error('Choose a distinct valid HTTPS_PORT.');
  }
  const uploads=new VideoUploads(directory),catalog=new MovieCatalog({directory}),library=new WatchLibrary(directory),subtitleStore=new SubtitleStore(directory,{envFile:path.join(here,'.env')}),subtitles=new SubtitleService(subtitleStore);
  let push=null;try{push=new UpdatePush(directory);}catch{console.warn('Update notifications are unavailable. Check notifications.json in the private helper data folder.');}
  const cast=new CastManager({store,port,addresses,catalog,library,subtitleStore,usage:new UsageLog(directory),journal:new PlaybackJournal(directory),history:new ProviderHistory(directory),mediaKey:key=>helper.tv.key(key)});
  catalog.playing=()=>cast.sessions?.active()??cast.active();
  const youtube=new YoutubeRemote(store),servers=[];let ready=false,networkTimer=null,closing=false;
  const mdns=process.platform==='android'||process.env.PREFIX?.includes('/com.termux/')?advertise():null;
  const shutdown=()=>{
    if(closing)return;
    // Bound CLI shutdown during manager updates even if a browser socket lingers.
    if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
      setTimeout(()=>process.exit(0),5000).unref();
    }
    closing=true;ready=false;clearInterval(networkTimer);mdns?.stop();youtube.cancel();push?.close();episodes?.close();kids.close();void cast.sessions.close();void catalog.close();helper.tv.disconnect();for(const server of servers)server.close();};
  const configured=databaseOptions(path.join(directory,'.env'));
  const options=configured.token?configured:databaseOptions(path.join(here,'.env'));
  const tokenFile=path.join(directory,'.env.tmdb');
  if(!options.token)options.token=databaseOptions(tokenFile).token;
  const cinema={database:options.token?new CinemaDatabase(catalog,options):null};
  const kids=new KidsGuard(directory,{database:()=>cinema.database});
  if(mdns&&!cinema.database)cinema.activate=token=>activateDatabase(tokenFile,catalog,{token,region:options.region});
  // New episode alerts read every profile's My list and stay idle without a TMDB token or during playback.
  const episodes=push?new EpisodeAlerts(directory,{push,titles:()=>household(library)?.data.profiles.flatMap(p=>p.list)??[],database:()=>cinema.database,playing:()=>catalog.playing()}):null;
  const helper=createHelper({store,uploads,port,addresses,cast,catalog,cinema,library,subtitles,push,episodes,kids,youtube,secureConfig:secure,onShutdown:shutdown,isReady:()=>ready,allowLocalName:Boolean(mdns)});
  servers.push(helper.server);
  if(secure){
    const secureHelper=createHelper({store,uploads,tv:helper.tv,cast,catalog,cinema,port:secure.port,addresses:addresses.filter(a=>secure.addresses.includes(a)),library,subtitles,push,episodes,kids,youtube,tlsOptions:secure.tlsOptions,secureConfig:secure,onShutdown:shutdown,isReady:()=>ready});
    servers.push(secureHelper.server);
  }
  try{
    await Promise.all(servers.map((server,i)=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(i?secure.port:port,'0.0.0.0',resolve);})));
    const visibleDirectory=process.env.SWITKOBO_DATA_DIR?null:path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'.local','share'),'TVRemote');
    let signature='',updating=false,reportedPageError=false;
    const refreshConnection=async(force=false)=>{
      if(closing||updating)return;updating=true;
      mdns?.refresh();
      try{const current=networkAddresses();if(store.data.profile){const preferred=wakeTargets(store.data.profile.address).map(t=>t.local);current.sort((a,b)=>(preferred.includes(b)?1:0)-(preferred.includes(a)?1:0));}
        const next=JSON.stringify(current),changed=next!==signature;
        if(changed&&signature){
          for(const old of addresses)helper.hosts.delete(old+':'+port);
          for(const player of cast.sessions.players.values()){
            if(player.active()){
              try{player.saveProgress(true);}catch{console.warn('Could not checkpoint playback during network change.');}
            }
          }
        }
        void helper.tv.recover(current,changed).then(moved=>{
          if(!moved)return;
          youtube.cancel();
          const player=cast.sessions.tv;
          if(player.active()&&!player.player?.browser&&player.address!==store.data.profile?.address){
            return player.finish('error','The TV changed networks. Resume when it reconnects.',false);
          }
        }).catch(()=>console.warn('Saved TV recovery failed. Will retry.'));
        if(!force&&!changed)return;
        // CastManager shares this array; late Wi-Fi must also become usable for video.
        addresses.splice(0,addresses.length,...current);
        await writeConnectionPage({directory,visibleDirectory,addresses,port,accessKey:store.data.accessKey,secure});signature=next;reportedPageError=false;
      }finally{updating=false;}
    };
    await refreshConnection(true);
    networkTimer=setInterval(()=>{void refreshConnection().catch(()=>{if(!reportedPageError){console.warn('Could not refresh the private connection page. Run Start Remote to retry.');reportedPageError=true;}});},5000);networkTimer.unref();
    ready=true;helper.tv.resume();push?.start();episodes?.start();
  }catch(error){closing=true;clearInterval(networkTimer);mdns?.stop();for(const server of servers)server.close();helper.tv.disconnect();throw error;}
  console.log('TV Remote is running on port '+port+(secure?' and HTTPS '+secure.port:'')+'.');
  console.log('Open this private launcher: '+path.join(directory,'Open Remote.html'));
  console.log('Keep this PC awake. Press Ctrl+C to stop.');
  const close=()=>{shutdown();setTimeout(()=>process.exit(0),1000).unref();};
  process.on('SIGINT',close);process.on('SIGTERM',close);
  return helper;

}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) start().catch(error=>{console.error(error.code==='EADDRINUSE'?'The helper is already running, or port 48765 is in use.':error.message);process.exitCode=1;});
