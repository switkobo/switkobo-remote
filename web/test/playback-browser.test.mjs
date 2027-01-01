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
import {EventEmitter} from 'node:events';
import {browserPool} from '../playback-browser.mjs';
function fakeBrowser(){
  const b=new EventEmitter();
  b.isConnected=()=>!b.closed;
  b.close=async()=>{b.closed=true;b.emit('disconnected');};
  b.newContext=async options=>{
    const c=new EventEmitter();
    c.options=options;
    c.close=async()=>c.emit('close');
    return c;
  };
  return b;
}

test('Pixel shares concurrent launches and isolates contexts and guarded proxies',async()=>{
  const launches=[],acquire=browserPool(async()=>{
    const browser=fakeBrowser();launches.push(browser);return browser;
  });
  const other={server:'http://127.0.0.1:4001'};
  const [a,b]=await Promise.all([acquire(proxy),acquire(other)]);
  const [left,right]=await Promise.all([a.newContext({proxy:other}),b.newContext({serviceWorkers:'block'})]);
  assert.equal(launches.length,1);
  assert.deepEqual(left.options,{proxy});
  assert.deepEqual(right.options,{proxy:other,serviceWorkers:'block'});
  assert.deepEqual(a.contexts(),[left]);
  await left.close();
  assert.equal(a.contexts().length,0);
  await a.close();await a.close();
  assert.equal(b.isConnected(),true);
  assert.deepEqual(b.contexts(),[right]);
  await b.close();
  assert.equal(launches[0].closed,true);
});

test('a failed launch or disconnect cannot poison the next Pixel session',async()=>{
  let attempt=0,browser;
  const acquire=browserPool(async()=>{
    if(!attempt++)throw Error('failed');
    return browser=fakeBrowser();
  });
  await assert.rejects(acquire(proxy),/failed/);
  const first=await acquire(proxy);
  await browser.close();
  const second=await acquire(proxy);
  await first.close();
  assert.equal(second.isConnected(),true);
  assert.equal(attempt,3);
  await second.close();
});
