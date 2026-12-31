import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
const open=async page=>{await page.setViewportSize({width:390,height:844});await page.goto('/#access='+'a'.repeat(64));await expect(page.locator('#connection-label')).toHaveText('Connected on your network');};
test('Cinema button shows the last watched title with its artwork',async({page,request})=>{
 await request.get('/__test/reset');await request.get('/__test/history');await open(page);
 const button=page.locator('#play-on-tv');
 await expect(page.locator('#cinema-entry-note')).toHaveText('Continue Breaking Bad');
 await expect(button).toHaveAttribute('data-art','poster');
 await expect(page.locator('#cinema-entry-art')).toBeVisible();
 await expect(button).toHaveAccessibleName('Cinema Continue Breaking Bad');
 // The label must stay clear of the bright end of the artwork.
 const [copy,box]=await Promise.all([page.locator('.cinema-entry-copy').boundingBox(),button.boundingBox()]);
 expect(copy.x+copy.width).toBeLessThanOrEqual(box.x+box.width*.75);
 await button.click();await expect(page.locator('#sheet')).toBeVisible();
});
test('Cinema button stays plain when nothing has been watched',async({page,request})=>{
 await request.get('/__test/reset');await open(page);
 await expect(page.locator('#play-on-tv')).toHaveAccessibleName('Cinema');
 await expect(page.locator('#cinema-entry-note')).toBeHidden();
 await expect(page.locator('#cinema-entry-art')).toBeHidden();
 await expect(page.locator('#play-on-tv')).not.toHaveAttribute('data-art');
});
