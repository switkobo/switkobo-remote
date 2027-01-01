import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
const movie={id:'157336',source:'tmdb',type:'movie',title:'Interstellar',year:'2014',poster:true};
test.afterEach(async({page})=>{await page.unrouteAll({behavior:'wait'});});
test.beforeEach(async({page,request})=>{
 await request.get('/__test/reset');
 await page.setViewportSize({width:360,height:740});
 await page.addInitScript(()=>{
  localStorage.setItem('cinema-profile-confirmed','main');
  localStorage.setItem('cinema-header-demo-v2','1');
 });
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:[movie]}}));
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{runtime:169}}));
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{}}));
});
async function open(page,cast,screens=[]){
 let base;
 await page.route('**/api/state',async r=>{
  base??=await(await r.fetch()).json();
  const data={...base,screens};
  data.catalog.tmdb={region:'NG'};data.subtitles={...data.subtitles,configured:true,managed:true,language:'en'};
  if(cast)data.cast={id:'test-session',state:'playing',position:300,duration:10140,title:movie.title,quality:720,provider:'movy',artwork:movie,subtitleMedia:movie,subtitles:[{id:'en',label:'English'}],subtitle:'en',qualityMode:'auto',qualities:[360,720],...cast};
  await r.fulfill({json:data});
 });
 await page.goto('/#access='+'a'.repeat(64));await page.locator('#play-on-tv').click();
}
test('high density artwork keeps a preview through a failed upgrade and reuses the sharp copy',async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(window,'devicePixelRatio',{value:3}));
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
 let attempts=0,release;
 const wait=new Promise(resolve=>release=resolve);
 await page.route('**/api/catalog/poster',async route=>{
  const {size}=route.request().postDataJSON();
  if(size==='hero'){
   if(++attempts===1)return route.fulfill({status:503,json:{error:'Temporary failure'}});
   await wait;
  }
  await route.fulfill({json:{image}});
 });
 await open(page);
 const art=page.locator('.spotlight .screen-art img').first();
 try{
  await expect.poll(()=>attempts).toBe(2);
  await expect(art).toHaveAttribute('data-poster-rank',/^(185|342|500)$/);
  await expect(art).toBeVisible();
 }finally{release();}
 await expect(art).toHaveAttribute('data-poster-rank','1280');
 await page.locator('.spot-title').first().click();
 await expect(page.locator('.movie-preview .title-art-anchor img').first()).toHaveAttribute('data-poster-rank','1280');
 expect(attempts).toBe(2);
});
test('quick add and usage keep the narrow viewport and real periods',async({page})=>{
 const total={bytes:2000000000,reads:5,ms:60000,discarded:1800,retryBytes:1000,retries:2,failed:1};
 await page.route('**/api/usage?*',r=>r.fulfill({json:{periods:[{id:'2026-10-02',bytes:total.bytes},{id:'2026-10-01',bytes:100}],selected:'2026-10-02',since:'2026-10-01',total,servers:{movy:total},warning:''}}));
 await open(page);
 await expect(page.locator('#movie-library-nav')).toBeVisible();
 await page.locator('#cinema-find').click();
 await expect(page.locator('#movie-library-nav')).toBeHidden();
 await page.locator('#catalog-paste').click();
 await expect(page.locator('.video-tray #movie-link')).toBeEditable();
 await expect(page.locator('#open-device-video')).toBeVisible();
 await expect(page.locator('.video-backdrop .screen-art')).toHaveCount(0);
 await page.locator('#movie-link').fill('https://example.org/movie.mp4');
 await expect(page.locator('#movie-link')).toHaveValue('https://example.org/movie.mp4');
 await page.locator('#cinema-back').click();await page.locator('#viewer-picker').click();await page.locator('#profile-usage').click();
 await expect(page.locator('#movie-library-nav')).toBeHidden();
 await expect(page.locator('.usage-total')).toContainText('GB');
 await expect(page.locator('.usage-chart button')).toHaveCount(2);
 await expect(page.locator('.usage-more .usage-figures')).toBeHidden();
 await page.locator('.usage-more summary').click();
 await expect(page.locator('.usage-more .usage-figures')).toContainText('Retry traffic');
 await page.locator('.usage-server summary').click();
 await expect(page.locator('.usage-server .usage-figures')).toContainText('Failed requests');
 expect(await page.locator('#sheet-body').evaluate(b=>b.scrollWidth<=b.clientWidth)).toBe(true);
});
test('opening, refill and retry preserve the selected film',async({page})=>{
 const cast={state:'buffering',message:'Preparing videoÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦',bufferAhead:12};
 await open(page,cast);
 await expect(page.locator('#opening-details summary')).toContainText('Preparing video');
 await expect(page.locator('#opening-steps')).toBeHidden();
 await page.locator('#opening-details summary').click();
 await expect(page.locator('#opening-steps')).toBeVisible();
 await expect(page.locator('#opening-steps')).toContainText('12s buffered');
 await page.locator('#opening-details summary').click();
 Object.assign(cast,{state:'paused',refill:{ahead:13,target:20},message:'Buffering videoÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦'});
 await expect(page.locator('.recovering #cast-refill')).toContainText('13s / 20s',{timeout:10000});
 Object.assign(cast,{state:'error',message:'The TV closed the stream.'});
 await expect(page.locator('#recovery-copy')).toContainText(cast.message,{timeout:10000});
 await expect(page.locator('#movie-play')).toBeEnabled();
 await expect(page.locator('#movie-synopsis')).toBeHidden();
 await expect(page.locator('#change-server')).toBeInViewport();
 await page.locator('#change-server').click();
 await expect(page.locator('.playback-picker')).toBeVisible();
});
test('quality options, subtitle timing, search and household settings',async({page})=>{
 await page.route('**/api/subtitles/search',r=>r.fulfill({json:{results:[{id:'a',release:'Interstellar.2014.1080p',label:'English'}]}}));
 await open(page,{});
 await page.locator('#cast-quality-picker').click();
 await expect(page.locator('.playback-picker')).toContainText('Playing at 720p');
 await expect(page.locator('.playback-picker')).not.toContainText('1080p');
 await page.keyboard.press('Escape');
 await expect(page.locator('.player-tools #cast-subtitle-tools')).toHaveAccessibleName('Subtitles, English');
 await expect(page.locator('#cast-subtitle-picker')).toBeHidden();
 await page.locator('#cast-subtitle-tools').click();
 await expect(page.locator('#subtitle-apply')).toBeHidden();
 await page.locator('#open-timing').click();
 await expect(page.locator('#subtitle-tracks')).toBeHidden();
 await expect(page.locator('#sync-toggle')).toBeEnabled();
 await page.locator('#subtitle-later').click();
 await expect(page.locator('#subtitle-delay')).toHaveValue('0.5');
 await page.locator('#cinema-back').click();
 await expect(page.locator('#subtitle-timing-section')).toBeHidden();
 await expect(page.locator('#open-timing')).toContainText('+0.5 s');
 await page.locator('#subtitle-find').click();await page.locator('#subtitle-search').click();
 await expect(page.locator('#subtitle-results')).toContainText('Year match');
 await page.locator('#subtitle-search-settings').click();
 await expect(page.locator('#subtitle-managed-key')).toBeVisible();
 await expect(page.locator('#subtitle-api-key')).toBeHidden();
 await expect(page.locator('#default-scope')).toContainText('every device');
 await page.route('**/api/subtitles/settings',r=>r.fulfill({json:{managed:true,configured:true,language:r.request().postDataJSON().language}}));
 await page.locator('#subtitle-default-language-picker').click();
 await page.getByRole('option',{name:'French',exact:true}).click();
 const saving=page.waitForRequest('**/api/subtitles/settings');
 await page.locator('#subtitle-settings-save').click();
 expect((await saving).postDataJSON()).toEqual({language:'fr'});
 await expect(page.locator('#subtitle-status')).toContainText('saved');
});
test('the main subtitle control offers search and import without a source track',async({page})=>{
 await open(page,{subtitles:[],subtitle:'off'});
 await page.locator('.player-tools').getByRole('button',{name:'Subtitles'}).click();
 await expect(page.locator('#subtitle-find')).toBeEnabled();
 await expect(page.locator('#subtitle-import')).toBeEnabled();
 await expect(page.locator('#open-timing')).toBeHidden();
 await page.locator('#cinema-back').click();
 await expect(page.locator('#cast-subtitle-tools')).toBeFocused();
});
test('keeping the current movie dismisses replacement without a command',async({page,request})=>{
 await open(page,{title:'Dune: Part Two',artwork:null,subtitleMedia:null});
 await page.locator('#cast-browse').click();await page.locator('.spot-title').click();await page.locator('#movie-play').click();
 await expect(page.locator('.switch-art')).toContainText('Interstellar');
 await expect(page.locator('#movie-keep')).toContainText('Dune: Part Two');
 await expect(page.locator('#movie-keep')).toContainText('5:00');
 await expect(page.locator('#movie-replace')).toHaveAccessibleName('Switch to this video');
 await page.locator('#movie-keep').click();await expect(page.locator('#cast-toggle')).toBeVisible();
 expect(await(await request.get('/__test/commands')).json()).toEqual([]);
});

