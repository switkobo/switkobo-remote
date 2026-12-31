import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
test.beforeEach(async({page,request})=>{
 await request.get('/__test/reset');await request.get('/__test/history');
 await page.goto('/#access='+'a'.repeat(64));
 await expect(page.locator('#connection-label')).toHaveText('Connected on your network');
 await page.locator('#play-on-tv').click();
});
test('full-screen Cinema navigates all tabs and keeps browsing position across Remote',async({page})=>{
 for(const width of [320,390]){
  await page.setViewportSize({width,height:width===320?640:844});
  await expect.poll(()=>page.locator('.sheet-panel').evaluate(el=>Math.round(el.getBoundingClientRect().height))).toBe(width===320?640:844);
  await expect(page.locator('#movie-view-browse')).toHaveAttribute('aria-current','page');
  await expect(page.getByRole('button',{name:'Remote',exact:true})).toHaveCount(0);
  const remote=page.locator('#close-sheet');
  const shortcut=await remote.boundingBox(),title=await page.locator('#sheet-title').boundingBox();
  expect(shortcut.height).toBeGreaterThanOrEqual(44);
  expect(shortcut.x).toBeGreaterThan(title.x+title.width);
  expect(Math.abs(shortcut.y+shortcut.height/2-title.y-title.height/2)).toBeLessThan(2);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content','#0b0b0d');
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content','black-translucent');
  await expect(page.locator('html')).toHaveCSS('background-color','rgb(11, 11, 13)');
  expect(await page.locator('#sheet').evaluate(el=>getComputedStyle(el,'::before').backgroundColor)).toBe('rgb(11, 11, 13)');
  await page.locator('#movie-view-usage').click();
  await expect(page.locator('.usage-results')).toContainText('No streaming activity');
  await page.locator('#movie-view-history').click();
  await expect(page.locator('#library-clear')).toBeVisible();
  await page.locator('#movie-view-search').click();
  await expect(page.locator('#movie-search')).toBeFocused();
  await page.locator('#movie-view-browse').click();
  await expect(page.locator('#continue-watching')).toBeVisible();
  await expect(page.locator('.library-outgoing')).toHaveCount(0);
  await expect(page.locator('#movie-home .home-feature')).toBeVisible();
  await expect.poll(()=>page.locator('#sheet-body').evaluate(el=>el.scrollHeight-el.clientHeight)).toBeGreaterThan(125);
  await page.locator('#sheet-body').evaluate(el=>el.scrollTop=125);
  await page.locator('#close-sheet').click();
  await expect(page.locator('#sheet')).not.toBeVisible();
  await expect(page.locator('meta[name="theme-color"]')).not.toHaveAttribute('content','#0b0b0d');
  await page.locator('#play-on-tv').click();
  await expect.poll(()=>page.locator('#sheet-body').evaluate(el=>el.scrollTop)).toBeGreaterThan(80);
 }
});
test('Home Screen status area follows the visible view and system theme',async({page,browserName})=>{
 await page.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
 await page.reload();
 if(browserName==='chromium'){
  const session=await page.context().newCDPSession(page);
  await session.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:47,bottom:34}});
 }
 async function check(hex,rgb,cinema){
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content',hex);
  for(const selector of ['html','body',...(cinema?['.sheet-top','.sheet-panel']:[])]){
   await expect(page.locator(selector)).toHaveCSS('background-color',rgb);
  }
  const bar=await page.locator(cinema?'#sheet':'body').evaluate(el=>{
   const css=getComputedStyle(el,'::before');
   return {color:css.backgroundColor,height:css.height};
  });
  expect(bar.color).toBe(rgb);
  if(browserName==='chromium')expect(bar.height).toBe('47px');
 }
 for(const [theme,hex,rgb] of [['dark','#121212','rgb(18, 18, 18)'],['light','#f4f4f4','rgb(244, 244, 244)']]){
  await page.emulateMedia({colorScheme:theme});
  await check(hex,rgb,false);
  await page.locator('#play-on-tv').click();
  await check('#0b0b0d','rgb(11, 11, 13)',true);
  await page.emulateMedia({colorScheme:theme==='dark'?'light':'dark'});
  await page.locator('#close-sheet').click();
  await check(...(theme==='dark'?['#f4f4f4','rgb(244, 244, 244)']:['#121212','rgb(18, 18, 18)']),false);
 }
});
test('installed app switches tint before opening Cinema and refreshes without Search',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(navigator,'standalone',{value:true});
  const show=HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal=function(){
   if(this.dataset.kind==='cast')window.initialTint=document.querySelector('meta[name="theme-color"]').content;
   return show.call(this);
  };
 });
 await page.emulateMedia({colorScheme:'dark'});
 await page.reload();
 await page.locator('#play-on-tv').click();
 expect(await page.evaluate(()=>window.initialTint)).toBe('#0b0b0d');
 await expect(page.locator('#movie-search')).not.toBeFocused();
 await page.locator('#close-sheet').click();
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));
 await expect(page.locator('meta[name="theme-color"]')).toHaveCount(1);
 await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content','#121212');
 await expect(page.locator('html')).toHaveCSS('background-color','rgb(18, 18, 18)');
});
test('one header chevron cancels removal before returning to the originating list',async({page})=>{
 const back=page.locator('#cinema-back');
 await expect(back).toBeHidden();
 await page.locator('#continue-watching .watch-row').first().click();
 await expect(back).toHaveAccessibleName('Back to Browse');
 await expect(back).toBeVisible();
 await expect(page.locator('#sheet-body button').filter({hasText:/^Back to /})).toHaveCount(0);
 await page.locator('#library-remove').click();
 await expect(back).toHaveAccessibleName('Cancel');
 await back.click();
 await expect(page.locator('#library-remove-confirm')).toHaveCount(0);
 await expect(back).toHaveAccessibleName('Back to Browse');
 await back.click();
 await expect(back).toBeHidden();
 await page.locator('#movie-view-history').click();
 await page.locator('.watch-history .watch-row').first().click();
 await expect(back).toHaveAccessibleName('Back to History');
 await back.click();
 await expect(page.locator('.watch-history')).toBeVisible();
});
test('right swipe returns to Browse from a saved title',async({page})=>{
 await page.locator('#continue-watching .watch-row').first().click();
 await expect(page.locator('#cinema-back')).toBeVisible();
 await page.locator('#sheet-body').evaluate(el=>{
  for(const [type,clientX] of [['touchstart',60],['touchmove',130],['touchend',200]]){
   // WebKit does not expose constructible Touch or TouchEvent objects.
   const t={identifier:1,target:el,clientX,clientY:230};
   const event=new Event(type,{bubbles:true,cancelable:true});
   Object.assign(event,{touches:type==='touchend'?[]:[t],changedTouches:[t]});
   el.dispatchEvent(event);
  }
 });
 await expect(page.locator('#movie-search')).toBeVisible();
 await expect(page.locator('#movie-view-browse')).toHaveAttribute('aria-current','page');
});
test('mini-player controls the current movie from every Cinema tab without replacing it',async({page,request})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.locator('#movie-search').fill('Interstellar');
 await page.locator('#movie-search-submit').click();await page.locator('#movie-result-157336').click();
 await page.locator('#movie-play').click();await expect(page.locator('#cast-toggle')).toBeEnabled();
 // player shot
 await page.locator('#cinema-back').click();
 for(const tab of ['browse','search','history','usage']){
   await page.locator('#movie-view-'+tab).click();
   await expect(page.locator('#mini-open')).toBeVisible();
 }
 await page.locator('#mini-toggle').click();
 await expect(page.locator('#mini-open')).toContainText('Paused');
 await page.locator('#mini-toggle').click();
 await expect(page.locator('#mini-open')).toContainText('Playing');
 await page.locator('#movie-view-history').click();
 // mini shot
 await page.locator('#mini-open').click();
 await expect(page.locator('#cast-toggle')).toBeEnabled();
 await page.locator('#cinema-back').click();
 await expect(page.locator('#movie-view-history')).toHaveAttribute('aria-current','page');
 await page.locator('#close-sheet').click();
 await expect(page.locator('#remote-playing')).toBeVisible();
 await page.locator('#play-on-tv').click();
 await expect(page.locator('#movie-view-history')).toHaveAttribute('aria-current','page');
 expect((await(await request.get('/__test/starts')).json()).length).toBe(1);
 expect(errors).toEqual([]);
});