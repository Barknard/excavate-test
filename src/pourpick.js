// The cement mixer's pour picker: what its drum pours, as big picture buttons on the job ring (jobring.js) round the
// picked mixer. Each picture is the mixer's pump boom pouring from its hose onto a heap of that stuff, so no words are needed:
//   cement  the drum's own wet mix (the default, what it always poured)
//   sand, soil (with a sprout), gravel (pebbles), clay (a smooth orange heap), rock (chunky grey blocks): poured as
//           that kind of ground, stacking on top of whatever is there (rock lies as a heap of coarse rubble)
//   water   a blue stream onto a puddle
// The ring treats these as the mixer's jobs: the lit one is what the next tap or painted patch pours
// (MixerTruck.setPour in vehicles.js; the drum's band and hopper show its colour).
export const POUR_JOBS = ['cement', 'sand', 'soil', 'gravel', 'clay', 'rock', 'water'];

// where each sits round the mixer (degrees on screen, -90 is straight up where the STOP is)
export const POUR_SLOT = { cement: -150, sand: -36, soil: 2, gravel: 40, clay: 78, rock: 116, water: 154 };
export const POUR_LABEL = { cement: 'Cement', sand: 'Sand', soil: 'Soil', gravel: 'Gravel', clay: 'Clay', rock: 'Rock', water: 'Water' };
export const POUR_TIP = { cement: 'Pour cement', sand: 'Pour sand', soil: 'Pour soil', gravel: 'Pour gravel', clay: 'Pour clay', rock: 'Pour rock', water: 'Pour water' };
// button face and its shadow
export const POUR_COLORS = {
  cement: ['#e4e1da', '#8f8b84'], sand: ['#fbecc9', '#c99d5a'], soil: ['#e6d2bb', '#7a5636'],
  gravel: ['#dfe3e7', '#7d8288'], clay: ['#fbd9c2', '#b8653a'], rock: ['#d6d4d1', '#5f5b56'], water: ['#cdeafc', '#3f8fc4'],
};

