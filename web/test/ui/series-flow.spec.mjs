import {test,expect} from '@playwright/test';
import {choose} from './picker-helpers.mjs';
test.use({serviceWorkers:'block'});
test.beforeEach(async({page,request})=>{
 await request.get('/__test/reset');await page.goto('/#access='+'a'.repeat(64));
 await page.locator('#play-on-tv:enabled').click();
});
async function play(page){
 await choose(page,'Search in','aether');await choose(page,'Show','tv');
 await page.getByLabel('Title',{exact:true}).fill('Breaking Bad');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-tv-1396').click();
 await expect(page.locator('#movie-episode-picker')).toBeEnabled();
 await choose(page,'Play using','aether');
 await page.locator('#movie-play').click();await expect(page.locator('#cast-next')).toBeVisible();
 await expect(page.locator('#cast-toggle')).toBeEnabled();
}
const commands=async request=>(await(await request.get('/__test/commands')).json()).map(c=>c.cast);

test('a sleep timer says what it will do and can be turned off',async({page,request})=>{
 await play(page);
 const timer=page.getByRole('combobox',{name:'Sleep timer',exact:true});
 await expect(timer).toContainText('Off');
 await expect(page.locator('#cast-sleep-help')).toBeHidden();
 await choose(page,'Sleep timer','30');
 await expect(timer).toContainText('30 min left');
 await expect(page.locator('#cast-sleep-help')).toHaveText('Stops the video and saves your place, then turns off the TV.');
 await choose(page,'Sleep timer','end');
 await expect(timer).toContainText('End of episode');
 await choose(page,'Sleep timer','off');
 await expect(timer).toContainText('Off');
 await expect(page.locator('#cast-sleep-help')).toBeHidden();
 expect(await commands(request)).toEqual(['sleep','sleep','sleep']);
});

test('a finished episode counts down to the next one and the countdown can be cancelled',async({page,request})=>{
 await play(page);
 await request.get('/__test/end-episode-next');
 await expect(page.locator('#sheet-title')).toHaveText('Episode finished');
 await expect(page.locator('#up-next-count')).toHaveText(/^Starts in \d+ seconds?$/);
 const cancel=page.getByRole('button',{name:'Cancel countdown'});
 const box=await cancel.boundingBox();
 expect(box.height).toBeGreaterThanOrEqual(44);
 await cancel.click();
 await expect(page.locator('#up-next')).toBeHidden();
 await expect(page.locator('#guide-next')).toBeVisible();
 expect(await commands(request)).toEqual(['cancelNext']);
 expect((await(await request.get('/__test/starts')).json()).length).toBe(1);
});

test('Play next episode during the countdown starts it on the server and opens the player',async({page,request})=>{
 await play(page);
 await request.get('/__test/end-episode-next');
 await expect(page.locator('#up-next')).toBeVisible();
 let started=false;page.on('request',r=>{if(r.url().endsWith('/api/cast/start'))started=true;});
 await page.locator('#guide-next').click();
 await expect(page.locator('#sheet-title')).toHaveText('Now playing');
 await expect(page.locator('#cast-player-meta')).toContainText('Season 1, Episode 2');
 expect(started).toBe(false);
 expect(await commands(request)).toEqual(['next']);
});

test('the next-episode setting is offered for series and sent to the server',async({page,request})=>{
 await play(page);
 const setting=page.getByRole('combobox',{name:'Next episode',exact:true});
 await expect(setting).toContainText('Plays automatically');
 await choose(page,'Next episode','off');
 await expect(setting).toContainText('Waits for you');
 expect(await commands(request)).toEqual(['autoNext']);
});
