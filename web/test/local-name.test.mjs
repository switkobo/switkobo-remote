import test from 'node:test';
import assert from 'node:assert/strict';
import {answer,inspect} from '../local-name.mjs';
import {createHelper} from '../server.mjs';
const ip='192.168.1.42';
test('Wi-Fi name responds to A and ANY, ignores unrelated names and damaged packets',()=>{
 const q=Buffer.from('00000000000100000000000008737769746b6f626f056c6f63616c0000010001','hex');
 assert.deepEqual(inspect(q,ip),{id:0,unicast:false});
 for(let i=0;i<q.length;i++)assert.equal(inspect(q.subarray(0,i),ip),undefined);
 q.writeUInt16BE(28,q.length-4);assert.equal(inspect(q,ip),undefined);
 q.writeUInt16BE(255,q.length-4);q.writeUInt16BE(32769,q.length-2);
 assert.ok(inspect(q,ip).unicast);
 q[14]=120;assert.equal(inspect(q,ip),undefined);
 assert.equal(inspect(answer(ip),ip),undefined);
 assert.equal(inspect(answer('192.168.1.10'),ip).conflict,true);
 assert.equal(inspect(answer('192.168.1.10',0),ip),undefined);
});
test('only the exact local hostname and matching origin are allowed, with authorization',async t=>{
 const helper=createHelper({store:{data:{accessKey:'a'.repeat(64)}},tv:{snapshot:()=>({state:'connected'})},allowLocalName:true});
 await new Promise(resolve=>helper.server.listen(0,'127.0.0.1',resolve));
 t.after(()=>helper.server.close());
 const good='switkobo.local:48765';
 const {default:http}=await import('node:http');
 const status=(host,origin,path='/api/state',key=true)=>new Promise((resolve,reject)=>{
  http.get({host:'127.0.0.1',port:helper.server.address().port,path,headers:{host,origin,...key?{authorization:'Bearer '+'a'.repeat(64)}:{}}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject);
 });
 assert.equal(await status(good,'http://'+good),200);
 assert.equal(await status(good,'http://'+good,'/api/state',false),401);
 assert.equal(await status(good,'http://'+good,'/connect/'),404);
 assert.equal(await status(good,'http://other.local'),403);
 for(const h of ['switkobo.local:80','switkobo.local.example:48765','other.local:48765'])assert.equal(await status(h,'http://'+h),403);
});
