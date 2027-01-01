import {test,expect} from '@playwright/test';import {choose} from './picker-helpers.mjs';
test.use({serviceWorkers:'block'});
test.beforeEach(async({page,request})=>{await page.emulateMedia({reducedMotion:'reduce'});await request.get('/__test/reset');await request.get('/__test/history');await page.goto('/#access='+'a'.repeat(64));await expect(page.locator('#connection-label')).toHaveText('Connected on your network');await page.locator('#play-on-tv').click();await expect(page.locator('#continue-watching')).toContainText('Interstellar');});
const nav=(page,name)=>page.getByRole('navigation',{name:'Movie views'}).getByRole('button',{name,exact:true});
async function openDiscovery(page){if(!await page.locator('#movie-view-discover').isVisible())await nav(page,'Browse').click();await page.locator('#movie-view-discover').click();}
test('Data Saver applies to Continue watching without losing the resume point',async({page})=>{
 await page.evaluate(()=>localStorage.setItem('remote-data-saver','1'));
 await page.reload();await page.locator('#play-on-tv').click();
 await page.locator('#continue-watching [data-history-key="movie:157336"]').click();
 const start=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'));
 await page.locator('#library-resume').click();
 expect((await start).postDataJSON()).toEqual({libraryKey:'movie:157336',restart:false,quality:'saver'});
});
test('Continue watching preserves episode identity and resumes the saved movie position',async({page,request})=>{await expect(page.locator('#continue-watching')).toContainText('Season 2, Episode 2');await page.locator('#continue-watching [data-history-key="movie:157336"]').click();await expect(page.locator('#library-resume')).toHaveText('Resume 21:00');const start=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'),{timeout:10000});await page.locator('#library-resume').click();expect((await start).postDataJSON()).toEqual({libraryKey:'movie:157336',restart:false});await expect(page.locator('#cast-elapsed')).toHaveText('21:00');expect((await(await request.get('/__test/starts')).json())[0].url).toBe('https://cinejoy.pk/watch/movie/157336');});
test('a searched title offers its saved checkpoint and explicit Start over',async({page})=>{await page.getByLabel('Title',{exact:true}).fill('Interstellar');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-157336').click();await expect(page.locator('#movie-play')).toHaveText('Resume 21:00');await expect(page.locator('#movie-start-over')).toBeVisible();const start=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'));await page.locator('#movie-start-over').click();expect((await start).postDataJSON()).toMatchObject({restart:true,media:{id:'157336',type:'movie'}});await expect(page.locator('#cast-elapsed')).toHaveText('0:00');});
test('history marks watched, removes a title with confirmation and clears saved positions only after confirmation',async({page})=>{await nav(page,'History').click();await page.locator('.watch-history [data-history-key="movie:157336"]').click();await page.locator('#library-mark-watched').click();await expect(page.locator('#library-resume')).toHaveText('Watch again');await page.locator('#library-remove').click();await page.locator('#library-cancel').click();await expect(page.locator('#library-resume')).toBeVisible();await page.locator('#library-remove').click();await page.locator('#library-remove-confirm').click();await expect(page.locator('.watch-history [data-history-key="movie:157336"]')).toHaveCount(0);await page.locator('#library-clear').click();await page.locator('#library-cancel').click();await expect(page.locator('.watch-history [data-history-key]')).toHaveCount(1);await page.locator('#library-clear').click();await page.locator('#library-clear-confirm').click();await expect(page.locator('#sheet-body')).toContainText('Movies and episodes you play here will appear');await page.reload();await page.locator('#play-on-tv').click();await nav(page,'History').click();await expect(page.locator('.watch-row')).toHaveCount(0);});
test('Discover shows real-shaped source rows and local genre suggestions without starting a video',async({page,request})=>{await openDiscovery(page);await expect(page.locator('#recommended-movie-result-1')).toBeVisible();await expect(page.locator('#popular-movie-result-157336')).toBeVisible();await expect(page.locator('#recent-movie-result-2')).toBeVisible();expect(await(await request.get('/__test/starts')).json()).toEqual([]);await choose(page,'Discover in','movy');await expect(page.locator('#discover-source')).toHaveValue('movy');await expect(page.locator('#recommended-movie-result-1')).toBeVisible();await page.locator('#recommended-movie-result-1').click();await expect(page.getByRole('heading',{name:'New horizons',exact:true})).toBeVisible();await expect(page.locator('#movie-synopsis')).toContainText('science fiction');await page.locator('#cinema-back').click();await expect(page.locator('#discover-source-picker')).toBeVisible();expect(await(await request.get('/__test/starts')).json()).toEqual([]);});
test('discovery errors retain source choices and a retry can recover',async({page})=>{let calls=0;await page.route('**/api/catalog/browse',async route=>{if(++calls===1)await route.fulfill({status:503,json:{error:'The source is temporarily unavailable.'}});else await route.continue();});await openDiscovery(page);await expect(page.locator('#sheet-body')).toContainText('temporarily unavailable');await expect(page.locator('#discover-source-picker')).toBeEnabled();await page.locator('#discover-retry').click();await expect(page.locator('#popular-movie-result-157336')).toBeVisible();});
test('library views fit narrow phones in both themes and keep focus inside the sheet',async({page})=>{await page.setViewportSize({width:320,height:640});for(const theme of ['light','dark']){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await nav(page,'History').click();await page.locator('.watch-history [data-history-key="tv:1396:2:2"]').click();await page.locator('#library-resume').scrollIntoViewIfNeeded();expect(await page.locator('#sheet-body').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);await page.locator('#cinema-back').click();}await page.keyboard.press('Tab');expect(await page.locator('#sheet').evaluate(e=>e.contains(document.activeElement))).toBe(true);await page.keyboard.press('Escape');await expect(page.locator('#sheet')).not.toBeVisible();await expect(page.locator('#play-on-tv')).toBeFocused();});

test('clearing history removes the previously personalised discovery row',async({page})=>{
 let release;const pending=new Promise(resolve=>{release=resolve;});
 await page.route('**/api/library/manage',async route=>{await pending;await route.continue();});
 await openDiscovery(page);await expect(page.locator('#recommended-movie-result-1')).toBeVisible();await nav(page,'History').click();await page.locator('#library-clear').click();await page.locator('#library-clear-confirm').click();await openDiscovery(page);release();await expect(page.locator('#popular-movie-result-157336')).toBeVisible();await expect(page.locator('#recommended-movie-result-1')).toHaveCount(0);await expect(page.locator('#sheet-body')).toContainText('Play a few titles');});

test('a history fetch failure waits for explicit retry instead of looping requests',async({page})=>{let calls=0;await page.route('**/api/library',async route=>{if(++calls===1)await route.fulfill({status:503,json:{error:'Saved progress is temporarily unavailable.'}});else await route.continue();});await page.reload();await page.locator('#play-on-tv').click();await nav(page,'History').click();await expect(page.locator('#history-status')).toContainText('temporarily unavailable');await page.waitForTimeout(350);expect(calls).toBe(1);await page.locator('#history-retry').click();await expect(page.locator('.watch-history .watch-row')).toHaveCount(2);expect(calls).toBe(2);});

test('movie tabs slide their content while the bar and native dialog stay still',async({page})=>{test.skip(test.info().project.name.includes('iphone'),'iOS tabs now switch immediately; covered by ios-static-ui.spec.mjs');await page.emulateMedia({reducedMotion:'no-preference'});await page.addInitScript(()=>{});const navBox=await page.locator('.movie-view-nav').boundingBox();await expect(page.locator('#sheet-body .movie-view-nav')).toHaveCount(0);expect(await page.locator('#movie-library-nav').evaluate(e=>e.parentElement.classList.contains('sheet-panel'))).toBe(true);await openDiscovery(page);const entered=await page.evaluate(()=>{const pane=document.querySelector('#library-page-content'),animations=pane.getAnimations();return {running:animations.some(a=>a.id==='movie-tab-enter'),dialog:getComputedStyle(document.querySelector('#sheet')).transform,ghost:document.querySelector('.library-outgoing')?.inert};});expect(entered.running).toBe(true);expect(entered.dialog).toBe('none');expect(entered.ghost).toBe(true);await expect(page.locator('#popular-movie-result-157336')).toBeVisible();await expect.poll(()=>page.locator('.library-outgoing').count()).toBe(0);const after=await page.locator('.movie-view-nav').boundingBox();expect(after.x).toBe(navBox.x);expect(after.y).toBe(navBox.y);const scrolled=await page.locator('#sheet-body').evaluate(e=>{e.scrollTop=180;return e.scrollTop;});expect(await page.locator('.movie-view-nav').boundingBox()).toEqual(after);await nav(page,'History').click();if(scrolled>0){const position=await page.evaluate(()=>({ghost:parseFloat(document.querySelector('.library-outgoing').style.top),pane:document.querySelector('#library-page-content').offsetTop}));expect(position.ghost).toBeLessThan(position.pane);}await expect.poll(()=>page.locator('.library-outgoing').count()).toBe(0);await page.evaluate(()=>{document.querySelector('#movie-view-history').click();document.querySelector('#movie-view-search').click();});await expect(page.locator('#movie-search')).toBeVisible();await expect.poll(()=>page.locator('.library-outgoing').count()).toBe(0);await page.emulateMedia({reducedMotion:'reduce'});await nav(page,'History').click();expect(await page.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').length)).toBe(0);await expect(page.locator('#movie-view-history')).toBeFocused();});

async function swipeMovieView(page,{selector='#library-page-content',dx=-140,dy=0,cancel=false,multi=false}={}){
 return page.locator(selector).first().evaluate((el,{dx,dy,cancel,multi})=>{
  const r=el.getBoundingClientRect(),x=Math.max(50,Math.min(innerWidth-50,r.x+r.width/2)),y=Math.max(80,Math.min(innerHeight-80,r.y+25));
  const point=(x,y,id=1)=>({identifier:id,clientX:x,clientY:y});
  const send=(name,touches,changed=touches)=>{const e=new Event(name,{bubbles:true,cancelable:true});Object.defineProperties(e,{touches:{value:touches},changedTouches:{value:changed}});el.dispatchEvent(e);return e.defaultPrevented;};
  send('touchstart',[point(x,y)]);const claimed=send('touchmove',multi?[point(x+dx,y+dy),point(x,y,2)]:[point(x+dx,y+dy)]);send(cancel?'touchcancel':'touchend',[],[point(x+dx,y+dy)]);return claimed;
 },{dx,dy,cancel,multi});
}
test('swiping tabs follows their order, preserves the search draft and never starts playback',async({page,request})=>{
 await page.locator('#movie-search').fill('My unfinished search');
 expect(await swipeMovieView(page,{dx:140})).toBe(true);await expect(nav(page,'Browse')).toHaveAttribute('aria-current','page');
 await page.emulateMedia({reducedMotion:'no-preference'});const navBox=await page.locator('.movie-view-nav').boundingBox();
 await swipeMovieView(page);await expect(nav(page,'Search')).toHaveAttribute('aria-current','page');await expect(page.locator('#movie-search')).toBeVisible();await expect.poll(()=>page.locator('.library-outgoing').count()).toBe(0);
 expect((await page.locator('.movie-view-nav').boundingBox()).y).toBe(navBox.y);await expect(page.locator('#sheet')).toHaveCSS('transform','none');
 await swipeMovieView(page);await expect(nav(page,'History')).toHaveAttribute('aria-current','page');await expect.poll(()=>page.locator('.library-outgoing').count()).toBe(0);
 await swipeMovieView(page);await expect(nav(page,'Data usage')).toHaveAttribute('aria-current','page');
 await page.emulateMedia({reducedMotion:'reduce'});await swipeMovieView(page,{dx:140});await expect(nav(page,'History')).toHaveAttribute('aria-current','page');await swipeMovieView(page,{dx:140});await expect(nav(page,'Search')).toHaveAttribute('aria-current','page');await expect(page.locator('#movie-search')).toHaveValue('My unfinished search');
 await expect.poll(()=>page.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').length)).toBe(0);expect(await(await request.get('/__test/starts')).json()).toEqual([]);expect(await(await request.get('/__test/commands')).json()).toEqual([]);
});
test('tab swipes leave vertical scrolling, controls, poster rails and cancelled gestures alone',async({page})=>{
 for(const gesture of [{dx:10},{dx:40},{dx:-30,dy:140},{cancel:true},{multi:true},{selector:'#movie-search'},{selector:'#catalog-source-picker'}]){await swipeMovieView(page,gesture);await expect(nav(page,'Browse')).toHaveAttribute('aria-current','page');}
 await openDiscovery(page);await expect(page.locator('#popular-movie-result-157336')).toBeVisible();expect(await swipeMovieView(page,{selector:'.discover-section .movie-results'})).toBe(false);await expect(nav(page,'Browse')).toHaveAttribute('aria-current','page');
 await nav(page,'History').click();await swipeMovieView(page,{selector:'.watch-history .watch-row',dx:140});await expect(nav(page,'Search')).toHaveAttribute('aria-current','page');
 await page.evaluate(()=>document.querySelector('#library-page-content').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})));await expect(page.locator('#movie-play')).toHaveCount(0);
});
test('native Android touch swipes change tabs while poster rails scroll independently',async({page},info)=>{
 test.skip(info.project.name!=='chromium-android','Native touch injection uses the Android Chromium project.');
 await nav(page,'History').click();const client=await page.context().newCDPSession(page);
 const drag=async(selector,dx)=>{const box=await page.locator(selector).first().boundingBox(),x=box.x+box.width*(dx>0?.3:.7),y=box.y+Math.min(32,box.height/2);await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});for(const p of [.15,.35,.65,1])await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*p,y}]});await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});};
 await drag('.watch-history .watch-row',150);await expect(nav(page,'Search')).toHaveAttribute('aria-current','page');await openDiscovery(page);await expect(page.locator('#popular-movie-result-157336')).toBeVisible();
 const rail=page.locator('.discover-section .movie-results').filter({has:page.locator('#popular-movie-result-157336')});await rail.scrollIntoViewIfNeeded();await drag('.discover-section:has(#popular-movie-result-157336) .movie-results',-130);await expect.poll(()=>rail.evaluate(e=>e.scrollLeft)).toBeGreaterThan(20);await expect(nav(page,'Browse')).toHaveAttribute('aria-current','page');await expect(page.locator('#movie-play')).toHaveCount(0);
});

