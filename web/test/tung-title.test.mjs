import test from 'node:test';
import assert from 'node:assert/strict';
import {TungTitle} from '../cast-source.mjs';

const site=new URL('https://media.tung.download/title/movie/157336');
const limited=(path,header)=>({url:()=>new URL(path,site).href,status:()=>429,headers:()=>({'retry-after':header})});
test('waits for the title Play button, ignores the carousel and clicks once',async()=>{
 const title=new TungTitle(site);
 let visible=false,clicks=0;
 const page={url:()=>site.href,locator(selector){
  assert.equal(selector,'button#m-play:visible');
  return {isVisible:async()=>visible,click:async()=>clicks++};
 }};
 await title.play(page);assert.equal(clicks,0);
 visible=true;
 await title.play(page);await title.play(page);assert.equal(clicks,1);
 await assert.rejects(new TungTitle(site).play({...page,url:()=>site.origin+'/title/movie/123'}),/changed the selected/);
});
test('only relevant first-party limits stop a title before or after clicking',async t=>{
 t.mock.method(Date,'now',()=>1000000);
 for(const path of ['/api/pass','/api/streams/movie/157336',site.pathname]){
  const title=new TungTitle(site);
  assert.equal(title.limited(limited('https://example.org/api/pass')),false);
  assert.equal(title.limited(limited('/api/poster')),false);
  title.check();
  assert.equal(title.limited(limited(path)),true);
  await assert.rejects(title.play({}),e=>e.status===429&&/Wait/.test(e.message));
  const next=Date.now()+121000;Date.now.mock.mockImplementation(()=>next);
 }
});
test('no Retry-After throttles fresh opens for two minutes, then releases them',t=>{
 const now=2000000;
 t.mock.method(Date,'now',()=>now);
 new TungTitle(site).limited(limited('/api/pass'));
 Date.now.mock.mockImplementation(()=>now+10_000);
 assert.throws(()=>new TungTitle(site).check(),/Wait 110 seconds/);
 Date.now.mock.mockImplementation(()=>now+121_000);
 new TungTitle(site).check();
});
test('a longer provider Retry-After window takes precedence',()=>{
 const title=new TungTitle(site);
 title.limited(limited('/api/pass'));
 title.limited(limited('/api/streams','300'));
 assert.throws(()=>new TungTitle(site).check(),/Wait (300|299) seconds/);
});
