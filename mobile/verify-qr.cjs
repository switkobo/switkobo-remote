const fs=require('fs'),vm=require('vm'),png=require('../web/node_modules/pngjs').PNG;
const context={self:{}};vm.runInNewContext(fs.readFileSync('web/public/vendor/jsQR.js','utf8'),context);
const img=png.sync.read(fs.readFileSync('deliverables/Pixel-Admin-Private.png'));
const found=(context.jsQR||context.self.jsQR)(new Uint8ClampedArray(img.data),img.width,img.height);
const url=new URL(found.data);
if(url.origin!=='https://switkobo.local:48768'||url.hash.slice(1)!==fs.readFileSync(process.env.LOCALAPPDATA+'/SwitkoboManager/Mobile/admin.key','utf8').trim())throw Error('QR mismatch');
console.log('QR verified',url.origin);