import {choose} from './picker-helpers.mjs';
import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
test.beforeEach(async({page,request})=>{await request.get('/__test/reset');await page.goto('/#access='+'a'.repeat(64));await expect(page.locator('#connection-label')).toHaveText('Connected on your network');});
test('device file selection needs confirmation and can be cancelled',async({page,request})=>{
 await page.locator('#play-on-tv').click();
 await expect(page.locator('#movie-link')).toHaveCount(0);
 await page.locator('#device-file').setInputFiles({name:'test.mp4',mimeType:'video/mp4',buffer:Buffer.alloc(24)});await expect(page.locator('#file-confirm')).toBeVisible();await page.locator('#choose-video').click();
 await expect(page.locator('#file-confirm')).toBeHidden();
 expect(await(await request.get('/__test/starts')).json()).toEqual([]);
});
test('pause, seek, subtitles and stop send authenticated session controls once',async({page,request})=>{
 await page.locator('#play-on-tv').click();await page.locator('#movie-search').fill('Interstellar');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-157336').click();await page.locator('#movie-play').click();await expect(page.getByRole('button',{name:'Pause movie',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Pause movie',exact:true}).click();await expect(page.locator('#cast-status')).toHaveText('Paused');await page.getByRole('button',{name:'Resume movie',exact:true}).click();
 await page.locator('#cast-seek').evaluate(el=>{el.value='1200';el.dispatchEvent(new Event('input',{bubbles:true}));});await expect(page.locator('#cast-elapsed')).toHaveText('20:00');expect((await(await request.get('/__test/commands')).json()).filter(c=>c.cast==='seek')).toHaveLength(0);
 await page.locator('#cast-seek').dispatchEvent('change');await expect(page.locator('#cast-elapsed')).toHaveText('20:00');
 await choose(page,'Subtitles','0');await expect(page.locator('#cast-subtitle')).toHaveValue('0');
 const commands=await(await request.get('/__test/commands')).json();expect(commands).toEqual([{cast:'pause'},{cast:'play'},{cast:'seek',position:1200},{cast:'subtitle',subtitle:'0'}]);
 await page.getByRole('button',{name:'Stop playback',exact:true}).click();await expect(page.locator('#movie-play')).toBeEnabled();
});
test('source errors return to the selected title and the sheet supports keyboard dismissal',async({page,request})=>{
 await page.locator('#play-on-tv').click();await page.locator('#movie-search').fill('Interstellar');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-157336').click();await page.locator('#movie-play').click();await request.get('/__test/cast-error');
 await expect(page.locator('#movie-detail-error')).toContainText('No supported video');await expect(page.locator('#change-server')).toBeVisible();await page.keyboard.press('Escape');await expect(page.locator('#sheet')).not.toBeVisible();await expect(page.locator('#play-on-tv')).toBeFocused();
});
test('playback sheets fit narrow screens and honor both color schemes',async({page})=>{
 await page.setViewportSize({width:320,height:640});await page.locator('#play-on-tv').click();await page.locator('#movie-search').fill('Interstellar');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-157336').click();await page.locator('#movie-play').click();await expect(page.locator('#cast-title')).toHaveText('Interstellar');
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
  const bounds=await page.locator('#sheet').boundingBox();expect(bounds.x).toBeGreaterThanOrEqual(0);expect(bounds.x+bounds.width).toBeLessThanOrEqual(320);expect(bounds.y+bounds.height).toBeLessThanOrEqual(641);
  const width=await page.locator('#sheet-body').evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth}));expect(width.scroll).toBeLessThanOrEqual(width.client+1);await expect(page.getByRole('button',{name:'Stop playback',exact:true})).toBeVisible();
 }
});

test('device transfer sends only the selected file, then starts its token',async({page})=>{
 await page.route('**/api/video/begin',r=>r.fulfill({json:{id:'test-id',chunk:16}}));
 const offsets=[];
 await page.route('**/api/video/chunk',r=>{const req=r.request();offsets.push(Number(req.headers()['x-offset']));return r.fulfill({json:{offset:offsets.at(-1)+req.postDataBuffer().length}});});
 await page.route('**/api/cast/start',r=>r.fulfill({status:409,json:{error:'Test receiver'}}));
 await page.locator('#play-on-tv').click();
 await page.locator('#device-file').setInputFiles({name:'test.mp4',mimeType:'video/mp4',buffer:Buffer.alloc(24)});
 const start=page.waitForRequest(r=>r.url().endsWith('/api/cast/start'));
 await page.locator('#send-video').click();
 expect((await start).postDataJSON()).toEqual({uploadId:'test-id'});expect(offsets).toEqual([0,16]);
});

