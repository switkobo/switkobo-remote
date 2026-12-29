const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/ui.js','utf8');
function browser(chunks){
  const elements={},decoded=[],configs=[];
  const element=id=>elements[id]??={hidden:false,classList:{add(){},remove(){}},setAttribute(){},getContext(){return {drawImage(){}}}};
  const ctx={
    window:{VideoDecoder:true,EncodedVideoChunk:true},document:{getElementById:element,querySelector:element},
    location:{hash:''},localStorage:{getItem:()=>null},performance,AbortController,
    setInterval(){},setTimeout(){},
    fetch:async(_,opts)=>{ctx.signal=opts.signal;return {ok:true,body:{getReader:()=>({read:async()=>chunks.length?{value:chunks.shift()}:{done:true}})}}},
    EncodedVideoChunk:class{constructor(o){Object.assign(this,o)}},
    VideoDecoder:class{
      constructor(o){this.output=o.output;this.decodeQueueSize=0;}
      configure(o){configs.push(o.codec)}
      decode(chunk){decoded.push(chunk.type);this.output({displayWidth:576,displayHeight:1248,close(){}})}
      close(){this.state='closed'}
    }
  };
  vm.runInNewContext(source,ctx);
  return {ctx,decoded,configs,element};
}
test('split headers, bundled frames, keyframe sync and cleanup',async()=>{
  const bytes=Uint8Array.from([0,0,0,2,0,9,0,0,0,9,1,0,0,0,1,103,66,192,31,0,0,0,2,0,9]);
  const b=browser([bytes.slice(0,2),bytes.slice(2,14),bytes.slice(14)]);
  await b.element('live').onclick();
  assert.deepEqual(b.configs,['avc1.42c01f']);
  assert.deepEqual(b.decoded,['key','delta']);
  assert.equal(b.ctx.signal.aborted,true);
  assert.equal(b.element('video').hidden,true);
});
test('oversize packets close the stream without decoding',async()=>{
  const b=browser([Uint8Array.of(255,255,255,255)]);
  await b.element('live').onclick();
  assert.equal(b.ctx.signal.aborted,true);
  assert.deepEqual(b.decoded,[]);
});
test('unsupported browsers keep the basic viewer',async()=>{
  const b=browser([]);
  b.ctx.window.VideoDecoder=null;
  await b.element('live').onclick();
  assert.equal(b.ctx.signal,undefined);
  assert.match(b.element('hint').textContent,/WebCodecs/);
});