test('wake prompt stays below its header after leaving Cinema',async({page,request})=>{
 await request.get('/__test/wake-ready');
 await page.setViewportSize({width:390,height:844});
 await open(page);
 const sheet=page.locator('#sheet');
 await expect(sheet).toHaveAttribute('data-cinema','browse');
 await page.keyboard.press('Escape');
 await expect(sheet).toBeHidden();
 await page.unroute('**/api/state');
 await page.locator('#power').click();
 await page.locator('#confirm-action').click();
 await expect(sheet).toBeHidden();
 await expect(page.locator('#power')).toHaveAttribute('aria-label','Wake TV');
 await page.locator('#power').click();
 await expect(page.locator('#sheet-title')).toHaveText('Wake your TV?');
 const gap=await sheet.evaluate(el=>el.querySelector('#sheet-body p').getBoundingClientRect().top-el.querySelector('.sheet-top').getBoundingClientRect().bottom);
 expect(gap).toBeGreaterThanOrEqual(0);
 await page.locator('#cancel-action').click();
 await expect(sheet).toBeHidden();
 await expect(sheet).not.toHaveAttribute('data-cinema','browse');

});

test('watched movie opens the same preview from History, keeps its checkpoint and allows removal',async({page,request})=>{
 await request.get('/__test/history');
 await open(page);
 await page.locator('#movie-view-history').click();
 await page.locator('[data-history-key="movie:157336"]').first().click();
 await expect(page.locator('#movie-play')).toContainText('Resume 21:00');
 await expect(page.locator('#title-progress progress')).toHaveAttribute('value','1260');
 await expect(page.locator('#movie-start-over')).toBeVisible();
 await expect(page.locator('#title-history .cinema-rows #library-mark-watched')).toBeVisible();
 await page.locator('#library-remove').click();
 await expect(page.locator('#title-history .watch-actions')).toBeHidden();
 await page.locator('#library-cancel').click();
 await expect(page.locator('#library-remove')).toBeFocused();
 await page.locator('#library-mark-watched').click();
 await expect(page.locator('#movie-play')).toHaveText('Watch again');
 await page.locator('#library-remove').click();
 await page.locator('#library-remove-confirm').click();
 await expect(page.locator('#movie-play')).toHaveText('Play on TV');
 await expect(page.locator('#title-progress progress')).toHaveCount(0);
 await page.locator('#cinema-back').click();
 await expect(page.locator('[data-history-key="movie:157336"]')).toHaveCount(0);
 await expect(page.locator('#library-page-content')).toContainText('Breaking Bad');
});

