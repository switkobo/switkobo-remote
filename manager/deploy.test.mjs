import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {unpack,publish,release} from './deploy.mjs';
import bundle from './bundle.cjs';

const root=fileURLToPath(new URL('../web/',import.meta.url));
const bytes=bundle(root,path.join(root,'scripts/pwa-assets.mjs'));
const pkg=unpack(bytes.toString('base64'));
function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'test-publish-'));
  const old=process.cwd();process.chdir(home);
  t.after(()=>{process.chdir(old);fs.rmSync(home,{recursive:true,force:true});});
  for(const d of ['manager','app/public','data'])fs.mkdirSync(d,{recursive:true});
  fs.writeFileSync('data/settings.json','untouched');
  fs.writeFileSync('app/public/index.html','original');
  fs.writeFileSync('app/public/app-version.json','{"version":"original"}');
  fs.writeFileSync('app/server.mjs','export const ok=true;');
  const events=[];
  const hooks=Object.fromEntries(['before','stop','start','verify'].map(k=>[k,()=>events.push(k)]));
  const files=pkg.files.map(([n,c])=>[n,n==='server.mjs'?'':c]);
  return {events,hooks,update:{digest:pkg.digest,files}};
}
test('package excludes PC state and adapts FFmpeg',()=>{
  assert(!pkg.files.some(([n])=>n.includes('node_modules')||n.includes('.env')||n.includes('settings.json')));
  assert(!Buffer.from(new Map(pkg.files).get('cast-relay.mjs'),'base64').toString().includes('ffmpeg-static'));
  const modules=new Map(pkg.files);
  for(const [name,value] of modules){
    if(!name.endsWith('.mjs'))continue;
    for(const [,dep] of Buffer.from(value,'base64').toString().matchAll(/from\s*['"]\.\/([^'"]+\.mjs)['"]/g))
      assert.ok(modules.has(dep),name+' needs '+dep);
  }
});
test('reject truncated, altered and escaping files',()=>{
  assert.throws(()=>unpack(bytes.subarray(0,100).toString('base64')));
  const obj=JSON.parse(gunzipSync(bytes));obj.files[0][0]='public/../../data/settings.json';
  const encode=()=>gzipSync(JSON.stringify(obj)).toString('base64');
  assert.throws(()=>unpack(encode()),/integrity/);
  obj.digest=createHash('sha256').update(JSON.stringify(obj.files)).digest('hex');
  assert.throws(()=>unpack(encode()),/Unexpected/);
});
test('deploy, no-op, and restore without replacing settings',async t=>{
  const {events,hooks,update}=fixture(t);
  await publish(update,hooks);
  assert.equal(release(),pkg.digest.slice(0,12));
  assert.equal(release('manager/previous'),'original');
  await publish(update,hooks);assert.deepEqual(events,['before','stop','start','verify']);
  await publish(null,hooks);
  assert.equal(release(),'original');assert.equal(fs.readFileSync('data/settings.json','utf8'),'untouched');
});
test('failed verification restores the previous version',async t=>{
  const {hooks,events,update}=fixture(t);
  hooks.verify=v=>{if(v!=='original')throw Error('test failure');};
  await assert.rejects(publish(update,hooks),/Previous version is running/);
  assert.deepEqual(events,['before','stop','start','stop','start']);
  assert.equal(release(),'original');
});
test('broken server never interrupts the running release',async t=>{
  const {events,hooks,update}=fixture(t);
  update.files.find(([n])=>n==='server.mjs')[1]=Buffer.from('import "./missing.mjs";').toString('base64');
  await assert.rejects(publish(update,hooks),/Pixel import failed/);
  assert.deepEqual(events,[]);assert.equal(release(),'original');
});
