import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {UsageLog} from '../usage-log.mjs';
import {DeliveryMeter} from '../delivery-meter.mjs';

function setup(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'usage-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}
test('usage rolls over by local calendar date, persists and separates providers and retries',t=>{
 const dir=setup(t);
 let now=new Date(2026,10,30,23,59),ms=0;
 const log=new UsageLog(dir,()=>now);
 const meter=new DeliveryMeter(()=>ms,log);
 const a={},b={};meter.attach(a,'movy');meter.attach(b,'cinejoy');
 const read=a.beginMediaRead(),overlap=a.beginMediaRead();
 ms=500;read({received:100,used:0});
 ms=1000;overlap({received:800,used:700,retries:1,retryBytes:700});
 meter.select(a);
 now=new Date(2026,11,1);
 const standby=b.beginMediaRead();ms+=400;standby({received:90,used:90});
 now=new Date(2026,11,2);
 const last=a.beginMediaRead();ms+=1000;last({received:80,used:80});
 log.flush();
 const saved=new UsageLog(dir,()=>now);
 const before=saved.report('day','2026-11-30');
 assert.deepEqual(before.servers.movy,{bytes:900,discarded:200,retries:1,retryBytes:700,reads:2,failed:1,ms:1000});
 assert.equal(saved.report('day').total.bytes,80);
 const month=saved.report('month');
 assert.equal(month.total.bytes,170);assert.equal(month.servers.cinejoy.bytes,90);
 assert.equal(month.servers.movy.bytes,80);
 assert.equal(saved.report('month','2026-11').total.bytes,900);
 assert.equal(saved.report('day','bad').selected,'2026-12-02');
 assert.equal(month.periods.length,2);
});
test('corrupt records are preserved and arbitrary provider strings are never saved',t=>{
 const dir=setup(t),log=new UsageLog(dir);
 const source={};new DeliveryMeter(()=>0,log).attach(source,'private-link');
 source.beginMediaRead()({received:12,used:12});log.flush();
 assert.equal(log.report().servers.other.bytes,12);
 assert.ok(!fs.readFileSync(log.file,'utf8').includes('private-link'));
 fs.writeFileSync(log.file,'broken');
 const next=new UsageLog(dir);next.flush();
 assert.ok(next.report().warning);assert.equal(fs.readFileSync(log.file,'utf8'),'broken');
});