test('one-handed player keeps the rocker beside full-width playback controls',async({page})=>{
 await open(page,{delivery:{mbps:19.8,bytes:15000000,retries:0}});
 const box=async id=>page.locator('#cast-'+id).boundingBox();
 await expect(page.locator('.player-deck #cast-toggle')).toBeVisible();
 for(const width of [390,320]){
  await page.setViewportSize({width,height:width===390?844:640});
  const [up,down,toggle,back,forward]=await Promise.all(['volume-up','volume-down','toggle','rewind','forward'].map(box));
  expect(up.y).toBeLessThan(down.y);
  expect(up.x+up.width).toBeLessThan(toggle.x);
  expect(toggle.width).toBeGreaterThanOrEqual(back.width+forward.width);
  expect(toggle.y+toggle.height).toBeLessThan(back.y);
  expect(forward.x+forward.width).toBeLessThanOrEqual(width);
  await expect(page.locator('.player-tools #cast-stop')).toBeInViewport({ratio:1});
  const rows=page.locator('.cast-playing .cinema-rows');
  await expect(rows.locator('#cast-server-picker')).toHaveAccessibleName('Playback server');
  await expect(rows.locator('#cast-browse')).toBeVisible();
  const heights=await rows.locator('.delivery>summary,#cast-server-picker,#cast-browse').evaluateAll(items=>items.map(el=>el.offsetHeight));
  expect(heights).toHaveLength(3);
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(48);
  expect(await rows.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  const stats=await page.locator('.cast-playing .delivery').boundingBox();
  expect(stats.y).toBeGreaterThan(forward.y+forward.height);
 }
});
test('buffer updates share the device line and keep controls stationary',async({page})=>{
 const cast={};
 await open(page,cast);
 const state=page.locator('.player-state');
 const coords=()=>page.evaluate(()=>['cast-seek','cast-toggle','cast-volume-up','cast-subtitle-tools','cast-browse'].map(id=>{let top=0;for(let el=document.getElementById(id);el;el=el.offsetParent)top+=el.offsetTop;return top;}));
 for(const width of [390,320]){
  await page.setViewportSize({width,height:width===390?844:640});
  await expect(state.locator('#cast-player-device')).toBeVisible();
  await page.evaluate(()=>document.fonts.ready);
  await expect.poll(()=>page.locator('#sheet').evaluate(el=>parseFloat(el.style.getPropertyValue('--sheet-height')))).toBe(page.viewportSize().height);
  const rows=page.locator('.cast-playing .cinema-rows');
  await expect(rows).not.toBeInViewport();
  const baseline=await coords();
  for(const ahead of [2,14]){
   Object.assign(cast,{state:'paused',message:'Buffering videoÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦',refill:{ahead,target:20}});
   await page.evaluate(()=>poll());
   await expect(state.locator('#refill-time')).toHaveText(ahead+'s / 20s');
   await expect(state.locator('#cast-player-device')).toBeHidden();
   await expect(state.locator('progress')).toBeHidden();
   const spinner=state.locator('#cast-status.cast-loading');
   await expect(spinner).toBeVisible();
   expect(await spinner.evaluate(el=>getComputedStyle(el,'::before').display)).not.toBe('none');
   await expect(rows).not.toBeInViewport();
   expect(await state.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
   expect(await coords()).toEqual(baseline);
  }
  for(const next of ['paused','playing']){
   Object.assign(cast,{state:next,message:'',refill:null});
   await page.evaluate(()=>poll());
   await expect(state.locator('#cast-refill')).toBeHidden();
   await expect(state.locator('#cast-status')).not.toHaveClass(/cast-loading/);
   await expect(state.locator('#cast-status')).toHaveText(next==='paused'?'Paused':'Playing');
   expect(await coords()).toEqual(baseline);
  }
  await rows.scrollIntoViewIfNeeded();
  await expect(rows).toBeInViewport();
  await page.locator('#sheet-body').evaluate(el=>el.scrollTop=0);
 }
});

for(const playing of [false,true])test('Discover fits the poster row '+(playing?'with':'without')+' the mini player',async({page})=>{
 const popular=Array.from({length:12},(_,i)=>({...movie,id:String(157336+i)}));
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular}}));
 await open(page,playing?{}:null);
 if(playing)await page.locator('#cast-browse').click();
 await expect(page.locator('.pick-rail button')).toHaveCount(12);
 await expect(page.locator('#cinema-mini')).toBeVisible({visible:playing});
 await page.evaluate(()=>document.fonts.ready);
 for(const [width,height] of [[390,844],[430,932],[320,640],[320,568]]){
  await page.setViewportSize({width,height});
  await expect.poll(()=>page.locator('#sheet').evaluate(el=>parseFloat(el.style.getPropertyValue('--sheet-height')))).toBe(height);
  await expect.poll(()=>page.locator('#sheet-body').evaluate(el=>el.scrollHeight-el.clientHeight)).toBe(0);
  const rail=page.locator('.pick-rail');
  const bounds=await rail.boundingBox(),footer=await page.locator(playing?'#cinema-mini':'#movie-library-nav').boundingBox();
  expect(bounds.y+bounds.height).toBeLessThanOrEqual(footer.y);
  expect(await rail.evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(true);
 }
});

