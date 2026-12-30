const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const test=require('node:test'),assert=require('node:assert/strict');
test('dashboard QR codes keep phone administration separate from TV access',t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'qr-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const script=path.join(dir,'qr.cjs'), ctx={self:{}};
  execFileSync(process.execPath,[path.join(__dirname,'build-qr.cjs'),script]);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/public/vendor/jsQR.js'),'utf8'),ctx);
  const key='abc12345'.repeat(8);
  for(const [args,url] of [[['pixel'],'https://switkobo.local:48768/#'],[[],'http://switkobo.local:48765/#access=']]){
    const raw=execFileSync(process.execPath,[script,...args],{input:key,encoding:'utf8'});
    const pixels=Buffer.from(raw,'base64'),size=Math.sqrt(pixels.length),width=size*5;
    const rgba=new Uint8ClampedArray(width*width*4).fill(255);
    for(let y=0;y<width;y++)for(let x=0;x<width;x++){
      const index=4*(y*width+x);
      rgba.fill(pixels[Math.floor(y/5)*size+Math.floor(x/5)],index,index+3);
    }
    assert.equal((ctx.jsQR||ctx.self.jsQR)(rgba,width,width)?.data,url+key);
  }
});
