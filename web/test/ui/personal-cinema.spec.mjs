import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
const movies=['Interstellar','Dune: Part Two','Barbie'].map((title,i)=>({
 title,id:['157336','693134','346698'][i],source:'tmdb',type:'movie',poster:true,genres:[878],year:'2024',rating:{source:'tmdb',value:8.5,votes:88}
}));
test('Cinema starts on curated titles and keeps services, saved titles and search separate',async({page,request})=>{
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await request.get('/__test/reset');
 await page.addInitScript(()=>{localStorage.setItem('remote-search-source','movy');localStorage.setItem('remote-discover-source','aether');});
 await page.route('**/api/state',async r=>{
  const data=await(await r.fetch()).json();data.catalog.tmdb={region:'NG'};
  await r.fulfill({json:data});
 });
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{runtime:r.request().postDataJSON().id==='693134'?166:169}}));
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:movies}}));
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{}}));
 await page.route('**/api/catalog/search',r=>r.fulfill({json:{results:movies}}));
 await page.route('**/api/catalog/browse',r=>{
  const {page}=r.request().postDataJSON();
  const extra=Array.from({length:12},(_,i)=>({...movies[0],id:String(500+i),title:'Title '+i}));
  return r.fulfill({json:{popular:page===1?movies:[movies[0],...extra],page,more:page===1}});
 });
 await page.setViewportSize({width:320,height:640});
 await page.goto('/#access='+'a'.repeat(64));await page.locator('#play-on-tv').click();
 await expect(page.locator('.chooser h3')).toHaveText('Who’s watching?');
 await page.locator('[data-person=main]').click();
 await expect(page.locator('.spot-title')).toHaveText('Interstellar');
 await expect(page.locator('#sheet-title')).toHaveText('Discover');
 await expect(page.locator('.spot-facts')).toHaveText('2024 2h 49m Sci-Fi');
 await page.locator('[data-pick="1"]').click();
 await expect(page.locator('.spot-facts')).toHaveText('2024 2h 46m Sci-Fi');
 await expect(page.locator('.spot-title')).toHaveText('Dune: Part Two');
 await expect(page.locator('.spot-play')).toHaveText('Play on TV');
 const saved=page.locator('#watch-save');
 if(await saved.getAttribute('aria-pressed')==='false')await saved.click();
 await expect(saved).toHaveText('Saved');
 await page.locator('#movie-view-mine').click();
 await page.getByRole('button',{name:'Preview Dune: Part Two'}).click();
 await expect(page.locator('.movie-preview-heading p')).toContainText('2h 46m Sci-Fi');
 await expect(page.locator('#movie-rating strong')).toHaveText('8.5');
 const centers=await page.locator('.movie-preview-heading p>span,#movie-rating strong').evaluateAll(nodes=>nodes.map(n=>{
  const rect=n.getBoundingClientRect();return rect.y+rect.height/2;
 }));
 expect(centers).toHaveLength(4);
 expect(Math.max(...centers)-Math.min(...centers)).toBeLessThan(1);
 await expect(page.locator('#movie-provider')).toHaveValue('auto');
 await page.locator('#watch-save').click();
 await expect(page.locator('#watch-save')).toHaveText('My list');
 await page.locator('#cinema-back').click();
 await page.locator('#movie-view-discover').click();
 await expect(page.locator('.compact .spot-title')).toBeVisible();
 await expect(page.locator('.compact .spot-facts')).toContainText('2h 49m Sci-Fi');
 await page.locator('[data-service=netflix]').click();
 const originals=page.getByRole('switch',{name:'Netflix Originals'});
 await expect(originals).not.toBeChecked();
 for(const network of [true,false]){
  const browse=page.waitForRequest('**/api/catalog/browse');
  await originals.click();
  expect((await browse).postDataJSON()).toMatchObject({service:'netflix',network});
  await expect(originals).toHaveAttribute('aria-checked',String(network));
  await expect(page.locator('.compact .spot-title')).toBeVisible();
 }
 const prime=page.waitForRequest('**/api/catalog/browse');
 await page.locator('[data-service=prime]').click();
 expect((await prime).postDataJSON()).toMatchObject({type:'movie',source:'tmdb',service:'prime'});
 await page.locator('[data-kind-filter=tv]').click();
 await page.locator('#service-genre-picker').click();
 const filtered=page.waitForRequest('**/api/catalog/browse');
 await page.getByRole('option',{name:'Comedy'}).click();
 expect((await filtered).postDataJSON()).toMatchObject({type:'tv',genre:35,service:'prime'});
 await page.locator('#browse-grid').click();
 await expect(page.locator('.expanded .movie-result')).toHaveCount(15);
 await expect(page.locator('#catalog-tail')).toHaveCount(0);
 await expect(page.locator('meta[name=theme-color]')).toHaveAttribute('content','#38151e');
 expect(await page.locator('#sheet').evaluate(s=>getComputedStyle(s,'::before').backgroundColor)).toBe('rgba(0, 0, 0, 0)');
 await page.locator('.expanded .movie-result').last().click();
 await expect(page.locator('.movie-preview-heading')).toContainText('Title 11');
 await page.locator('#cinema-back').click();
 await expect(page.locator('.expanded .movie-result')).toHaveCount(15);
 await expect.poll(()=>page.locator('#sheet-body').evaluate(el=>el.scrollTop)).toBeGreaterThan(300);
 await page.locator('#cinema-find').click();
 await page.locator('#movie-search').fill('Dune');
 const search=page.waitForRequest('**/api/catalog/search');
 await page.locator('#movie-search').press('Enter');
 expect((await search).postDataJSON()).toMatchObject({source:'tmdb'});
 expect(errors).toEqual([]);
});

