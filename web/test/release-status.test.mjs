import test from 'node:test';
import assert from 'node:assert/strict';
import {CinemaDatabase,releaseInfo} from '../cinema-db.mjs';
import {sourcePrint} from '../cast-source.mjs';
import {CastManager} from '../cast.mjs';
import {ProviderRace} from '../provider-race.mjs';

const dates={results:[{iso_3166_1:'NG',release_dates:[{type:4,release_date:'2026-12-15'},{type:3,release_date:'2026-10-01'}]}]};
test('regional release windows do not infer camera recordings',()=>{
 assert.equal(releaseInfo(dates,'US'),undefined);
 assert.equal(releaseInfo(dates,'NG',true,'2026-11-01').status,'In cinemas');
 assert.equal(releaseInfo(dates,'NG',false,'2026-09-01').status,'Coming soon');
 assert.equal(releaseInfo(dates,'NG',true,'2026-12-15').status,'Digital available');
});
test('profile filter retains unknown titles and series',async()=>{
 const db=Object.create(CinemaDatabase.prototype);
 db.get=async path=>path==='movie/now_playing'?{results:[{id:1}]}:{results:[]};
 const items=['movie','movie','tv'].map((type,i)=>({type,id:String(i+1),releaseDate:new Date().toISOString().slice(0,10)}));
 assert.deepEqual((await db.releases(items,'NG',true)).map(i=>i.id),['2','3']);
});
test('stream labels ignore the page name, host, query and transport stream extension',()=>{
 assert.equal(sourcePrint('Cam','https://video.cam/file.ts?token=HDCAM'),'unknown');
 for(const name of ['CAM','HD-CAM','TSync','CAMRip','TeleSync','HDTS'])assert.equal(sourcePrint('Title ['+name+']'),'camera');
 assert.equal(sourcePrint('Film','https://example.org/video.WEB-DL.1080p.m3u8'),'digital');
});
test('auto prefers an identified digital copy over a higher resolution camera recording',()=>{
 const race=Object.create(ProviderRace.prototype);
 const item=sourcePrint=>({source:{sourcePrint,renditions:new Map([[sourcePrint==='camera'?2160:720,true]])},grant(){}});
 race.owner={preferredCeiling:2160,data:{qualityMode:'auto'}};
 race.pending=new Set([item('camera'),item('unknown'),item('digital')]);
 race.schedule();assert.equal(race.active.source.sourcePrint,'digital');
});
test('camera playback requires a matching session confirmation and cancels on stop',async()=>{
 const manager=Object.create(CastManager.prototype),source={sourcePrint:'camera'};
 manager.abort=new AbortController();manager.data={id:'one'};
 const waiting=manager.checkPrint(source,'start');
 assert.equal(manager.data.camWarning,true);
 await assert.rejects(manager.control({id:'other',action:'acceptCam'}));
 await manager.control({id:'one',action:'acceptCam'});await waiting;
 assert.equal(manager.data.camWarning,undefined);
 manager.data={id:'two'};
 await assert.rejects(manager.checkPrint(source,'server'));
 const pending=manager.checkPrint(source,'start');manager.abort.abort();
 await assert.rejects(pending);assert.equal(manager.printPrompt,null);
});
