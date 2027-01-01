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
test('a labelled recording requires confirmation with cancel still available',async({page})=>{
 await open(page,{state:'loading',busy:true,camWarning:true,message:'CAM detected'});
 await expect(page.locator('#accept-cam')).toBeInViewport();
 await expect(page.locator('#cast-stop')).toBeVisible();
 const post=page.waitForRequest(r=>r.url().endsWith('/api/cast/control'));
 await page.click('#accept-cam');
 expect((await post).postDataJSON()).toEqual({action:'acceptCam',id:'test-session'});
});
test('cinema posters and regional release date',async({page})=>{
 const release={status:'In cinemas',region:'NG',digital:'2030-12-15'};
 const items=['Test film','Another film','Third film','Fourth film'].map((title,i)=>({...movie,id:String(i+1),title,release}));
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:items}}));
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{runtime:120,release}}));
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='}}));
 await open(page,null);
 await expect(page.locator('[data-pick] .release-tag').first()).toBeVisible();
 await page.click('.spot-title');
 await expect(page.locator('#release-note')).toContainText('2030');
 await expect(page.locator('#movie-play')).toBeEnabled();
});
test('available movies omit digital labels on cards and the title page',async({page})=>{
 const release={status:'Digital available',region:'NG',digital:'2023-12-01'};
 const popular=[1,2,3].map(id=>({...movie,id:String(id),release}));
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular}}));
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{runtime:169,release,related:{cast:[],titles:[]}}}));
 await open(page,null);
 await expect(page.locator('[data-pick]').first()).toBeVisible();
 await expect(page.locator('[data-pick] .release-tag')).toHaveCount(0);
 await page.click('.spot-title');
 await expect(page.locator('#movie-play')).toBeEnabled();
 await expect(page.locator('#release-note')).toBeHidden();
});
test('pausing after a space preserves the next word in live search',async({page})=>{
 const queries=[];
 await page.route('**/api/catalog/search',r=>{
  queries.push(r.request().postDataJSON().query);
  return r.fulfill({json:{results:[movie]}});
 });
 await open(page,null);
 await page.click('#cinema-find');
 const field=page.locator('#movie-search');
 await field.fill('Hunger ');
 await expect(page.locator('#movie-results .match-row')).toBeVisible();
 await expect(field).toHaveValue('Hunger ');
 await field.pressSequentially('Games');
 await expect.poll(()=>queries.at(-1)).toBe('Hunger Games');
 await expect(field).toHaveValue('Hunger Games');
});
