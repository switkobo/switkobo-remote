import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
test('household profiles isolate history and watchlists across reloads',async({page,request})=>{
 await request.get('/__test/reset');await request.get('/__test/history');
 await page.goto('/#access='+'a'.repeat(64));
 await page.locator('#play-on-tv').click();
 await page.locator('[data-history-key="tv:1396:2:2"]').click();
 await page.locator('#watch-save').click();
 await expect(page.locator('#watch-save')).toHaveText('Saved');
 await page.locator('#cinema-back').click();
 await expect(page.locator('#watchlist')).toContainText('Breaking Bad');
 await page.locator('#viewer-picker').click();
 await page.locator('#viewer-name').fill('Guest '+Date.now());
 await page.locator('#viewer-form button').click();
 await expect(page.locator('#viewer-picker')).toHaveText('G');
 await expect(page.locator('#watchlist')).toHaveCount(0);
 await page.reload();await page.locator('#play-on-tv').click();
 await expect(page.locator('#viewer-picker')).toHaveText('G');
 await page.locator('#movie-view-history').click();
 await expect(page.locator('#history-find-title')).toBeVisible();
 await page.locator('#viewer-picker').click();await page.locator('[data-person=main]').click();
 await expect(page.locator('#watchlist')).toContainText('Breaking Bad');
 await page.locator('#watchlist button').filter({hasText:'Breaking Bad'}).click();
 await page.locator('#watch-save').click();
 await expect(page.locator('#watch-save')).toHaveText('Watchlist');
 await page.locator('#cinema-back').click();
 await expect(page.locator('#continue-watching')).toContainText('Breaking Bad');
 await expect(page.locator('#watchlist')).toHaveCount(0);
});
test('database browsing scrolls by provider independently from playback',async({page,request})=>{
 await request.get('/__test/reset');
 await page.route('**/api/state',async route=>{
  const response=await route.fetch(),data=await response.json();
  data.catalog.tmdb={region:'NG'};
  await route.fulfill({json:data});
 });
 const item={id:'157336',title:'Interstellar',type:'movie',source:'tmdb',year:'2014'};
 await page.route('**/api/catalog/home',route=>route.fulfill({json:{popular:[item]}}));
 await page.route('**/api/catalog/browse',route=>{
  const {page,service}=route.request().postDataJSON();
  return route.fulfill({json:{popular:[{...item,id:page===1?item.id:'12345',title:service+' movie '+page}],page,more:page===1}});
 });
 await page.goto('/#access='+'a'.repeat(64));
 await page.locator('#play-on-tv').click();await page.locator('[data-person=main]').click();await page.locator('#movie-view-discover').click();
 await page.locator('[data-service=netflix]').click();
 await expect(page.locator('.database-grid')).toContainText('netflix movie 1');
 await expect(page.locator('#next-titles,#previous-titles')).toHaveCount(0);
 await expect(page.locator('.database-grid')).toContainText('netflix movie 2');
 await page.locator('.database-grid button').first().click();
 await expect(page.locator('#movie-provider')).toHaveValue('auto');
 await expect(page.locator('#movie-provider')).not.toContainText('TMDB');
 await page.locator('.play-options summary').click();await page.locator('#movie-provider-picker').click();
 await page.getByRole('option',{name:'Cinejoy',exact:true}).click();
 const start=page.waitForRequest('**/api/cast/start');
 await page.locator('#movie-play').click();
 expect(new URL((await start).postDataJSON().url).hostname).toMatch(/^(www\.)?cinejoy\.pk$/);
});
test('a viewer can change streaming region without changing the playback server',async({page,request})=>{
 await request.get('/__test/reset');
 await page.route('**/api/state',async route=>{
  const data=await (await route.fetch()).json();
  data.catalog.tmdb={region:'NG'};
  await route.fulfill({json:data});
 });
 await page.route('**/api/catalog/regions',r=>r.fulfill({json:{regions:[{code:'NG',name:'Nigeria'},{code:'GB',name:'United Kingdom'}]}}));
 await page.goto('/#access='+'a'.repeat(64));
 await page.locator('#play-on-tv').click();await page.locator('#manage-people').click();await page.locator('[data-person=main]').click();
 // Browser projects share the test helper and can inherit the previous region.
 await expect(page.locator('#viewer-region-picker')).toBeEnabled();
 const code=await page.locator('#viewer-region').inputValue()==='GB'?'NG':'GB';
 await page.locator('#viewer-region-picker').click();
 const saved=page.waitForResponse('**/api/library/profile');
 await page.getByRole('option',{name:code==='GB'?'United Kingdom':'Nigeria'}).click();
 await page.locator('#viewer-form [type=submit]').click();
 expect((await (await saved).json()).viewer.region).toBe(code);
 await page.reload();await page.locator('#play-on-tv').click();await page.locator('#manage-people').click();await page.locator('[data-person=main]').click();
 await expect(page.locator('#viewer-region')).toHaveValue(code);
 expect(await(await request.get('/__test/starts')).json()).toEqual([]);
});