for(const playing of [true,false])test('Cinema keeps short views above the footer '+(playing?'with':'without')+' playback',async({page,request})=>{
 await request.get('/__test/history');
 const popular=Array.from({length:12},(_,i)=>({...movie,id:String(157336+i),title:i?'Movie '+i:'Dune: Part Two',rating:{source:'tmdb',value:8.5,votes:88},genres:[878]}));
 await page.route('**/api/catalog/browse',r=>r.fulfill({json:{popular,page:1,more:false}}));
 await open(page,playing?{}:null);
 if(playing)await page.locator('#cast-browse').click();
 const body=page.locator('#sheet-body');
 for(const id of ['mine','history','find','discover']){
  // Search has no tab bar. Leave it before changing tabs.
  if(id==='discover')await page.locator('#cinema-back').click();
  await page.locator(id==='find'?'#cinema-find':'#movie-view-'+id).click();
  if(id==='discover'){
   await page.locator('[data-service=netflix]').click();
   await expect(page.locator('#browse-grid')).toBeVisible();
  }
  for(const [width,height] of [[390,844],[320,640],[375,720],[320,568]]){
   await page.setViewportSize({width,height});
   await expect.poll(()=>page.locator('#sheet').evaluate(el=>parseFloat(el.style.getPropertyValue('--sheet-height')))).toBe(height);
  await expect.poll(()=>body.evaluate(el=>el.scrollHeight-el.clientHeight),{message:id+' at '+width}).toBe(0);
   if(id==='discover'){
    await expect(page.locator('.service-heading,#service-region,#service-picker')).toHaveCount(0);
    await expect(page.locator('[data-service=netflix]')).toBeInViewport();
    const button=await page.locator('#browse-grid').boundingBox();
    const footer=await page.locator(playing?'#cinema-mini':'#movie-library-nav').boundingBox();
    expect(button.y+button.height).toBeLessThanOrEqual(footer.y);
    await expect(page.locator('.compact .spot-play')).toHaveAccessibleName(/Play|Resume/);
   }
  }
 }
 await page.locator('#browse-grid').click();
 await expect(page.locator('.database-grid.expanded')).toBeVisible();
 await expect.poll(()=>body.evaluate(el=>el.scrollHeight-el.clientHeight)).toBeGreaterThan(0);
 await body.evaluate(el=>el.scrollTop=el.scrollHeight);
 await expect.poll(()=>body.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
});

test('Discover fades through the status area without moving controls under the clock',async({page})=>{
 // Desktop engines expose zero insets. Exercise a notched phone's layout.
 await page.route('**/style.css*',async route=>{
  const response=await route.fetch();
  const body=(await response.text()).replace(/env\(safe-area-inset-top[^)]*\)/g,'47px').replace(/env\(safe-area-inset-bottom[^)]*\)/g,'34px');
  await route.fulfill({response,body});
 });
 await page.setViewportSize({width:390,height:844});
 await open(page,null);
 const art=page.locator('.spotlight .screen-art').first();
 await expect(art).toBeVisible();
 await expect.poll(()=>art.evaluate(el=>el.getBoundingClientRect().top)).toBe(0);
 expect(await page.locator('#sheet').evaluate(el=>getComputedStyle(el,'::before').backgroundColor)).toBe('rgba(0, 0, 0, 0)');
 expect((await page.locator('.sheet-top').boundingBox()).y).toBe(0);
 expect((await page.locator('#cinema-find').boundingBox()).y).toBeGreaterThanOrEqual(47);
 await expect.poll(()=>page.locator('#sheet-body').evaluate(el=>el.scrollHeight-el.clientHeight)).toBe(0);
});

for(const player of [true,false])test('iPhone Home Screen blends the status edge on '+(player?'Now Playing':'Discover, Services and title preview'),async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
 await page.setViewportSize({width:390,height:844});
 await open(page,player?{}:null);
 const verify=async selector=>{
  const surface=page.locator(selector);
  await expect.poll(()=>surface.evaluate(el=>getComputedStyle(el,'::before').backgroundImage)).toContain('rgb(18, 18, 18)');
  expect(await surface.evaluate(el=>getComputedStyle(el,'::before').pointerEvents)).toBe('none');
 };
 if(player){
  await expect(page.locator('#cast-toggle')).toBeVisible();
  await verify('.sheet-top');
 }else{
  await expect(page.locator('.spot-title')).toBeVisible();
  await verify('.sheet-top');
  await page.locator('#movie-view-discover').click();
  await verify('.sheet-panel');
  await page.locator('#movie-view-browse').click();
  await page.locator('.spotlight:not(.compact) .spot-title').click();
  await expect(page.locator('.movie-preview')).toBeVisible();
  await verify('.sheet-top');
 }
});

