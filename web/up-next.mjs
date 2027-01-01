// Series flow: which episode follows the one that is playing, and the
// choices a sleep timer accepts. Kept free of transport so it can be tested.
export const NEXT_DELAY=15000;
// Stop advancing after this many unattended episodes, so a series cannot
// play, and use data, all night.
export const NEXT_LIMIT=3;
export const SLEEP_MINUTES=[15,30,45,60];

const ordered=rows=>(Array.isArray(rows)?rows:[]).filter(e=>Number.isInteger(e?.number)&&e.number>0).sort((a,b)=>a.number-b.number);
const entry=(season,e)=>({season,episode:e.number,title:String(e.title||'').slice(0,180)});

// guide: {seasons(media) -> [{number}], episodes(media,season) -> [{number,title}]}
export async function nextEpisode(media,guide){
 if(!guide||media?.type!=='tv'||!Number.isInteger(media.season)||!Number.isInteger(media.episode))return null;
 const later=ordered(await guide.episodes(media,media.season)).find(e=>e.number>media.episode);
 if(later)return entry(media.season,later);
 // Specials never roll into a numbered season.
 if(media.season===0)return null;
 const following=(await guide.seasons(media)||[]).map(s=>s?.number).filter(n=>Number.isInteger(n)&&n>media.season).sort((a,b)=>a-b)[0];
 if(following===undefined)return null;
 const first=ordered(await guide.episodes(media,following))[0];
 return first?entry(following,first):null;
}

export function sleepChoice(value){
 if(value==='off'||value===0)return null;
 if(value==='end')return {mode:'end'};
 if(SLEEP_MINUTES.includes(value))return {mode:'time',minutes:value};
 return undefined;
}
