import test from 'node:test';
import assert from 'node:assert/strict';
import {watchMedia} from '../watch-library.mjs';
import {catalogItems} from '../catalog.mjs';
import {routes} from '../provider-race.mjs';
import {movieURL} from '../cast-source.mjs';
test('both old Movy hosts resume the exact same title on the current host',()=>{
 for(const host of ['movy.sx','www.movy.sx','movy.sc','www.movy.sc']){
  const m=watchMedia(null,'https://'+host+'/tv/249522/3/3');
  assert.equal(m.key,'tv:249522:3:3');assert.equal(m.provider,'movy');
  assert.equal(m.page,'https://www.movy.sc/tv/249522/3/3');
  assert.equal(movieURL(routes(m).movy()),m.page+'?play=true');
  const [row]=catalogItems([{url:'https://'+host+'/movie/123',text:'Example'}],'movy');
  assert.equal(row.page,'https://www.movy.sc/movie/123');
 }
});
test('Movy migration keeps host and route checks',()=>{
 assert.throws(()=>movieURL('https://www.movy.sc/tv/1'));
 assert.equal(watchMedia(null,'https://www.movy.sc.invalid/movie/1'),null);
});