test('a failed replacement explains recovery while the current playback controls remain usable',async({page,request})=>{
 await page.locator('#play-on-tv').click();await page.locator('#movie-search').fill('Interstellar');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-157336').click();await page.locator('#movie-play').click();await expect(page.locator('#cast-title')).toHaveText('Interstellar');await request.get('/__test/cast-prepare-failed');await expect(page.locator('#cast-status')).toContainText('current video was kept playing');await expect(page.getByRole('button',{name:'Pause movie',exact:true})).toBeEnabled();await expect(page.getByRole('button',{name:'Stop playback',exact:true})).toBeEnabled();
});

test('missing tracks and failed subtitle files show different guidance without disabling playback',async({page,request})=>{
 await page.locator('#play-on-tv').click();await page.locator('#movie-search').fill('Interstellar');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-157336').click();await page.locator('#movie-play').click();await expect(page.locator('#cast-title')).toHaveText('Interstellar');await request.get('/__test/cast-no-subtitles');await expect(page.locator('#cast-subtitle-help')).toContainText('does not include subtitle tracks');await expect(page.locator('#cast-toggle')).toBeEnabled();await request.get('/__test/cast-subtitles-failed');await expect(page.locator('#cast-subtitle-help')).toContainText('could not be loaded');await expect(page.locator('#cast-toggle')).toBeEnabled();
});

async function startPlayer(page){await page.locator('#play-on-tv').click();await page.locator('#movie-search').fill('Interstellar');await page.locator('#movie-search-submit').click();await page.locator('#movie-result-157336').click();await page.locator('#movie-play').click();await expect(page.locator('#cast-toggle')).toBeEnabled();}

test('optional automatic ceilings and fixed 4K appear during playback',async({page})=>{
 await startPlayer(page);
 for(const value of ['auto1080','auto2160','2160','720']){
  await choose(page,'Video quality',value);
  await expect(page.locator('#cast-quality')).toHaveValue(value);
 }
});
test('now playing can change quality without starting another movie or losing playback controls',async({page,request})=>{
 await startPlayer(page);await choose(page,'Subtitles','0');await page.locator('#cast-toggle').click();
 const starts=await(await request.get('/__test/starts')).json();await choose(page,'Video quality','720');await expect(page.locator('#cast-quality')).toHaveValue('720');await expect(page.locator('#cast-player-device')).toContainText('720p');await expect(page.locator('#cast-subtitle')).toHaveValue('0');await expect(page.locator('#cast-status')).toHaveText('Paused');await expect(page.locator('#cast-toggle')).toHaveAttribute('aria-label','Resume movie');
 expect(await(await request.get('/__test/starts')).json()).toHaveLength(starts.length);expect((await(await request.get('/__test/commands')).json()).filter(c=>c.cast==='quality')).toEqual([{cast:'quality',quality:720}]);
 await page.screenshot({path:test.info().outputPath('quality-selector.png')});expect(await page.locator('#sheet-body').evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
 await request.get('/__test/cast-one-quality');await expect(page.getByRole('combobox',{name:'Video quality',exact:true})).toBeDisabled();await expect(page.locator('#cast-quality-help')).toContainText('one video quality');await expect(page.locator('#cast-toggle')).toBeEnabled();
});

test('a failed quality request restores the current resolution and remains usable',async({page})=>{
 await startPlayer(page);const quality=await page.locator('#cast-quality').inputValue();await page.route('**/api/cast/control',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Could not prepare that quality.'})}));await choose(page,'Video quality',quality==='720'?'480':'720');await expect(page.locator('#sheet-notice')).toContainText('Could not prepare');await expect(page.locator('#cast-quality')).toHaveValue(quality);await expect(page.getByRole('combobox',{name:'Video quality',exact:true})).toBeEnabled();await expect(page.locator('#cast-toggle')).toBeEnabled();
});

test('seek previews stay selected until confirmation and pending changes can be stopped safely',async({page,request})=>{
 await startPlayer(page);let release;const held=new Promise(resolve=>release=resolve);
 await page.route('**/api/cast/control',async route=>{if(route.request().postDataJSON().action==='seek'){const response=await route.fetch();await held;await route.fulfill({response});}else await route.continue();});
 await page.locator('#cast-seek').evaluate(el=>{el.value='1200';el.dispatchEvent(new Event('input',{bubbles:true}));});await expect(page.locator('#cast-elapsed')).toHaveText('20:00');expect((await(await request.get('/__test/commands')).json()).filter(c=>c.cast==='seek')).toHaveLength(0);
 await page.locator('#cast-seek').dispatchEvent('change');await expect(page.locator('#cast-status')).toHaveText('Seeking to 20:00…');await expect(page.locator('#cast-elapsed')).toHaveText('20:00');await expect(page.locator('#cast-toggle')).toBeDisabled();await expect(page.locator('#cast-stop')).toBeEnabled();
 await page.locator('#cast-stop').click();await expect(page.locator('#movie-play')).toBeVisible();release();await page.waitForResponse(r=>r.url().endsWith('/api/cast/control'));await page.evaluate(()=>poll());await expect(page.locator('#cast-title')).toHaveCount(0);expect((await(await request.get('/__test/commands')).json()).filter(c=>c.cast)).toEqual([{cast:'seek',position:1200},{cast:'stop'}]);
});

test('failed playback commands recover without claiming success',async({page})=>{
 await startPlayer(page);await page.route('**/api/cast/control',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'The TV did not confirm that change. Try again.'})}));await page.locator('#cast-toggle').click();await expect(page.locator('#sheet-notice')).toContainText('did not confirm');await expect(page.locator('#cast-toggle')).toHaveAttribute('aria-label','Pause movie');await expect(page.locator('#cast-toggle')).toBeEnabled();await expect(page.locator('#cast-status')).toHaveText('Playing');
});

