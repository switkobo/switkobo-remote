import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable,Writable} from 'node:stream';
import {permitted,servePixel} from './pixel-control.mjs';

test('only bounded Pixel viewer actions are accepted',()=>{
  for(const cmd of ['home','frame','recents','back','wake','gesture 0 0 10000 10000 1200'])assert.ok(permitted(cmd));
  for(const cmd of ['status','deploy','home extra','gesture 0 0 0 0','gesture 0 0 0 0 1201',
    'gesture 0 0 10001 0 55','gesture 0 0 -1 0 0','gesture 0 0 0 0 100 0'])assert.ok(!permitted(cmd));
});
test('split requests stay ordered, unavailable frames reveal no details, invalid commands end the session',async()=>{
  const calls=[],result=[];
  const input=Readable.from(['wa','ke\nframe\nfr','ame\ninvalid\nhome\n'].map(s=>Buffer.from(s)));
  const output=new Writable({write(chunk,encoding,done){result.push(chunk.toString());done();}});
  await servePixel(input,output,async cmd=>{
    calls.push(cmd);
    if(calls.length===2)throw Error('internal details');
    return cmd==='frame'?Buffer.from([255,216,255,217]):Buffer.from('ok');
  });
  assert.deepEqual(calls,['wake','frame','frame']);
  assert.deepEqual(result,['ok\n','unavailable\n','/9j/2Q==\n']);
});