test('Auto 4K preference survives reload and is sent when starting a movie',async({page})=>{
 await open(page,null);
 await page.locator('.spot-title').click();
 await page.locator('.play-options summary').click();
 await page.locator('#movie-preview-quality-picker').click();
 await page.getByRole('option',{name:/Auto up to 4K/}).click();
 await expect(page.locator('#movie-preview-quality')).toHaveValue('auto2160');
 await page.reload();await page.locator('#play-on-tv').click();
 await page.locator('.spot-title').click();
 await expect(page.locator('#movie-preview-quality')).toHaveValue('auto2160');
 const start=page.waitForRequest('**/api/cast/start');
 await page.locator('#movie-play').click();
 expect((await start).postDataJSON().quality).toBe('auto2160');
});
test('Now Playing shows Auto 4K and fixed 4K for a compatible stream',async({page})=>{
 await open(page,{qualityMode:'auto',autoCeiling:2160,autoOptions:[1080,2160],qualities:[720,1080,2160]});
 await expect(page.locator('#cast-quality')).toHaveValue('auto2160');
 await page.setViewportSize({width:320,height:640});
 await expect(page.locator('#cast-quality-picker')).toHaveAttribute('data-value','auto2160');
 await expect.poll(()=>page.locator('#cast-quality-picker .picker-value').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await page.locator('#cast-quality-picker').click();
 await expect(page.getByRole('option',{name:/Auto up to 4K/})).toBeVisible();
 await expect(page.getByRole('option',{name:'2160p 4K'})).toBeVisible();
});
test('Now Playing artwork stays pinned while the transport scrolls',async({page})=>{
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}}));
 await open(page,{});
 const img=page.locator('#cast-player-art img:not(.poster-fallback)');
 await expect(img).toBeVisible();
 const position=()=>page.evaluate(()=>[document.querySelector('#cast-player-art img'),document.querySelector('#cast-title')].map(x=>x.getBoundingClientRect().top));
 const [art,title]=await position();
 await page.locator('#sheet-body').evaluate(el=>el.scrollTop=80);
 await expect.poll(async()=>title-(await position())[1]).toBeGreaterThan(40);
 expect((await position())[0]).toBeCloseTo(art,0);
});
test('switch away from laptop while saved TV reconnects',async({page})=>{
 await page.goto('/#access='+'a'.repeat(64));
 await page.waitForFunction(()=>!!snapshot?.profile);
 await page.evaluate(()=>{destination={id:'old',name:'Laptop'};snapshot.state='reconnecting';snapshot.paired=true;snapshot.cast={state:'stopped',screen:destination};render();});
 await page.tap('#edit-tv');await page.tap('#saved-tv');
 await expect.poll(()=>page.evaluate(()=>destination)).toBeNull();
});
test('Home Screen excludes space already reserved by iOS across Remote and Cinema',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(navigator,'standalone',{value:true});
  Object.defineProperties(screen,{width:{value:390},height:{value:844}});
 });
 await page.route('**/style.css',async r=>{
  const response=await r.fetch();
  await r.fulfill({response,body:(await response.text()).replace(/env\(safe-area-inset-bottom[^)]*\)/g,'34px').replace(/env\(safe-area-inset-top[^)]*\)/g,'44px')});
 });
 await page.setViewportSize({width:390,height:810});
 await open(page);
 const padding=()=>page.locator('.shell').evaluate(el=>getComputedStyle(el).paddingBottom);
 await expect.poll(padding).toBe('20px');
 const gap=()=>page.locator('#movie-view-discover').evaluate(el=>Math.round(innerHeight-el.getBoundingClientRect().bottom));
 await expect.poll(gap).toBe(5);
 await page.setViewportSize({width:390,height:844});
 await expect.poll(padding).toBe('54px');
 await expect.poll(gap).toBe(29);
});
test('a system status bar above the app preserves the home indicator inset',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(navigator,'standalone',{value:true});
  Object.defineProperties(screen,{width:{value:390},height:{value:844}});
 });
 await page.route('**/style.css',async r=>{
  const response=await r.fetch();
  await r.fulfill({response,body:(await response.text()).replace(/env\(safe-area-inset-bottom[^)]*\)/g,'34px').replace(/env\(safe-area-inset-top[^)]*\)/g,'0px')});
 });
 await page.setViewportSize({width:390,height:800});
 await page.goto('/#access='+'a'.repeat(64));
 await expect(page.locator('.shell')).toHaveCSS('padding-bottom','54px');
 await page.getByRole('button',{name:'Remote settings'}).click();
 await page.locator('#about-remote').click();
 await page.locator('#display-check summary').click();
 await expect(page.locator('#display-check output')).toContainText('CSS height 800 · Sheet 800');
 await expect(page.locator('#display-check output')).toContainText('Bottom adjustment 0px');
 const edge=()=>page.locator('#sheet').evaluate(el=>getComputedStyle(el,'::after').borderBottomWidth);
 await expect.poll(edge).toBe('3px');
 await page.locator('#display-check summary').click();
 await expect.poll(edge).toBe('0px');
 await page.keyboard.press('Escape');
 await expect(page.locator('#sheet')).not.toBeVisible();
});
test('Home Screen tabs reserve one bottom inset across Cinema',async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
 await page.route('**/style.css',async r=>{
  const response=await r.fetch();
  await r.fulfill({response,body:(await response.text()).replace(/env\(safe-area-inset-bottom[^)]*\)/g,'34px')});
 });
 await page.setViewportSize({width:390,height:844});
 await open(page);
 for(const id of ['mine','history','discover','browse']){
  const tab=page.locator('#movie-view-'+id);
  await tab.click();
  await expect(tab).toHaveAttribute('aria-current','page');
  await expect.poll(()=>tab.evaluate(el=>Math.round(innerHeight-el.getBoundingClientRect().bottom))).toBe(29);
  expect((await tab.boundingBox()).height).toBeGreaterThanOrEqual(44);
 }
});
test('router handoff retains the selected laptop through temporary unavailability',async({page})=>{
 await page.goto('/#access='+'a'.repeat(64));
 await page.waitForFunction(()=>!!snapshot?.profile);
 const data=await page.evaluate(()=>snapshot);
 const laptop={id:'computer',name:'Office laptop'};
 data.screens=[laptop];
 data.installation={localName:'switkobo.local'};
 let offline=false;
 await page.route('**/api/state',r=>offline?
   r.fulfill({status:503,json:{error:'Waiting for the playback screen to reconnect.'}}):
   r.fulfill({json:data}));
 await page.evaluate(target=>selectScreen(target,false),laptop);
 offline=true;
 await page.evaluate(()=>resumePolling());
 await expect(page.locator('#connection-label')).toHaveText('Reconnecting…');
 await expect(page.locator('#tv-name')).toHaveText(laptop.name);
 offline=false;
 await page.evaluate(()=>resumePolling());
 await expect(page.locator('#connection-label')).toHaveText('Ready for Cinema');
 await expect(page.locator('#tv-name')).toHaveText(laptop.name);
 await page.tap('#edit-tv');await page.tap('#link-laptop');
 const origin=new URL(page.url());
 await expect(page.locator('#pair-form .help')).toContainText(origin.origin+'/receiver');
 origin.hostname='switkobo.local';
 await expect(page.locator('#pair-form strong')).toHaveText(origin.origin+'/receiver');
});
test('offline TV volume and direction controls target a playing browser only',async({page})=>{
 await page.goto('/#access='+'a'.repeat(64));await page.waitForFunction(()=>!!snapshot?.profile);
 const calls=[];
 const data=await page.evaluate(()=>snapshot);
 data.state='reconnecting';data.cast={state:'playing',id:'abc',position:10,duration:400,screen:{name:'Laptop',id:'target'},subtitles:[]};
 await page.route(/\/api\/(state|screen\/volume|cast\/control)$/,async r=>{
  if(r.request().method()==='POST')calls.push(r.request().postDataJSON());
  await r.fulfill({json:data});
 });
 await page.evaluate(screen=>selectScreen(screen),data.cast.screen);
 await expect(page.locator('#tv-name')).toHaveText('Laptop');
 await expect(page.locator('#dpad .select')).toHaveAccessibleName('Play or pause');
 await expect(page.locator('#touchpad span')).toHaveText('Tap to play or pause');
 await page.tap('.volume-rocker [data-key=VOLUP]',{timeout:2500});
 await expect.poll(()=>calls.some(x=>x.key==='VOLUP'&&x.id==='abc')).toBe(true);
 await page.tap('.mute',{timeout:2500});
 await expect.poll(()=>calls.some(x=>x.key==='MUTE')).toBe(true);
 await page.tap('#mode-touchpad');await page.tap('#touchpad');
 await expect.poll(()=>calls.some(x=>x.action==='pause')).toBe(true);
 data.cast={state:'idle'};
 await page.evaluate(()=>selectScreen(null));
 await expect(page.locator('#touchpad span')).toHaveText('Tap to select');
 await page.tap('#mode-buttons');
 await expect(page.locator('#dpad .select')).toHaveAccessibleName('Select');
});