test('first visit creates a regional profile, remembers it and restores the title after Remote',async({page,request})=>{
 await request.get('/__test/reset');
 await page.route('**/api/state',async r=>{
  const data=await(await r.fetch()).json();data.catalog.tmdb={region:'NG'};
  await r.fulfill({json:data});
 });
 await page.route('**/api/catalog/regions',r=>r.fulfill({json:{regions:[{code:'NG',name:'Nigeria'},{code:'GB',name:'United Kingdom'}]}}));
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:movies}}));
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{runtime:169}}));
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{}}));
 await page.goto('/#access='+'a'.repeat(64));
 await page.locator('#play-on-tv').click();
 await page.locator('#add-person').click();
 await page.locator('#hide-unreleased').check();
 await page.locator('#viewer-name').fill('Test '+Date.now().toString().slice(-8));
 await page.locator('input[name=avatar][value="2"]').check();
 const submit=page.locator('#viewer-form [type=submit]');
 await expect(submit).toBeDisabled();
 await page.locator('#viewer-region-picker').click();
 await page.getByRole('option',{name:'United Kingdom'}).click();
 const saved=page.waitForResponse('**/api/library/profile');
 await submit.click();
 const {viewer}=await (await saved).json();
 expect(viewer.region).toBe('GB');
 expect(viewer.hideUnreleased).toBe(true);
 expect(viewer.profiles.find(p=>p.id===viewer.id).avatar).toBe(2);
 await expect(page.locator('.spot-title')).toBeVisible();
 await expect(page.locator('#cinema-drag-tip')).toBeVisible();
 await expect(page.locator('#cinema-drag-tip button')).toHaveCount(0);
 await expect(page.locator('.sheet-panel')).toHaveCSS('animation-name','cinema-teach-panel');
 await expect.poll(()=>page.locator('.sheet-panel').evaluate(el=>el.getBoundingClientRect().top)).toBeGreaterThan(15);
 const start=await page.locator('.sheet-top').boundingBox();
 await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
 await page.mouse.down();
 await page.mouse.move(start.x+start.width/2,start.y+start.height/2+110,{steps:5});
 await page.mouse.up();
 await expect(page.locator('#sheet')).toBeHidden();
 await expect(page.locator('#cinema-drag-tip')).toBeHidden();
 await page.reload();await page.locator('#play-on-tv').click();
 await expect(page.locator('.spot-title')).toBeVisible();
 await expect(page.locator('#cinema-drag-tip')).toBeHidden();
 await page.locator('.spot-title').click();
 await expect(page.locator('#cinema-remote,#dock-remote,#cinema-dock')).toHaveCount(0);
 await expect(page.locator('#close-sheet')).toHaveCSS('pointer-events','none');
 const header=await page.locator('.sheet-top').boundingBox();
 await page.mouse.move(header.x+header.width/2,header.y+header.height-22);
 await page.mouse.down();
 await page.mouse.move(header.x+header.width/2,header.y+header.height+88,{steps:6});
 await page.mouse.up();
 await expect(page.locator('#sheet')).not.toBeVisible();
 await page.locator('#play-on-tv').click();
 await expect(page.locator('.movie-preview-heading h3')).toHaveText('Interstellar');
 await page.locator('#viewer-picker').click();
 await expect(page.locator('.chooser')).toBeVisible();
});