const O = '#2a2118';
const wrap = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><g stroke="${O}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">${body}</g></svg>`;
// the pump's yellow boom reaching in from the top left with its knuckle up, and the black end hose hanging from its tip
const CHUTE = `<path d="M-6 11 L14 2 L31 13" fill="none" stroke-width="9.4"/><path d="M-6 11 L14 2 L31 13" fill="none" stroke="#f2b705" stroke-width="5.4"/>
  <path d="M-4 13.5 L12 6.4" stroke="#d99a00" stroke-width="1.6"/><path d="M16 6 L29 14.5" stroke="#d99a00" stroke-width="1.4"/>
  <circle cx="14" cy="2.6" r="3" fill="#3a3e45" stroke-width="1.6"/><circle cx="31" cy="13" r="2.6" fill="#3a3e45" stroke-width="1.6"/>
  <path d="M31 15 L31 25" stroke-width="5.2"/><path d="M31 15 L31 25" stroke="#3a3e45" stroke-width="2.6"/><rect x="28.6" y="24" width="4.8" height="3.4" rx="1" fill="#9aa3ab" stroke-width="1.4"/>`;
// the stream from the hose's mouth to the top of the heap: an outline under the colour
const stream = (c, w = 6) => `<path d="M31 27 Q31.5 34 33 41" fill="none" stroke-width="${w + 3.4}"/><path d="M31 27 Q31.5 34 33 41" fill="none" stroke="${c}" stroke-width="${w}"/>`;
const heap = (c, hi) => `<path d="M6 61 Q19 39 35 39 Q50 39 61 61 Z" fill="${c}"/><path d="M20 50 Q27 44 34 43" fill="none" stroke="${hi}" stroke-width="2.4"/>`;

export const POUR_PICS = {
  // a smooth grey heap with a swirl, the mixer's own mix
  cement: wrap(`${CHUTE}${stream('#b2afa8')}${heap('#bdbab3', '#e6e3dd')}<path d="M40 51 Q46 47 50 52 Q46 56 42 54" fill="none" stroke="#8f8c86" stroke-width="2"/>`),
  // pale sand with a few grains
  sand: wrap(`${CHUTE}${stream('#e8c58a')}${heap('#e8c58a', '#fff3d6')}
    <circle cx="44" cy="51" r="1.8" fill="#c99d5a" stroke-width="1.2"/><circle cx="27" cy="55" r="1.6" fill="#c99d5a" stroke-width="1.2"/><circle cx="50" cy="57" r="1.6" fill="#c99d5a" stroke-width="1.2"/>`),
  // dark brown soil with a little green sprout on top
  soil: wrap(`${CHUTE}${stream('#8c6546')}${heap('#8c6546', '#b38a66')}
    <path d="M46 41 L46 31" stroke-width="2.6"/><path d="M46 41 L46 31" stroke="#5ea53f" stroke-width="1.2"/>
    <path d="M46 33 Q38 32 37 25 Q45 25 46 33 Z" fill="#7cc35a"/><path d="M46 31 Q53 29 55 23 Q47 23 46 31 Z" fill="#7cc35a"/>`),
  // a heap of grey pebbles
  gravel: wrap(`${CHUTE}${stream('#a7a298', 5)}<path d="M6 61 Q19 41 35 41 Q50 41 61 61 Z" fill="#a7a298"/>
    <circle cx="35" cy="41" r="4.5" fill="#c3bfb6"/><circle cx="24" cy="50" r="5" fill="#8a867f"/><circle cx="35" cy="51" r="5.5" fill="#c3bfb6"/>
    <circle cx="47" cy="50" r="4.8" fill="#9a968e"/><circle cx="15" cy="58" r="4.5" fill="#b0aca3"/><circle cx="29" cy="59" r="4.8" fill="#9a968e"/>
    <circle cx="42" cy="59" r="4.5" fill="#8a867f"/><circle cx="54" cy="58" r="4.2" fill="#c3bfb6"/>`),
  // a smooth orange clay heap, pressed into a round dome
  clay: wrap(`${CHUTE}${stream('#d08a5a')}${heap('#d08a5a', '#f1b58c')}<path d="M24 56 Q35 51 47 56" fill="none" stroke="#a8603a" stroke-width="2"/>`),
  // a heap of big chunky grey blocks with sharp corners (rubble), one with a crack
  rock: wrap(`${CHUTE}${stream('#99948a', 5)}<path d="M6 61 Q19 42 35 42 Q50 42 61 61 Z" fill="#7c7873"/>
    <path d="M28 46 L31 38 L41 38 L43 46 Z" fill="#c2beb8"/><path d="M10 60 L14 51 L24 50 L27 60 Z" fill="#a19d97"/>
    <path d="M24 52 L28 45 L39 46 L41 55 L33 58 Z" fill="#b3afa9"/><path d="M41 53 L44 46 L53 48 L56 59 L46 60 Z" fill="#8b8781"/>
    <path d="M27 60 L30 55 L40 56 L42 61 Z" fill="#96928b"/><path d="M33 47 L35 51 L33 54" fill="none" stroke-width="1.5"/>
    <path d="M30 40 L34 39.5" stroke="#ffffff" stroke-width="1.4"/>`),
  // water pouring into a puddle with ripples
  water: wrap(`${CHUTE}${stream('#5aa9e6', 5)}<ellipse cx="35" cy="53" rx="25" ry="8" fill="#5aa9e6"/>
    <ellipse cx="35" cy="51" rx="10" ry="3" fill="none" stroke="#cdeafc" stroke-width="2"/><ellipse cx="35" cy="51" rx="17" ry="5.4" fill="none" stroke="#9fd3f5" stroke-width="1.6"/>
    <circle cx="23" cy="38" r="2" fill="#9fd3f5" stroke-width="1.3"/><circle cx="47" cy="40" r="2.2" fill="#9fd3f5" stroke-width="1.3"/><circle cx="43" cy="32" r="1.6" fill="#9fd3f5" stroke-width="1.2"/>`),
};

// Additional pump batches. The job strip scrolls on small displays.
import {KIND,GROUND} from './materials.js';
export const BATCHES=['coarsesand','silt','greyclay','mud','roadbase','crushedstone'].map(key=>[key,KIND[key]]);
for(const [key,k] of BATCHES){
  const {name,col}=GROUND[k];
  POUR_JOBS.push(key);
  POUR_LABEL[key]=name[0].toUpperCase()+name.slice(1);
  POUR_TIP[key]='Pour '+name;
  POUR_COLORS[key]=['#fff5dd',col[1]];
  POUR_PICS[key]=wrap(CHUTE+stream(col[1])+heap(col[1],col[0]));
}
