import * as THREE from 'three';
import {surfaceMaps,strataGLSL} from './strata.js';
import { gravelTones, rubbleTones } from './materials.js';

// CC0 Poly Haven scans, see REALISM.md. Use raw colour as a relative reflectance
// signal so that the simulation still owns material colour, moisture and compaction.
export const scanLevel = {value:1};
const scans = {...surfaceMaps,uScanLevel:scanLevel, uScansReady:{value:0}};
let started = false;
export function earthMaps() {
  if (started) return scans;
  started = true;
  let pending = 6;
  const loader = new THREE.TextureLoader();
  for (const [name,asset] of [['Sand','sandy_gravel'],['Clod','farm_soil'],['Face','excavated_soil_wall']]) {
    for (const type of ['diff','nor_gl']) {
      const file = './media/ground/' + asset + '_' + type + '_1k.jpg';
      const tex = loader.load(file, () => {
        if (--pending === 0) {
          scans.uScansReady.value = 1;
          window.dispatchEvent(new Event('earthready'));
        }
      },undefined,()=>console.warn('Using procedural ground. Missing '+file));
      tex.wrapS=tex.wrapT=THREE.RepeatWrapping;
      tex.minFilter=THREE.LinearMipmapLinearFilter;
      tex.anisotropy=2;
      scans['u'+name+(type === 'diff'?'Photo':'Normal')]={value:tex};
    }
  }
  return scans;
}

function mineralShader(rows){
  return rows.map(([limit,r,g,b],i)=>
    (i<rows.length-1?'tone<'+limit+' ? ':'')+'vec3('+[r,g,b].map(x=>x.toFixed(3)).join(',')+')'
  ).join(' : ');
}

// One grain model for tool-local and world-space surfaces. Derivatives
// arrive before the distance cutoff so the mip level stays stable on pans.
export const pourGrain = `
${strataGLSL}
vec3 gravelTint(vec4 gv) {
  float tone=gv.g;
  vec3 stTone=${mineralShader(gravelTones)};
  return mix(vec3(.68,.66,.64),stTone,gv.r);
}
vec3 rubbleTint(float tone) {
  return ${mineralShader(rubbleTones)};
}
float pourSheen(float grit,float paste,float wet,float pore) {
  float film=smoothstep(.29,.96,wet)*(.12+.88*smoothstep(.23,.84,pore));
  return .002+.004*grit+(.095+.32*paste)*film;
}
void pouredTexture(vec2 bed,vec2 pebble,vec2 dx,vec2 dy,vec4 gv,float nearBed,
    float sandOrPaste,float paste,float chips,float roundness,float fibres,float grit,
    inout vec3 rgb,inout vec2 relief) {
  if(nearBed<.001)return;
  vec4 fleck=textureGrad(uSoilTex,bed*1.95,dx*1.95,dy*1.95);
  mat2 fibreUV=mat2(.43,.9,-.9,.43)*mat2(.61,0.,0.,4.2);
  vec4 fibre=textureGrad(uSoilTex,fibreUV*bed,fibreUV*dx,fibreUV*dy);
  vec4 chipsFine=textureGrad(uGravelTex,bed*3.65,dx*3.65,dy*3.65);
  rgb*=1.+sandOrPaste*nearBed*(.54*(fleck.g-.5)+.23*(chipsFine.r-.78))*(1.-smoothstep(.86,1.,paste));
  // Give fractured aggregate a broken edge, peat a directional
  // fibre field, and fines a finer diffuse surface without new samples.
  float fracture=chips*(1.-roundness)*(1.-paste);
  // Binder fills narrow voids first. Keep coarse chip faces proud until a
  // roller closes the remaining cavities. The same field follows the bed.
  float hotMix=smoothstep(.76,.98,chips)*(1.-smoothstep(.32,.62,paste));
  if(hotMix>.002){
    vec4 coated=textureGrad(uGravelTex,bed*1.65,dx*1.65,dy*1.65);
    float pockets=smoothstep(.29,.88,coated.r+.21*(fleck.r-.5));
    float coat=nearBed*hotMix;
    rgb*=mix(1.,(.55+.62*pockets)*(.63+.79*coated.g),coat);
    relief+=coat*1.08*(coated.ba-.5);
  }
  float seam=smoothstep(.14,.48,gv.r+.17*(fleck.r-.5));
  rgb*=1.+nearBed*(fracture*(.29*seam-.22)+fibres*.45*(fibre.g-.55)
       +sandOrPaste*(1.-paste)*.16*(chipsFine.g-.5));
  relief+=nearBed*(fracture*.61*(gv.ba-.5)+fibres*.85*(fibre.ba-.5));
  float mottling = (fleck.g-.5)*(.31+.45*grit) + (fleck.r-.74)*.23;
  rgb *= 1.+nearBed*(mottling*(1.-paste)+chips*(gv.r-.82)*.66+
    fibres*(1.18*(fibre.r-.67)+.81*(fibre.g-.48)));
  relief += nearBed*(fleck.ba-.5)*(.24+.43*grit)*(1.-paste);
  relief += nearBed*(gv.ba-.5)*chips*.68;
  relief += nearBed*(chipsFine.ba-.5)*.38*sandOrPaste*(1.-paste);
  // Rounded pebbles have softened shoulders and shadow between pieces.
  vec2 baseCell=floor(pebble), cell=fract(pebble), offset=vec2(0.);
  float best=4., second=4., stoneID=0.;
  if (roundness>.01 && nearBed>.01) {
    for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) {
      vec2 site=vec2(float(i),float(j)), p=baseCell+site;
      vec2 seed=fract(sin(vec2(dot(p,vec2(17.41,39.6)),dot(p,vec2(47.13,13.73))))*43758.545);
      vec2 df=cell-site-.14-.72*seed;
      float d=dot(df,df);
      if (d<best) {second=best; best=d; offset=df; stoneID=seed.x;}
      else second=min(second,d);
    }
    float shoulder=smoothstep(.0,.19,second-best);
    float amount=nearBed*roundness;
    rgb*=mix(1.,(.77+stoneID*.54)*(.46+.68*shoulder),amount);
    relief=mix(relief,offset*1.53+.17*(gv.ba-.5),amount);
  }
}
`;

