import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
test('cast and suggestions are optional, preserve the title stack and do not start playback',async({page,request})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await request.get('/__test/reset');
 await page.setViewportSize({width:360,height:740});
 await page.route('**/style.css*',async route=>{
  const response=await route.fetch();
  await route.fulfill({response,body:(await response.text()).replace(/env\(safe-area-inset-bottom[^)]*\)/g,'34px')});
 });
 await page.addInitScript(()=>{localStorage.setItem('cinema-profile-confirmed','main');localStorage.setItem('cinema-header-demo-v2','1');});
 await page.route('**/api/state',async r=>{
  const data=await(await r.fetch()).json();data.catalog.tmdb={region:'NG'};
  await r.fulfill({json:data});
 });
 let starts=0;
 page.on('request',r=>{if(r.url().endsWith('/api/cast/start'))starts++;});
 const items=['Interstellar','Dune: Part Two','Barbie','Arrival','Contact','Moon'].map((title,i)=>({id:String(i+1),title,source:'tmdb',type:'movie',year:2024,poster:true}));
 await page.route('**/api/catalog/home',r=>r.fulfill({json:{popular:items}}));
 await page.route('**/api/catalog/details',r=>r.fulfill({json:{runtime:160,synopsis:'A long description of the movie. '.repeat(12)}}));
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
 await page.route('**/api/catalog/poster',r=>r.fulfill({json:r.request().postDataJSON().portrait==='person.jpg'||['large','hero'].includes(r.request().postDataJSON().size)?{image}:{}}));
 const cast=['Matthew McConaughey','Anne Hathaway','Jessica Chastain','Michael Caine','John Lithgow'].map((name,i)=>({name,character:['Cooper','Amelia Brand','Murph','Professor Brand','Donald'][i],photo:i?'':"person.jpg"}));
 let release;const gate=new Promise(resolve=>release=resolve);
 await page.route('**/api/catalog/related',async r=>{
  await gate;
  await r.fulfill({json:r.request().postDataJSON().id==='1'?{cast,titles:items.slice(1)}:{cast:[],titles:[]}});
 });
 await page.goto('/#access='+'a'.repeat(64));await page.click('#play-on-tv');await page.click('.spot-title');
 await expect(page.locator('.sk-related')).toBeVisible();
 await expect(page.locator('#movie-play')).toBeEnabled();
 release();await expect(page.locator('.cast-rail li')).toHaveCount(5);
 for(const selector of ['#synopsis-more','.play-options summary']){
  const control=page.locator(selector);
  await control.scrollIntoViewIfNeeded();
  const box=page.locator(selector==='#synopsis-more'?'#movie-synopsis':'.play-options');
  const initial=(await box.boundingBox()).height;
  for(const opening of [true,false]){
   expect(await control.evaluate(el=>{
    el.click();
    return (el.closest('details')||document.querySelector('#movie-synopsis')).getAnimations().some(a=>a.effect.getKeyframes().some(k=>k.height));
   })).toBe(true);
   await expect(box).not.toHaveClass(/fold-moving/);
   const height=(await box.boundingBox()).height;
   if(opening)expect(height).toBeGreaterThan(initial);
   else expect(height).toBeCloseTo(initial,0);
  }
 }
 await page.locator('#sheet-body').evaluate(el=>el.scrollTop=0);
 await expect(page.locator('.portrait').first()).toHaveCSS('border-radius','50%');
 const art=page.locator('.movie-preview .title-art-anchor img[data-poster-rank]');
 await expect(art).toBeAttached();
 const heading=page.locator('.movie-preview-heading');
 const start=await art.boundingBox(),headingTop=(await heading.boundingBox()).y;
 await page.locator('#sheet-body').evaluate(el=>el.scrollTop=100);
 await expect.poll(async()=>Math.round(headingTop-(await heading.boundingBox()).y)).toBe(100);
 await expect.poll(async()=>Math.abs(start.y-(await art.boundingBox()).y)).toBeLessThan(1);
 await page.locator('.cast-rail').scrollIntoViewIfNeeded();
 await expect(page.locator('.portrait img[data-poster-rank]')).toHaveCount(1);
 const row=page.locator('#title-related .suggestions'),body=page.locator('#sheet-body');
 const panel=page.locator('#sheet .sheet-panel');
 await expect(panel).toHaveCSS('padding-bottom','0px');
 const fade=await panel.evaluate(el=>{
  const style=getComputedStyle(el,'::after');
  return [style.height,style.pointerEvents,style.backgroundImage.includes('linear-gradient')];
 });
 expect(fade).toEqual(['48px','none',true]);
 expect(await body.evaluate(el=>el.getBoundingClientRect().bottom)).toBeCloseTo(740,0);
 await page.emulateMedia({reducedMotion:'no-preference'});
 const drag=async (start,end)=>body.evaluate((b,[start,end])=>{
  const fire=(type,y)=>b.dispatchEvent(Object.assign(new Event(type,{bubbles:true}),{
   touches:type==='touchcancel'?[]:[{clientX:220,clientY:y,identifier:4}]}));
  fire('touchstart',start);fire('touchmove',end);
  const result=[document.querySelector('#library-page-content').style.translate,
    document.querySelector('.title-art-anchor img').style.scale];
  fire('touchcancel',end);return result;
 },[start,end]);
 await body.evaluate(b=>b.scrollTop=b.scrollHeight);
 const bottom=await body.evaluate(b=>b.scrollTop);
 expect(await row.evaluate(el=>el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(740-48);
 expect((await drag(510,350))[0]).toContain('-');
 await page.evaluate(()=>window.renderCast());
 await expect.poll(()=>body.evaluate(b=>b.scrollTop)).toBe(bottom);
 await expect(row.locator('button').first()).toBeInViewport({ratio:.99});
 await body.evaluate(b=>b.scrollTop=0);
 expect(Number((await drag(250,370))[1])).toBeGreaterThan(1);
 await page.emulateMedia({reducedMotion:'reduce'});
 // The preference can reach the page a moment after it is set.
 await page.waitForFunction(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
 expect(await drag(250,370)).toEqual(['','']);
 await page.emulateMedia({reducedMotion:'no-preference'});
 await row.scrollIntoViewIfNeeded();
 await expect(row.locator('button')).toHaveCount(5);
 await expect(row.locator('button').first()).toHaveAccessibleName('Preview Dune: Part Two');
 await expect(row.locator('button').first()).toHaveText('');
 await row.evaluate(el=>el.scrollLeft=el.scrollWidth);
 await row.locator('button').last().scrollIntoViewIfNeeded();
 await expect.poll(()=>body.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
 await row.locator('button').last().click();
 await expect(page.getByRole('heading',{name:'Moon',exact:true})).toBeVisible();
 await expect(page.locator('#title-related')).toBeEmpty();
 await page.getByRole('button',{name:'Back to Interstellar'}).click();
 await expect(page.getByRole('heading',{name:'Interstellar',exact:true})).toBeVisible();
 await expect(row.locator('button').last()).toBeInViewport();
 await expect(row.locator('button').last()).toBeFocused();
 await page.click('#cinema-back');await expect(page.locator('.spot-title')).toBeVisible();
 expect(starts).toBe(0);expect(errors).toEqual([]);
 await page.unrouteAll({behavior:'wait'});
});
