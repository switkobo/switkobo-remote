import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
const movies=['Interstellar','Dune: Part Two','Barbie'].map((title,i)=>({
 title,id:['157336','693134','346698'][i],source:'tmdb',type:'movie',poster:true,genres:[878],year:'2024'
}));
async function openDiscover(page,request){
 await request.get('/__test/reset');
 await page.route('**/api/state',async r=>{const data=await(await r.fetch()).json();data.catalog.tmdb={region:'NG'};await r.fulfill({json:data});});
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{runtime:169}}));
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:movies}}));
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:{}}));
 await page.setViewportSize({width:390,height:844});
 await page.goto('/#access='+'a'.repeat(64));await page.locator('#play-on-tv').click();
 await page.locator('[data-person=main]').click();
 await expect(page.locator('.spot-title')).toHaveText('Interstellar');
}
// Jump the progress bar to its last moment instead of waiting out the interval.
const nearlyDone=page=>page.locator('.pick-progress').evaluate(bar=>{bar.getAnimations()[0].currentTime=7950;});
test('Discover hero advances through the picks and can be paused',async({page,request})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await openDiscover(page,request);
 await expect(page.locator('[data-pick="0"] .pick-progress')).toHaveCount(1);
 await nearlyDone(page);
 await expect(page.locator('.spot-title')).toHaveText('Dune: Part Two');
 await expect(page.locator('[data-pick="1"]')).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('[data-pick="1"] .pick-progress')).toHaveCount(1);
 await expect(page.locator('.spotlight')).toHaveCount(1);
 const pause=page.getByRole('button',{name:'Pause featured titles',exact:true});
 await pause.click();
 await expect(page.locator('.pick-progress')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Play featured titles',exact:true})).toBeVisible();
 await page.reload();await page.locator('#play-on-tv').click();
 await expect(page.locator('.spot-title')).toHaveText('Interstellar');
 await expect(page.getByRole('button',{name:'Play featured titles',exact:true})).toBeVisible();
 await expect(page.locator('.pick-progress')).toHaveCount(0);
 await page.getByRole('button',{name:'Play featured titles',exact:true}).click();
 await expect(page.locator('.pick-progress')).toHaveCount(1);
 expect(errors).toEqual([]);
});
test('Discover hero wraps around, holds for keyboard focus and follows a swipe',async({page,request})=>{
 await openDiscover(page,request);
 await page.locator('[data-pick="2"]').click();await expect(page.locator('.spot-title')).toHaveText('Barbie');
 await nearlyDone(page);await expect(page.locator('.spot-title')).toHaveText('Interstellar');
 const box=await page.locator('.spotlight').boundingBox(),y=box.y+box.height/2;
 await page.mouse.move(box.x+box.width*.8,y);await page.mouse.down();await page.mouse.move(box.x+box.width*.3,y,{steps:4});await page.mouse.up();
 await expect(page.locator('.spot-title')).toHaveText('Dune: Part Two');
 await expect(page.locator('#movie-detail-title')).toHaveCount(0);
 await page.locator('.spot-play').focus();await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');
 await nearlyDone(page);await page.waitForTimeout(400);
 await expect(page.locator('.spot-title')).toHaveText('Dune: Part Two');
});
test('Discover hero stays still when reduced motion is requested',async({page,request})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 await openDiscover(page,request);
 await expect(page.locator('#picks-auto')).toBeHidden();
 await expect(page.locator('.pick-progress')).toHaveCount(0);
 await page.locator('[data-pick="1"]').click();await expect(page.locator('.spot-title')).toHaveText('Dune: Part Two');
});