test('Data Saver is available in a series title’s playback options',async({page,request})=>{
 await request.get('/__test/reset');
 await page.addInitScript(()=>localStorage.setItem('cinema-profile-confirmed','main'));
 await page.route('**/api/state',async r=>{
  const state=await(await r.fetch()).json();state.catalog.tmdb={region:'NG'};
  await r.fulfill({json:state});
 });
 const series={...movies[0],type:'tv',title:'Breaking Bad',id:'1396'};
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:movies}}));
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{}}));
 await page.route('**/api/catalog/search',r=>r.fulfill({json:{results:[series]}}));
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{seasons:[{number:1}]}}));
 await page.route('**/api/catalog/episodes',r=>r.fulfill({json:{episodes:[{number:1,title:'Pilot'}]}}));
 await page.goto('/#access='+'a'.repeat(64));
 await page.locator('#play-on-tv').click();
 await page.locator('#cinema-find').click();
 await page.locator('#movie-search').fill('Breaking');
 await page.locator('#movie-results .match-row').click();
 await page.locator('.play-options summary').click();
 await page.locator('#movie-preview-quality-picker').click();
 await page.getByRole('option',{name:/Data Saver/}).click();
 await expect(page.locator('#movie-preview-quality')).toHaveValue('saver');
 const start=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'));
 await page.locator('#movie-play').click();
 expect((await start).postDataJSON()).toMatchObject({quality:'saver',media:{season:1,episode:1}});
});

