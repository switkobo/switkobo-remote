// Pixel battery readings and the thresholds the Manager warns on.
// Temperatures are in degrees Celsius and the level is a percentage.
export const limits=Object.freeze({hot:40,critical:45,low:20});

const states={CHARGING:'CHARGING',DISCHARGING:'DISCHARGING',FULL:'FULL',NOT_CHARGING:'NOT_CHARGING'};

function number(value){
  if(typeof value==='string'&&/^\s*-?\d+(\.\d+)?\s*$/.test(value))value=Number(value);
  return typeof value==='number'&&Number.isFinite(value)?value:null;
}
function word(value){
  if(typeof value!=='string')return null;
  const text=value.trim().toUpperCase().replace(/[ -]+/g,'_');
  return /^[A-Z_]{1,24}$/.test(text)?text:null;
}
export function level(value){
  const n=number(value);
  return n===null||n<0||n>100?null:Math.round(n);
}
// The kernel reports tenths of a degree, so its value is read with scale 10.
export function temperature(value,scale=1){
  const n=number(value);
  if(n===null)return null;
  const degrees=Math.round(n/scale*10)/10;
  return degrees<-30||degrees>90?null:degrees;
}
export function power(value){return states[word(value)]??null;}
export function health(value){return word(value);}

export function alerts({battery,temp,power}){
  const found=[];
  if(typeof temp==='number'){
    if(temp>=limits.critical)found.push('critical');
    else if(temp>=limits.hot)found.push('hot');
  }
  if(typeof battery==='number'&&battery<=limits.low&&(power==='DISCHARGING'||power==='NOT_CHARGING'))found.push('low');
  return found;
}

// termux is the parsed termux-battery-status reply, file reads one kernel
// battery attribute by name. Each value falls back on its own.
export function readings(termux,file=()=>null){
  const t=termux&&typeof termux==='object'&&!Array.isArray(termux)?termux:{};
  const sys=name=>{try{return file(name)??null;}catch{return null;}};
  const result={
    battery:level(t.percentage)??level(sys('capacity')),
    temp:temperature(t.temperature)??temperature(sys('temp'),10),
    power:power(t.status)??power(sys('status')),
    health:health(t.health)??health(sys('health'))
  };
  return {...result,alerts:alerts(result)};
}
