import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
test.beforeEach(async({page,request})=>{await request.get('/__test/reset');await request.get('/__test/cast-hold');await page.goto('/#access='+'a'.repeat(64));await expect(page.locator('#connection-label')).toHaveText('Connected on your network');await page.locator('#play-on-tv').click();});
test('reopening from a second phone retries a missed poster and keeps artwork into playback',async({page,request})=>{
 await startCatalog(page);
 let requests=0;
 await page.route('**/api/catalog/poster',route=>{
  if(++requests===1)return route.fulfill({status:503,json:{error:'Try again'}});
  return route.continue();
 });
 await page.reload();
 await page.locator('#play-on-tv:enabled').click();
 await expect(page.locator('#cast-opening-art img')).toHaveAttribute('data-poster-rank','780',{timeout:8000});
 expect(requests).toBeGreaterThan(1);
 await request.get('/__test/cast-ready');
 await expect(page.locator('#cast-player-art img')).toHaveAttribute('data-poster-rank','780');
});
async function startCatalog(page){await page.locator('#movie-search').fill('Interstellar');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-157336').click();await page.locator('#movie-play').click();await expect(page.locator('#cast-opening')).toBeVisible();}
test('opening keeps selected identity and real stages until the receiver confirms playback',async({page,request})=>{
 await startCatalog(page);await expect(page.locator('#sheet-title')).toHaveText('Play on TV');await expect(page.locator('#cast-opening-title')).toHaveText('Interstellar');await expect(page.locator('#cast-opening-meta')).toHaveText('2014');await expect(page.locator('#cast-opening-art')).toHaveAttribute('data-poster-key','cinejoy-movie-157336');await expect(page.locator('#cast-status')).toHaveText('Opening video…');await expect(page.locator('#cast-timeline')).toBeHidden();await expect(page.locator('#cast-browse')).toBeHidden();await expect(page.locator('#cast-opening-progress')).not.toHaveAttribute('aria-valuenow',/.+/);await expect(page.locator('#cast-stop')).toHaveText('Cancel');
 await page.locator('#close-sheet').click();await expect(page.locator('#sheet')).not.toBeVisible();expect(await(await request.get('/__test/commands')).json()).toEqual([]);await page.locator('#play-on-tv').click();await expect(page.locator('#cast-opening-title')).toHaveText('Interstellar');
 await request.get('/__test/cast-buffering');await expect(page.locator('#cast-status')).toHaveText('Preparing video…');await expect(page.locator('#cast-opening')).toBeVisible();await expect(page.locator('#cast-timeline')).toBeHidden();await page.locator('#cast-stop').evaluate(e=>window.__cancelButton=e);
 await request.get('/__test/cast-ready');await expect(page.locator('#cast-opening')).toBeHidden();await expect(page.locator('#cast-timeline')).toBeVisible();await expect(page.locator('#cast-toggle')).toBeEnabled();await expect(page.locator('#sheet-title')).toHaveText('Now playing');expect(await page.locator('#cast-stop').evaluate(e=>e===window.__cancelButton)).toBe(true);
 await request.get('/__test/cast-subtitles-loading');await expect(page.locator('#cast-subtitle-help')).toContainText('The movie can play');await expect(page.locator('#cast-toggle')).toBeEnabled();
 await request.get('/__test/cast-buffering');await expect(page.locator('#cast-status')).toHaveText('Preparing video…');await expect(page.locator('#cast-opening')).toBeHidden();await expect(page.locator('#cast-timeline')).toBeVisible();await expect(page.locator('#cast-toggle')).toBeDisabled();await expect(page.locator('#cast-stop')).toHaveText('Stop playback');expect(await(await request.get('/__test/starts')).json()).toHaveLength(1);
});
test('Cancel remains available when a known title is still preparing and returns to its preview',async({page,request})=>{await startCatalog(page);await request.get('/__test/cast-buffering');await expect(page.locator('#cast-status')).toHaveText('Preparing video…');await page.locator('#cast-stop').click();await expect(page.locator('#movie-play')).toBeVisible();await expect(page.locator('#movie-synopsis')).toContainText('team of explorers');expect(await(await request.get('/__test/commands')).json()).toEqual([{cast:'stop'}]);});
test('failed opening keeps the movie available for another server',async({page,request})=>{await page.locator('#movie-search').fill('Interstellar');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-157336').click();await page.locator('#movie-play').click();await request.get('/__test/cast-error');await expect(page.locator('#movie-detail-error')).toBeVisible();await expect(page.locator('#change-server')).toBeVisible();});
