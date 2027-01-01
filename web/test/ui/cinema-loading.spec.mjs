import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
test('Cinema reserves space while browsing and keeps credits in About',async({page,request})=>{
 await request.get('/__test/reset');
 await page.setViewportSize({width:360,height:740});
 await page.addInitScript(()=>{localStorage.setItem('cinema-profile-confirmed','main');localStorage.setItem('cinema-header-demo-v2','1');});
 await page.route('**/api/state',async r=>{
  const data=await(await r.fetch()).json();data.catalog.tmdb={region:'NG'};
  await r.fulfill({json:data});
 });
 const items=['Dune','Interstellar'].map((title,i)=>({id:String(i+1),title,source:'tmdb',type:'movie',year:2024,poster:true}));
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{runtime:160}}));
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{}}));
 function hold(endpoint,payload){
  let next;
  const wait=new Promise(resolve=>{next=resolve;});
  return page.route('**/api/catalog/'+endpoint,async r=>{await wait;await r.fulfill({json:payload});}).then(()=>next);
 }
 const home=await hold('home',{popular:items}),browse=await hold('browse',{popular:items}),search=await hold('search',{results:items});
 await page.goto('/#access='+'a'.repeat(64));await page.click('#play-on-tv');
 await expect(page.locator('.sk-home .sk-posters')).toBeInViewport({ratio:.9});home();
 await expect(page.locator('.spot-title')).toBeVisible();
 await page.click('#movie-view-discover');
 const browsePlaceholder=page.locator('.sk-service .sk-browse');
 await expect(browsePlaceholder).toBeInViewport({ratio:1});
 const before=await browsePlaceholder.boundingBox();
 browse();
 await expect(page.locator('.compact')).toBeVisible();
 const after=await page.locator('#browse-grid').boundingBox();
 expect(Math.abs(after.y-before.y)).toBeLessThan(3);
 const back=page.locator('#cinema-back');
 await page.click('#viewer-picker');
 await expect(page.locator('.chooser')).toBeVisible();
 await expect(back).toHaveCSS('border-radius','50%');
 await expect(back).toHaveCSS('height','44px');
 await back.click();
 await expect(page.locator('.provider-credit,#catalog-credit')).toHaveCount(0);
 await page.click('#cinema-find');await page.fill('#movie-search','du');
 await expect(page.locator('.sk-search')).toBeVisible();search();
 await expect(page.locator('#movie-results .match-row')).toHaveCount(2);
 await expect(page.locator('#movie-search')).toBeFocused();
 await expect(page.locator('.cinema-skeleton')).toHaveCount(0);
 await page.keyboard.press('Escape');
 await page.locator('#sheet').evaluate(d=>d.close());
 await page.click('#header-settings');await page.click('#about-remote');
 await expect(page.locator('.metadata-credit')).toContainText('JustWatch');
 await expect(page.locator('.metadata-credit')).toContainText('TMDB');
});