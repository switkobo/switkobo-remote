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

export async function playbackBrowser(proxy){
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