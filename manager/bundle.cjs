// Build in a temporary copy. Never execute scripts supplied by the selected folder.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto'),{gzipSync}=require('node:zlib');
const vm=require('node:vm');
function collect(root,base,visit){
  for(const item of fs.readdirSync(path.join(root,base),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
    const name=base+'/'+item.name;
    if(item.name.startsWith('.'))continue;
    if(item.isSymbolicLink())throw Error('Linked asset is not supported: '+name);
    if(item.isDirectory())collect(root,name,visit);
    else if(item.isFile()&&/\.(js|mjs|css|html|json|webmanifest|png|svg|jpg|jpeg|webp|ico|gif|woff2?|txt|md|license)$|\/LICENSE$/i.test(name))visit(name);
  }
}
function bundle(root,builder){
  const stage=fs.mkdtempSync(path.join(os.tmpdir(),'switkobo-'));
  try{
    if(!fs.existsSync(path.join(root,'server.mjs'))||!fs.existsSync(path.join(root,'public','app.js')))
      throw Error('Choose the TV remote web folder containing server.mjs and public.');
    if(fs.lstatSync(path.join(root,'public')).isSymbolicLink())throw Error('Choose a project with a local public folder.');
    fs.mkdirSync(path.join(stage,'scripts'));
    fs.copyFileSync(builder,path.join(stage,'scripts','pwa-assets.mjs'));
    collect(root,'public',name=>{
      const dest=path.join(stage,name);
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      fs.copyFileSync(path.join(root,name),dest);
    });
    execFileSync(process.execPath,[path.join(stage,'scripts','pwa-assets.mjs')],{stdio:'pipe',timeout:15000});
    const files=[];
    function add(name,bytes){
      if(/\.m?js$/.test(name)){
        try{new vm.SourceTextModule(bytes.toString(),{identifier:name});}
        catch(e){throw Error(name+' — '+e.message);}
      }
      files.push([name,bytes.toString('base64')]);
    }
    for(const file of fs.readdirSync(root,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
      if(!file.isFile()||!/^[-_a-zA-Z0-9]+\.mjs$/.test(file.name))continue;
      let bytes=fs.readFileSync(path.join(root,file.name));
      if(file.name==='cast-relay.mjs')bytes=Buffer.from(bytes.toString().replace(/import ffmpeg from ['"]ffmpeg-static['"];/,"const ffmpeg='ffmpeg';"));
      add(file.name,bytes);
    }
    collect(stage,'public',name=>add(name,fs.readFileSync(path.join(stage,name))));
    const body=JSON.stringify(files);
    if(Buffer.byteLength(body)>32*1024*1024)throw Error('Release exceeds 32 MB.');
    const digest=createHash('sha256').update(body).digest('hex');
    return gzipSync(JSON.stringify({digest,files}));
  }finally{fs.rmSync(stage,{recursive:true,force:true});}
}
module.exports=bundle;
if(require.main===module){
  try{process.stdout.write(bundle(process.argv[2],path.join(__dirname,'pwa-assets.mjs')).toString('base64'));}
  catch(e){console.error(e.message.slice(0,400));process.exitCode=1;}
}