test('a laptop works without a saved TV and idle controls stay inactive',async({page})=>{
 await page.goto('/#access='+'a'.repeat(64));
 await page.waitForFunction(()=>!!snapshot?.profile);
 const data=await page.evaluate(()=>snapshot);
 const screen={id:'computer',name:'Office laptop'};
 data.catalog.tmdb={region:'NG'};
 Object.assign(data,{profile:null,paired:false,state:'idle',cast:{state:'idle'},screens:[screen]});
 await page.route('**/api/state',r=>r.fulfill({json:data}));
 await page.evaluate(target=>selectScreen(target),screen);
 await expect(page.locator('#tv-name')).toBeVisible();
 await expect(page.locator('#tv-name')).toHaveText(screen.name);
 await expect(page.locator('#more')).toBeDisabled();
 await expect(page.locator('#status-icon')).toHaveAttribute('src','/icons/wifi.svg');
 await expect(page.locator('#settings-connection')).toHaveText('Not connected');
 await page.locator('#play-on-tv').click();
 await page.locator('#cinema-find').click();
 await page.locator('#catalog-paste').click();
 await expect(page.locator('#cast-start')).toHaveText('Play on laptop');
});
test('laptop applies volume and mute independently of transport revisions',async({page})=>{
 const state={paired:true,rev:5,url:null,volume:1,muted:false,paused:true};
 await page.route('**/api/screen/register',r=>r.fulfill({json:{id:'laptop',secret:'fixture'}}));
 await page.route('**/api/screen/sync',r=>r.fulfill({json:state}));
 await page.goto('/receiver');
 const video=page.locator('#receiver video');
 await expect(page.locator('#receiver h1')).toHaveText('Ready to play');
 state.volume=.55;
 await expect.poll(()=>video.evaluate(v=>Math.round(v.volume*100))).toBe(55);
 state.muted=true;
 await expect(video).toHaveJSProperty('muted',true);
 state.volume=.6;state.muted=false;
 await expect(video).toHaveJSProperty('muted',false);
 await expect.poll(()=>video.evaluate(v=>Math.round(v.volume*100))).toBe(60);
 await expect(video).toHaveJSProperty('paused',true);
});

test('Playback screen is absent from Discover and the title preview',async({page})=>{
 await open(page,null);
 await expect(page.locator('.spot-play')).toBeVisible();
 await expect(page.locator('.cinema-output')).toHaveCount(0);
 await page.locator('.spot-title').click();
 await expect(page.locator('#movie-play')).toBeVisible();
 await expect(page.locator('.cinema-output')).toHaveCount(0);
});