test('live search keeps focus, follows a saved series and filters history',async({page,request})=>{
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await request.get('/__test/reset');
 await request.get('/__test/history');
 await page.addInitScript(()=>localStorage.setItem('cinema-profile-confirmed','main'));
 await page.route('**/api/state',async r=>{
  const state=await(await r.fetch()).json();state.catalog.tmdb={region:'NG'};
  await r.fulfill({json:state});
 });
 const series={...movies[0],type:'tv',title:'Breaking Bad',id:'1396'};
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:[...movies,series]}}));
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{}}));
 await page.route('**/api/catalog/search',r=>r.fulfill({json:{results:[series]}}));
 const previews=[],fallbacks=[];
 page.on('request',r=>{if(/catalog\/(episodes|related)$/.test(r.url()))fallbacks.push(r.url());});
 await page.route('**/api/catalog/details',r=>{
  const input=r.request().postDataJSON();
  if(input.preview)previews.push(input.season);
  return r.fulfill({json:{seasons:[{number:1},{number:2}],
   related:{cast:[{name:'Tom Cruise',character:'Digger Rockwell / Curtis Markson'},{name:'Riz Ahmed',character:'Ganesh'},{name:'Robert John Burke',character:'General Fitzgerald'}],titles:[]},
   guide:{season:2,episodes:[1,2].map(number=>({id:String(number),number,title:'Episode '+number,still:'still.jpg'}))}}});
 });
 await page.goto('/#access='+'a'.repeat(64));
 await page.locator('#play-on-tv').click();
 await page.locator('#cinema-find').click();
 await page.locator('#movie-search-form [data-search-type=tv]').click();
 await page.locator('#movie-search').fill('Breaking');
 await expect(page.locator('#movie-results .match-row')).toContainText('Breaking Bad');
 await expect(page.locator('#movie-search')).toBeFocused();
 await page.locator('#cinema-back').click();
 await expect(page.locator('#sheet')).toHaveAttribute('data-cinema','browse');
 await expect(page.locator('#movie-results')).toBeHidden();
 await expect(page.locator('#movie-search-status')).toBeHidden();
 await expect(page.locator('#movie-home .spotlight')).toBeVisible();
 await page.locator('#cinema-find').click();
 await expect(page.locator('#movie-search')).toHaveValue('Breaking');
 await expect(page.locator('#movie-results .match-row')).toContainText('Breaking Bad');
 await page.locator('#movie-results .match-row').click();
 await expect(page.locator('#title-progress')).toContainText('Season 2, Episode 2');
 await expect(page.locator('.cast-rail li')).toHaveCount(3);
 await expect(page.locator('#episode-row-2')).toBeAttached();
 expect(previews).toEqual([2]);
 expect(fallbacks).toEqual([]);
 const gap=await page.locator('.cast-rail li').nth(1).evaluate(li=>li.querySelector('small').getBoundingClientRect().top-li.querySelector('strong').getBoundingClientRect().bottom);
 expect(gap).toBeLessThanOrEqual(4);
 await expect(page.locator('#movie-play')).toContainText('Resume 10:00');
 await expect(page.locator('#saved-guide .episode-still')).toHaveCount(2);
 await page.locator('#guide-season-1').click();
 await expect(page.locator('#title-progress')).toContainText('Season 1, Episode 1');
 await expect(page.locator('#movie-start-over')).toHaveCount(0);
 await expect(page.locator('#movie-play')).toContainText('Play episode on TV');
 await page.locator('#episode-row-2').click();
 await expect(page.locator('#title-progress')).toContainText('Season 1, Episode 2');
 await page.locator('#cinema-back').click();
 await page.locator('#movie-search-clear').click();
 await expect(page.locator('#movie-home [data-term]')).toHaveText('Breaking');
 await page.locator('#movie-home [data-forget]').click();
 await expect(page.locator('#movie-home [data-term]')).toHaveCount(0);
 // Search has no tab bar. Leave it before changing tabs.
 await page.locator('#cinema-back').click();
 await page.locator('#movie-view-history').click();
 await expect(page.locator('#library-page-content .history-feature')).toContainText('S2 E2');
 await page.locator('#library-page-content [data-history-filter=done]').click();
 await expect(page.locator('#library-page-content .history-feature')).toHaveCount(0);
 await page.locator('#library-page-content [data-history-filter=progress]').click();
 await page.locator('#library-page-content .history-feature .cinema-banner').click();
 await expect(page.locator('#saved-guide .episode-still')).toHaveCount(2);
 await expect(page.locator('#movie-play')).toContainText('Resume 10:00');
 await expect(page.locator('#movie-start-over')).toBeVisible();
 await expect(page.locator('#title-progress')).toContainText('Season 2, Episode 2');
 await page.locator('.play-options summary').click();
 await expect(page.locator('#movie-provider-picker')).toBeVisible();
 await page.locator('#library-remove').click();
 await page.locator('#library-cancel').click();
 await expect(page.locator('#library-mark-watched')).toBeVisible();
 await page.locator('#cinema-back').click();
 await expect(page.locator('.history-feature')).toBeVisible();
 expect(errors).toEqual([]);
});

