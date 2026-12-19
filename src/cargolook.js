import * as THREE from 'three';
import { getGravelTex, getRockTex, getSoilTex } from './terraintex.js';
import { earthMaps } from './earthlook.js';
import { GROUND } from './materials.js';

// Clod coverage, grain relief and surface texture strength. Keep the
// simulation's colour, including the red/grey clays and the two rock types.
const profiles = {
  soil:[.86,.3,1], clay:[.73,.12,.55], 'grey clay':[.73,.12,.55],
  peat:[1,.55,.94], silt:[.44,.06,.42], mud:[.96,.14,.55],
  snow:[0,.04,.16], concrete:[.24,.08,.31], 'asphalt emulsion':[0,0,.04],
  asphalt:[.08,.35,.64], 'coarse sand':[.08,.46,.82], sand:[.03,.16,.54],
  gravel:[.06,.86,1], 'road base':[.32,.56,.89], 'crushed stone':[.03,.92,1],
  cobbles:[0,1,1], rubble:[.38,1,1], rock:[.06,.81,.94], 'red rock':[.06,.81,.94]
};
export const cargoTypes = GROUND.map(g => [
  ...(profiles[g.name] || profiles.soil), +(g.texture===2),
  +(g.texture===6 || g.texture===7), +(g.texture===9 && g.name!=='asphalt emulsion')
]);

export function cargoMaterial() {
  const m = new THREE.MeshPhongMaterial({vertexColors:true, specular:0x8a8278, shininess:28});
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, earthMaps(), {
      uGravelTex:{value:getGravelTex()}, uRockTex:{value:getRockTex()}, uSoilTex:{value:getSoilTex()}
    });
    const links = 'varying vec3 vFamily; varying vec4 vCargo; varying vec2 vBed;\n';
    shader.vertexShader = links + 'attribute vec3 families; attribute vec4 cargo;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', `#include <begin_vertex>
        vFamily = families; vCargo = cargo;
        vBed = position.xz;
      `);
    shader.fragmentShader = links + `
      uniform sampler2D uGravelTex, uRockTex, uSoilTex;
      uniform float uScanLevel, uScansReady;
      uniform sampler2D uSandPhoto, uClodPhoto, uSandNormal, uClodNormal;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 sandUV = vBed / 2.55;
      vec2 soilUV = mat2(.8,.6,-.6,.8)*vBed*.5;
      vec2 gradX = dFdx(vBed), gradY = dFdy(vBed);
      float nearBed = 1.-smoothstep(.025,.095,max(length(gradX),length(gradY)));
      float detail = nearBed * uScansReady * vCargo.z * (1.-.74*vFamily.y-vFamily.z);
      vec4 sl=texture2D(uSoilTex,vBed*.38);
      vec4 gv=texture2D(uGravelTex,vBed*.36);
      vec4 rk=texture2D(uRockTex,vBed*.24);
      // Same stone IDs, pores and grain spacing as the terrain, anchored to the tool.
      vec3 stTone=gv.g<.25 ? vec3(.80,.87,.98) : gv.g<.55 ? vec3(1.13,1.07,.94) :
                  gv.g<.8 ? vec3(.72,.72,.76) : vec3(1.20,1.17,1.12);
      vec3 tint=mix(vec3(.68,.66,.64),stTone,gv.r)*mix(.55,1.,gv.r);
      vec3 rock=mix(vec3(.84,.86,.90),vec3(1.14,1.09,1.03),rk.g)*mix(.45,1.,rk.r);
      float fine=sl.g-.5;
      diffuseColor.rgb *= 1. + nearBed*(vFamily.x*(tint-1.) + vFamily.y*(rock-1.) +
        vFamily.z*(.12*fine-.06) + vCargo.x*(.32*sl.r-.26) + .1*fine*vCargo.z);
      vec2 relief=(gv.ba-.5)*(1.3*vFamily.x+.36*vFamily.z)+(rk.ba-.5)*1.55*vFamily.y+
        (sl.ba-.5)*vCargo.z*(.35+.3*vCargo.x);
      vec2 grit = vec2(0.);
      if (detail > .01) {
        vec3 sand = textureGrad(uSandPhoto,sandUV,gradX/2.55,gradY/2.55).rgb / vec3(.69,.64,.59);
        vec2 sx=mat2(.8,.6,-.6,.8)*gradX*.5, sy=mat2(.8,.6,-.6,.8)*gradY*.5;
        vec3 soil = textureGrad(uClodPhoto,soilUV,sx,sy).rgb / vec3(.35,.25,.167);
        float tone = dot(mix(sand,soil,vCargo.x),vec3(.27,.58,.15));
        diffuseColor.rgb *= mix(1.,clamp(1.+(tone-1.)*2.12,.23,1.88),detail);
        if (uScanLevel>.5) grit = mix(textureGrad(uSandNormal,sandUV,gradX/2.55,gradY/2.55).xy,textureGrad(uClodNormal,soilUV,sx,sy).xy,vCargo.x)-.5;
      }
    `).replace('#include <specularmap_fragment>', `
      #include <specularmap_fragment>
      // Dry grains only scatter light. Damp sheen breaks up between stones.
      specularStrength = .025 + .03*vCargo.y + .34*pow(clamp(vCargo.w,0.,1.),2.)*(.55+.45*sl.r);
    `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      // Reconstruct the local grain direction on a tilted bed or curled bucket.
      vec3 localGrit = vec3(grit.x*.8+grit.y*.6,0.,grit.x*.6-grit.y*.8);
      vec3 tangentX = dFdx(-vViewPosition)*gradY.y - dFdy(-vViewPosition)*gradX.y;
      float detBed = gradX.x*gradY.y-gradX.y*gradY.x;
      if (abs(detBed)>1e-10 && dot(tangentX,tangentX)>1e-18) {
        vec3 tx = normalize(tangentX)*sign(detBed);
        vec3 tz = cross(tx,normal);
        vec2 grain = nearBed*relief + localGrit.xz*detail*2.12*(1.-.48*vCargo.w);
        normal = normalize(normal - tx*grain.x - tz*grain.y);
      }
    `);
  };
  m.customProgramCacheKey = () => 'excavate-cargo-19';
  return m;
}
