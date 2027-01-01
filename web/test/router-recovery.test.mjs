import test from 'node:test';
import assert from 'node:assert/strict';
import {TVRemote} from '../tv-router.mjs';
import {Screens} from '../screens.mjs';
import {CastManager} from '../cast.mjs';

const before='192.168.1.10',after='192.168.9.20',network=['192.168.9.3'];
function fixture(brand='samsung'){
 const profile={brand,address:before,name:'Living room'};
 const pairing={brand,address:before,token:'test',certificate:'fixture'};
 const store={data:{profile,pairing,shortcuts:['saved']},update(patch){Object.assign(this.data,patch);}};
 const candidate={brand,address:after};
 const calls=[];
 const remote=new TVRemote(store,{discover:async()=>[candidate],verify:async(ip,pin)=>ip===after&&pin===pairing});
 const tv=remote.adapter();
 tv.state='reconnecting';
 tv.connect=options=>calls.push(options);
 return {store,remote,tv,candidate,calls};
}
for(const brand of ['lg','samsung']){
 test(brand+' updates only the verified address and resumes with existing credentials',async()=>{
  const {remote,store,calls}=fixture(brand);
  const saved=structuredClone(store.data);
  assert.equal(await remote.recover(network),true);
  saved.profile.address=saved.pairing.address=after;
  assert.deepEqual(store.data,saved);
  assert.deepEqual(calls,[{automatic:true}]);
 });
 test(brand+' preserves credentials on mismatched, ambiguous and insecure results',async()=>{
  const {remote,store,candidate,calls}=fixture(brand);
  remote.verify=async()=>false;
  await remote.recover(network,true);
  remote.verify=async()=>true;
  remote.discover=async()=>[candidate,{...candidate,address:'192.168.9.21'}];
  await remote.recover(network,true);
  remote.discover=async()=>[candidate];
  store.data.pairing.certificate='';
  await remote.recover(network,true);
  assert.equal(store.data.profile.address,before);
  assert.deepEqual(calls,[]);
 });
}
test('a disconnect, preference change or newer network invalidates pending discovery',async()=>{
 for(const cancel of [f=>f.remote.disconnect(),f=>f.store.data.autoReconnect=false,f=>f.remote.recover([],true)]){
  const f=fixture();
  const job=f.remote.recover(network);
  cancel(f);await job;
  assert.equal(f.store.data.profile.address,before);
  assert.deepEqual(f.calls,[]);
 }
});
test('a conflicting old address can recover, but a standby TV cannot trigger repeated searches',async()=>{
 const {remote,tv,candidate}=fixture();
 let count=0;
 remote.discover=async()=>{count++;return [];};
 await remote.recover(network);await remote.recover(network);
 assert.equal(count,1);
 tv.state='failed';tv.pinMismatch=true;
 remote.discover=async()=>[candidate];
 assert.equal(await remote.recover(network,true),true);
});
for(const personal of [true,false])test((personal?'phone':'laptop')+' rejoins only with its secret after the old endpoint is offline',async()=>{
 const screens=new Screens(),auth=screens.register(before,personal);
 if(!personal)screens.pair('controller',auth.code,'viewer');
 const s=screens.entries.get(auth.id);
 assert.throws(()=>screens.sync(after,auth),{status:503});
 s.seen-=17000;
 assert.throws(()=>screens.sync(after,{...auth,secret:'invalid'}),{status:410});
 assert.throws(()=>screens.get(auth.id,after,auth.secret,'viewer'),{status:503});
 assert.equal(s.ip,before);
 const player=new CastManager({store:{data:{}}});
 Object.assign(player,{player:s,address:before,token:'demo',browserStream:{serve:()=>true}});
 player.data.state='playing';
 await player.refresh();
 assert.equal(player.active(),true);
 assert.equal(screens.sync(after,auth).paired,true);
 assert.equal(screens.get(auth.id,after,auth.secret,'viewer'),s);
 assert.equal(s.ip,after);
 const read=ip=>player.handle({socket:{remoteAddress:ip},method:'GET'},{writeHead:status=>({end:()=>status})},{pathname:'/media/demo/index.m3u8'});
 assert.equal(await read(before),404);
 assert.equal(await read(after),true);
 s.seen-=personal?91000:16*60000;
 assert.throws(()=>screens.sync(before,auth),{status:410});
});
test('after a router reboot the laptop can rejoin without a fresh pairing code',()=>{
 const screens=new Screens(),auth=screens.register(before);
 const chosen=screens.pair('controller',auth.code,'viewer');
 screens.entries.get(auth.id).seen-=4*60000;
 assert.deepEqual(screens.list('viewer'),[]);
 assert.throws(()=>screens.get(auth.id,after,null,'viewer'),{status:409});
 assert.equal(screens.sync(after,auth).paired,true);
 assert.deepEqual(screens.list('viewer'),[chosen]);
 assert.deepEqual(screens.list('someone else'),[]);
});
test('a prolonged interruption saves the last confirmed position for Resume',async()=>{
 const screens=new Screens(),auth=screens.register(before,true);
 const s=screens.entries.get(auth.id),player=new CastManager({store:{data:{}}});
 const points=[];
 player.sessionLibrary={record:(_,point)=>points.push(point.position)};
 player.confirmed={position:154,duration:800};
 player.player=s;
 player.data.state='playing';
 s.seen-=61000;
 await player.refresh();
 assert.equal(player.data.state,'error');
 assert.match(player.data.message,/resume/i);
 assert.deepEqual(points,[154]);
});
