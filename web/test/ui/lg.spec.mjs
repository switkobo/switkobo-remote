import {test,expect} from '@playwright/test';
import {choose} from './picker-helpers.mjs';
test.use({serviceWorkers:'block'});
test.beforeEach(async({page,request})=>{
 await request.get('/__test/reset');await page.goto('/#access='+'a'.repeat(64));
 await expect(page.locator('#connection-label')).toHaveText('Connected on your network');
});
test('manual setup selects LG and preserves its brand in the saved profile',async({page})=>{
 await page.locator('#edit-tv').click();await page.locator('#manual-tv').click();
 await choose(page,'TV brand','lg');await page.getByLabel('TV name',{exact:true}).fill('LG LM63');
 await page.getByLabel('TV IP address',{exact:true}).fill('192.168.0.40');
 await page.getByRole('button',{name:'Save and connect',exact:true}).click();
 await expect(page.locator('#pairing-title')).toHaveText('You’re connected');
 expect(await page.evaluate(()=>snapshot.profile.brand)).toBe('lg');
 await page.getByRole('button',{name:'Open remote',exact:true}).click();
 await expect(page.locator('#tv-name')).toHaveText('LG LM63');
 await page.locator('#edit-tv').click();await page.getByRole('button',{name:'Edit saved TV details'}).click();
 await expect(page.locator('#tv-brand')).toHaveValue('lg');
});
test('changing only the brand submits a new profile instead of reusing Samsung pairing',async({page})=>{
 await page.locator('#edit-tv').click();await page.getByRole('button',{name:'Edit saved TV details'}).click();
 await choose(page,'TV brand','lg');
 await page.getByRole('button',{name:'Save and connect',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>snapshot.profile.brand)).toBe('lg');
});
