import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
const link='/#access='+'a'.repeat(64);
async function fresh(page,request){
 await request.get('/__test/reset');await request.get('/__test/profiles');
 await page.route('**/api/state',async route=>{
  const data=await (await route.fetch()).json();
  data.catalog.tmdb={region:'NG'};
  await route.fulfill({json:data});
 });
 await page.route('**/api/catalog/regions',r=>r.fulfill({json:{regions:[{code:'NG',name:'Nigeria'},{code:'GB',name:'United Kingdom'}]}}));
 await page.goto(link);await page.locator('#play-on-tv').click();
 await expect(page.locator('.chooser h3')).toHaveText('Who’s watching?');
}
// A browser that has never entered a PIN: the helper knows devices by this key.
async function anotherDevice(page){
 await page.evaluate(()=>{localStorage.removeItem('cinema-device');});
 await page.reload();await page.locator('#play-on-tv').click();
 await expect(page.locator('.chooser h3')).toHaveText('Who’s watching?');
}
test.afterEach(async({request})=>{await request.get('/__test/profiles');});

test('a profile PIN is set in the editor and asked for on a device that has not entered it',async({page,request})=>{
 test.slow();
 const errors=[];page.on('pageerror',e=>{if(!/access control checks/.test(e.message))errors.push(e.message);}); // WebKit reports a poll cut off by a reload
 await fresh(page,request);
 await page.locator('#manage-people').click();await page.locator('[data-person=main]').click();
 await expect(page.locator('.pin-row')).toContainText('Not set');
 await page.locator('#pin-set').click();
 await expect(page.locator('.pin-step h3')).toHaveText('Set a PIN for Home');
 const fresher=page.locator('#pin-new');
 await expect(fresher).toBeFocused();
 await expect(fresher).toHaveAttribute('inputmode','numeric');
 await expect(page.getByLabel('New 4 digit PIN')).toHaveCount(1);
 // Letters never reach the field, and the two entries must agree.
 await fresher.pressSequentially('4a8b21');await expect(fresher).toHaveValue('4821');
 await page.locator('#pin-repeat').fill('4822');
 await page.locator('#pin-form [type=submit]').click();
 await expect(page.locator('#viewer-error')).toHaveText('The two new PINs do not match.');
 await page.locator('#pin-repeat').fill('4821');
 const saved=page.waitForResponse('**/api/library/pin');
 await page.locator('#pin-form [type=submit]').click();
 const body=await (await saved).text();
 expect(body).not.toContain('4821');expect(body).not.toContain('hash');
 await expect(page.locator('.pin-row')).toContainText('Set');
 await expect(page.locator('#pin-set')).toHaveText('Change PIN');
 await expect(page.locator('#pin-remove')).toBeVisible();
 await expect(page.locator('#kids-profile')).toBeDisabled();
 // The device that set the PIN stays in. The label says the profile is protected, in words.
 await page.locator('#cinema-back').click();await page.locator('#manage-people').click();
 await expect(page.locator('[data-person=main]')).toContainText('PIN protected');
 await page.locator('[data-person=main]').click();
 await expect(page.locator('#sheet-title')).toHaveText('Discover');

 await anotherDevice(page);
 await page.locator('[data-person=main]').click();
 await expect(page.locator('.pin-step h3')).toHaveText('Enter the PIN for Home');
 const entry=page.locator('#pin-current');
 await expect(entry).toBeFocused();
 await expect(page.getByLabel('4 digit PIN')).toHaveAttribute('type','password');
 await entry.fill('0000');
 const refused=page.waitForResponse('**/api/library/unlock');
 await entry.press('Enter');
 expect((await refused).status()).toBe(403);
 await expect(page.locator('#viewer-error')).toHaveText('Wrong PIN. 4 tries left before a wait.');
 await expect(page.locator('#viewer-error')).toHaveAttribute('role','alert');
 await expect(entry).toHaveValue('');
 await entry.fill('4821');
 await page.locator('#pin-form [type=submit]').click();
 await expect(page.locator('#sheet-title')).toHaveText('Discover');
 // Unlocked once, this device is not asked again.
 await page.reload();await page.locator('#play-on-tv').click();
 await expect(page.locator('#sheet-title')).toHaveText('Discover');
 expect(errors).toEqual([]);
});

test('repeated wrong PINs make the device wait and say for how long',async({page,request})=>{
 await fresh(page,request);
 const key='c'.repeat(64);
 const set=await request.post('/api/library/pin',{headers:{Authorization:'Bearer '+'a'.repeat(64),'X-Cinema-Device':key},data:{pin:'4821'}});
 expect(set.status()).toBe(200);
 await page.reload();await page.locator('#play-on-tv').click();
 await page.locator('[data-person=main]').click();
 const entry=page.locator('#pin-current'),unlock=page.locator('#pin-form [type=submit]');
 for(let attempt=0;attempt<5;attempt++){
  await entry.fill('1111');
  const answered=page.waitForResponse('**/api/library/unlock');
  await unlock.click();await answered;
  await expect(entry).toHaveValue('');
 }
 await expect(page.locator('#viewer-error')).toHaveText('Wrong PIN.');
 await expect(page.locator('#pin-wait')).toContainText(/You can try again in \d+ seconds/);
 await expect(unlock).toBeDisabled();await expect(entry).toBeDisabled();
 // Leaving the step and coming back does not reset the wait.
 await page.locator('#pin-cancel').click();
 await expect(page.locator('.chooser h3')).toHaveText('Who’s watching?');
 await page.locator('[data-person=main]').click();
 await expect(page.locator('#pin-wait')).toContainText('You can try again in');
 await expect(page.locator('#pin-form [type=submit]')).toBeDisabled();
});

