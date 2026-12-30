// Embed the installed, locked QR encoder so runtime never loads code from the deployment source.
const fs=require('node:fs'),path=require('node:path');
const modules=path.join(__dirname,'../web/node_modules');
const qr=path.join(modules,'qrcode'),core=path.join(qr,'lib/core');
const dijkstra=path.join(modules,'dijkstrajs');
const read=f=>fs.readFileSync(f,'utf8');
const parts=['/*',read(path.join(qr,'license')),read(path.join(dijkstra,'LICENSE.md')),'*/',
  'const modules={},loaded={};function load(name){if(!loaded[name]){const m=loaded[name]={exports:{}};modules[name](m,m.exports,load);}return loaded[name].exports;}'];
function add(name,file){
  parts.push('modules['+JSON.stringify(name)+']=function(module,exports,require){',read(file),'};');
}
for(const f of fs.readdirSync(core))if(f.endsWith('.js'))add('./'+f.slice(0,-3),path.join(core,f));
add('dijkstrajs',path.join(dijkstra,'dijkstra.js'));
parts.push("const key=require('fs').readFileSync(0,'utf8');if(!/^[a-f0-9]{64}$/.test(key))process.exit(1);",
  "const prefix=process.argv[2]==='pixel'?'https://switkobo.local:48768/#':'http://switkobo.local:48765/#access=';",
  "const {data,size}=load('./qrcode').create(prefix+key).modules;",
  "const width=size+8, pixels=Buffer.alloc(width*width,255);",
  "for(let i=0;i<data.length;i++)if(data[i])pixels[(4+Math.floor(i/size))*width+4+i%size]=0;",
  "process.stdout.write(pixels.toString('base64'));");
fs.writeFileSync(process.argv[2],parts.join('\n'));