test('Now Playing fits five mobile controls with long subtitle and device names',async({page})=>{
 const cast={autoOptions:[1080],autoCeiling:1080,qualities:[720,1080],subtitles:[{id:'en',label:'English (United Kingdom)'}]};
 await open(page,cast,[{id:'computer',name:'Living room laptop'}]);
 const tools=page.locator('.player-tools'),picker=tools.getByRole('combobox',{name:'Playback screen'});
 await expect(picker).toBeVisible();
 await expect(tools.locator('#cast-subtitle-tools')).toHaveAccessibleName('Subtitles, English (United Kingdom)');
 await expect(tools.locator('#cast-subtitle-tools span')).toHaveText('English');
 await page.evaluate(()=>document.fonts.ready);
 for(const [width,height] of [[320,640],[360,740],[390,844],[430,932]]){
  await page.setViewportSize({width,height});
  await expect(picker).toBeInViewport({ratio:1});
  const buttons=tools.locator('button:visible');
  await expect(buttons).toHaveCount(5);
  const bounds=await buttons.evaluateAll(nodes=>nodes.map(b=>{
   const {left,right,top,width,height}=b.getBoundingClientRect();
   return {left,right,top,width,height};
  }));
  expect(await picker.boundingBox()).toMatchObject({x:bounds[3].left});
  for(const [i,b] of bounds.entries()){
   expect(b.width).toBeGreaterThanOrEqual(44);
   expect(b.height).toBeGreaterThanOrEqual(44);
   expect(b.top).toBeCloseTo(bounds[0].top,0);
   expect(b.left).toBeGreaterThanOrEqual(i?bounds[i-1].right:0);
   expect(b.right).toBeLessThanOrEqual(width);
  }
 }
});

test('Now Playing moves the current session and keeps the original screen on rejection',async({page})=>{
 const changes=[],cast={state:'playing'};
 await page.route('**/api/screen/move',r=>{
  changes.push([r.request().headers()['x-playback-screen'],r.request().postDataJSON()]);
  if(changes.length===1)return r.fulfill({status:409,json:{error:'That screen is already playing a video.'}});
  cast.screen=changes.length===2?{id:'computer',name:'Laptop 102'}:null;
  return r.fulfill({json:{}});
 });
 await open(page,cast,[{id:'computer',name:'Laptop 102'}]);
 const picker=page.getByRole('combobox',{name:'Playback screen'});
 for(let i=1;i<=2;i++){
  await picker.tap();
  await page.getByRole('option',{name:'Laptop 102'}).tap();
  await expect.poll(()=>changes.length).toBe(i);
  await expect(picker).toBeEnabled();
  await expect(picker).toHaveAccessibleDescription(i===1?/Samsung/:/Laptop 102/);
 }
 await expect(page.locator('#cast-mute')).toHaveAccessibleName('Mute or unmute Laptop 102');
 await picker.tap();
 await page.getByRole('option',{name:/Samsung/}).tap();
 await expect(page.locator('#cast-mute')).toHaveAccessibleName('Mute or unmute TV');
 await expect(picker).toHaveAccessibleDescription(/Samsung/);
 expect(changes).toEqual([['tv',{id:'test-session',screen:'computer'}],['tv',{id:'test-session',screen:'computer'}],['computer',{id:'test-session'}]]);
});

test('Cinema header accepts flicks and slow pulls but ignores taps and diagonal drags',async({page})=>{
 await open(page,null);
 const sheet=page.locator('#sheet'),header=page.locator('.sheet-top');
 await expect(page.locator('#cinema-handle')).toHaveCount(0);
 await header.tap();
 await expect(sheet).toBeVisible();
 const drag=async(el,dx,dy,slow=false)=>{
  const box=await el.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x+dx,y+dy);
  if(slow)await page.waitForTimeout(220);
  await page.mouse.up();
 };
 await drag(header,0,32,true);
 await expect(sheet).toBeVisible();
 await drag(header,65,56);
 await expect(sheet).toBeVisible();
 await page.locator('#cinema-find').tap();
 await expect(page.locator('#movie-search')).toBeVisible();
 await drag(header,0,52,true);
 await expect(sheet).toBeHidden();
 await page.locator('#play-on-tv').click();
 await page.emulateMedia({reducedMotion:'reduce'});
 await drag(header,0,40);
 await expect(sheet).toBeHidden();
});

test('Now Playing feedback floats without moving the artwork or controls',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 await open(page,{});
 await expect(page.locator('.player-tools #cast-stop')).toBeVisible();
 await page.evaluate(()=>document.fonts.ready);
 const notice=page.locator('#sheet-notice');
 const positions=()=>page.locator('.sheet-top,#cast-player-art,#cast-toggle,.player-tools').evaluateAll(elements=>elements.map(el=>el.getBoundingClientRect().toJSON()));
 const before=await positions();
 await page.evaluate(()=>notify('Selected Laptop 102'));
 await expect(notice).toBeInViewport({ratio:1});
 expect(await positions()).toEqual(before);
 await page.evaluate(()=>notify('That screen is already playing a video. Choose a different screen.',{error:true}));
 await expect(notice).toBeInViewport({ratio:1});
 expect(await positions()).toEqual(before);
 await page.locator('#dismiss-sheet-notice').tap();
 await expect(notice).toBeHidden();
 expect(await positions()).toEqual(before);
});

