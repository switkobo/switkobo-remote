import test from 'node:test';
import assert from 'node:assert/strict';
import {VideoUploads} from '../video-uploads.mjs';
import {Readable} from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
function setup(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'videos-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return new VideoUploads(dir);
}
function part(data){return Object.assign(Readable.from([data]),{headers:{'content-length':String(data.length)}});}
test('video transfer is bounded, ordered and session scoped',async t=>{
 const up=setup(t);
 assert.throws(()=>up.begin({size:2**31+1}));
 const {id}=up.begin({size:32});
 assert.throws(()=>up.begin({size:32}));
 assert.throws(()=>up.take(id));
 await assert.rejects(up.append(part(Buffer.alloc(32)),id,1));
 await assert.rejects(up.append(part(Buffer.alloc(32)),id,0));
 const data=Buffer.alloc(32);data.write('ftyp',4);
 await up.append(part(data),id,0);
 assert.throws(()=>up.take('invalid'));
 const source=up.take(id);
 assert.deepEqual(fs.readFileSync(source.localFile),data);
 assert.throws(()=>up.take(id));
 source.close();await wait(60);assert.equal(fs.existsSync(source.localFile),false);
});
test('cancel and restart remove abandoned transfers',async t=>{
 const up=setup(t),{id}=up.begin({size:2048});
 up.cancel(id);await wait(60);
 assert.equal(fs.readdirSync(up.dir).length,0);
 const next=up.begin({size:2048});
 new VideoUploads(path.dirname(up.dir));await wait(60);
 assert.equal(fs.readdirSync(up.dir).length,0);
 up.cancel(next.id);
});