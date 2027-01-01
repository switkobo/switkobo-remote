import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
test.beforeEach(async({page,request})=>{
 await request.get('/__test/reset');await page.goto('/#access='+'a'.repeat(64));
 await expect(page.locator('#connection-label')).toHaveText('Connected on your network');
});
async function open(page){await page.getByRole('button',{name:'YouTube search',exact:true}).click();}
async function link(page){await open(page);await page.getByLabel('YouTube TV code',{exact:true}).fill('123 456 789 012');await page.getByRole('button',{name:'Link YouTube',exact:true}).click();await expect(page.getByLabel('Search YouTube',{exact:true})).toBeVisible();}
test('link once, type, submit with the keyboard and preserve focus through polling',async({page,request})=>{
 await link(page);const field=page.getByLabel('Search YouTube',{exact:true});
 await field.click();await field.pressSequentially('Beyonce & jazz');
 await page.evaluate(()=>{document.querySelector('#youtube-query').dataset.marker='original';return poll();});
 await expect(field).toHaveValue('Beyonce & jazz');await expect(field).toBeFocused();await expect(field).toHaveAttribute('data-marker','original');
 await field.press('Enter');await expect(page.locator('#youtube-feedback')).toContainText('Search sent to YouTube');
 expect(JSON.stringify(await(await request.get('/__test/commands')).json())).toContain('Beyonce & jazz');
 await page.getByRole('button',{name:'Close sheet'}).click();
 expect((await(await request.get('/api/state',{headers:{Authorization:'Bearer '+'a'.repeat(64)}})).json()).youtube.connected).toBe(true);
 await page.getByRole('button',{name:'YouTube search',exact:true}).click();
 await expect(field).toHaveValue('Beyonce & jazz');await expect(page.getByLabel('YouTube TV code')).toHaveCount(0);
 await page.getByRole('button',{name:'Forget YouTube link'}).click();await expect(page.getByLabel('YouTube TV code')).toBeVisible();
});
test('invalid codes and upstream failures keep input and show recovery',async({page})=>{
 await open(page);const code=page.getByLabel('YouTube TV code');await code.fill('000000000000');
 await page.getByRole('button',{name:'Link YouTube',exact:true}).click();await expect(page.locator('#youtube-feedback')).toContainText('wasn’t accepted');await expect(code).toHaveValue('000000000000');
 await code.fill('123456789012');await page.getByRole('button',{name:'Link YouTube',exact:true}).click();
 await page.getByLabel('Search YouTube',{exact:true}).fill('error');await page.getByRole('button',{name:'Search on YouTube',exact:true}).click();
 await expect(page.locator('#youtube-feedback')).toContainText('Check YouTube on the TV');await expect(page.getByLabel('Search YouTube',{exact:true})).toHaveValue('error');
 await expect(page.locator('#connection-label')).toHaveText('Connected on your network');
});
async function mockSpeech(page,denied=false){
 await page.addInitScript(({denied})=>{
  class Recognition{
   start(){window.__youtubeSpeech=this;if(denied)queueMicrotask(()=>{this.onerror?.({error:'not-allowed'});this.onend?.();});}
   stop(){this.onend?.();}abort(){window.__speechAborted=true;this.onend?.();}
  }
  Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:Recognition});
 },{denied});await page.reload();
}
test('dictation stays editable, never searches automatically and stops on close',async({page,request})=>{
 await mockSpeech(page);await link(page);
 await page.getByRole('button',{name:'Dictate',exact:true}).click();await expect(page.getByRole('button',{name:'Stop dictating'})).toBeVisible();
 await page.evaluate(()=>{const result=[{transcript:'TV Remote test'}];result.isFinal=true;window.__youtubeSpeech.onresult({results:[result]});window.__youtubeSpeech.onend();});
 await expect(page.getByLabel('Search YouTube',{exact:true})).toHaveValue('TV Remote test');
 expect(JSON.stringify(await(await request.get('/__test/commands')).json())).not.toContain('youtube');
 await page.getByLabel('Search YouTube',{exact:true}).fill('TV Remote edited');await page.getByRole('button',{name:'Search on YouTube',exact:true}).click();
 await expect(page.locator('#youtube-feedback')).toContainText('Search sent');
 await page.getByRole('button',{name:'Dictate',exact:true}).click();await page.getByRole('button',{name:'Close sheet'}).click();
 await expect(page.locator('#sheet')).not.toBeVisible();expect(await page.evaluate(()=>window.__speechAborted)).toBe(true);
});
test('denied microphone access preserves the draft',async({page})=>{
 await mockSpeech(page,true);await link(page);await page.getByLabel('Search YouTube',{exact:true}).fill('My draft');
 await page.getByRole('button',{name:'Dictate',exact:true}).click();await expect(page.locator('#youtube-feedback')).toContainText('wasn’t allowed');
 await expect(page.getByLabel('Search YouTube',{exact:true})).toHaveValue('My draft');await expect(page.getByRole('button',{name:'Search on YouTube',exact:true})).toBeEnabled();
});
test('unsupported dictation offers the phone keyboard without losing input',async({page})=>{
 await page.addInitScript(()=>{for(const key of ['SpeechRecognition','webkitSpeechRecognition'])Object.defineProperty(window,key,{configurable:true,value:undefined});});await page.reload();await link(page);
 const field=page.getByLabel('Search YouTube',{exact:true});await field.fill('Keep these words');await page.getByRole('button',{name:'Use keyboard dictation'}).click();
 await expect(field).toBeFocused();await expect(field).toHaveValue('Keep these words');await expect(page.locator('#youtube-feedback')).toContainText('microphone on your phone’s keyboard');
});
test('mobile sheet keeps input hit regions, clear focus and no horizontal overflow',async({page})=>{
 await link(page);await page.evaluate(()=>setTheme('light'));const field=page.getByLabel('Search YouTube',{exact:true});await field.click();
 const geometry=await field.evaluate(el=>{const r=el.getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el,outline:getComputedStyle(el).outlineStyle,height:r.height};});
 expect(geometry.overflow).toBe(false);expect(geometry.hit).toBe(true);expect(geometry.height).toBeGreaterThanOrEqual(44);expect(geometry.outline).toBe('none');
});
test('offline and outdated helpers show the right recovery guidance',async({page})=>{
 await page.route('**/api/state',async route=>{const response=await route.fetch(),state=await response.json();delete state.youtube;await route.fulfill({response,json:state});});
 await page.evaluate(()=>{delete snapshot.youtube;});await page.getByRole('button',{name:'YouTube search',exact:true}).click();
 await expect(page.locator('#sheet-body')).toContainText('updated PC helper');await page.getByRole('button',{name:'Close sheet'}).click();
 await page.unrouteAll({behavior:'wait'});await page.route('**/api/state',route=>route.abort());
 await page.evaluate(()=>{helperOnline=false;delete snapshot.youtube;render();});await page.getByRole('button',{name:'YouTube search',exact:true}).click();
 await expect(page.locator('#sheet-body')).toContainText('Keep your PC awake');
});
test('search opens directly beside Volume and returns focus without sending a TV key',async({page,request})=>{
 const search=page.getByRole('button',{name:'YouTube search',exact:true});
 await expect(search).toBeVisible();
 const volume=await page.locator('.volume-rocker').boundingBox(),button=await search.boundingBox(),pad=await page.locator('#dpad').boundingBox();
 expect(button.y).toBeGreaterThanOrEqual(volume.y+volume.height);expect(button.x+button.width).toBeLessThan(pad.x);
 expect(button.y+button.height).toBeLessThanOrEqual(pad.y+pad.height+1);
 await search.click();await expect(page.locator('#sheet-title')).toHaveText('YouTube search');
 expect(await(await request.get('/__test/commands')).json()).toEqual([]);
 await page.getByRole('button',{name:'Close sheet'}).click();await expect(search).toBeFocused();
});