test('Discover gives personal picks priority and shows every movie or series only once',async({page,request})=>{
 await openDiscovery(page);await expect(page.locator('#recommended-movie-result-1')).toBeVisible();await expect(page.locator('#recent-movie-result-2')).toBeVisible();await expect(page.locator('#popular-movie-result-157336')).toBeVisible();
 const unique=async()=>{const keys=await page.locator('[data-discover-key]').evaluateAll(es=>es.map(e=>e.dataset.discoverKey));expect(keys.length).toBeGreaterThan(0);expect(new Set(keys).size).toBe(keys.length);};
 await unique();await expect(page.locator('#popular-movie-result-1,#recent-movie-result-1,#popular-movie-result-2')).toHaveCount(0);
 await page.locator('#recent-movie-result-2').click();await expect(page.getByRole('heading',{name:'Recent comedy fixture',exact:true})).toBeVisible();await page.locator('#cinema-back').click();
 await nav(page,'History').click();await page.locator('#library-clear').click();await page.locator('#library-clear-confirm').click();await openDiscovery(page);await expect(page.locator('#popular-movie-result-157336')).toBeVisible();await expect(page.locator('#recommended-movie-result-1')).toHaveCount(0);await expect(page.locator('#recent-movie-result-1')).toBeVisible();await unique();expect(await(await request.get('/__test/starts')).json()).toEqual([]);
});

