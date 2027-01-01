import {RemoteError} from './protocol.mjs';

// Shared by both HTTP listeners. Each physical output owns one transport.
export class PlaybackSessions {
  players=new Map();
  moving=new Set();
  constructor(root,screens){
    this.root=root;
    this.screens=screens;
    this.players.set('tv',root);
  }
  get tv(){return this.players.get('tv');}
  get(screen){
    const id=screen?.id||'tv';
    if(!this.players.has(id))this.players.set(id,this.root.fork());
    return this.players.get(id);
  }
  prune(){
    for(const [id,player] of this.players){
      if(id==='tv'||this.screens.entries.has(id)||this.moving.has(id))continue;
      this.players.delete(id);
      void player.close().catch(()=>{});
    }
  }
  active(){
    return [...this.players.values()].some(p=>p.active?.()||p.data?.busy||p.finishing);
  }
  media(token){
    return [...this.players.values()].find(p=>token&&p.token===token);
  }
  check(id,player){
    if(this.moving.has(id)||this.players.get(id)!==player)throw new RemoteError('The selected screen is changing. Try again.',409);
  }
  async move(from,to,id){
    const key=from?.id||'tv',target=to?.id||'tv';
    const player=this.get(from),other=this.get(to);
    this.check(key,player);this.check(target,other);
    if(key===target)return;
    if(other.active()||other.finishing||other.data.busy)throw new RemoteError('That screen is already playing a video.',409);
    this.moving.add(key);this.moving.add(target);
    try{
      await player.moveTo(id,to);
      if(player.player!==to&&(to||player.player?.browser))throw new RemoteError('Playback changed during transfer.',409);
      this.players.set(target,player);
      this.players.set(key,this.root.fork());
      await other.close();
    }finally{this.moving.delete(key);this.moving.delete(target);}
  }
  close(){return Promise.all([...this.players.values()].map(p=>p.close()));}
}