async function artworkFixture(page){
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}}));
}
async function checkPinned(page,selector){
 const img=page.locator(selector+' .title-art-anchor img:not(.poster-fallback)').first();
 await expect(img).toBeVisible();
 const body=page.locator('#sheet-body');
 // Simulate extra rows on pages that fit entirely at the test viewport.
 await body.evaluate(el=>{
  el.scrollTop=0;
  if(el.scrollHeight-el.clientHeight<90){
   const extra=document.createElement('div');
   extra.id='extra-rows';extra.style.cssText='min-height:100vh;flex:none';
   el.append(extra);
  }
 });
 const pos=()=>img.evaluate(el=>[el.getBoundingClientRect().top,el.parentElement.parentElement.getBoundingClientRect().top,el.getBoundingClientRect().height]);
 const [top,frame,height]=await pos();
 expect(height,selector).toBeGreaterThan(80);
 await body.evaluate(el=>el.scrollTop=72);
 await expect.poll(async()=>frame-(await pos())[1],{message:selector+' content scroll'}).toBeGreaterThan(55);
 expect((await pos())[0],selector+' artwork').toBeCloseTo(top,0);
 await body.evaluate(el=>{el.scrollTop=0;el.querySelector('#extra-rows')?.remove();});
}
test('subtitle artwork stays pinned across tracks, timing, search and preferences',async({page})=>{
 await artworkFixture(page);
 await open(page,{subtitles:Array.from({length:18},(_,i)=>({label:'Track '+i,id:i?String(i):'en'}))});
 await page.locator('#cast-subtitle-tools').click();
 await checkPinned(page,'.caption-art');
 await page.locator('#open-timing').click();
 await checkPinned(page,'.caption-art');
 await page.locator('#cinema-back').click();
 await page.locator('#subtitle-find').click();
 await checkPinned(page,'.caption-art');
 await page.locator('#subtitle-search-settings').click();
 await checkPinned(page,'.preferences-art');
});
test('hero artwork stays pinned on Discover, title and link screens',async({page})=>{
 await artworkFixture(page);await open(page);
 await checkPinned(page,'.spotlight');
 await page.locator('.spot-title').click();
 await checkPinned(page,'.movie-preview');
 await page.locator('#cinema-back').click();
 await page.locator('#cinema-find').click();await page.locator('#catalog-paste').click();
 await checkPinned(page,'.video-backdrop');
});
test('hero artwork stays pinned on opening and replacement screens',async({page})=>{
 await artworkFixture(page);
 const cast={state:'buffering',message:'Preparing video',bufferAhead:12};
 await open(page,cast);
 await checkPinned(page,'#cast-opening');
 cast.state='playing';cast.message='';
 await page.locator('#cast-browse').click();await page.locator('.spot-title').click();await page.locator('#movie-play').click();
 await checkPinned(page,'.switch-art');
});

test('replacement identifies the selected browser even with a TV paired',async({page})=>{
 const screen={id:'computer',name:'Office laptop'};
 await open(page,{screen},[screen]);
 await page.evaluate(target=>selectScreen(target,false),screen);
 await page.locator('#cast-browse').click();
 await page.locator('.spot-title').click();
 await expect(page.locator('#movie-play')).toHaveText('Play on laptop');
 await page.locator('#movie-play').click();
 await expect(page.locator('.catalog-replace-copy')).toContainText('Office laptop');
});
test('episode guide keeps one primary action and promotes the next episode on completion',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 const show={...movie,type:'tv',title:'Beast Games',id:'1396',season:3,episode:4};
 const cast={artwork:show,subtitleMedia:show,title:show.title};
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{seasons:[{number:3}]}}));
 await page.route('**/api/catalog/episodes',r=>r.fulfill({json:{episodes:[{number:4,title:'The Golden Games'},{number:5,title:'Worlds Collide'}]}}));
 await open(page,cast);
 await page.locator('#cast-guide').click();
 await expect(page.locator('#guide-next')).toBeVisible();
 await page.evaluate(media=>{
   libraryUI.entries=[{media,key:'tv:1396:3:4',position:3360,duration:3600}];
   guide.signature=null;renderEpisodes();
 },show);
 const primary=page.locator('.episode-feature .primary'),next=page.locator('#guide-next');
 await expect(primary).toHaveText(/Resume.*4 min left/);
 await expect(next).toContainText('Worlds Collide');
 await expect(next).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
 for(const width of [390,320]){
   await page.setViewportSize({width,height:700});
   const box=await next.boundingBox();
   expect(box.height).toBeGreaterThanOrEqual(44);
   expect(box.x+box.width).toBeLessThanOrEqual(width);
   expect(await next.evaluate(b=>b.scrollWidth<=b.clientWidth)).toBe(true);
 }
 cast.state='ended';
 await page.evaluate(()=>{snapshot.cast.state='ended';renderEpisodes();});
 await expect(primary).toHaveCount(1);
 await expect(primary).toHaveText('Play next episode');
 await expect(page.locator('.episode-feature p')).toContainText('Worlds Collide');
 await expect(page.locator('#episode-feature-play')).toHaveCount(0);
});
test('episode guide artwork stays pinned while browsing the season',async({page})=>{
 await artworkFixture(page);
 const show={...movie,type:'tv',title:'Breaking Bad',id:'1396',season:1,episode:1};
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{seasons:[{number:1}]}}));
 await page.route('**/api/catalog/episodes',r=>r.fulfill({json:{episodes:Array.from({length:10},(_,i)=>({number:i+1,title:'Episode '+(i+1)}))}}));
 await open(page,{artwork:show,subtitleMedia:show,title:show.title});
 await page.locator('#cast-guide').click();
 await expect(page.locator('#episode-feature-play')).toBeVisible();
 await checkPinned(page,'.episode-feature');
});