test('saved-title actions preserve removal recovery without starting playback',async({page,request})=>{
 await nav(page,'History').click();await page.locator('.watch-history [data-history-key="movie:157336"]').click();
 let attempts=0;await page.route('**/api/library/manage',async route=>{if(++attempts===1)await route.fulfill({status:503,json:{error:'History could not be saved. Try again.'}});else await route.continue();});
 await page.locator('#library-remove').click();await expect(page.getByRole('heading',{name:'Interstellar',exact:true})).toBeVisible();await page.locator('#library-remove-confirm').click();await expect(page.locator('#library-action-status')).toContainText('could not be saved');await expect(page.locator('#library-remove-confirm')).toBeEnabled();await page.locator('#library-cancel').click();await expect(page.locator('#library-remove')).toBeFocused();
 await page.locator('#library-mark-watched').click();await expect(page.locator('#library-resume')).toHaveText('Watch again');await expect(page.locator('#library-resume')).toBeFocused();await expect(page.locator('#library-start-over')).toHaveCount(0);
 await openDiscovery(page);await expect(page.locator('#discover-refresh img')).toHaveAttribute('src','/icons/cinema-refresh-cw.svg');expect(await page.locator('#discover-refresh img').evaluate(e=>e.complete&&e.naturalWidth>0)).toBe(true);expect(await(await request.get('/__test/starts')).json()).toEqual([]);
});

