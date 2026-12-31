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
async function open(page,cast){
 let base;
 await page.route('**/api/state',async r=>{
  base??=await(await r.fetch()).json();
  const data={...base};
  data.catalog.tmdb={region:'NG'};data.subtitles={...data.subtitles,configured:true,managed:true,language:'en'};
  if(cast)data.cast={id:'test-session',state:'playing',position:300,duration:10140,title:movie.title,quality:720,provider:'movy',artwork:movie,subtitleMedia:movie,subtitles:[{id:'en',label:'English'}],subtitle:'en',qualityMode:'auto',qualities:[360,720],...cast};
  await r.fulfill({json:data});
 });
 await page.goto('/#access='+'a'.repeat(64));await page.locator('#play-on-tv').click();
}
test('quick add and usage keep the narrow viewport and real periods',async({page})=>{
 const total={bytes:2000000000,reads:5,ms:60000,discarded:1800,retryBytes:1000,retries:2,failed:1};
 await page.route('**/api/usage?*',r=>r.fulfill({json:{periods:[{id:'2026-10-02',bytes:total.bytes},{id:'2026-10-01',bytes:100}],selected:'2026-10-02',since:'2026-10-01',total,servers:{movy:total},warning:''}}));
 await open(page);
 await page.locator('#cinema-find').click();await page.locator('#catalog-paste').click();
 await expect(page.locator('.video-tray #movie-link')).toBeEditable();
 await expect(page.locator('#open-device-video')).toBeVisible();
 await expect(page.locator('.video-backdrop .screen-art')).toHaveCount(0);
 await page.locator('#movie-link').fill('https://example.org/movie.mp4');
 await expect(page.locator('#movie-link')).toHaveValue('https://example.org/movie.mp4');
 await page.locator('#cinema-back').click();await page.locator('#viewer-picker').click();await page.locator('#profile-usage').click();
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
 const cast={state:'buffering',message:'Preparing video…',bufferAhead:12};
 await open(page,cast);
 await expect(page.locator('#opening-details summary')).toContainText('Preparing video');
 await expect(page.locator('#opening-steps')).toBeHidden();
 await page.locator('#opening-details summary').click();
 await expect(page.locator('#opening-steps')).toBeVisible();
 await expect(page.locator('#opening-steps')).toContainText('12s buffered');
 await page.locator('#opening-details summary').click();
 Object.assign(cast,{state:'paused',refill:{ahead:13,target:20},message:'Buffering video…'});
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
  const stats=await page.locator('.cast-playing .delivery').boundingBox();
  expect(stats.y).toBeGreaterThan(forward.y+forward.height);
 }
});