// The window and the distant mesh share one world-space contact patch.
export const stoneContacts={
  uStoneContact:{value:null},uStonePatch:{value:new THREE.Vector4(0,0,0,0)}
};
export const earthUniforms = `
${pourGrain}
uniform float uScanLevel, uScansReady;
uniform sampler2D uSandPhoto, uSandNormal, uClodPhoto, uClodNormal, uFacePhoto, uFaceNormal;
uniform sampler2D uStoneContact;
uniform vec4 uStonePatch;
varying float vCavity;
`;

export const earthSurface = `
  // World-space coordinates hold the grains still as the excavator exposes new faces.
  float earthMask = clamp(1.0-w4-w8*.87-w9-.74*(w6+w7),0.,1.)*(1.-vColor.g);
  float loose = (1.-smoothstep(.04,.51,vPack));
  float freshCut = smoothstep(.015,.36,dig0);
  vec2 earthUV = irregular + vec2(warpField-.5,mac-.5)*.18;
  // Break up long bands between material patches with coarse and fine grains.
  float speck = smoothstep(.54,.82,gvT.r) * smoothstep(.5,.75,macT.g);
  diffuseColor.rgb *= 1. + earthMask*((mac-.5)*.42 + (fineGrain-.5)*.24 - speck*.26);
  vec2 clodUV = mat2(.8,.6,-.6,.8)*earthUV*.50;
  vec2 wallUV = vec2(mix(vXZ.x,vXZ.y,triW.x/(triW.x+triW.z+.0001)),vH)*.50;
  vec2 uvX=dFdx(earthUV), uvY=dFdy(earthUV);
  vec2 clX=dFdx(clodUV), clY=dFdy(clodUV);
  float detail = (1.-smoothstep(.025,.095,max(length(uvX),length(uvY))));
  float freshDetail=detail*loose*(1.-vColor.g)*(1.-w8);
  float fineShare=clamp(1.-w2-w6-w7-w9-vSurfaceRecipe.x,0.,1.);
  vec2 pouredNormal=bumpXYZ.xz;
  pouredTexture(earthUV,patchUV*gf*14.,uvX,uvY,gvT,freshDetail,fineShare,vGrading.w,
    w9+.63*(w6+w7),vSurfaceRecipe.z,vSurfaceRecipe.w,vSurfaceRecipe.y,diffuseColor.rgb,pouredNormal);
  bumpXYZ.xz=pouredNormal;
  if (uScansReady>.5 && earthMask*detail>.005) {
    float exposed = smoothstep(.04,.42,wall) * (.38+.62*freshCut);
    float tilled = clamp(.86*w1+.66*(w3+w10)+.84*w5+.24*freshCut,0.,1.);
    tilled=mix(tilled,vSurfaceRecipe.x,loose*(1.-freshCut));
    vec3 grainRgb = textureGrad(uSandPhoto,earthUV/2.55,uvX/2.55,uvY/2.55).rgb;
    vec3 clodRgb = vec3(.35,.25,.167);
    if (tilled>.005) clodRgb = textureGrad(uClodPhoto,clodUV,clX,clY).rgb;
    vec3 faceRgb = vec3(.42,.31,.19);
    if (exposed>.005) faceRgb = textureGrad(uFacePhoto,wallUV,uvX*.5,uvY*.5).rgb;
    vec3 tone = mix(grainRgb / vec3(.69,.64,.59), clodRgb / vec3(.35,.25,.167),tilled);
    tone = mix(tone,faceRgb / vec3(.42,.31,.19),exposed);
    float rel = dot(tone,vec3(.27,.58,.15));
    float ridges = clamp(1.+(rel-1.)*2.12,.23,1.88);
    vec3 mottled = clamp(tone/max(.12,rel),vec3(.76),vec3(1.22))*ridges;
    diffuseColor.rgb *= mix(vec3(1.),mottled,earthMask*detail*(.85-.24*packSmooth));
    if (uScanLevel>.5) {
      vec2 gN = (textureGrad(uSandNormal,earthUV/2.55,uvX/2.55,uvY/2.55).xy-.5);
      vec2 cN = vec2(0.);
      if (tilled>.005) cN = textureGrad(uClodNormal,clodUV,clX,clY).xy-.5;
      vec2 fN = vec2(0.);
      if (exposed>.005) fN = textureGrad(uFaceNormal,wallUV,uvX*.5,uvY*.5).xy-.5;
      vec2 nTop = mix(gN,mat2(.8,-.6,.6,.8)*cN,tilled);
      vec3 relief = mix(vec3(nTop.x,0.,nTop.y),vec3(fN.x*triW.z,fN.y,fN.x*triW.x),exposed);
      bumpXYZ -= relief * earthMask * detail * (1.8+.64*loose) * (1.-.48*sWet);
      wetSheen += sWet*sWet*(.3+.24*(1.-ridges))*earthMask*detail;
    }
  }
  vec2 scansSlope=vec2(0.);
  float scanMix=detail*(1.-vColor.g)*(1.-w8)*(1.-w4)*(.72+.28*loose);
  depositScan(earthUV,uvX,uvY,vSurfaceRecipe,vec3(w2,w6+w7,w9),vGrading.w,sWet,
    scanMix*(1.-.81*smoothstep(.15,.6,wall)),vPack,macT.r,diffuseColor.rgb,scansSlope);
  bumpXYZ.xz+=scansSlope;
  // Curvature uses actual neighbouring heights. Rolling smooths a loose ridge.
  vec3 bed = vec3(vXZ.x,vH,vXZ.y);
  vec3 facet = cross(dFdx(bed),dFdy(bed));
  facet *= inversesqrt(max(dot(facet,facet),1.e-14));
  float raw = clamp(.21+loose*.38+wall*.36,0.,1.)*earthMask*detail*(1.-.81*w0-.66*w5-.51*w1);
  bumpXYZ += (wNorm-facet)*raw;
  // Give loose aggregate the same dark interstices as a loaded bucket.
  float aggregate=clamp(w2+w6+w7,0.,1.)*(1.-vColor.g);
  vec2 localUV=(vXZ-uStonePatch.xy)*uStonePatch.z;
  float boundary=max(abs(localUV.x),abs(localUV.y));
  float contact=uStonePatch.w*(1.-smoothstep(.40,.5,boundary));
  float shade=texture2D(uStoneContact,localUV+.5).r;
  diffuseColor.rgb*=1.-.32*aggregate*loose*detail;
  diffuseColor.rgb*=mix(1.,mix(.11,1.,shade),contact);
  float occlusion = vCavity * (.42+.14*sWet);
  diffuseColor.rgb *= 1.0 - raw*.22*clamp(1.-facet.y,0.,1.);
  diffuseColor.rgb *= (1.-occlusion) * (1.-.10*loose*earthMask);
  diffuseColor.rgb *= mix(vec3(1.),vec3(.89,.85,.79),earthMask*(.72+.28*freshCut));
`;
