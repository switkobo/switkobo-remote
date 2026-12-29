import {test,expect} from '@playwright/test';

test.use({serviceWorkers:'block'});

const commands=async request=>(await (await request.get('/__test/commands')).json()).map(command=>command.key);

test.beforeEach(async({page,request})=>{
  await request.get('/__test/reset');
  await page.goto('/#access='+'a'.repeat(64));
  await expect(page.locator('#connection-label')).toHaveText('Connected on your network');
});

test('keyboard shortcuts send TV commands even after clicking a remote button',async({page,request})=>{
  await page.locator('#mode-buttons').click();
  await expect(page.locator('#mode-buttons')).toBeFocused();
  const expected=[];
  for(const [key,command] of [
    ['ArrowUp','UP'],['ArrowDown','DOWN'],['ArrowLeft','LEFT'],['ArrowRight','RIGHT'],['Backspace','RETURN'],
    ['Home','HOME'],['+','VOLUP'],['=','VOLUP'],['-','VOLDOWN'],['m','MUTE'],
    ['PageUp','CHUP'],['PageDown','CHDOWN'],['p','PLAY'],['k','PAUSE'],['7','7'],
  ]){
    await page.keyboard.press(key);
    expected.push('KEY_'+command);
    await expect.poll(()=>commands(request)).toEqual(expected);
  }
  await page.locator('#mode-buttons').blur();
  await page.keyboard.press('Enter');
  await expect.poll(()=>commands(request)).toEqual([...expected,'KEY_ENTER']);
});

test('keeps native button activation, text editing, and modal keyboard input',async({page,request})=>{
  await page.getByRole('button',{name:'Up',exact:true}).press('Enter');
  await expect.poll(()=>commands(request)).toEqual(['KEY_UP']);
  const editor=page.locator('#test-editor');
  await page.locator('#remote-screen').evaluate(remote=>{
    const editor=document.createElement('div');editor.id='test-editor';editor.contentEditable='true';remote.append(editor);
  });
  await editor.pressSequentially('mpk12');
  await editor.press('Backspace');
  await expect(editor).toHaveText('mpk1');
  await page.getByRole('button',{name:'More controls'}).click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('m');
  await expect(page.getByRole('dialog',{name:'More controls'})).toBeVisible();
  expect(await commands(request)).toEqual(['KEY_UP']);
});

test('ignores modifiers and does not repeat toggle commands',async({page,request})=>{
  await page.keyboard.press('Control+ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.down('m');
  await expect.poll(()=>commands(request)).toEqual(['KEY_MUTE']);
  await page.keyboard.down('m');
  await page.keyboard.up('m');
  await page.keyboard.press('ArrowRight');
  await expect.poll(()=>commands(request)).toEqual(['KEY_MUTE','KEY_RIGHT']);
});

test('lists the shortcuts in Settings and remembers when they are turned off',async({page,request})=>{
  await page.locator('#header-settings').click();
  await page.getByRole('button',{name:'Keyboard shortcuts',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Keyboard shortcuts'});
  await expect(dialog.getByText('Arrow keys')).toBeVisible();
  await expect(dialog.getByText('Play / pause')).toBeVisible();
  const toggle=dialog.getByRole('switch',{name:'Keyboard controls'});
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await page.reload();
  await expect(page.locator('#connection-label')).toHaveText('Connected on your network');
  await page.keyboard.press('ArrowRight');
  await page.locator('#header-settings').click();
  await page.getByRole('button',{name:'Keyboard shortcuts',exact:true}).click();
  await expect(toggle).not.toBeChecked();
  expect(await commands(request)).toEqual([]);
});
