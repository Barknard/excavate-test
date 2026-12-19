import * as THREE from 'three';

// CC0 Poly Haven scans, see REALISM.md. Use raw colour as a relative reflectance
// signal so that the simulation still owns material colour, moisture and compaction.
export const scanLevel = {value:1};
const scans = {uScanLevel:scanLevel, uScansReady:{value:0}};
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

export const earthUniforms = `
uniform float uScanLevel, uScansReady;
uniform sampler2D uSandPhoto, uSandNormal, uClodPhoto, uClodNormal, uFacePhoto, uFaceNormal;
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
  if (uScansReady>.5 && earthMask*detail>.005) {
    float exposed = smoothstep(.04,.42,wall) * (.38+.62*freshCut);
    float tilled = clamp(.86*w1+.66*(w3+w10)+.84*w5+.48*loose+.24*freshCut,0.,1.);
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
  // Curvature uses actual neighbouring heights. Rolling smooths a loose ridge.
  vec3 bed = vec3(vXZ.x,vH,vXZ.y);
  vec3 facet = cross(dFdx(bed),dFdy(bed));
  facet *= inversesqrt(max(dot(facet,facet),1.e-14));
  float raw = clamp(.21+loose*.38+wall*.36,0.,1.)*earthMask*detail*(1.-.81*w0-.66*w5-.51*w1);
  bumpXYZ += (wNorm-facet)*raw;
  float occlusion = vCavity * (.42+.14*sWet);
  diffuseColor.rgb *= 1.0 - raw*.22*clamp(1.-facet.y,0.,1.);
  diffuseColor.rgb *= (1.-occlusion) * (1.-.10*loose*earthMask);
  diffuseColor.rgb *= mix(vec3(1.),vec3(.89,.85,.79),earthMask*(.72+.28*freshCut));
`;