test('refresh keeps discovery titles and scroll position available and recovers from failure',async({page})=>{
 await openDiscovery(page);await expect(page.locator('#popular-movie-result-157336')).toBeVisible();await page.locator('#discover-refresh').scrollIntoViewIfNeeded();const before=await page.locator('#sheet-body').evaluate(e=>e.scrollTop),count=await page.locator('[data-discover-key]').count();
 let release;const gate=new Promise(resolve=>release=resolve);let attempts=0;await page.route('**/api/catalog/browse',async route=>{if(++attempts===1){await gate;await route.fulfill({status:503,json:{error:'This source is temporarily unavailable.'}});}else await route.continue();});
 await page.locator('#discover-refresh').click();await expect(page.locator('#discover-refresh')).toHaveText('Refreshing titles…');await expect(page.locator('#discover-refresh')).toHaveAttribute('aria-disabled','true');await expect(page.locator('[data-discover-key]')).toHaveCount(count);expect(await page.locator('#sheet-body').evaluate(e=>e.scrollTop)).toBeGreaterThanOrEqual(before-2);
 release();await expect(page.locator('#discover-refresh')).toHaveText('Try refreshing again');await expect(page.locator('[data-discover-key]')).toHaveCount(count);await page.locator('#discover-refresh').click();await expect(page.locator('#discover-refresh')).toHaveText('Refresh titles');await expect(page.locator('#discover-refresh')).toHaveAttribute('aria-disabled','false');await expect(page.locator('[data-discover-key]')).toHaveCount(count);
});
test('clearing errors remain visible and empty history offers a working route back to search',async({page})=>{
 await nav(page,'History').click();let attempts=0;await page.route('**/api/library/manage',async route=>{if(++attempts===1)await route.fulfill({status:503,json:{error:'History could not be cleared. Try again.'}});else await route.continue();});await page.locator('#library-clear').click();await page.locator('#library-clear-confirm').click();await expect(page.locator('.watch-confirm [role="status"]')).toContainText('could not be cleared');await expect(page.locator('#library-clear-confirm')).toBeEnabled();await page.locator('#library-clear-confirm').click();await page.locator('#history-find-title').click();await expect(nav(page,'Search')).toHaveAttribute('aria-current','page');await expect(page.locator('#movie-search')).toBeVisible();
});
test('saved-title Start over restarts the saved movie rather than resuming its checkpoint',async({page,request})=>{
 await page.locator('#continue-watching [data-history-key="movie:157336"]').click();const start=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'));await page.locator('#library-start-over').click();expect((await start).postDataJSON()).toEqual({libraryKey:'movie:157336',restart:true});await expect(page.locator('#cast-elapsed')).toHaveText('0:00');expect((await(await request.get('/__test/starts')).json())).toHaveLength(1);
});
test('quick resume starts the saved title without an extra detail screen',async({page})=>{
 const start=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'));
 await page.locator('[data-resume="movie:157336"]').click();
 expect((await start).postDataJSON()).toEqual({libraryKey:'movie:157336',restart:false});
 await expect(page.locator('#cast-elapsed')).toHaveText('21:00');
});

