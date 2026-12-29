import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {supervise} from './supervisor.mjs';

test('restart after crash and hang, preserve intentional shutdown',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'remote-check-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const probe=createServer();
  await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const entry=join(dir,'fixture.cjs');
  writeFileSync(entry,`
    const fs=require('node:fs'), file=__filename+'.count';
    const run=fs.existsSync(file)?Number(fs.readFileSync(file)):0;
    fs.writeFileSync(file,String(run+1));
    if(run===0) process.exit(1);
    require('node:http').createServer((req,res)=>{
      if(run===1) return;
      res.end('OK');
      setTimeout(()=>process.exit(0),50);
    }).listen(Number(process.env.PORT),'127.0.0.1');
  `);
  const events=[];
  await supervise({entry,port,interval:250,timeout:150,retry:30,
    signal:AbortSignal.timeout(12000),log:m=>events.push(m)});
  assert.equal(events.filter(m=>m.startsWith('Started')).length,3);
  assert.equal(events.filter(m=>m.startsWith('Three')).length,1);
  assert.equal(events.filter(m=>m.startsWith('Retry')).length,2);
});