test('player volume keys work independently and stay disabled when the TV remote disconnects',async({page,request})=>{
  await startPlayer(page);await page.locator('#cast-mute').click();await page.locator('#cast-volume-down').click();await page.locator('#cast-volume-up').click();expect(await(await request.get('/__test/commands')).json()).toEqual([{key:'MUTE'},{key:'KEY_VOLDOWN'},{key:'KEY_VOLUP'}]);await request.get('/__test/offline');await expect(page.locator('#cast-mute')).toBeDisabled();await expect(page.locator('#cast-volume-help')).toBeVisible();await expect(page.locator('#cast-toggle')).toBeEnabled();await page.locator('#cast-toggle').click();await expect(page.locator('#cast-status')).toHaveText('Paused');
});

test('a resumed series keeps episode identity in the player and across reloads',async({page,request})=>{
 await request.get('/__test/history');await page.locator('#play-on-tv').click();await page.locator('#movie-view-history').click();await page.locator('.watch-history [data-history-key="tv:1396:2:2"]').click();await page.locator('#library-resume').click();await expect(page.locator('#cast-toggle')).toBeEnabled();await expect(page.locator('#cast-title')).toHaveText('Breaking Bad');await expect(page.locator('#cast-player-meta')).toHaveText('Season 2, Episode 2 Grilled');await expect(page.locator('#cast-player-art')).toHaveAttribute('data-poster-key','movy-tv-1396');await page.reload();await page.locator('#play-on-tv').click();await expect(page.locator('#cast-title')).toHaveText('Breaking Bad');await expect(page.locator('#cast-player-meta')).toContainText('Season 2, Episode 2');await expect(page.locator('#cast-elapsed')).toHaveText('10:00');
});

test('now playing shows the current server and lets the viewer switch',async({page})=>{
 await startPlayer(page);
 const server=page.locator('#cast-server');
 await expect(page.locator('#cast-server-row')).toBeVisible();
 const other=await server.inputValue()==='movy'?'cinejoy':'movy';
 await choose(page,'Playback server',other);
 await expect(server).toHaveValue(other);
 await expect(page.locator('#cast-toggle')).toBeEnabled();
});
