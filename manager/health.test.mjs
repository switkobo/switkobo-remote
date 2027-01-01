import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {limits,level,temperature,power,health,alerts,readings} from './health.mjs';

const termux={percentage:87,temperature:31.25,status:'CHARGING',health:'GOOD',plugged:'PLUGGED_AC'};
const kernel=values=>name=>{if(!(name in values))throw Error('EACCES');return values[name];};

test('good Termux readings pass through',()=>{
  assert.deepEqual(readings(termux),{battery:87,temp:31.3,power:'CHARGING',health:'GOOD',alerts:[]});
});
test('kernel files fill in when Termux has no reply',()=>{
  const file=kernel({capacity:'64\n',temp:'387\n',status:'Not charging\n',health:'Over voltage\n'});
  assert.deepEqual(readings(null,file),{battery:64,temp:38.7,power:'NOT_CHARGING',health:'OVER_VOLTAGE',alerts:[]});
});
test('each value falls back on its own',()=>{
  const result=readings({percentage:55,temperature:'warm',status:'UNKNOWN'},kernel({temp:'402',status:'Discharging'}));
  assert.deepEqual(result,{battery:55,temp:40.2,power:'DISCHARGING',health:null,alerts:['hot']});
});
test('missing readings are null and raise no alert',()=>{
  const empty={battery:null,temp:null,power:null,health:null,alerts:[]};
  assert.deepEqual(readings(null),empty);
  assert.deepEqual(readings({},kernel({})),empty);
  assert.deepEqual(readings('not json',()=>null),empty);
  assert.deepEqual(readings([1,2]),empty);
  assert.equal(JSON.parse(JSON.stringify(readings(null))).temp,null);
});
test('malformed readings are rejected',()=>{
  for(const bad of [undefined,null,'',' ','abc','12abc','1e3',NaN,Infinity,true,{},[50],-1,101,'250'])assert.equal(level(bad),null,String(bad));
  assert.equal(level('100'),100);assert.equal(level(0),0);assert.equal(level(49.6),50);
  for(const bad of [undefined,null,'','hot','31C',NaN,-Infinity,false,{},-40,95,'900'])assert.equal(temperature(bad),null,String(bad));
  assert.equal(temperature('9000',10),null);
  assert.equal(temperature('-55',10),-5.5);
  assert.equal(temperature(0),0);
  for(const bad of [undefined,null,'',42,'UNKNOWN','plugged in','<script>',{}])assert.equal(power(bad),null,String(bad));
  assert.equal(power(' full\n'),'FULL');
  for(const bad of [undefined,null,'',7,'bad!','x'.repeat(25)])assert.equal(health(bad),null,String(bad));
  assert.equal(health('Unspecified failure'),'UNSPECIFIED_FAILURE');
});
test('temperature alerts start at the limits',()=>{
  assert.deepEqual(limits,{hot:40,critical:45,low:20});
  const at=temp=>alerts({battery:80,temp,power:'CHARGING'});
  assert.deepEqual(at(39.9),[]);
  assert.deepEqual(at(40),['hot']);
  assert.deepEqual(at(44.9),['hot']);
  assert.deepEqual(at(45),['critical']);
  assert.deepEqual(at(60),['critical']);
  assert.deepEqual(at(null),[]);
});
test('low battery alerts only when it is not charging',()=>{
  const at=(battery,state)=>alerts({battery,temp:30,power:state});
  assert.deepEqual(at(20,'DISCHARGING'),['low']);
  assert.deepEqual(at(20,'NOT_CHARGING'),['low']);
  assert.deepEqual(at(0,'DISCHARGING'),['low']);
  assert.deepEqual(at(21,'DISCHARGING'),[]);
  assert.deepEqual(at(5,'CHARGING'),[]);
  assert.deepEqual(at(5,'FULL'),[]);
  assert.deepEqual(at(5,null),[]);
  assert.deepEqual(at(null,'DISCHARGING'),[]);
});
test('a hot, draining phone raises both alerts',()=>{
  assert.deepEqual(readings({percentage:12,temperature:46.04,status:'DISCHARGING',health:'OVERHEAT'}).alerts,['critical','low']);
});
test('the Pixel updater installs each management dependency before switching the entry point',()=>{
  const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
  const archive=read('update-wireless.ps1').split(/\r?\n/).find(line=>line.startsWith('tar -czf '));
  const install=read('install-wireless.sh').split('mv control.mjs ../control.mjs')[0];
  for(const module of ['health.mjs','wireless.mjs','pixel-control.mjs']){
    assert.ok(archive.split(' ').includes(module));
    assert.ok(install.includes('node --check '+module));
    assert.ok(install.includes('mv '+module+' ../'+module));
  }
});
