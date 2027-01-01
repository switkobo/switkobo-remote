import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block',viewport:{width:390,height:844}});
test.beforeEach(async({request})=>{await request.get('/__test/reset');});
async function hold(page,url,response){
 let release;
 const pending=new Promise(resolve=>{release=resolve;});
 await page.route('**/api/'+url,async route=>{await pending;await route.fulfill({status:response?200:503,json:response||{error:"Unavailable"}});});
 return release;
}
async function open(page,personal=true){
 if(personal)await page.route('**/api/state',async route=>{
  const data=await(await route.fetch()).json();data.catalog.tmdb={region:'NG'};
  await route.fulfill({json:data});
 });
 await page.goto('/#access='+'a'.repeat(64));
 await page.click('#play-on-tv');
}
test('region picker takes over from a single placeholder',async({page})=>{
 const release=await hold(page,'catalog/regions',{regions:[{code:'NG',name:'Nigeria'}]});
 await open(page);await page.click('#add-person');
 await expect(page.locator('.sk-region')).toBeVisible();
 await expect(page.locator('#viewer-region-picker')).toBeHidden();
 release();await expect(page.locator('#viewer-region-picker')).toBeEnabled();
 await expect(page.locator('.sk-region')).toHaveCount(0);
});
test('artwork fades after decoding and title details never block Play',async({page})=>{
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.addInitScript(()=>{localStorage.setItem('cinema-profile-confirmed','main');localStorage.setItem('cinema-header-demo-v2','1')});
 const item={source:'tmdb',type:'movie',id:'157336',poster:true,title:'Interstellar',year:2014};
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:[]}}));
 await page.route('**/api/catalog/search',r=>r.fulfill({json:{results:[item]}}));
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
 const poster=await hold(page,'catalog/poster',{image});
 const summary=await hold(page,'catalog/details',{synopsis:'A long journey.',runtime:169});
 await open(page);await page.click('#cinema-find');await page.fill('#movie-search','Interstellar');
 const row=page.locator('#movie-results .match-row');
 await expect(row.locator('.poster-fallback')).toBeHidden();
 poster();await expect(row.locator('img[data-poster-rank]')).toHaveCSS('animation-name','artwork-in');
 await page.emulateMedia({reducedMotion:'reduce'});
 await expect(row.locator('img[data-poster-rank]')).toHaveCSS('animation-name','none');
 await row.click();await expect(page.locator('.sk-summary')).toBeVisible();
 await expect(page.locator('#movie-play')).toBeEnabled();summary();
 await expect(page.locator('#movie-synopsis')).toHaveText('A long journey.');
});
test('usage error clears skeleton and exposes retry',async({page,request})=>{
 await request.get('/__test/history');
 const release=await hold(page,'usage?*',null);
 await open(page,false);
 await page.getByRole('navigation',{name:'Movie views'}).getByRole('button',{name:'Data usage'}).click();
 await expect(page.locator('.sk-usage')).toBeVisible();release();
 await expect(page.locator('.usage-status button')).toBeVisible();
 await expect(page.locator('.sk-usage')).toHaveCount(0);
});
test('subtitle search replaces skeleton with the empty state when no matches exist',async({page,request})=>{
 await request.get('/__test/subtitle-key');
 const release=await hold(page,'subtitles/search',{results:[]});
 await open(page,false);await page.fill('#movie-search','Interstellar');
 await page.click('#movie-search-submit');await page.click('#movie-result-157336');
 await page.click('#movie-play');await expect(page.locator('#cast-toggle')).toBeEnabled();
 await page.click('#cast-subtitle-tools');await page.click('#subtitle-find');await page.click('#subtitle-search');
 await expect(page.locator('.sk-subtitles')).toBeVisible();release();
 await expect(page.locator('#subtitle-results')).toContainText('No subtitles found');
 await expect(page.locator('.sk-subtitles')).toHaveCount(0);
});