for(const [key,provider,url] of [
 ['movie:157336','dulo','https://dulo.foo/watch/movie/157336'],
 ['tv:1396:2:2','shuttletv','https://shuttletv.pk/watch/1396?s=2&e=2']
]){
 test('failed saved playback can change server for '+key,async({page,request})=>{
  if(key.startsWith('movie'))await page.locator('[data-resume="'+key+'"]').click();
  else{
   await nav(page,'History').click();
   await page.locator('.watch-history [data-history-key="'+key+'"]').click();
   await page.locator('#library-resume').click();
  }
  await expect(page.locator('#cast-toggle')).toBeVisible();
  await request.get('/__test/cast-error');
  await expect(page.locator('#movie-detail-error')).toContainText('No supported video');
  await page.locator('#change-server').click();
  await page.getByRole('option',{name:provider==='dulo'?'Dulo':'ShuttleTV',exact:true}).click();
  const sent=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'));
  await page.locator('#movie-play').click();
  expect((await sent).postDataJSON()).toMatchObject({url,manual:true,restart:false});
 });
}
test('saved titles expose server choice before resume',async({page})=>{
 await nav(page,'History').click();
 await page.locator('.watch-history [data-history-key="movie:157336"]').click();
 await page.locator('#saved-server').click();
 await page.getByRole('option',{name:'Movy',exact:true}).click();
 await expect(page.locator('#movie-provider')).toHaveValue('movy');
 await page.locator('#cinema-back').click();
 await expect(page.locator('#library-resume')).toBeVisible();
});

