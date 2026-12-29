import {test,expect} from '@playwright/test';import {choose} from './picker-helpers.mjs';
test.use({serviceWorkers:'block'});
test.beforeEach(async({page,request})=>{await request.get('/__test/reset');await page.goto('/#access='+'a'.repeat(64));await expect(page.locator('#connection-label')).toHaveText('Connected on your network');await page.locator('#play-on-tv').click();});
test('source picker is app-drawn, updates the actual source, and closes before restoring focus',async({page})=>{
 const picker=page.getByRole('combobox',{name:'Search in',exact:true});await expect(picker).toHaveText('Cinejoy');await expect(page.locator('#catalog-source')).toBeHidden();await picker.click();const list=page.getByRole('listbox',{name:'Search in',exact:true});await expect(list).toBeVisible();await expect(list.getByRole('option',{selected:true})).toHaveText('Cinejoy');await list.getByRole('option',{name:'Aether',exact:true}).click();await expect(page.locator('#catalog-source')).toHaveValue('aether');await expect(page.getByRole('combobox',{name:'Search in',exact:true})).toHaveText('Aether');await expect(page.getByRole('listbox')).toHaveCount(0);await expect(page.getByRole('combobox',{name:'Search in',exact:true})).toBeFocused();
});
test('keyboard arrows, type-to-find, Escape and Enter keep selection and modal dismissal separate',async({page})=>{
 const picker=page.getByRole('combobox',{name:'Search in',exact:true});await picker.focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('End');await page.keyboard.press('Escape');await expect(page.locator('#sheet')).toBeVisible();await expect(page.locator('#catalog-source')).toHaveValue('cinejoy');await expect(picker).toBeFocused();
 await page.keyboard.press('m');await page.keyboard.press('Enter');await expect(page.locator('#catalog-source')).toHaveValue('movy');await page.keyboard.press('Escape');await expect(page.locator('#sheet')).not.toBeVisible();
});
test('a choice list stays inside a narrow viewport and does not block other controls after dismissal',async({page})=>{
 await page.setViewportSize({width:320,height:640});await page.getByRole('combobox',{name:'Show',exact:true}).click();const list=page.getByRole('listbox');const box=await list.boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.y).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(320);expect(box.y+box.height).toBeLessThanOrEqual(640);await page.locator('#sheet-title').click();await expect(list).toHaveCount(0);await choose(page,'Search in','sweetfox');await expect(page.locator('#catalog-source')).toHaveValue('sweetfox');
});
test('custom clear resets the query without a TV command and retains the normal text keyboard control',async({page,request})=>{
 const input=page.getByLabel('Title',{exact:true});await input.fill('Interstellar');await page.locator('#movie-search-clear').click();await expect(page.getByLabel('Title',{exact:true})).toHaveValue('');await expect(page.getByLabel('Title',{exact:true})).toBeFocused();await expect(page.locator('#movie-search-clear')).toBeHidden();expect(await(await request.get('/__test/commands')).json()).toEqual([]);
});

test('search focus has no outer ring for touch or keyboard input',async({page})=>{
 const input=page.getByLabel('Title',{exact:true});await input.focus();await expect(input).toBeFocused();await expect(input).toHaveCSS('outline-style','none');await expect(input).toHaveCSS('box-shadow','none');await page.evaluate(()=>document.documentElement.dataset.inputModality='pointer');await input.click();await expect(input).toHaveCSS('outline-style','none');await expect(input).toHaveCSS('box-shadow','none');
});