test('service shelves keep a fixed footprint as offscreen posters arrive',async({page,request})=>{
 await request.get('/__test/reset');
 await page.setViewportSize({width:390,height:844});
 await page.addInitScript(()=>{localStorage.setItem('cinema-profile-confirmed','main');localStorage.setItem('cinema-header-demo-v2','1');});
 await page.route('**/api/state',async r=>{
  const data=await(await r.fetch()).json();data.catalog.tmdb={region:'NG'};await r.fulfill({json:data});
 });
 const items=Array.from({length:10},(_,i)=>({...movies[0],id:String(800+i),title:'Movie '+i,poster:i!==9,rating:{source:'tmdb',value:8,votes:45}}));
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:movies}}));
 await page.route('**/api/catalog/browse',r=>r.fulfill({json:{popular:items,page:1,more:false}}));
 let release;
 const loading=new Promise(resolve=>{release=resolve;});
 await page.route('**/api/catalog/poster',async r=>{
  if(Number(r.request().postDataJSON().id)>=801&&Number(r.request().postDataJSON().id)<=809)await loading;
  await r.fulfill({json:{image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}});
 });
 await page.goto('/#access='+'a'.repeat(64));await page.locator('#play-on-tv').click();
 await page.locator('#movie-view-discover').click();
 const shelf=page.locator('.database-grid.shelf .movie-results');
 const tile=shelf.locator('.movie-result').nth(7);
 await tile.scrollIntoViewIfNeeded();
 const height=await shelf.evaluate(el=>el.offsetHeight);
 try{
  await expect(tile.locator(':scope > strong')).toBeHidden();
  await expect(tile.locator('.movie-rating')).toBeHidden();
  await expect(shelf.locator('.movie-result').last().locator(':scope > strong')).toBeVisible();
 }finally{release();}
 await expect(tile.locator('[data-poster-rank]')).toHaveCount(1);
 await expect(tile.locator(':scope > strong')).toBeHidden();
 expect(await shelf.evaluate(el=>el.offsetHeight)).toBe(height);
});

test('title trailers stay on the phone, stop on back and respect reduced motion',async({page,request})=>{
 await request.get('/__test/reset');
 await page.addInitScript(()=>localStorage.setItem('cinema-profile-confirmed','main'));
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.route('**/api/state',async r=>{
  const data=await(await r.fetch()).json();data.catalog.tmdb={region:'NG'};
  await r.fulfill({json:data});
 });
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{runtime:169,trailer:'abcdefghij1'}}));
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:movies}}));
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{}}));
 test.setTimeout(60000);
 let loads=0,commands=0;
 await page.route('https://www.youtube-nocookie.com/**',r=>{
  loads++;return r.fulfill({contentType:'text/html',body:'<body>Trailer</body>'});
 });
 page.on('request',r=>{if(['/api/cast/start','/api/cast/control'].includes(new URL(r.url()).pathname))commands++;});
 await page.goto('/#access='+'a'.repeat(64));await page.click('#play-on-tv');await page.click('.spot-title');
 const button=page.locator('#title-trailer'),frame=page.locator('.trailer-player');
 await expect(button).toBeVisible();
 await expect(frame).toHaveCount(0);
 const playPosition=()=>page.locator('#movie-play').evaluate(el=>el.offsetTop);
 const original=await playPosition();
 await expect(frame).toBeVisible({timeout:6500});
 expect(await playPosition()).toBe(original);
 const src=new URL(await frame.getAttribute('src'));
 expect(src.origin).toBe('https://www.youtube-nocookie.com');
 for(const k of ['mute','playsinline','autoplay'])expect(src.searchParams.get(k)).toBe('1');
 await expect.poll(()=>loads).toBe(1);
 await page.click('#cinema-back');await expect(frame).toHaveCount(0);
 await expect(button).toHaveCount(0);
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.click('.spot-title');await expect(button).toBeVisible();
 await page.waitForTimeout(3300);
 await expect(frame).toHaveCount(0);
 await button.click({timeout:5000});await expect(frame).toBeVisible();
 await button.click({timeout:5000});await expect(frame).toHaveCount(0);
 expect(commands).toBe(0);
});