test('a kids profile is labelled, shows only rated titles and cannot start a blocked one',async({page,request})=>{
 await fresh(page,request);
 await page.locator('#add-person').click();
 await page.locator('#viewer-name').fill('Ada');
 await page.locator('#kids-profile').check();
 expect((await page.locator('#kids-profile').boundingBox()).width).toBeLessThan(30);
 await expect(page.locator('#kids-help')).toContainText('rated PG or lower');
 await expect(page.locator('#viewer-region-picker')).toBeEnabled();
 await page.locator('#viewer-region-picker').click();
 await page.getByRole('option',{name:'Nigeria'}).click();
 const created=page.waitForResponse('**/api/library/profile');
 await page.locator('#viewer-form [type=submit]').click();await created;
 // Creating a kids profile does not put the parent's phone into it.
 const ada=page.locator('.person',{hasText:'Ada'});
 await expect(ada).toContainText('Kids');
 await expect(page.locator('#manage-people')).toBeVisible();
 await ada.click();
 await expect(page.locator('.spot-title')).toHaveText('New horizons');
 await expect(page.locator('#sheet-body')).not.toContainText('Interstellar');
 await expect(page.locator('#sheet-body')).not.toContainText('Breaking Bad');
 // The helper refuses the blocked film even when the app is bypassed.
 const started=await page.evaluate(async()=>{
  const headers={Authorization:'Bearer '+'a'.repeat(64),'Content-Type':'application/json','X-Cinema-Profile':localStorage.getItem('cinema-viewer'),'X-Cinema-Device':localStorage.getItem('cinema-device')};
  const send=async(path,data)=>{const r=await fetch('/api/'+path,{method:'POST',headers,body:JSON.stringify(data)});return {status:r.status,...await r.json()};};
  return {play:await send('cast/start',{url:'https://cinejoy.pk/movie/157336',media:{id:'157336',type:'movie',source:'tmdb',title:'Interstellar'}}),
   search:await send('catalog/search',{query:'Interstellar',source:'cinejoy'}),details:await send('catalog/details',{id:'157336',type:'movie',source:'cinejoy'})};
 });
 expect(started.play.status).toBe(403);
 expect(started.play.error).toBe('This title is not available on a kids profile.');
 expect(started.search.results).toEqual([]);
 expect(started.details.status).toBe(403);
 expect(await (await request.get('/__test/starts')).json()).toEqual([]);
 // In the kids profile the chooser offers no profile management.
 await page.locator('#viewer-picker').click();
 await expect(page.locator('.kids-note')).toHaveText('Open another profile to manage profiles.');
 await expect(page.locator('#manage-people,#add-person')).toHaveCount(0);
 // No profile has a PIN yet, so Home opens, and it still has the whole catalogue.
 await page.locator('[data-person=main]').click();
 await expect(page.locator('#sheet-body')).toContainText('Interstellar');
});

test('with a PIN in the household a kids profile cannot be left without it',async({page,request})=>{
 await fresh(page,request);
 const admin={Authorization:'Bearer '+'a'.repeat(64),'X-Cinema-Device':'d'.repeat(64)};
 const made=await (await request.post('/api/library/profile',{headers:admin,data:{action:'create',name:'Ada',kids:true}})).json();
 const kid=made.viewer.profiles.find(p=>p.kids).id;
 expect((await request.post('/api/library/profile',{headers:admin,data:{action:'create',name:'Mum'}})).status()).toBe(200);
 const mum=(await (await request.get('/api/library',{headers:admin})).json()).viewer.profiles.find(p=>p.name==='Mum').id;
 expect((await request.post('/api/library/pin',{headers:{...admin,'X-Cinema-Profile':mum},data:{pin:'2468'}})).status()).toBe(200);
 await page.reload();await page.locator('#play-on-tv').click();
 await page.locator('[data-person="'+kid+'"]').click();
 await expect(page.locator('.spot-title')).toHaveText('New horizons');
 await page.locator('#viewer-picker').click();
 await page.locator('[data-person=main]').click();
 await expect(page.locator('.pin-step h3')).toHaveText('Enter a PIN to open Home');
 await expect(page.locator('.pin-step .help')).toContainText('Use the PIN of any profile that has one.');
 // Going back leaves the child where they were.
 await page.locator('#pin-cancel').click();
 await expect(page.locator('.chooser h3')).toHaveText('Who’s watching?');
 await page.locator('[data-person=main]').click();
 await page.locator('#pin-current').fill('2468');
 await page.locator('#pin-form [type=submit]').click();
 await expect(page.locator('#sheet-body')).toContainText('Interstellar');
 await page.locator('#viewer-picker').click();
 await expect(page.locator('#manage-people')).toBeVisible();
});