test('data usage compares servers, switches periods and handles empty days',async({page})=>{
 const row={bytes:420000000,discarded:3000000,retries:2,retryBytes:6100000,ms:500000,reads:55,failed:1};
 await page.route('**/api/usage?*',async route=>{
   const q=new URL(route.request().url()).searchParams;
   const monthly=q.get('period')==='month';
   const periods=[420,0,240,84,109,370].map((v,i)=>({id:monthly?'2026-'+(12-i).toString().padStart(2,'0'):'2026-12-'+(28-i),bytes:v*(monthly?1e7:1e6)}));
   const selected=q.get('date')||periods[0].id;
   const bytes=periods.find(p=>p.id===selected).bytes;
   const total=bytes?{...row,bytes}:{bytes:0,reads:0};
   await route.fulfill({json:{selected,periods,since:'2026-07-03',warning:'',total,servers:bytes?{movy:{...row,bytes:bytes*.75},shuttletv:{...row,bytes:bytes*.25}}:{}}});
 });
 await nav(page,'Data usage').click();
 const usage=page.locator('.usage-results');
 await expect(usage).toContainText('420.0 MB');
 await usage.locator('[data-server="movy"] summary').click();
 await expect(usage).toContainText('1 of 55');
 for(const width of [390,320]){
   await page.setViewportSize({width,height:844});
   expect(await usage.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 }
 await page.getByRole('button',{name:'Previous period'}).click();
 await expect(usage).toContainText('No streaming activity');
 await page.getByRole('button',{name:'Monthly'}).click();
 await expect(usage).toContainText('4.20 GB');
 await usage.locator('[data-date="2026-10"]').click();
 await expect(usage).toContainText('2.40 GB');
});
