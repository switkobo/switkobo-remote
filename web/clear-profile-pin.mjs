// Clears a forgotten Cinema profile PIN. Run it on the computer or phone that runs the helper:
//   node clear-profile-pin.mjs            lists the profiles
//   node clear-profile-pin.mjs "Name"     removes that profile's PIN
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {household} from './viewers.mjs';
import {WatchLibrary} from './watch-library.mjs';

const directory=process.env.SWITKOBO_DATA_DIR||path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'.local','share'),'SwitkoboRemote');
const port=Number(process.env.PORT||48765),name=process.argv.slice(2).join(' ').trim();
const report=result=>{
 if(result.profiles)for(const p of result.profiles)console.log(p.name+': '+(p.kids?'kids profile':p.pin?'PIN set':'no PIN'));
 else console.log(result.cleared?'The PIN for '+result.name+' has been removed.':result.name+' has no PIN.');
};
async function running(){
 const key=JSON.parse(fs.readFileSync(path.join(directory,'settings.json'),'utf8')).accessKey;
 let response;
 try{response=await fetch('http://127.0.0.1:'+port+'/api/library/pin-reset',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(name?{profile:name}:{}),signal:AbortSignal.timeout(5000)});}
 catch{return false;}
 const result=await response.json();
 if(!response.ok)throw Error(result.error||'The helper refused the request.');
 report(result);
 return true;
}
try{
 if(!fs.existsSync(path.join(directory,'settings.json')))throw Error('No helper data was found in '+directory+'. Set SWITKOBO_DATA_DIR to the helper data folder.');
 // A running helper keeps profiles in memory, so it is asked first. The file is edited only while the helper is stopped.
 if(!(await running())){
  const viewers=household(new WatchLibrary(directory));
  report(name?viewers.clearPin(name):{profiles:viewers.pins()});
 }
}catch(error){console.error(error.message);process.exitCode=1;}
