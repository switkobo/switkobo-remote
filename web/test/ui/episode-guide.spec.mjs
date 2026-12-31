import {test,expect} from '@playwright/test';
import {choose} from './picker-helpers.mjs';
test.use({serviceWorkers:'block'});
test.beforeEach(async({page,request})=>{
 await request.get('/__test/reset');await page.goto('/#access='+'a'.repeat(64));
 await page.locator('#play-on-tv:enabled').click();
});
async function play(page,episode=1){
 await choose(page,'Search in','aether');await choose(page,'Show','tv');
 await page.getByLabel('Title',{exact:true}).fill('Breaking Bad');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-tv-1396').click();
 await expect(page.locator('#movie-episode-picker')).toBeEnabled();
 await choose(page,'Play using','aether');
 if(episode!==1)await choose(page,'Episode',String(episode));
 await page.locator('#movie-play').click();await expect(page.locator('#cast-next')).toBeVisible();
}
test('Next episode preserves series and source and asks before stopping',async({page,request})=>{
 await play(page);await page.locator('#cast-next').click();
 await expect(page.locator('#movie-replace')).toBeVisible();
 expect(await(await request.get('/__test/commands')).json()).toEqual([]);
 const started=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'));
 await page.locator('#movie-replace').click();
 expect((await started).postDataJSON().url).toBe('https://aether.st/media/tmdb-tv-1396-breaking-bad/3572/62086');
 await expect(page.locator('#cast-player-meta')).toContainText('Season 1, Episode 2');
});
test('a reopened episode guide switches seasons and returns without TV commands',async({page,request})=>{
 await play(page);await page.reload();await page.locator('#play-on-tv:enabled').click();
 await page.locator('#cast-guide').click();await expect(page.locator('#episode-row-1')).toContainText('Now playing');
 await page.locator('#guide-season-2').click();await expect(page.locator('#episode-row-2')).toContainText('Grilled');
 await page.locator('#cinema-back').click();await expect(page.locator('#cast-next')).toBeVisible();
 expect(await(await request.get('/__test/commands')).json()).toEqual([]);
});
test('finishing a season offers the first episode of the next season without autoplay',async({page,request})=>{
 await play(page,2);await request.get('/__test/end-episode');
 await expect(page.locator('#guide-next')).toContainText('S2 E1');
 expect((await(await request.get('/__test/starts')).json()).length).toBe(1);
 const started=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'));
 await page.locator('#guide-next').click();
 expect((await started).postDataJSON().url).toBe('https://aether.st/media/tmdb-tv-1396-breaking-bad/3573/972873');
});
test('browse another episode in a compact layout',async({page,request})=>{
 await page.setViewportSize({width:320,height:640});await play(page);await page.locator('#cast-guide').click();
 await page.locator('#guide-season-2').click();await expect(page.locator('#episode-row-2')).toContainText('Grilled');
 expect(await page.locator('#sheet-body').evaluate(b=>b.scrollWidth<=b.clientWidth+1)).toBe(true);
 await page.locator('#episode-row-2').click();await expect(page.locator('#movie-replace')).toBeVisible();
 await page.locator('#movie-keep').click();await expect(page.locator('#cast-player-meta')).toContainText('Season 1, Episode 1');
});
test('preview guide updates the selected episode without touching playback',async({page,request})=>{
 await choose(page,'Show','tv');await page.getByLabel('Title',{exact:true}).fill('Breaking Bad');
 await page.locator('#movie-search-submit').click();await page.locator('#movie-result-tv-1396').click();
 await page.locator('#preview-episodes').click();await page.locator('#guide-season-2').click();
 await page.locator('#episode-row-2').click();await expect(page.locator('#movie-season')).toHaveValue('2');
 await expect(page.locator('#movie-episode')).toHaveValue('2');
 expect(await(await request.get('/__test/starts')).json()).toEqual([]);
});
test('saved series can browse other episodes after reopening from history',async({page,request})=>{
 await request.get('/__test/history');await page.reload();await page.locator('#play-on-tv:enabled').click();
 await page.locator('#continue-watching [data-history-key="tv:1396:2:2"]').click();
 await expect(page.locator('#saved-guide')).toBeVisible();await expect(page.locator('#episode-row-2')).toContainText('Grilled');
 await expect(page.locator('#guide-next')).toHaveCount(0);
 await page.locator('#guide-season-1').click();await expect(page.locator('#episode-row-1')).toContainText('Pilot');
 await page.locator('#episode-row-1').click();await expect(page.locator('#movie-episode')).toHaveValue('1');
 expect(await(await request.get('/__test/starts')).json()).toEqual([]);
});
test('a late season result cannot overwrite a more recent selection',async({page})=>{
 await play(page);
 let unblock,started;
 const first=new Promise(r=>started=r),hold=new Promise(r=>unblock=r);
 await page.route('**/api/catalog/episodes',async route=>{
  if(route.request().postDataJSON().season===2){started();await hold;}
  await route.continue();
 });
 await page.locator('#cast-guide').click();await page.locator('#guide-season-2').click();await first;
 await page.locator('#guide-season-1').click();unblock();await expect(page.locator('#episode-row-1')).toContainText('Pilot');
 await expect(page.locator('#guide-season-1')).toHaveAttribute('aria-pressed','true');
});

async function seedSeries(page,request){
 await request.get('/__test/history');
 await page.route('**/api/library',async route=>{
  const response=await route.fetch(),data=await response.json();
  const show=data.entries.find(e=>e.media.type==='tv');
  data.entries.push({...show,key:'tv:1396:2:1',position:75,media:{...show.media,episode:1,episodeTitle:'Seven Thirty-Seven'}});
  await route.fulfill({response,json:data});
 });
 await page.reload();await page.locator('#play-on-tv:enabled').click();
 await page.locator('#movie-view-history').click();
 await expect(page.locator('.watch-history [data-history-key^="tv:1396:"]')).toHaveCount(1);
 await page.locator('.watch-history [data-history-key="tv:1396:2:2"]').click();
}
test('History groups a series and preserves individual resume positions',async({page,request})=>{
 await seedSeries(page,request);
 await expect(page.locator('#library-resume')).toContainText('10:00');
 await expect(page.locator('#guide-season-1')).toBeVisible();
 await page.locator('#episode-row-1').click();
 await expect(page.locator('#library-resume')).toContainText('1:15');
 await page.locator('#episode-row-2').click();
 await expect(page.locator('#library-resume')).toContainText('10:00');
 await page.locator('#cinema-back').click();await expect(page.locator('.watch-history')).toBeVisible();
 expect(await(await request.get('/__test/starts')).json()).toEqual([]);
});
test('saved episodes remain selectable during a catalogue outage',async({page,request})=>{
 await page.route('**/api/catalog/details',route=>route.abort());
 await seedSeries(page,request);
 await expect(page.locator('#guide-retry')).toBeVisible();
 await page.locator('#episode-row-1').click();
 await expect(page.locator('#library-resume')).toContainText('1:15');
 await page.unroute('**/api/catalog/details');
 await page.locator('#guide-retry').click();
 await expect(page.locator('#guide-season-1')).toBeVisible();
});

test('a single checkpoint cannot become the complete season for Next episode',async({page})=>{
 await play(page);
 await page.evaluate(()=>savedPlaybackOptions({...catalogUI.selected,season:1,episode:1}));
 await page.locator('#cast-next').click();
 await expect(page.locator('#movie-replace')).toBeVisible();
});
