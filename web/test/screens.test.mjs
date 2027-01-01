import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Screens} from '../screens.mjs';

test('Laptop registration is private, expires and requires the current pairing code',()=>{
 const screens=new Screens(),auth=screens.register('192.168.1.2');
 assert.deepEqual(screens.list(),[]);
 assert.throws(()=>screens.get(auth.id));
 assert.throws(()=>screens.sync('192.168.1.3',auth));
 assert.throws(()=>screens.sync('192.168.1.2',{...auth,secret:'wrong'}));
 assert.throws(()=>screens.pair('phone','000000'));
 const chosen=screens.pair('phone',auth.code);
 assert.deepEqual(screens.list(),[chosen]);
 assert.deepEqual(Object.keys(chosen).sort(),['id','name']);
 assert.throws(()=>screens.pair('phone',auth.code));
 screens.get(auth.id).seen-=16000;
 assert.deepEqual(screens.list(),[]);
 assert.throws(()=>screens.get(auth.id));
});
test('This device is never listed to other clients and ignores stale playback reports',async()=>{
 const screens=new Screens(),auth=screens.register('phone',true);
 assert.deepEqual(screens.list(),[]);
 assert.throws(()=>screens.get(auth.id,'phone'));
 assert.throws(()=>screens.get(auth.id,'laptop',auth.secret));
 const player=screens.get(auth.id,'phone',auth.secret);
 await player.load({uri:'http://localhost/media/example/video.ts',title:'Video',duration:30,onReady(){},isCurrent:()=>true});
 const current=screens.sync('phone',auth);
 assert.equal(current.url,'/media/example/index.m3u8');
 const report={...auth,...current,state:'playing',time:12};
 screens.sync('phone',report);
 assert.equal((await player.status()).time,12);
 await player.soap('Pause');screens.sync('phone',{...report,time:15});
 assert.equal((await player.status()).time,12);
 player.stopTransport();assert.equal(screens.sync('phone',report).url,null);
});
