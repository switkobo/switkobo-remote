import {SamsungTV,tvAgent} from './tv.mjs';
import {LGTV} from './lg-tv.mjs';
import {discoverTVs} from './discovery.mjs';

// Authenticate the new endpoint without sending a pairing token or TV command.
function matchesPin(address,pairing){
 return new Promise(resolve=>{
  const agent=tvAgent(address,pairing.certificate,()=>{},undefined,pairing.brand==='lg'?3001:8002,2500);
  agent.createConnection({},(error,socket)=>{
   socket?.destroy();agent.destroy();resolve(!error);
  });
 });
}

// Keep the same helper interface and discard the old transport when brands change.
export class TVRemote{
 constructor(store,{discover=discoverTVs,verify=matchesPin}={}){
  Object.assign(this,{store,discover,verify,nextSearch:0,epoch:0});
 }
 async recover(addresses,changed=false){
  if(changed){this.epoch++;this.nextSearch=0;}
  const {profile,pairing}=this.store.data,epoch=this.epoch;
  if(!addresses.length||!pairing?.certificate||!pairing.token||!profile||
     pairing.address!==profile.address||this.searching||Date.now()<this.nextSearch)return;
  const tv=this.adapter();
  const eligible=()=>epoch===this.epoch&&this.store.data.profile===profile&&this.store.data.pairing===pairing&&
   this.store.data.autoReconnect!==false&&!tv.poweringOff&&!tv.waking&&
   (tv.state==='reconnecting'||tv.pinMismatch||
    (tv.state==='connecting'&&(tv.automaticAttempt||tv.automatic)));
  if(!eligible())return;
  this.searching=true;
  this.nextSearch=Date.now()+45000;
  try{
   const devices=await this.discover({addresses:[...addresses]});
   if(!eligible())return;
   const candidates=devices.filter(d=>(d.brand||'samsung')===(profile.brand||'samsung')&&
    (!profile.mac||!d.mac||profile.mac===d.mac));
   if(!candidates.length||candidates.length>8)return;
   const matches=(await Promise.all(candidates.map(async d=>await this.verify(d.address,pairing)?d:null))).filter(Boolean);
   if(!eligible()||matches.length!==1||matches[0].address===profile.address)return;
   const {address}=matches[0];
   this.store.update({profile:{...profile,address},pairing:{...pairing,address}});
   tv.disconnect();tv.resume();
   return true;
  }finally{this.searching=false;}
 }
 adapter(){const brand=this.store.data.profile?.brand==='lg'?'lg':'samsung';if(brand!==this.brand){this.current?.disconnect();this.brand=brand;this.current=brand==='lg'?new LGTV(this.store):new SamsungTV(this.store);}return this.current;}
 snapshot(){return this.adapter().snapshot();}
 hasSavedPairing(){return this.adapter().hasSavedPairing();}
 connect(options){return this.adapter().connect(options);}
 disconnect(message){this.epoch++;return this.adapter().disconnect(message);}
 retryNow(){return this.adapter().retryNow();}
 resume(){return this.adapter().resume();}
 configureReconnect(value){return this.adapter().configureReconnect(value);}
 key(value){return this.adapter().key(value);}
 text(value){return this.adapter().text(value);}
 launch(value){return this.adapter().launch(value);}
 fetchApps(){return this.adapter().fetchApps();}
 wake(){return this.adapter().wake();}
}