test('long lists scroll to the keyboard choice, skip disabled options, and update real form data once',async({page})=>{
 await page.evaluate(()=>{const form=document.createElement('form');form.id='picker-test-form';const label=document.createElement('label');label.htmlFor='long-choice';label.textContent='Long choice';const select=document.createElement('select');select.id='long-choice';select.name='episode';for(let i=1;i<=200;i++){const o=document.createElement('option');o.value=String(i);o.textContent='Episode '+i;o.disabled=i===200;select.append(o);}select.onchange=()=>document.body.dataset.pickerChanges=String(Number(document.body.dataset.pickerChanges||0)+1);form.append(label,select);document.querySelector('#sheet-body').append(form);});
 const picker=page.getByRole('combobox',{name:'Long choice',exact:true});await picker.focus();await page.keyboard.press('End');await expect(page.getByRole('listbox')).toBeVisible();expect(await page.getByRole('listbox').evaluate(e=>e.scrollTop)).toBeGreaterThan(0);await page.keyboard.press('Enter');await expect(page.locator('#long-choice')).toHaveValue('199');expect(await page.evaluate(()=>new FormData(document.querySelector('#picker-test-form')).get('episode'))).toBe('199');expect(await page.locator('body').getAttribute('data-picker-changes')).toBe('1');
});
test('touch selections update the label and submit the selected playback host without a synthetic click',async({page,isMobile})=>{
 test.skip(!isMobile);
 await page.evaluate(()=>document.addEventListener('click',e=>{if(e.target.closest('.picker-option'))e.stopImmediatePropagation();},true));
 const pick=async(id,label)=>{
  await page.locator('#'+id+'-picker').tap();
  await page.getByRole('option',{name:label,exact:true}).tap();
  await expect(page.locator('#'+id+'-display')).toHaveText(label);
 };
 await pick('catalog-source','Aether');
 await pick('catalog-source','Cinejoy');
 await page.locator('#movie-search').fill('Interstellar');
 await page.locator('#movie-search-submit').tap();
 await page.locator('#movie-result-157336').tap();
 await pick('movie-provider','Movy');
 const start=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'));
 await page.locator('#movie-play').tap();
 expect((await start).postDataJSON().url).toBe('https://www.movy.sc/movie/157336');
});
test('Discover ignores a drag and commits a tap to the requested list',async({page,isMobile})=>{
 test.skip(!isMobile);
 await page.getByRole('navigation',{name:'Movie views'}).getByRole('button',{name:'Discover',exact:true}).tap();
 await page.locator('#discover-source-picker').tap();
 const row=page.getByRole('option',{name:'SweetFox',exact:true});
 await row.evaluate(el=>{
  const rect=el.getBoundingClientRect(),x=rect.x+5,y=rect.y+5;
  for(const [name,offset] of [['touchstart',0],['touchmove',24],['touchend',0]]){
   const event=new Event(name,{bubbles:true,cancelable:true}),points=[{clientX:x,clientY:y+offset}];
   Object.assign(event,{touches:name==='touchend'?[]:points,changedTouches:points});el.dispatchEvent(event);
  }
 });
 await expect(page.locator('#discover-source-display')).toHaveText('Aether');
 const query=page.waitForRequest(r=>r.url().endsWith('/api/catalog/browse')&&r.postDataJSON().source==='sweetfox');
 await row.tap();await query;
 await expect(page.locator('#discover-source-display')).toHaveText('SweetFox');
});
for(const [source,label,host] of [['sweetfox','SweetFox','https://sweetfox.st/#title/movie/157336'],['cinelite','CineLite','https://cinelite.st/watch/157336'],['shuttletv','ShuttleTV','https://shuttletv.pk/watch/157336']]){
 test(label+' search defaults to Automatic and permits manual override',async({page})=>{
  await choose(page,'Search in',source);
  const query=page.waitForRequest(r=>r.url().endsWith('/api/catalog/search'));
  await page.locator('#movie-search').fill('Interstellar');
  await page.locator('#movie-search-submit').click();
  expect((await query).postDataJSON().source).toBe(source);
  await page.locator('.movie-result').first().click();
  await expect(page.locator('#movie-provider-display')).toHaveText('Automatic');
  await choose(page,'Play using','cinejoy');await choose(page,'Play using',source);
  const start=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'));
  await page.locator('#movie-play').click();
  expect((await start).postDataJSON()).toMatchObject({url:host,manual:true});
 });
}
test('opening a home suggestion previews it and Back restores search',async({page,request})=>{
 await page.locator('.home-feature').click();
 await expect(page.locator('.movie-preview-heading h3')).toHaveText('Interstellar');
 await expect(page.locator('#movie-provider-display')).toHaveText('Automatic');
 await page.locator('#catalog-back').click();
 await expect(page.locator('.home-feature')).toBeVisible();
 expect(await(await request.get('/__test/starts')).json()).toEqual([]);
});
