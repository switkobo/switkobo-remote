// Run with node web/test/retry-browser.cjs on a PC with Chrome installed.
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const server=spawn(process.execPath,['test/ui-server.mjs'],{cwd:require('node:path').join(__dirname,'..'),stdio:'inherit'});
(async()=>{
 let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});
  const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,serviceWorkers:'block'});
  const url='http://127.0.0.1:48866';
  await p.request.get(url+'/__test/reset');
  let ready=false,retries=0,requested=0,posts=[];
  await p.route('**/api/**',async r=>{
   const req=r.request(),path=new URL(req.url()).pathname;
   if(req.method()==='POST')posts.push(path);
   if(path==='/api/retry'){
    retries++;requested=Date.now();ready=true;
    return r.fulfill({json:{paired:true,profile:{name:'Test TV'},state:'connecting',apps:[],shortcuts:[]}});
   }
   if(path==='/api/state'&&!ready){
    const state=await (await r.fetch()).json();
    return r.fulfill({json:{...state,paired:true,state:'reconnecting',reconnectAt:Date.now()+30000}});
   }
   return r.continue();
  });
  await p.goto(url+'/#access='+'a'.repeat(64));
  await p.waitForFunction(()=>document.querySelector('#connection-label').textContent==='Connected on your network',null,{timeout:4000});
  assert.equal(retries,1);
  assert.deepEqual(posts,['/api/retry']);
  assert(await p.locator('.mute').first().isEnabled());
  console.log('Controls ready after simulated retry in '+(Date.now()-requested)+' ms');
 }finally{await browser?.close();server.kill();}
})().catch(e=>{console.error(e);process.exitCode=1});
