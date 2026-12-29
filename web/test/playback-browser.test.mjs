import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {launchOptions} from '../playback-browser.mjs';
const proxy={server:'http://127.0.0.1:4000'};
test('Pixel uses the Termux executable for both catalog and player, keeping the egress proxy',()=>{
  const bin=join('prefix','bin','chromium-browser');
  const binary=join('prefix','lib','chromium','chrome');
  const options=launchOptions(proxy,'android','prefix',p=>p===bin||p===binary);
  assert.ok(options.args.includes('--browser-subprocess-path='+binary));
  assert.equal(options.executablePath,bin);
  assert.equal(options.proxy,proxy);
  assert.equal(options.channel,undefined);
  assert.equal(options.headless,true);
  assert.ok(options.args.includes('--force-webrtc-ip-handling-policy=disable_non_proxied_udp'));
});
test('a missing Pixel browser reports the correct host',()=>{
  assert.throws(()=>launchOptions(proxy,'android','prefix',()=>false),/Termux on the Pixel/);
});
test('desktop browser selection is unchanged',()=>{
  assert.equal(launchOptions(proxy,'win32').channel,'chromium');
  assert.equal(launchOptions(proxy,'linux').executablePath,undefined);
});