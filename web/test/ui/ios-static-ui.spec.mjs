import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
test.beforeEach(async({page,request})=>{
 test.skip(!test.info().project.name.includes('iphone'),'iOS stable UI');
 await request.get('/__test/reset');await request.get('/__test/history');await page.emulateMedia({reducedMotion:'no-preference'});
 await page.addInitScript(()=>{window.__uiAnimations=[];const animate=Element.prototype.animate;Element.prototype.animate=function(frames,options){window.__uiAnimations.push({id:options?.id,moving:!!this.closest('#sheet')&&frames.some(k=>k.transform&&k.transform!=='none')});return animate.call(this,frames,options);};});
 await page.goto('/#access='+'a'.repeat(64));await expect(page.locator('#connection-label')).toHaveText('Connected on your network');
});
async function still(page){
 await expect(page.locator('.screen-outgoing,.library-outgoing')).toHaveCount(0);expect(await page.evaluate(()=>window.__uiAnimations.filter(a=>a.moving||['content-exit','movie-tab-exit'].includes(a.id)))).toEqual([]);
 await expect(page.locator('#sheet')).toHaveCSS('transform','none');
 if(await page.locator('#library-page-content').count())await expect(page.locator('#library-page-content')).toHaveCSS('transform','none');
}
test('iOS Search, Discover, title details, History, confirmations and Back switch directly',async({page,request})=>{
 await page.locator('#header-settings').click();await expect(page.locator('#settings-screen')).toBeVisible();await page.locator('#back-settings').click();await page.locator('#play-on-tv').click();await expect(page.locator('#movie-search')).toBeVisible();await still(page);
 await page.locator('#movie-view-discover').click();await page.locator('#popular-movie-result-157336').click();await expect(page.locator('#movie-play')).toBeVisible();await still(page);await page.locator('#cinema-back').click();await expect(page.locator('#discover-source-picker')).toBeVisible();await still(page);
 await page.locator('#movie-view-search').click();await page.locator('#movie-search').fill('Interstellar');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-157336').click();await expect(page.locator('#movie-play')).toBeVisible();await still(page);await page.locator('#cinema-back').click();await expect(page.locator('#movie-search')).toHaveValue('Interstellar');
 await page.locator('#movie-view-history').click();await page.locator('.watch-history [data-history-key="movie:157336"]').click();await expect(page.locator('#library-resume')).toBeVisible();await still(page);await page.locator('#library-remove').click();await expect(page.locator('#library-remove-confirm')).toBeVisible();await still(page);await page.locator('#library-cancel').click();await page.locator('#cinema-back').click();await expect(page.locator('.watch-history')).toBeVisible();await still(page);
 await page.locator('#close-sheet').click();await expect(page.locator('#sheet')).not.toBeVisible();expect(await page.evaluate(()=>window.__uiAnimations.filter(a=>a.moving||['content-exit','movie-tab-exit'].includes(a.id)))).toEqual([]);expect(await(await request.get('/__test/commands')).json()).toEqual([]);
});
test('iOS link input, video opening, player and subtitle screens stay static and usable',async({page,request})=>{
 await page.locator('#play-on-tv').click();await page.locator('#movie-search').tap();await page.keyboard.type('Interstellar');await page.locator('#movie-search-submit').tap();await page.locator('#movie-result-157336').tap();await expect(page.locator('.movie-preview-heading')).toContainText('Interstellar');await still(page);
 await page.locator('#movie-play').click();await expect(page.locator('#cast-toggle')).toBeEnabled();await still(page);await page.locator('#cast-subtitle-tools').click();await expect(page.locator('#subtitle-find')).toBeVisible();await still(page);await page.locator('#subtitle-find').click();await expect(page.locator('#cinema-back')).toBeVisible();await still(page);await page.locator('#cinema-back').click();await page.locator('#cinema-back').click();await expect(page.locator('#cast-toggle')).toBeEnabled();await still(page);expect(await(await request.get('/__test/commands')).json()).toEqual([]);
});
test('iOS stationary fades respond to taps and respect Reduce Motion',async({page})=>{
 await page.tap('#more');
 await page.tap('#close-sheet');
 await expect(page.locator('#sheet')).toBeHidden();
 await page.tap('#play-on-tv');
 await page.tap('#catalog-source-picker');
 await page.getByRole('option',{name:'Aether',exact:true}).tap();
 await expect(page.locator('#catalog-source-picker')).toContainText('Aether');
 await page.tap('#movie-view-discover');
 await still(page);
 const ids=await page.evaluate(()=>window.__uiAnimations.map(a=>a.id));
 expect(ids).toEqual(expect.arrayContaining(['sheet-enter','sheet-exit','picker-enter','picker-exit','pane-fade']));
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.evaluate(()=>window.__uiAnimations.length=0);
 await page.tap('#movie-view-history');
 await expect(page.locator('.watch-history')).toBeVisible();
 expect(await page.evaluate(()=>window.__uiAnimations)).toEqual([]);
});
