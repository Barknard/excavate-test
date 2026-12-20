// Simulation dice are isolated from draw frequency, UI, sound and camera LOD.
let seed=1, states=Object.create(null);
export function resetStreams(value,saved){
  seed=value>>>0||1;states=Object.assign(Object.create(null),saved);
}
export function streamState(){return {...states};}
export function stream(name){
  let hash=2166136261;
  for(const c of name)hash=Math.imul(hash^c.charCodeAt(0),16777619);
  return ()=>{
    let x=states[name]??((hash^seed)||1);
    x^=x<<13;x^=x>>>17;x^=x<<5;
    return ((states[name]=x)>>>0)/4294967296;
  };
}
