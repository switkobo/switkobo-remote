import {TVPlayer} from '../cast.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

for(const action of ['SetAVTransportURI','Play'])for(const same of [true,false]){
 test('missing '+action+' response is confirmed only on the same stream '+same,async()=>{
  const player=new TVPlayer('192.168.1.25');
  let lost=false,calls=0;
  const uri='http://local/stream';
  player.status=async()=>lost?{transport:'PLAYING',uri:same?uri:'http://local/other'}:{transport:'STOPPED'};
  player.soap=async name=>{if(name===action){calls++;lost=true;throw Object.assign(Error('timeout'),{noReply:true});}};
  const load=player.load({uri,title:'Title',duration:90});
  if(same)await load;else await assert.rejects(load,/timeout/);
  assert.equal(calls,1);
 });
}