test('Discover plays a muted preview without controls and clears it when paused or switched',async({page,request})=>{
 await request.get('/__test/reset');
 await page.setViewportSize({width:390,height:844});
 await page.addInitScript(()=>{localStorage.setItem('cinema-profile-confirmed','main');localStorage.setItem('cinema-header-demo-v2','1');});
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.route('**/api/state',async r=>{
  const data=await(await r.fetch()).json();data.catalog.tmdb={region:'NG'};
  await r.fulfill({json:data});
 });
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{runtime:169,trailer:r.request().postDataJSON().id===movies[0].id?'abcdefghij1':undefined}}));
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:movies}}));
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{}}));
 await page.route('https://www.youtube-nocookie.com/**',r=>r.fulfill({contentType:'text/html',body:'<script>addEventListener("message",()=>parent.postMessage(JSON.stringify({event:"onStateChange",info:1}),"*"))</script>'}));
 await page.goto('/#access='+'a'.repeat(64));await page.click('#play-on-tv');
 const frame=page.locator('.spotlight iframe');
 await expect(page.locator('.spot-title')).toHaveText('Interstellar');
 await expect(frame).toHaveCount(0);
 await expect(frame).toBeVisible({timeout:6500});
 const src=new URL(await frame.getAttribute('src'));
 expect(src.searchParams.get('controls')).toBe('0');
 expect(src.searchParams.get('mute')).toBe('1');
 await expect(page.locator('.spotlight')).toHaveClass(/showing-film/);
 await expect(page.locator('.spotlight .screen-art')).toHaveCSS('opacity','0');
 await page.locator('.spot-play').click({trial:true});
 const box=await frame.boundingBox(),header=await page.locator('.sheet-top').boundingBox();
 expect(box.y).toBeGreaterThanOrEqual(header.y+header.height);
 expect(box.y+box.height).toBeLessThanOrEqual((await page.locator('.spot-title').boundingBox()).y);
 await page.click('#picks-auto');await expect(frame).toHaveCount(0);
 await page.click('#picks-auto');await expect(frame).toBeVisible({timeout:6500});
 await page.click('[data-pick="1"]');await expect(frame).toHaveCount(0);
 await expect(page.locator('.spot-title')).toHaveText('Dune: Part Two');
});

test('Last session animates on iPhone with stable page navigation',async({page,request})=>{
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await request.get('/__test/reset');
 await request.get('/__test/history');
 await page.addInitScript(()=>localStorage.setItem('cinema-profile-confirmed','main'));
 await page.route('**/api/state',async r=>{
  const state=await(await r.fetch()).json();state.catalog.tmdb={region:'NG'};
  await r.fulfill({json:state});
 });
 const series={...movies[0],type:'tv',title:'Breaking Bad',id:'1396'};
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:[...movies,series]}}));
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{}}));
 await page.route('**/api/catalog/search',r=>r.fulfill({json:{results:[series]}}));
 await page.addInitScript(()=>{
  Object.defineProperty(navigator,'userAgent',{value:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15'});
  Object.defineProperty(navigator,'standalone',{value:true});
 });
 await page.setViewportSize({width:390,height:844});
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.route('**/api/library',async r=>{
  const data=await(await r.fetch()).json();
  for(const entry of data.entries)entry.usage={bytes:94800000,otherBytes:0,retries:0,retryBytes:0,discardedBytes:0};
  await r.fulfill({json:data});
 });
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{seasons:[{number:2}],guide:{season:2,episodes:[{number:2,title:'Grilled'}]},related:{titles:[],cast:[]}}}));
 await page.goto('/#access='+'a'.repeat(64));
 await expect(page.locator('html')).toHaveAttribute('data-ui-motion','stable');
 await page.click('#play-on-tv');await page.click('#cinema-find');
 await page.fill('#movie-search','Breaking');
 await page.click('#movie-results .match-row');
 const panel=page.locator('#title-history .delivery'),toggle=panel.locator('summary');
 await expect(toggle).toContainText('Last session');
 await toggle.scrollIntoViewIfNeeded();
 const click=()=>toggle.evaluate(el=>{
  el.click();
  return el.parentElement.getAnimations().some(a=>a.effect.getKeyframes().some(k=>k.height));
 });
 for(const opening of [true,false]){
  expect(await click()).toBe(true);
  await expect(panel).not.toHaveClass(/fold-moving/);
  await expect(panel).toHaveJSProperty('open',opening);
 }
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.waitForFunction(()=>motionPreference.matches);
 expect(await click()).toBe(false);
 await expect(panel).toHaveJSProperty('open',true);
 expect(errors).toEqual([]);
});
