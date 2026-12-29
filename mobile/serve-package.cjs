const http=require('http'),fs=require('fs');
const path=process.argv[2],file=process.argv[3];
const server=http.createServer((req,res)=>{
  if(req.url!=='/'+path||req.method!=='GET'){res.writeHead(404);return res.end();}
  const bytes=fs.readFileSync(file);
  res.end(bytes);server.close();
});
server.listen(38628,'127.0.0.1');
setTimeout(()=>process.exit(),90000).unref();
