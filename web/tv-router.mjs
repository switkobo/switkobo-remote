import {SamsungTV} from './tv.mjs';
import {LGTV} from './lg-tv.mjs';

// Keep the same helper interface and discard the old transport when brands change.
export class TVRemote{
 constructor(store){this.store=store;}
 adapter(){const brand=this.store.data.profile?.brand==='lg'?'lg':'samsung';if(brand!==this.brand){this.current?.disconnect();this.brand=brand;this.current=brand==='lg'?new LGTV(this.store):new SamsungTV(this.store);}return this.current;}
 snapshot(){return this.adapter().snapshot();}
 hasSavedPairing(){return this.adapter().hasSavedPairing();}
 connect(options){return this.adapter().connect(options);}
 disconnect(message){return this.adapter().disconnect(message);}
 retryNow(){return this.adapter().retryNow();}
 resume(){return this.adapter().resume();}
 configureReconnect(value){return this.adapter().configureReconnect(value);}
 key(value){return this.adapter().key(value);}
 text(value){return this.adapter().text(value);}
 launch(value){return this.adapter().launch(value);}
 fetchApps(){return this.adapter().fetchApps();}
 wake(){return this.adapter().wake();}
}
