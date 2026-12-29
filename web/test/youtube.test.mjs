import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {YoutubeRemote,pairingCode,searchCommands,loungeEvents} from '../youtube.mjs';
import {Store,createHelper} from '../server.mjs';

const frames=values=>values.map(value=>{const json=JSON.stringify(value);return json.length+'\n'+json+'\n';}).join('');
const handshake=frames([[[0,['c','session-id','',8]],[1,['S','gsession-id']]],[[2,['loungeStatus',{devices:'[]'}]]]]);
function fixture(t,override=()=>null,options={}){
 const directory=mkdtempSync(path.join(os.tmpdir(),'tvremote-youtube-'));
 const store=new Store(directory);store.update({profile:{name:'Test TV',address:'192.168.0.20',mac:''}});
 const sent=[];const request=async(endpoint,form,query,signal)=>{
  const input={endpoint,form,query,signal};sent.push(input);
  const special=await override(input);if(special)return special;
  if(endpoint==='/pairing/get_screen')return {code:200,body:JSON.stringify({screen:{screenId:'screen-private',name:'YouTube on TV'}})};
  if(endpoint.endsWith('get_lounge_token_batch'))return {code:200,body:JSON.stringify({screens:[{screenId:'screen-private',loungeToken:'token-private'}]})};
  if(endpoint.endsWith('get_screen_availability'))return {code:200,body:JSON.stringify({screens:[{status:'online'}]})};
  assert.equal(endpoint,'/bc/bind','Unexpected YouTube endpoint');
  return {code:200,body:form.device?handshake:'6\n[1,1,0]'};
 };
 const polls=[];
 const poll=async(query,signal)=>{polls.push({query,signal});return new Promise(resolve=>{if(signal.aborted)resolve({code:410,body:''});else signal.addEventListener('abort',()=>resolve({code:410,body:''}),{once:true});});};
 const youtube=new YoutubeRemote(store,{request,wait:async()=>{},poll,...options});
 t.after(()=>{youtube.cancel();rmSync(directory,{recursive:true,force:true});});
 return {store,youtube,sent,polls,directory};
}
test('YouTube accepts TV codes, not account sign-in codes, and rejects invalid text',()=>{
 assert.equal(pairingCode('123 456 789 012'),'123456789012');
 for(const bad of [null,123456789012,'ABC-DEF-GHIJ','123456','hello123456789012'])assert.equal(pairingCode(bad),null);
 for(const bad of ['',null,[], 'x'.repeat(2001)])assert.throws(()=>searchCommands(bad));
 assert.equal(searchCommands(' Beyoncé & jazz = 100% 🎵 ').at(-1).text,'Beyoncé & jazz = 100% 🎵');
});
test('BrowserChannel parser handles multiple Unicode frames and rejects malformed data',()=>{
 assert.deepEqual(loungeEvents(handshake).map(e=>e.name),['c','S','loungeStatus']);
 assert.equal(loungeEvents(frames([[[0,['title','世界 🎵']]]]))[0].args[0],'世界 🎵');
 for(const bad of ['999\n[]','-2\n[]','no json','2\n{}','4\n[{}]'])assert.throws(()=>loungeEvents(bad));
});
test('link survives helper restart, is shared across phones and never exposes credentials',async t=>{
 const {store,youtube,directory,sent}=fixture(t);
 await youtube.pair('123 456 789 012');
 assert.equal(sent[0].endpoint,'/pairing/get_screen');
 assert.deepEqual(sent[0].form,{pairing_code:'123456789012'});
 const reopened=new Store(directory),remote=new YoutubeRemote(reopened);
 assert.equal(remote.status().linked,true);
 assert.equal(reopened.data.youtube.deviceId,store.data.youtube.deviceId);
 assert.doesNotMatch(JSON.stringify(remote.status()),/screen-private|token-private|123456789012/);
 assert.doesNotMatch(readFileSync(store.file,'utf8'),/123456789012|token-private/);
 store.update({profile:{...store.data.profile,address:'192.168.0.21'}});assert.equal(youtube.status().linked,false);
 store.update({profile:{...store.data.profile,address:'192.168.0.20'}});assert.equal(youtube.status().linked,true);
 youtube.forget();assert.equal(youtube.status().linked,false);
});
test('search sends the proven voice lifecycle and leaves its session connected',async t=>{
 const {youtube,sent}=fixture(t);await youtube.pair('123456789012');
 await youtube.search('Beyoncé & jazz');
 const commands=sent.filter(r=>r.form.req0__sc==='voiceCommand');
 assert.deepEqual(commands.map(r=>r.form.req0_status),['INITIATED','UPDATED','COMPLETED']);
 assert.deepEqual(commands.map(r=>r.query.RID),['2','3','4']);
 assert.deepEqual(commands.map(r=>r.form.ofs),['1','2','3']);
 assert.equal(commands.at(-1).form.req0_text,'Beyoncé & jazz');
 assert.ok(commands.every(r=>r.query.SID==='session-id'&&r.query.gsessionid==='gsession-id'&&r.query.AID==='2'));
 assert.equal(youtube.status().connected,true);
 assert.ok(!sent.some(r=>r.form.TYPE==='terminate'));
 assert.ok(!sent.some(r=>['forceDisconnect','stopVideo'].includes(r.form.req0__sc)));
});
test('offline receivers, expired links and malformed handshakes never receive a search',async t=>{
 for(const scenario of ['offline','expired','malformed']){
  const {youtube,sent}=fixture(t,({endpoint,form})=>{
   if(scenario==='offline'&&endpoint.endsWith('get_screen_availability'))return {code:200,body:'{"screens":[{"status":"offline"}]}'};
   if(scenario==='expired'&&endpoint.endsWith('get_lounge_token_batch'))return {code:200,body:'{"screens":[]}'};
   if(scenario==='malformed'&&form.device)return {code:200,body:'99\n[]'};
  });
  await youtube.pair('123456789012');await assert.rejects(youtube.search('test'));
  assert.ok(!sent.some(r=>r.form.req0__sc==='voiceCommand'));
 }
});
test('partial searches are never retried and raw upstream errors stay private',async t=>{
 const {youtube,sent}=fixture(t,({form})=>form.req0_status==='UPDATED'?{code:503,body:'private-token-secret'}:null);
 await youtube.pair('123456789012');await assert.rejects(youtube.search('test'),error=>/Check YouTube/.test(error.message)&&!error.message.includes('private-token-secret'));
 assert.deepEqual(sent.filter(r=>r.form.req0__sc).map(r=>r.form.req0_status),['INITIATED','UPDATED']);
 assert.ok(!sent.some(r=>r.form.TYPE==='terminate'));
});
test('repeated searches reuse the session with increasing command offsets',async t=>{
 const {youtube,sent,polls}=fixture(t);await youtube.pair('123456789012');
 await youtube.search('first query');await youtube.search('second query');
 assert.equal(sent.filter(r=>r.form.device==='REMOTE_CONTROL').length,1);
 assert.equal(sent.filter(r=>r.endpoint.endsWith('get_lounge_token_batch')).length,1);
 const commands=sent.filter(r=>r.form.req0__sc);
 assert.deepEqual(commands.map(r=>r.form.ofs),['1','2','3','4','5','6']);
 assert.deepEqual(commands.map(r=>r.query.RID),['2','3','4','5','6','7']);
 assert.equal(commands.at(-1).form.req0_text,'second query');assert.equal(polls.length,1);
 assert.ok(!sent.some(r=>r.form.TYPE==='terminate'));assert.equal(youtube.status().connected,true);
 youtube.cancel();assert.equal(polls[0].signal.aborted,true);assert.equal(youtube.status().connected,false);
});
test('expired command sessions are discarded without replaying a query',async t=>{
 let reject=false;
 const {youtube,sent}=fixture(t,({form})=>reject&&form.req0_status==='INITIATED'?{code:400,body:'Unknown SID'}:null);
 await youtube.pair('123456789012');await youtube.search('first query');reject=true;
 await assert.rejects(youtube.search('second query'),/expired/);
 assert.equal(youtube.status().connected,false);assert.equal(sent.filter(r=>r.form.device).length,1);
 reject=false;await youtube.search('third query');assert.equal(sent.filter(r=>r.form.device).length,2);
});
test('poll events advance acknowledgements on subsequent searches',async t=>{
 let resolvePoll;
 const {youtube,sent}=fixture(t,()=>null,{poll:async(_query,signal)=>new Promise(resolve=>{resolvePoll=resolve;signal.addEventListener('abort',()=>resolve({code:410,body:''}),{once:true});})});
 await youtube.pair('123456789012');await youtube.search('first query');
 resolvePoll({code:200,body:frames([[[9,['noop']]]])});await new Promise(resolve=>setImmediate(resolve));
 await youtube.search('second query');assert.equal(sent.at(-1).query.AID,'9');
 youtube.cancel();assert.equal(youtube.status().connected,false);
});
test('receiver disconnection drops the session without a background rebind',async t=>{
 let resolvePoll;
 const {youtube,sent}=fixture(t,()=>null,{poll:async(_query,signal)=>new Promise(resolve=>{resolvePoll=resolve;signal.addEventListener('abort',()=>resolve({code:410,body:''}),{once:true});})});
 await youtube.pair('123456789012');await youtube.search('first query');
 resolvePoll({code:200,body:frames([[[10,['loungeScreenDisconnected']]]])});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(youtube.status().connected,false);assert.equal(youtube.status().linked,true);
 assert.equal(sent.filter(r=>r.form.device).length,1);
});
test('duplicate requests are blocked and a changed TV cannot inherit pending pairing',async t=>{
 let release;const waiting=new Promise(resolve=>release=resolve);
 const {youtube,store}=fixture(t,async({endpoint})=>{if(endpoint==='/pairing/get_screen')await waiting;});
 const first=youtube.pair('123456789012');
 await assert.rejects(youtube.pair('123456789012'),/already running/);
 store.update({profile:{...store.data.profile,address:'192.168.0.21'}});youtube.cancel();release();
 await assert.rejects(first,/canceled/);assert.equal(store.data.youtube,undefined);assert.equal(youtube.status().busy,false);
});
test('YouTube API uses existing helper auth and returns no screen/token secrets',async t=>{
 const {youtube,store}=fixture(t);
 const tv={snapshot:()=>({state:'disconnected'}),disconnect(){},configureReconnect(){}};
 const server=(await import('node:http')).createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=server.address().port;await new Promise(resolve=>server.close(resolve));
 const helper=createHelper({store,tv,youtube,port,addresses:[],addressProvider:()=>[]});
 await new Promise(resolve=>helper.server.listen(port,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{helper.server.closeAllConnections();helper.server.close(resolve);}));
 const url='http://127.0.0.1:'+port,headers={Authorization:'Bearer '+store.data.accessKey,'Content-Type':'application/json'};
 const post=(action,body,extra=headers)=>fetch(url+'/api/youtube/'+action,{method:'POST',headers:extra,body:JSON.stringify(body)});
 assert.equal((await post('link',{code:'123456789012'},{'Content-Type':'application/json'})).status,401);
 assert.equal((await post('link',{code:'123456789012'},{...headers,Origin:'https://other.example'})).status,403);
 assert.equal((await post('link',{code:'ABC-DEF'})).status,400);
 const linked=await post('link',{code:'123456789012'});assert.equal(linked.status,200);assert.equal((await linked.json()).youtube.linked,true);
 const state=await(await fetch(url+'/api/state',{headers})).text();assert.doesNotMatch(state,/screen-private|token-private|123456789012/);
 assert.equal((await post('search',{text:'test'})).status,200);
 assert.equal((await post('unlink',{})).status,400);
 assert.equal((await post('unlink',{confirm:true})).status,200);
});

test('switching Samsung to LG at the same address clears TV and YouTube pairing',async t=>{
 const {youtube,store}=fixture(t);await youtube.pair('123456789012');
 store.update({pairing:{address:store.data.profile.address,token:'fixture-samsung-token',certificate:'a'.repeat(64)}});
 const tv={snapshot:()=>({state:'disconnected'}),disconnect(){},connect(){}};
 const helper=createHelper({store,tv,youtube,port:48888,addresses:[]});
 await new Promise(resolve=>helper.server.listen(0,'127.0.0.1',resolve));
 const port=helper.server.address().port;helper.hosts.add('127.0.0.1:'+port);
 t.after(()=>new Promise(resolve=>{helper.server.closeAllConnections();helper.server.close(resolve);}));
 const response=await fetch('http://127.0.0.1:'+port+'/api/profile',{method:'POST',
  headers:{Authorization:'Bearer '+store.data.accessKey,'Content-Type':'application/json'},
  body:JSON.stringify({...store.data.profile,brand:'lg'})});
 assert.equal(response.status,200);const state=await response.json();
 assert.equal(state.profile.brand,'lg');assert.equal(state.paired,false);assert.equal(state.youtube.linked,false);
});
