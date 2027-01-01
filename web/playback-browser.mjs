import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {RemoteError} from './protocol.mjs';

// Playwright's bundled desktop binaries are not Android executables.
// Termux provides its own Chromium and FFmpeg on the phone.
export function launchOptions(proxy,platform=process.platform,prefix=process.env.PREFIX,exists=existsSync){
  const options={headless:true,proxy,args:['--force-webrtc-ip-handling-policy=disable_non_proxied_udp']};
  if(platform==='win32')options.channel='chromium';
  if(platform==='android'){
    const root=prefix||'/data/data/com.termux/files/usr';
    const executable=['bin/chromium-browser','bin/chromium','lib/chromium/chromium']
      .map(name=>join(root,name)).find(p=>exists(p));
    if(!executable)throw new RemoteError('Chromium is missing from Termux on the Pixel.',503);
    options.executablePath=executable;
    // Chromium's /proc/self/exe fallback resolves to the Android linker
    // under Termux. Give network and renderer processes the actual binary.
    const binary=join(root,'lib','chromium','chrome');
    if(exists(binary))options.args.push('--browser-subprocess-path='+binary);
    options.args.push('--renderer-process-limit=4','--disable-dev-shm-usage','--disable-gpu','--disable-background-networking');
  }
  return options;
}

// On Termux each extra Chromium launch consumes several Android child-process
// slots. Share the executable, but keep contexts and their guarded proxies private.
export function browserPool(launch){
  let current;
  return async proxy=>{
    const entry=current??={pending:launch(),users:0};
    entry.users++;
    let browser;
    try{browser=await entry.pending;}
    catch(error){if(current===entry)current=null;throw error;}
    if(!entry.watching){
      entry.watching=true;
      browser.once('disconnected',()=>{if(current===entry)current=null;});
    }
    if(!browser.isConnected()){
      if(current===entry)current=null;
      throw new RemoteError('Playback browser disconnected. Try again.',503);
    }
    const contexts=new Set();
    let closed=false;
    return {
      isConnected:()=>!closed&&browser.isConnected(),
      contexts:()=>[...contexts],
      async newContext(options){
        if(closed)throw Error('Browser closed');
        const context=await browser.newContext({...options,proxy});
        if(closed){await context.close();throw Error('Browser closed');}
        contexts.add(context);
        context.once('close',()=>contexts.delete(context));
        return context;
      },
      async close(){
        if(closed)return;
        closed=true;
        await Promise.allSettled([...contexts].map(context=>context.close()));
        if(--entry.users===0){
          if(current===entry)current=null;
          await browser.close();
        }
      }
    };
  };
}

const pixelBrowser=browserPool(async()=>{
  const {browserEgress}=await import('./cast-egress.mjs');
  const guard=await browserEgress();
  try{
    const browser=await launchBrowser(guard.proxy);
    browser.once('disconnected',()=>guard.close());
    return browser;
  }catch(error){guard.close();throw error;}
});

export function playbackBrowser(proxy){
  return process.platform==='android'?pixelBrowser(proxy):launchBrowser(proxy);
}

async function launchBrowser(proxy){
  const android=process.platform==='android';
  // The registry reads this at import time, before the executable is selected.
  if(android)process.env.PLAYWRIGHT_BROWSERS_PATH ||= join(homedir(),'.cache','ms-playwright');
  const options=launchOptions(proxy);
  const {chromium}=await import('playwright').catch(()=>{
    throw new RemoteError(android?'Playwright is unavailable in Termux on the Pixel.':'Install the playback browser with Setup Playback.cmd.',503);
  });
  try{return await chromium.launch(options);}
  catch{
    if(android)throw new RemoteError('The Pixel could not start Chromium. Check the Termux browser installation and available memory.',503);
    try{return await chromium.launch({...options,channel:'msedge'});}
    catch{throw new RemoteError('The playback browser is missing. Run Setup Playback.cmd on the PC.',503);}
  }
}